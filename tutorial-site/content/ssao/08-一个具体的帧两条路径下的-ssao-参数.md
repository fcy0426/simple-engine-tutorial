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
