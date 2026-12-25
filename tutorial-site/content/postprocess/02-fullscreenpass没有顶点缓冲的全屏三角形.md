---
title: FullscreenPass：没有顶点缓冲的全屏三角形
slug: fullscreenpass没有顶点缓冲的全屏三角形
chapter: postprocess
order: 2
summary: 后处理里所有 pass 都借助一个很薄的全屏绘制辅助类 FullscreenPass（定义在 src/renderer/postprocess/post_process_manager.h 顶部）。它做三件事：
sources:
  - src/renderer/postprocess/post_process_manager.h:1-259
---
后处理里所有 pass 都借助一个很薄的全屏绘制辅助类 `FullscreenPass`（定义在 `src/renderer/postprocess/post_process_manager.h` 顶部）。它做三件事：

1. 为一段 `.spv` 创建 pipeline layout、descriptor set layout 和 graphics pipeline；
2. 在 `render()` 里用 **dynamic rendering** 绑定目标 view、设置 viewport/scissor；
3. 调用 `cmd.draw(3, 1, 0, 0)` —— 顶点坐标和 UV 都由 `SV_VertexID` 在 vertex shader 中生成：

```slang title="所有全屏 pass 共用的顶点生成"
float2 pos = float2((vid == 2) ? 3.0 : -1.0,
                    (vid == 1) ? 3.0 : -1.0);
float2 uv  = float2((vid == 2) ? 2.0 : 0.0,
                    (vid == 1) ? 2.0 : 0.0);
```

这个“大三角形”（顶点在屏幕外）覆盖整个视口，不需要顶点/索引缓冲、不需要输入装配状态（input assembly 设为 triangle list 即可，完全没有顶点输入）。比两个三角形拼一个四边形少一次对角接缝，也少了顶点缓冲管理。

全屏 pass 的输入布局有三种：

- **单输入**：bright、blur、bloom 的 ping-pong；
- **双输入**：SSAO 去噪、最终合成（场景 + bloom）；
- **颜色 + 深度**：SSAO 核、DOF。

它们各自使用独立或复用的 descriptor set；SSAO/DOF/运动模糊因为输入图像随帧变化，会在 `render()` 里每帧更新对应 set。

## 从官方教程走到这一页

官方 [Swap chain recreation](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/04_Swap_chain_recreation.html) 或 [Command buffers](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/03_Drawing/01_Command_buffers.html) 展示了如何录制全屏绘制；标准做法常用顶点/索引缓冲，而后处理的 FullscreenPass 依靠一个只含 vertex shader 生三角形的方法。先修是 `gl_VertexIndex`/`SV_VertexID` 与裁剪空间。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **用顶点缓冲里的四边形**：复用正常管线，容易理解；但后处理只需要一个三角形，传顶点缓冲增加无谓状态。
> - **全屏三角形（本引擎）**：用 3 个顶点覆盖视口、不需要顶点缓冲；shader 要自己算 UV，注意 Y 约定；省状态。
> - **compute 生成/写入图像**：可没有 graphics pipeline，方便随机写；但要处理与后续采样/布局同步，且 UI/渲染管线不同。
>
> **为什么本引擎没有采用、会遇到什么**：全屏三角形看起来简单，却要求 UV/裁剪空间映射和所有 pass 一致；“只需一个全屏 pass”并不意味着不用处理 render pass 与目标布局。当前每个后处理语言（GFX）都有单独 pipeline，没有自动生成；UV 约定不同会直接导致上下翻转，测试时容易误判为其它 bug。


> [!FUTURE] 如果继续扩展这个引擎
> 可以把全屏 pass 的描述、布局转换和着色器绑定统一封装，并加上 UV 约定单元测试；现在各 pass 主要依赖相同 copy-paste 辅助。

## 读完自检

- 为什么三个顶点就能覆盖全屏？第四个角谁补上？
- 如果全屏 UV 的 Y 翻转，哪些效果看起来仍正常、哪些会反？

## 回到代码：按这个顺序

1. 在 `src/renderer/postprocess/` 或渲染器辅助代码搜 `FullscreenPass` 的 `create()`/`render()`，找到顶点生成与 pipeline layout。
2. 打开相应全屏 shader（例如 `bright.slang`）：看 `SV_VertexID` 如何生成裁剪空间坐标和 UV，检查 Y 方向与所有 pass 的约定一致。
3. 要新增一个 pass，按现有 FullscreenPass 的创建、描述符/输入、render 参数传入和输出目标顺序接；在 Renderer 的 render() 里加调用，并用单 pass 开关验证。
