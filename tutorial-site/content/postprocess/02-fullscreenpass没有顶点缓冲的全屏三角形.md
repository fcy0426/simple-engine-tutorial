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
