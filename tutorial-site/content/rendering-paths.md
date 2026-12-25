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

## 章导读：两条路径，不是一个开关

官方课程把 [Forward / Forward+ / Deferred](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Forward_ForwardPlus_Deferred.html)、[Forward+ Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/ForwardPlus_Rendering.html) 和 [Ray Query Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Rendering.html) 分在不同模块里；在主教程的 [Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 里，光追又是一套独立管线。SimpleEngine 把光栅 Tiled-Forward+ 与内联 Ray Query 放进同一个引擎，并要求大多数可见功能在两条路径上都有对应。这让你同时看到：哪些是共享的（实体、材质、灯光、后处理、编辑器），哪些是必须各自实现的（可见性、材质访问、二次射线与透明）。

先修是描述符、图形管线与计算管线的基础，以及“什么是光照/阴影”。建议顺序：先读 [两条路径的对照](rendering-paths/01-两条路径的对照.md) 建立位置感；再用 [开关：一个结构，一次同步](rendering-paths/02-开关一个结构一次同步.md) 看配置怎样写进两边；随后 [Raster 路径](rendering-paths/03-raster-路径深度分块光照与绘制.md) 与 [Ray Query 路径](rendering-paths/04-ray-query-路径一个-compute-shader-的像素遍历.md) 分别深入；[共享边界](rendering-paths/05-共享边界功能必须回答的两条路径问题.md) 是任何新功能的检查表；[模式切换](rendering-paths/06-切换模式时发生了什么.md) 与 [容易误认的路径](rendering-paths/07-哪些路径容易误认.md) 处理工程现实；最后用 [小结](rendering-paths/08-小结.md) 复盘。这些小节缺少任何一节，都会让“加一个效果”变成只改一边的冒险。

本引擎的取舍是：没有 G-Buffer、没有 SBT 级光追管线；Raster 用分块光照，Ray Query 用 compute 循环，阴影则统一经 TLAS 求交。这样学习路径短、共享数据清楚，但双路径代码重复、alpha any-hit 昂贵、切换和 TLAS 生命周期复杂。本章不宣传一个“万能渲染器”：不少现代技术只是对照或在其它课程中才能看到；当前仓库有实验性 RenderGraph 和旧 pass，但不在主路径。未来可以自动化跨路径验收、检查纹理/材质一致性或实验 cluster；必须先能编译、截图并分辨路径差异。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“两条路径的对照”到“小结”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="rendering-paths-两条路径的对照.html"><b><span class="num">01</span>两条路径的对照</b><small>主线代码里，光栅 PBR 的直射阴影已经统一由 shaders/common/shadow_utils.slang 通过 RaytracingAccelerationStructure 查询 TL…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="rendering-paths-开关一个结构一次同步.html"><b><span class="num">02</span>开关：一个结构，一次同步</b><small>所有渲染开关只有一个结构 RenderFeatures：本页用真实源码解释字段、ApplyRenderFeatures() 的同步顺序、按路径分发 UBO 的位置，以及 currentRender…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="rendering-paths-raster-路径深度分块光照与绘制.html"><b><span class="num">03</span>Raster 路径：深度、分块光照与绘制</b><small>在 shaders/compute/forward_plus_cull.slang 里，一个 16×16 的 workgroup 负责屏幕上的一个 tile（瓦片）。每个 invocation 以…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="rendering-paths-ray-query-路径一个-compute-shader-的像素遍历.html"><b><span class="num">04</span>Ray Query 路径：一个 compute shader 的像素遍历</b><small>Ray Query 不是传统意义上的“光追管线”（没有 ray generation / miss / closest-hit shader 的分工），而是一个 compute shader 内联…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="rendering-paths-共享边界功能必须回答的两条路径问题.html"><b><span class="num">05</span>共享边界：功能必须回答的两条路径问题</b><small>这个项目有一条写入规范、也被反复验证的硬约束：任何“看得见”的功能，必须在 Raster 与 Ray Query 下等价可用。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="rendering-paths-切换模式时发生了什么.html"><b><span class="num">06</span>切换模式时发生了什么</b><small>切换路径不是重建一套渲染器：RequestRenderModeSwitch() 会校验可用性、按需请求 TLAS，并让所有实体的 PBR 描述符集失效重写；本页按源码拆开这条路径。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="rendering-paths-哪些路径容易误认.html"><b><span class="num">07</span>哪些“路径”容易误认</b><small>读源码时，你会在仓库里看到不少名字，但它们在当前主线中不由 Renderer::Render 驱动：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="rendering-paths-小结.html"><b><span class="num">08</span>小结</b><small>把两条路径的差异收束成三张表：共享的、具路径实现的和只能属于一条路径的内容；再给出一份跨路径新功能的核对清单。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。先认识两条路径的差别，再通过 RenderFeatures、Raster、Ray Query、共享边界和模式切换把“选择”与“一致性”串起来。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
