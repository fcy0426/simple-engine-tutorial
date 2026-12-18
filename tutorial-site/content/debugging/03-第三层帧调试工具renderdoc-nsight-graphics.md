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
