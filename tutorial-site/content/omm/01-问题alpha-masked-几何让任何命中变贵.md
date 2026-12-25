---
title: 问题：alpha-masked 几何让“任何命中”变贵
slug: 问题alpha-masked-几何让任何命中变贵
chapter: omm
order: 1
summary: Ray Query 没有 any-hit shader。对于带 alpha 遮罩的植被、铁栅栏、布幔，ray query 的候选三角形循环必须在 shader 里逐候选采样 base colour 贴图的 alpha，判断它是否真正挡住射线（见第 9 章）；只有不接受候选时，才能继续 Proceed()。
---
Ray Query 没有 any-hit shader。对于带 alpha 遮罩的植被、铁栅栏、布幔，ray query 的候选三角形循环必须在 shader 里逐候选采样 base colour 贴图的 alpha，判断它是否真正挡住射线（见第 9 章）；只有不接受候选时，才能继续 `Proceed()`。

现实资产里，一片树叶纹理的绝大多数纹素是非透明的，少量纹素在叶子边缘是透明的（例如 Bistro 的植被、Sponza 的布幔）。如果每个候选都要进 shader 做一次纹理采样，阴影射线的大部分时间花在重复回答“这个三角形的这个位置到底透明吗”。

**Opacity Micromap** 把这个回答前置到加速结构中：

- 每个三角形被细分为若干微三角形（micro-triangle）；
- 每个微三角形用 2 bit 状态表示：
  - `TRANSPARENT`：完全透明，射线直接穿过，不调用任何 shader；
  - `OPAQUE`：完全不透明，射线被阻挡，不调用任何 shader；
  - `UNKNOWN_OPAQUE`：边界不确定，仍回退到 any-hit / 候选 shader；
  - 状态以 2 bit 存储；本模块使用的是 `VK_OPACITY_MICROMAP_FORMAT_4_STATE_KHR` 编码，并实际写入 TRANSPARENT / OPAQUE / UNKNOWN_OPAQUE 三种值
- 硬件遍历时按 micromap 状态决定是否继续；只有 UNKNOWN 的微三角形才进入慢路径。

> [!NOTE] 为什么它特别适合本引擎
> 本引擎的光栅阴影与 Ray Query 阴影都走 TLAS 查询，且阴影是 Bistro/Sponza 这类多植被场景的大头开销。OMM 不改变材质外观，也不要求 shader 重写光影算法；它只优化“求交结果”，理论上与 Raster/Ray Query 的共享阴影算法天然兼容。

## 从官方教程走到这一页

官方 Opacity Micromaps 课程从 [Introduction](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Courses/Opacity_Micromaps/00_introduction.html) 开始，[The shadow problem](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Courses/Opacity_Micromaps/01_the_shadow_problem.html) 与 [Why alpha testing is expensive](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Courses/Opacity_Micromaps/02_why_alpha_testing_is_expensive.html) 正好解释这一页：Ray Query 没有 any-hit shader，遇到 alpha-masked 三角形要在候选循环里采纹理。先修是 Ray Query 候选、alpha 纹理与 TLAS。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **Ray Query 候选 alpha 测试（本引擎现状）**：每次候选都可能采样贴图，保留正确轮廓但遍历成本随候选增长；
> - **完整 ray tracing pipeline 的 any-hit shader**：硬件可回调候选；需要 SBT/管线/动态调度，当前未搭；
> - **alpha-to-coverage / 随机 alpha**：用覆盖/概率近似透明；单样本可能有噪声，依赖 MSAA/时间累积；当前未接入。
> - **OMM**：把透明度压缩成硬件可遍历的微三角形；官方课程的目标路径，但本仓库只编译模块、未实例化。
>
> **为什么本引擎没有采用、会遇到什么**：本引擎的几何数据/着色/加速结构已经围绕 Ray Query 和 alpha 候选循环设计；换成 OMM 需要 builder、设备扩展、执行模式、UBO 开关与可回退路径，不是一个 shader if。当前没有 any-hit pipeline 作为替代，所以 alpha 成本会随候选数直接增长。


> [!FUTURE] 如果继续扩展这个引擎
> 可以先实现 any-hit pipeline 的实验分支或 OMM；两者都需对比精度/性能并保留候选 alpha fallback。当前这些不是默认功能。

## 读完自检

- 为什么 alpha-masked 三角形会让“最近命中”变得复杂？
- 为什么有 OMM 课程代码不等于本仓库已启用 OMM？

## 回到代码：按这个顺序

1. 在 `shaders/raytracing/ray_query.slang` 的候选循环里找 alpha 采样（材质/纹理、alphaMode、alphaCutoff 的用法），确认每候选的代价来自哪一步。
2. 在 `src/render/renderer_ray_query.cpp` 看有多少 alpha-masked 网格会进 TLAS，确认是否把透明/镂空物体全量加入。
3. 做性能/画质基线：记录这类几何的候选数、采样数和耗时，再比较 OMM 的设计目标；在未接线时不要直接从设计文档推断已改善。
