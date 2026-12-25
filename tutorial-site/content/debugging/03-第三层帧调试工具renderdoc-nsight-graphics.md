---
title: 第三层：帧调试工具（RenderDoc / Nsight Graphics）
slug: 第三层帧调试工具renderdoc-nsight-graphics
chapter: debugging
order: 3
summary: 从 RenderDoc 官网 下载对应平台的版本，安装后使用 Launch Application 启动引擎（Working Directory 建议指向包含 shaders/ 与 Assets/ 的目录，命令行参数按需填写，例如 --scene=sponza）；也可以在引擎启动后附加/注入。使用说明见 RenderDoc 文档。
---
## RenderDoc

从 [RenderDoc 官网](https://renderdoc.org/) 下载对应平台的版本，安装后使用 **Launch Application** 启动引擎（Working Directory 建议指向包含 `shaders/` 与 `Assets/` 的目录，命令行参数按需填写，例如 `--scene=sponza`）；也可以在引擎启动后附加/注入。使用说明见 [RenderDoc 文档](https://renderdoc.org/docs/)。

`RenderDocDebugSystem` 在运行时动态加载 RenderDoc API（不链接 `renderdoc_app.h`，所以没有硬依赖）。只有在进程里已经挂载 RenderDoc（例如从 RenderDoc 启动或在启动前注入）时 `LoadRenderDocAPI()` 才成功；之后可以在面板/调试系统里触发捕获或调用 `TriggerCapture` / `StartFrameCapture` / `EndFrameCapture`。

用 RenderDoc 检查问题的顺序建议：

1. 先看 **Event Browser** 的 Pass 分组，确认你想看的 code path 真的执行了（比如 Ray Query 的 compute dispatch 是否发生，还是回退到了光栅）；
2. 看 **Pipeline State**：绑定的 pipeline、descriptor、viewport/scissor 与期望是否一致；
3. 看 **Texture/Image Viewer** 的布局与内容：SSAO 目标是否被写、AO 是否合理、颜色是否已经是线性 HDR；
4. 用 **Mesh/Vertex** 检查输入缓冲与 pipeline vertex layout 是否匹配（例如 48 字节顶点）；
5. 对比两张捕获：一帧 Raster、一帧 Ray Query，看看哪些资源不同。

引擎自代的 RenderDoc 钩子是“可选增强”，不是启动依赖；没有 RenderDoc 时相关调用应安全地 no-op。若面板按钮无反应，先确认调试系统在启动时是否成功加载 API。

## Nsight Graphics

作者日常更常用 [NVIDIA Nsight Graphics](https://docs.nvidia.com/nsight-graphics/index.html)，下载与系统要求见 [NVIDIA 官方页面](https://developer.nvidia.com/nsight-graphics)。它同样通过 **Launch Application** 启动引擎或附加到目标进程，不需要为了调试修改引擎代码。常用入口：

- **Frame Debugger**：逐个检查 draw/dispatch 的管线状态、资源绑定与输出；
- **GPU Trace**：查看各 pass 在 GPU 时间线上的占用、带宽与性能瓶颈；
- **Crash Dump Inspector**：打开发动机 Aftermath 生成的 GPU 崩溃转储（见下文 DeviceLost 部分）。

## 从官方教程走到这一页

官方 [Debugging and RenderDoc](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Tooling/03_debugging_and_renderdoc.html) 教从帧中检查资源/绑定/绘制；本页把 RenderDoc/NSight Graphics 放在日志、验证层之后。先修是能理解 command buffer/descriptor 和 gpu 状态。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **RenderDoc**：跨平台、抓帧/看资源与管线，适合检查“这个 draw 用了哪个 shader/descriptor”；需要重放兼容性与符号/驱动支持。
> - **NVIDIA Nsight Graphics**：对 NVIDIA GPU 更细的性能与 GPU 状态/抢占；平台/驱动相关。
> - **只看代码或验证层**：更快开销低，但无法直接看到 GPU 状态实际值；很多问题需要帧证据。
>
> **为什么本引擎没有采用、会遇到什么**：捕获工具不是调试器：它需要能重现问题、支持你的设备/扩展，且某些动态功能/时刻不能完美重放。工具中看到的 shader 变量/资源状态依赖符号与驱动；不能把某个工具显示的一个值当成全貌。当前也没有把引擎中每个 pass 的标签做到自动一致。


> [!FUTURE] 如果继续扩展这个引擎
> 可给关键 pass/pipeline 加统一 debug 名称，并写“如何抓一帧”的固定步骤；这样 RenderDoc 里更容易对应到章节。当前没有自动化分类。

## 读完自检

- 在 RenderDoc 里，怎样定位到 PBR shader 的 descriptor 绑定和实际纹理？
- 什么情况适合用 Nsight 的性能分析，而不是先看 RenderDoc？

## 回到代码：按这个顺序

1. 在 `src/render/renderdoc_debug_system.h` 与相关代码找 RenderDoc 的上报/捕获入口，确认是否只在 Debug 构建启用。
2. 启动后抓一个具体帧，查看本页列的 pipeline/descriptor/资源状态，与 `engine.cpp`/`renderer_rendering.cpp` 的调用点对齐。
3. 调试一个 draw 时：先确定 scene/pass → pipeline → descriptor set → buffer/image 的期望，再看实际。修复后用同样帧号/相机抓一张对照，确认不是只救了一个 draw。
