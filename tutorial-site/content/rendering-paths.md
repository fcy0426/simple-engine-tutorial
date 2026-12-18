---
title: 双渲染路径：光栅与 Ray Query
slug: rendering-paths
order: 4
part: 渲染
summary: 同一帧只选一条路：光栅管线逐三角形绘制，Ray Query 在 compute shader 里逐像素求交。看懂两条路径的边界、共享数据与“一致性铁律”，后面的材质、SSAO 和光追章节才不会割裂。
level: 进阶
tags: [Raster, RayQuery, Forward+]
sources:
  - src/render/renderer_rendering.cpp:1830-1994
  - src/render/renderer_core.cpp:487-593
  - src/render/render_features.h:1-216
  - src/render/renderer_ray_query.cpp:1-2746
  - shaders/geometry/pbr.slang:232-863
  - shaders/raytracing/ray_query.slang:19-19, 501-503, 1952-2431
  - src/render/renderer_rendering.cpp:3153-3238
---
SimpleEngine 有两套渲染实现，但只有**一条世界**：同一批实体、同一组灯光、同一份材质、同一个编辑器。两条路径只是“把一个像素变成颜色和深度”的方法不同；在这之后，它们必须收敛到相同的颜色空间、相同的深度约定和相同的后处理链。
