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

<!-- depth-expansion-v2 -->

## 章导读：两条路径，不是一个开关

官方课程把 [Forward / Forward+ / Deferred](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Forward_ForwardPlus_Deferred.html)、[Forward+ Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/ForwardPlus_Rendering.html) 和 [Ray Query Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Rendering.html) 分在不同模块里；在主教程的 [Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 里，光追又是一套独立管线。SimpleEngine 把光栅 Tiled-Forward+ 与内联 Ray Query 放进同一个引擎，并要求大多数可见功能在两条路径上都有对应。这让你同时看到：哪些是共享的（实体、材质、灯光、后处理、编辑器），哪些是必须各自实现的（可见性、材质访问、二次射线与透明）。

先修是描述符、图形管线与计算管线的基础，以及“什么是光照/阴影”。建议顺序：先读 [两条路径的对照](rendering-paths/01-两条路径的对照.md) 建立位置感；再用 [开关：一个结构，一次同步](rendering-paths/02-开关一个结构一次同步.md) 看配置怎样写进两边；随后 [Raster 路径](rendering-paths/03-raster-路径深度分块光照与绘制.md) 与 [Ray Query 路径](rendering-paths/04-ray-query-路径一个-compute-shader-的像素遍历.md) 分别深入；[共享边界](rendering-paths/05-共享边界功能必须回答的两条路径问题.md) 是任何新功能的检查表；[模式切换](rendering-paths/06-切换模式时发生了什么.md) 与 [容易误认的路径](rendering-paths/07-哪些路径容易误认.md) 处理工程现实；最后用 [小结](rendering-paths/08-小结.md) 复盘。这些小节缺少任何一节，都会让“加一个效果”变成只改一边的冒险。

本引擎的取舍是：没有 G-Buffer、没有 SBT 级光追管线；Raster 用分块光照，Ray Query 用 compute 循环，阴影则统一经 TLAS 求交。这样学习路径短、共享数据清楚，但双路径代码重复、alpha any-hit 昂贵、切换和 TLAS 生命周期复杂。本章不宣传一个“万能渲染器”：不少现代技术只是对照或在其它课程中才能看到；当前仓库有实验性 RenderGraph 和旧 pass，但不在主路径。未来可以自动化跨路径验收、检查纹理/材质一致性或实验 cluster；必须先能编译、截图并分辨路径差异。

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
