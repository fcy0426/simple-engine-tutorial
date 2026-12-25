---
title: 一个具体的帧：两条路径下的 SSAO 参数
slug: 一个具体的帧两条路径下的-ssao-参数
chapter: ssao
order: 8
summary: 把一帧里 SSAO 的输入、push constant、输出目标与后续读取关系按顺序串起来，并对照两条渲染路径的深度差异。
sources:
  - src/renderer/postprocess/post_process_manager.cpp:678-772
---
`PostProcessManager::render()` 在 SSAO 开启且深度可用时，准备 `SsaopPush`：

- `texelSize` = 1 / 附件尺寸；
- `radiusWorld / bias / intensity` = `settings`（来自 `RenderFeatures`）；
- `nearZ / farZ` = 相机近远平面；
- `invProj` = 引擎传下来的翻转投影逆矩阵；
- `linearize` = 光栅 1、Ray Query 0。

之后：
- AO pass 输出到独立的 HDR 目标；
- blur pass 用全屏三角形读 AO + 原场景色，写另一个目标；
- 后续 DOF 的输入于是变成“已乘 AO 的图”，而不是原来的场景图。之前 SSAO 和 DOF 共用目标，导致打开 DOF 时 SSAO 被静默跳过——现在每个 pass 独占目标。

## 一帧的执行顺序

1. 3D 渲染完成，得到场景颜色 `sharpView`（Raster 或 Ray Query）与深度；
2. 前处理选择一个深度描述符集，并计算 `depthLinearize`；
3. SSAO pass 用深度、法线/位置重建与 20 样本核写出 AO 项到 `m_hdr[2]`；
4. blur pass 读 `m_hdr[2]` 与 `sharpView`，去噪后把 AO 乘进场景颜色，写入 `m_hdr[5]`；之后 `sharpView` 指向这次结果；
5. DOF 读这个新的 sharp image；运动模糊、Bloom、色调映射/合成继续往下走。

这里没有“SSAO 与 DOF 共用一个目标”的问题：代码注释明确 SSAO 独占 `m_hdr[2]`、DOF 独占 `m_hdr[3]`，因此两个效果可以同帧出现。若你修改了这段链路，务必保持“每个 pass 独占输出目标，输入清楚指向上一个结果”的约定。

## 可复现的观察方法

- 打开 SSAO 与 DOF，比较“只开 SSAO”和“SSAO+DOF”的同一帧：AO 的缝隙压暗应仍存在，只是被景深模糊；
- 切换 Raster / Ray Query：SSAO 的几何遮蔽应尽量一致；如果只剩背景变灰或整体变亮，先检查深度线性化与 `linearize`；
- 看 `m_hdr[2]` / `m_hdr[5]` 的写入顺序，而不是只看最终合成图。

## 从官方教程走到这一页

官方 [Rendering Pipeline](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Engine_Architecture/05_rendering_pipeline.html) 的帧流程与 [Depth buffering](https://docs.vulkan.org/tutorial/latest/07_Depth_buffering.html) 的深度输入，在本页对应成一次 SSAO/DOF 的目标链。这里要追踪的是一帧：pipeline 输入位、参数、输出目标谁拥有。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库的实测结果。**
>
> - **共享中间目标**：少建图、少内存，但两个 pass 的读写会互相覆盖；本仓库之前就因此出现开 DOF 时 SSAO 被静默跳过的问题。
> - **每个 pass 独占目标并用 sharpView 指针串联**：本引擎采用；逻辑清楚，内存/带宽开销更大。
> - **合并成一个大 compute pass**：可减少调度，但耦合和寄存器压力/资源状态更复杂；当前没走。
>
> **为什么本引擎没有采用、会遇到什么**：本页的具体参数只在某一帧的可复现条件下有意义；深度源、渲染模式、UI 设置一变，数字就不同。不要把“看到某一组数字”当成跨 GPU/版本的固定结果，代码里也没有自动化截图/数值基准来证明 SSAO 每帧完全可重复。


> [!FUTURE] 如果继续扩展这个引擎
> 可记录每帧的目标链与关键参数，并在画面上叠加调试视图；自动化方面可以定时输出 AO 均值/暗像素比例，监控回归。尚未集成。

## 读完自检

- 为什么 SSAO 和 DOF 的目标不能共享？共享后哪个效果会消失？
- 在这一帧的链上，sharpView 在 SSAO 前后分别指向什么？

## 回到代码：按这个顺序

1. 在 `post_process_manager.cpp` 的 `render()` 首帧/每帧分支里，追踪 texelSize、radiusWorld、bias、near/far、invProj、linearize 的取值。
2. 用 `renderer_rendering.cpp` 的 Raster 深度与 Ray Query 的线性深度输出，重走同一条 SSAO → blur → DOF 目标链，核对两者共用/不共用的数据。
3. 复跑一次本页的具体帧：记下渲染模式、当前帧深度源和参数；随后只改一个参数，比较“只开 SSAO”与“SSAO+DOF”的画面。不要把某一组数字当成跨 GPU 常量。
