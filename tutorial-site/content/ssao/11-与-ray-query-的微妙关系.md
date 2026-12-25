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

## 从官方教程走到这一页

官方 [Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 与 [Ray Query Reflections and Transparency](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Reflections_and_Transparency.html) 告诉我们可以用真实射线做间接光/阴影；本页讨论：已经有光线查询时，为什么还保留 SSAO？它们是成本与质量不同的层级，而不是互相替代的同名功能。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库的实测结果。**
>
> - **只用 GI/真实 AO**：物理上更统一，但一帧射线数量/噪声/时间累积开销大；本引擎 GI 默认关闭且可选。
> - **只用 SSAO**：便宜、稳定，但看不到屏幕外遮挡，也不区分直接/间接光。
> - **两者叠加**：本引擎允许，但 SSAO 会在已有真实遮蔽上再乘暗，需要调低强度或关闭；这是刻意的组合选择，不是自动去重。
>
> **为什么本引擎没有采用、会遇到什么**：GI 的收集/降噪、SSAO 的整幅颜色乘子、以及直接光阴影各自独立；把三者当一套“物理正确”的遮蔽会重复压暗。当前没有基于 GI 结果自动降低 SSAO 的算法或统一 AO 通道。


> [!FUTURE] 如果继续扩展这个引擎
> 可把 AO 请求统一成“可见性积分”接口，由 SSAO、GI 或 RTAO 提供不同成本估计，再按场景预算切换；这需要重做材质环境项与数据约定，很大。当前只在文档层面比较。

## 读完自检

- 打开 GI 和 SSAO 后，暗部为什么可能比只开 GI 更黑？
- 如果只能保留一个，你会按什么场景和预算选择？

## 回到代码：按这个顺序

1. 在 `RenderFeatures` 找 `giEnabled`、giSamples/giStrength 等默认值；在 `shaders/raytracing/ray_query.slang` 找 GI 的消费与降噪路径。
2. 在 `post_process_manager.cpp` 确认 SSAO 与 GI 是独立阶段：GI 不是通过 SSAO 通道写回，SSAO 仍是整幅 HDR 的乘子。
3. 同场景做三步对照：SSAO only、GI only（必要时打开）、两者同时；若暗部过黑，先调低 `ssaoIntensity` 或关 SSAO，再检查 GI 采样/降噪，而不是把物理遮蔽当一个 Bool。
