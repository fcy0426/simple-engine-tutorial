---
title: 与 Ray Query 的微妙关系
slug: 与-ray-query-的微妙关系
chapter: ssao
order: 11
summary: Ray Query 已经有真实射线，SSAO 仍有用：它提供便宜的接触遮蔽；但当 GI/NEE 打开时，整幅 HDR 乘子会与真实遮蔽叠加；本页给出三种配置和验证方法。
sources:
  - src/render/render_features.h:66-100
---
你可能会问：Ray Query 已经有真实光线了，为什么还需要 SSAO？

- Ray Query 的 GI 是可选的，`giEnabled` 默认关闭；默认一次 gather 为 1 个漫反射弹射（`giBounces` 可调到 2），在时间累积与降噪尚未完全到位时噪声和成本都明显；
- 环境/IBL 项本身没有遮蔽信息，AO 是最便宜的接触阴影；
- SSAO 在两条路径上共用后处理，可以让 Raster 与 Ray Query 的观感差得不至于太远；
- 对性能敏感的场景，关闭 GI 但保留 SSAO 是一种常见配置。

当 Ray Query 的 GI 与 NEE 打开时，SSAO 会与真实遮蔽重复压暗；这时应降低 `ssaoIntensity` 或关闭 SSAO，而不是期待 GI 自动把 AO “抵掉”。

## 三种典型配置

| 配置 | GI | SSAO | 适合的场景 |
|---|---|---|---|
| 稳定/性能优先 | 关 | 开（默认） | 大多数实时场景；用 SSAO 给缝隙和接触点压暗 |
| 质量优先 | 开 | 降低 intensity 或关闭 | 需要一次间接光时；注意 GI 噪声、GI strength 与 SSAO 的叠加 |
| 调试 GI / 降噪 | 开，另试 giDenoise 关 | 低或关 | 对比 gather 与降噪效果，避免把 AO 的差异误认为 GI 噪声 |

Ray Query 的 GI 默认关闭并非“没有实现”，而是因为一帧的漫反射弹射取样数量有限；它需要时间累积与降噪才能稳定。`giBounces` 从 1 调到 2 会增加每个采样点的 TLAS 遍历成本，直接把 GI 与 SSAO 都开到最大再判断“画面脏不脏”没有诊断价值。

## 为什么会出现“重复压暗”

当前 SSAO 不是一个只写入 indirect 项的物理 AO：它在光照之后生成 AO 乘子，并把整幅 HDR 颜色压暗，因此直接光与间接光都会一起变暗。打开真实 GI 后，几何遮蔽已经部分体现在间接光里，再把整幅画面乘一次 AO，就会让暗部比实际更黑。排查这种问题时：

1. 固定场景和相机，先关闭 GI 只留 SSAO 截一张基线；
2. 再开 GI，保持 SSAO 不变，观察暗部是否整体下降；
3. 降低 SSAO intensity 或关闭 SSAO，再看 GI 的真实形状；
4. 如果仍不一致，查的是 GI 的降噪/采样，而不是 SSAO。

## 一次最小验证

- 只开 SSAO，观察平面是否保持稳定、缝隙是否只在接触处变暗；
- 只开 GI，观察间接光是否只出现在受光面附近，并确认 `giStrength` 改变时整体亮度应随之变化；
- GI + SSAO 同时开时，确认你能分辨哪一部分来自 AO（尤其是平面上的微弱压暗）以及哪一部分来自间接光。
