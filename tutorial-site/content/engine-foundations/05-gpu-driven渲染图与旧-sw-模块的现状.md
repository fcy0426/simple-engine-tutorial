---
title: GPU-Driven、RenderGraph 与旧 SW 模块的现状
slug: gpu-driven渲染图与旧-sw-模块的现状
chapter: engine-foundations
order: 5
summary: 仓库里确有 GPUDrivenCulling、MDIDrawManager、RenderGraph 和 sw_* pass，但主线的 Renderer::Render 并不经过它们；gpu_driven_cull 当前只在 gs_splat.cpp 被调用，RenderGraph 只在注释/框架里出现。它们是可研究、可接线的可选资产，不是默认执行路径。
sources:
  - src/renderer/culling/gpu_driven_cull.h:1-118
  - src/renderer/culling/mdi_draw.h:1-136
  - src/renderer/render_graph/render_graph.h:1-151
  - src/renderer/passes/gs_splat.h:1-173
  - src/core/engine.cpp:1-7517
  - src/core/simple_engine_config.h:1-179
---
## 先回答“它现在跑吗”

源码目录里有几个很容易被误认成主线的名字：

- **GPUDrivenCulling**（`src/renderer/culling/gpu_driven_cull.h`）：有 `Init(MDIDrawManager*)`、`DispatchCull(cmd, viewProj, instanceCount)` 和 compute pipeline/descriptor；执行视锥剔除并把可见 instance 写进 MDI 数据。
- **MDIDrawManager**（`mdi_draw.h`）：上传 `InstanceCullData`，有 `MDIDrawCommand` 的 `indexCount/instanceCount/firstIndex/firstInstance`、indirect buffer、draw-count buffer 和 `CmdDrawIndirect`。
- **RenderGraph**（`src/renderer/render_graph/render_graph.h`）：`RenderPass` 声明 inputs/outputs/execute，`AddPass`/`Compile`/`Execute` 生成 Sync2 barrier 并调用 pass；还有 `DumpSchedule`。
- **旧的 sw_* passes**：`src/renderer/passes/sw_passes/` 与 `src/renderer/passes/`（如 OIT、deferred、SSAO、bloom）都在仓库里；主线 Renderer 的脚本/帧路径没有把它们当作常规执行步骤。

关键是用 `git grep` 看调用点，而不是看目录名。按当前源码快照：`GPUDrivenCulling` 的引用只在 `src/renderer/passes/gs_splat.cpp`（3DGS 路径）；`RenderGraph` 只在自身类、`simple_engine_config.h`、`engine.cpp` 的注释和 `sw_render_pass_base` 的预留中出现，`Renderer::Render` 没有调用。`engine.cpp` 的日志也明确说这些 pass “all disabled, ready for RenderGraph”——是准备接线，不是已经接线。

## 为什么会有这些未接线模块

它们主要来自“移植 Sascha Willems 示例/实验 pass”的时期：每个 pass 有各自的目标、资源和执行函数，但没有统一的 RenderGraph/渲染目标系统来排序。于是资源分配、barrier 与状态更新各自为政，容易出现“生成能显示但路径/顺序不对”的问题。主线后来选了更直接的双路径 + 后处理链，把这些模块留下供参考。第 4 章的 [哪些路径容易误认](rendering-paths/07-哪些路径容易误认.md) 与 [地形、开放世界与可选模块](terrain-world/06-其它可选与实验模块.md) 也讲这层边界。

## 官方教程走到这一页

官方 [Advanced Vulkan Compute: GPU-Driven Pipelines](https://docs.vulkan.org/tutorial/latest/Advanced_Vulkan_Compute/07_GPU_Driven_Pipelines/01_introduction.html) 从 indirect dispatch 讲到 GPU 侧命令生成，[Multi Draw Indirect](https://docs.vulkan.org/tutorial/latest/Advanced_Vulkan_Compute/07_GPU_Driven_Pipelines/04_multi_draw_indirect_mdi.html) 是上述 `MDIDrawManager` 的直接知识背景；[Synchronization/Dynamic Rendering](https://docs.vulkan.org/tutorial/latest/Synchronization/Dynamic_Rendering_Sync/01_introduction.html) 是 `RenderGraph` 自动 barriers 想解决的问题。先理解“为什么 GPU 侧写命令需要同步和可见的 draw count”，再决定要不要把旧模块接回主线。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **通用技术背景，不是当前实现的代码或实测结果。**
>
> - **CPU 遍历 + 每对象 draw call**：实现直接、单对象调试容易；当前主线没有大量实例批处理（以 Renderer 的 CPU 上传统计为准），GPU-driven 在实例很多时才有明显收益，但需要 GPU cull/indirect/帧间可见性管理。
> - **RenderGraph 自动 barrier**：声明式 pass 依赖能减少手写 synchronization；当前手写顺序/资源管理更透明，也更容易在漏一种 barrier 时出错。RenderGraph 本身已写但未接主线，接线要求每个 pass 的 I/O 与真实资源一致。
> - **Depth prepass / deferred / OIT 等旧 sw 路径**：它们针对不同瓶颈与透明方案；当前使用 Forward+ 与后处理链，旧 pass 可能和当前 G-buffer/深度约定不一致，不能只凭宏开关打开。
>
> **为什么本引擎没有采用、会遇到什么**：未接线的代码不等于无用，但一旦接线，必须给每个 pass 资源生命周期、barrier 与加载门控；GPU-driven 还需要管理每帧变化的 draw count、跨帧/帧槽的间接缓冲与 culling 结果。当前主线优先可读与可复现的双路径，所以保留这些模块作为参考和实验，不宣称已完成。

> [!FUTURE] 如果继续扩展这个引擎
> - 先给 `RenderGraph` 接一条小 pass（无状态、输入输出唯一），验证 Sync2 与 `DumpSchedule`；再迁移旧 pass。
> - 把 `GPUDrivenCulling` 接到“同一批实例的独立 culling pass”，用 visible count 与 CPU cull 做数值对照，先使用同帧间接 buffer，再考虑 persistent draw。
> - 为可选模块加 `RuntimeFeature` 和关闭回退；不要让某条实验路径改变主线双路径的默认结果。

## 读完自检

- 如何只靠搜索证明 `GPUDrivenCulling` 不在主线的每帧路径中？哪份源码是你证据？
- `RenderGraph::Compile` 与 `Renderer::Render` 的手写调度相比，主要解决了什么问题？为什么现在没有接？
- `MDIDrawCommand` 的 `firstInstance` 和 `instanceCount` 由谁写、谁读？若照搬旧代码，它和当前 `frame-in-flight` 缓冲如何对应？

## 回到代码：按这个顺序

1. 用 `git grep -n "GPUDrivenCulling" src` 与 `git grep -n "RenderGraph" src` 找调用点，再读 `renderer/culling/gpu_driven_cull.h` 的 `Init`/`DispatchCull`、`mdi_draw.h` 的命令结构。
2. 打开 `renderer/render_graph/render_graph.h` 的 `RenderPass` 与 `Compile`/`Execute`，以及 `engine.cpp` 的 “all disabled, ready for RenderGraph” 日志；把“可编译”与“每帧调用”分开。
3. 如果要接线，先选一个最小的 `RenderGraph` pass，明确输入/输出/资源生存期；然后做 `GPUDrivenCulling` 对照实验（CPU cull 基线 vs GPU visible count），再考虑旧 sw pass。
