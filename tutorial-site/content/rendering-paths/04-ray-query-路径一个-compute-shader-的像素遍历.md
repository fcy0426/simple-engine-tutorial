---
title: Ray Query 路径：一个 compute shader 的像素遍历
slug: ray-query-路径一个-compute-shader-的像素遍历
chapter: rendering-paths
order: 4
summary: Ray Query 不是传统意义上的“光追管线”（没有 ray generation / miss / closest-hit shader 的分工），而是一个 compute shader 内联地执行：
---
Ray Query 不是传统意义上的“光追管线”（没有 ray generation / miss / closest-hit shader 的分工），而是一个 compute shader 内联地执行：

```text
每个像素：
  构造 camera ray
  主射线：TraceRayInline(TLAS)
  若有命中 → 取材质、插值属性、计算 PBR
          → 反射/折射/透明继续用 RayQuery 追踪
  若无命中 → 采样天空/环境
  写 HDR 颜色与线性深度
```

它有两个关键数据结构：

1. **BLAS：每个唯一网格一份。** 三角几何使用顶点/索引缓冲的 `bufferDeviceAddress`，可变形网格额外启用 `eAllowUpdate`，便于每帧 refit。
2. **TLAS：每个实例一条记录。** `instanceCustomIndex` 是顺序实例号，shader 通过 `CommittedInstanceID()` 取回它，再去 `geometryInfoBuffer` 查网格地址、材质索引与贴图槽。

两条路径的材质来源不同：

- Raster：每个实体的 descriptor set 绑定了该材质所用的纹理；
- Ray Query：全球材质表 `materialBuffer[]` + `Sampler2D baseColorTex[RQ_MAX_TEX]` 纹理表，用 `geometryInfo.materialIndex` 索引。

但它们都从同一个 `Material::EffectiveValue(...)` 取值，因此你在材质面板里改粗糙度，两边看到同一个数。具体怎么组织这张表、为什么要限制 `RQ_MAX_TEX`，放在第 9 章展开。

## 从官方教程走到这一页

主教程 [Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html)、[2025 Hands-on Vulkan Ray Tracing](https://docs.vulkan.org/tutorial/latest/courses/18_Ray_tracing/00_Overview.html) 与 [Ray Query Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Rendering.html) 提供了从 TLAS 到着色器的不同侧面。本引擎不写 ray generation/closest-hit 管线，而是在普通 compute shader 的每个像素线程里执行 `RayQuery`。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面讨论通用图形学背景和其它引擎的常见路线，不属于 SimpleEngine 当前实现，也不是本仓库的实测结果。**
>
> - **完整的 ray tracing 管线**：用 ray generation、closest hit、any hit、miss shader + SBT 组织；适合复杂材质与不同射线类型，但需要更多管线、布局和 shader 管理。
> - **内联 Ray Query**：只在 compute/fragment 内写 `TraceRayInline` 候选循环；搭建简单、易于复用当前 descriptor，可读性强，代价是不能使用 SBT/硬件 any-hit，所有命中逻辑都在一个 shader。
> - **混合光栅 + 屏幕空间**：只用光栅估计反射/SSAO；不用 TLAS，成本低但缺屏幕外信息和真正遮挡。
>
> **为什么本引擎没有采用、会遇到什么**：本项目要的是“和 Raster 共用场景数据、能在已有 compute 框架里接入”的路径；Ray Query 足以做阴影、反射、透明、GI 实验，又避免硬编码 SBT。限制包括没有 any-hit shader（alpha 遮罩必须自己循环候选）、主循环在 shader 里很长，以及多样本 GI 的噪声。


> [!FUTURE] 如果继续扩展这个引擎
> 可选地增加真正的 RT pipeline 用于对比，或把几何/材质查询拆成更模块化的实现；先要有 ray query 的性能对比和材质语义一致性测试，否则两套光追会很快漂移。目前没有这种双 RT 后端。

## 读完自检

- 为什么 alpha 测试在 Ray Query 里比在光栅化里更贵？
- 若要加 ray generation pipeline，哪些现有数据（TLAS、材质表）还可以复用，哪些要重写？

## 回到代码：按这个顺序

1. 打开 `shaders/raytracing/ray_query.slang` 的 `main`：找 `sceneRect` 映射、主射线构造、输出颜色/线性深度写入。
2. 在 `src/render/renderer_ray_query.cpp` 找 descriptor 绑定、dispatch 维度与 workgroup；在 `renderer_rendering.cpp` 搜 `rayQueryPipeline` 找到它何时被调用。
3. 做一次最小验证：固定相机抓一张 Raster 与一张 Ray Query 截图，读回 `outputImage`/深度是否能对应；改动先从小范围（射线方向或一个 pixel loop 条件）开始。
