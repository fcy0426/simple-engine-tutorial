---
title: 阴影：同一算法，两种 TLAS 适配器
slug: 阴影同一算法两种-tlas-适配器
chapter: lighting
order: 4
summary: 阴影算法的唯一实现在 shaders/common/shadow_utils.slang。它定义了一个接口：
sources:
  - shaders/common/shadow_utils.slang:1-257
---
阴影算法的唯一实现在 `shaders/common/shadow_utils.slang`。它定义了一个接口：

```slang title="shaders/common/shadow_utils.slang（节选）"
interface IShadowTracer {
    bool occluded(float3 origin, float3 direction, float tMin, float tMax);
};
```

- 光栅路径提供 `RasterShadowTracer`：在 `pbr.slang` 中绑定 `RaytracingAccelerationStructure tlas`，调用 `TraceRayInline`；
- Ray Query 路径在自己的 shader 中提供同名实现，使用已有的 Ray Query 流程。

## 太阳与灯泡如何变成同一种发射体

代码把一切光源都抽象成“在方向 `L` 周围的发射圆盘/球”：

- **太阳**：无穷远的圆盘，`softness = 1` 时最大角半径为 `SHADOW_SUN_MAX_RADIUS = 0.1 rad`；默认 0.35 对应约 2°；
- **点光/聚光**：距离 `d` 处半径为 `softness * SHADOW_LOCAL_MAX_RADIUS`（最大 0.15 m）的球，张开的半角与上者同形。

每条阴影射线的方向在圆盘/球内采样，采样数由 `shadowSamples` 决定（1–16）。不是简单地随机抖动，而是用**Vogel 黄金角螺旋**在单位圆盘上分布，再按被着色点的位置旋转。这保证：

- 任意采样数下覆盖都比较均匀；
- 邻近像素旋转接近，半影平滑，同时尽量保持 warp 相干性；
- 局部光源的阴影射线在发光体表面之前停止，发光体自身不会遮住自己。

## 关键的数值约束

| 常量 | 值 | 作用 |
|---|---|---|
| `SHADOW_NORMAL_BIAS` | 0.03 m | 阴影射线起点沿法线偏移，避免自遮挡 |
| `SHADOW_RAY_EPS` | 0.02 | 射线 `tMin`，也是局部光 `tMax` 前的余量 |
| `SHADOW_MAX_DISTANCE` | 10000 | 方向光射线的“足够远”长度 |
| `SHADOW_MIN_CONTRIBUTION` | 5e-4 | 局部光贡献过小时不投阴影射线 |
| `SHADOW_RAY_MASK` | 0x01 | 只让场景几何遮挡；环境/天空不参与 |

`shadowFade` 是单独的压暗/提亮控制：正 fade 把可见度向 1 插值，负 fade 用幂函数加深阴影；受光面保持在 1。

```slang title="shaders/common/shadow_utils.slang（第 247–257 行：阴影可见度）"
float evaluateShadowVisibility<T : IShadowTracer>(T tracer, ShadowSample s)
{
    float lit = 0.0;
    for (int i = 0; i < s.count; ++i)
    {
        const float2 o   = shadowDiskTap(i, s.count, s.rotation);
        const float3 dir = normalize(s.L + (s.tangent * o.x + s.bitangent * o.y) * s.spread);
        lit += tracer.occluded(s.origin, dir, SHADOW_RAY_EPS, s.tMax) ? 0.0 : 1.0;
    }
    return shadowApplyFade(lit / float(s.count), s.fade);
}
```

## 采样预算

局部光很多时，每盏光都投 8–16 条阴影射线会非常贵。`shadowRayBudget` 是逐像素的局部光阴影射线预算（1–32），光栅与 Ray Query 使用同一个值。`shadowSamples` 与 `shadowSoftness` 也分别写入两边 UBO 的同名字段。

> [!WARNING] 半透明物体的阴影
> TLAS 实例会按材质设置 `FORCE_NO_OPAQUE`：玻璃、透射或混合材质的实例不强制作为不透明遮挡。阴影射线遇到它们不会提交为普通三角形命中，因此窗玻璃不会投出整块实心黑。这个策略与 Ray Query 的 alpha 处理保持一致；但这也意味着半透明材质的阴影在物理上只是近似。

## 从官方教程走到这一页

官方 [Shadows](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Lighting_Materials/07_shadows.html) 介绍传统 shadow map；主教程 [Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 则是 TLAS/加速结构。SimpleEngine 的太阳与点/聚光阴影当前都经 TLAS 求交，不再走阴影贴图；官方教程的阴影贴图章节正好是理解“为什么改走光追”的对照。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用图形学背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **阴影贴图/CSM**：光栅化、成熟，每帧画深度图；大场景需要裁剪图、peter-panning、pcf/PCSS 等。当前主线没有走 CSM。
> - **PCSS/PCF 软阴影**：用遮挡物估计/多采样柔化；便宜但取决于采样预算/阴影图质量。
> - **光线查询硬/软阴影**：以 TLAS 可见性直接求交点；在本引擎中共享同一算法，适用于太阳与局部光，但要 BLAS 数据、射线预算与更新成本。
> - **VSM/ESM**：用矩/指数近似滤波，可高效模糊但有漏光问题。
>
> **为什么本引擎没有采用、会遇到什么**：项目之前可能有阴影贴图/CSM 的代码，但当前主线选择了 Ray Query 阴影，并把阴影采样集中在 shadow_utils。这样做能让 Raster 与 Ray Query 用同一物理函数，代价是依赖 TLAS、动态物体更新与光追成本；没有阴影贴图的级联/预过滤优化，也没有面向所有灯的完整去噪。


> [!FUTURE] 如果继续扩展这个引擎
> 可增加可切换的 CSM/PCSS 作为性能对比，或给区域光做面积采样；需要处理切换到 Raster 时的数据量、与 Ray Query 的阴影一致性。当前没有这些备选方案。

## 读完自检

- 为什么一句“阴影算法共享”不能推出“阴影开销为零”？
- 当光从太阳变成点光时，发射体/采样核要换哪些参数，不能直接复用原 shadow map 公式？

## 回到代码：按这个顺序

1. 在 `shaders/common/shadow_utils.slang` 找可见性/采样函数，确认它怎样查询 TLAS 以及 Raster/Ray Query 各自的入口。
2. 在 `src/render/renderer_ray_query.cpp` 找 TLAS/BLAS 构建与 refit，在 `renderer_rendering.cpp` 找每帧何时 refit、何时重建。
3. 需要软影/其他阴影方法时，把它作为开关/对照接入而不是改共享内核：先保留现有一致性基线，再改 `RenderFeatures` 的 shadowSamples 等写入和两路 UBO，逐个验证 shadow visibility。
