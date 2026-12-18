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
