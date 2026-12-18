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
