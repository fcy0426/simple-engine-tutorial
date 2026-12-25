---
title: Ray Query 深入：TLAS、二次射线与 GI
slug: ray-query
order: 9
part: 渲染
summary: 不写 ray generation shader，只用一个 compute shader 也能做路径追踪式着色。这一章拆开 BLAS/TLAS、实例到材质的映射、候选三角形循环、反射/折射/色散、自发光三角形 NEE 与 à-trous GI 降噪。
level: 深入
tags: [RayQuery, BLAS, TLAS, GI, 光追]
sources:
  - src/render/renderer_ray_query.cpp:49-2060
  - src/render/renderer_rendering.cpp:1830-1994
  - src/render/renderer.h:293-439, 548-560
  - shaders/raytracing/ray_query.slang:19-19, 171-182, 557-704, 729-914, 1068-1756, 1952-2431
  - shaders/compute/gi_composite.comp.slang:1-120
  - shaders/common/shadow_utils.slang:1-257
  - shaders/common/common_types.slang:1-343
---
Ray Query（`VK_KHR_ray_query`）是 Vulkan 光线追踪里最“轻”的一种形式：不使用 ray tracing pipeline，不需要 shader binding table，而是在任意 shader（这里是 compute）里内联创建 `RayQuery` 对象，自己决定何时 `Proceed()`、何时提交命中。它把“求交”交给硬件加速结构，把“命中后去哪、怎么着色、要不要继续追”的控制权留在普通 shader 里，因此特别适合把已有的前向渲染器逐步改造成路径追踪器。

SimpleEngine 的 Ray Query 路径正是这样：**一个 8×8 线程组的 compute shader，输出线性 HDR 颜色与深度，之后接入与光栅完全相同的后处理链。**

> [!NOTE] 本章状态
> Ray Query 主路径已接入主线：BLAS/TLAS、二次射线、阴影、GI、TAA 代码等都在源码中。但 **TAA resolve 被 CPU 侧显式关闭**，**OMM 只是 `Courses/` 里的可选扩展且当前未初始化**；不要把这两项算作默认画面能力。

## 章导读：没有 raygen 的“光追”也能做什么

官方主教程的 [Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 和 [2025 Hands-on Vulkan Ray Tracing](https://docs.vulkan.org/tutorial/latest/courses/18_Ray_tracing/00_Overview.html) 用完整的 ray tracing pipeline 讲 TLAS/BLAS、raygen/hit/miss、SBT；[Ray Query Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Rendering.html) 与 [Reflections and Transparency](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Reflections_and_Transparency.html) 则展示在 compute 中直接用 Ray Query。SimpleEngine 选的是后者：一个 compute shader，每线程每像素，自己做候选循环、阴影与二次射线。你仍然需要官方教程里关于 BLAS/TLAS 与 instance 的知識；只是不搭完整光追管线。

推荐先读 [数据准备](ray-query/01-数据准备blastlas-与两张表.md) 与 [材质表/纹理表](ray-query/02-材质表与统一纹理表.md) 认识输入，再读 [主流程](ray-query/03-主流程一个线程一个像素.md) 与 [traceRay 候选循环](ray-query/04-traceray候选循环与-alpha-测试.md)；接着是[直接光/阴影/二次射线](ray-query/05-直接光阴影与二次射线.md)、[GI/NEE](ray-query/06-gi余弦收集与自发光三角形-nee.md)；[性能旋钮](ray-query/07-性能旋钮与降级策略.md)、[一致性检查](ray-query/08-与-raster-的一致性检查.md)、[未稳定部分](ray-query/09-尚未完成或不稳定的部分.md) 是工程边界。没有 01/02 的布局，后面的射线基本是黑盒。

本引擎没有 SBT、硬件 any-hit、完整路径追踪或默认开启的时间降噪/ReSTIR；GI 只是一次漫反射弹射的可选实验（默认关闭，噪声/成本明显）。TAA 等还是实验/关闭状态。未来可做 OMM、更多降噪、自适应采样、Ray Query pipeline 对照，或把二次射线变可配置；这些都不属于当前默认功能。对照框里的各种 GI/降噪方案是通用背景。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“数据准备：BLAS、TLAS 与两张表”到“尚未完成或不稳定的部分”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="ray-query-数据准备blastlas-与两张表.html"><b><span class="num">01</span>数据准备：BLAS、TLAS 与两张表</b><small>Renderer::buildAccelerationStructures() 遍历当前实体，按 MeshComponent* 去重后为每个唯一网格建一个 BLAS：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ray-query-材质表与统一纹理表.html"><b><span class="num">02</span>材质表与统一纹理表</b><small>Ray Query 不按实体绑定 descriptor set，而是使用：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ray-query-主流程一个线程一个像素.html"><b><span class="num">03</span>主流程：一个线程一个像素</b><small>Ray Query shader 的入口（shaders/raytracing/ray_query.slang）：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ray-query-traceray候选循环与-alpha-测试.html"><b><span class="num">04</span>traceRay：候选循环与 alpha 测试</b><small>traceRay() 是 shader 的“求交器”：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ray-query-直接光阴影与二次射线.html"><b><span class="num">05</span>直接光、阴影与二次射线</b><small>主命中并非终点。shadeWithSecondaryRays() 大致做这些：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ray-query-gi余弦收集与自发光三角形-nee.html"><b><span class="num">06</span>GI：余弦收集与自发光三角形 NEE</b><small>GI 在 traceRay() 之外执行，只有主命中且 giEnabled 时才进入：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ray-query-性能旋钮与降级策略.html"><b><span class="num">07</span>性能旋钮与降级策略</b><small>RenderFeatures 里为 Ray Query 提供了一组运行时开关：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ray-query-与-raster-的一致性检查.html"><b><span class="num">08</span>与 Raster 的一致性检查</b><small>这不是一张形式检查表，而是一套双路径回归顺序：固定输入、逐项改变、对照截图、定位差异属于共享层还是路径层，并留下可复查的证据。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ray-query-尚未完成或不稳定的部分.html"><b><span class="num">09</span>尚未完成或不稳定的部分</b><small>TAA resolve：代码存在，但当前被 UBO 字段关闭。 体积/次表面/焦散：有 shader 分支与面板，但属于相对新的近似，视觉与性能都需针对场景调；不要当成已验证的物理正确效果。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。输入（TLAS/BLAS、材质与纹理表）→ 主流程 → traceRay 候选循环 → 直接光/二次射线 → GI/NEE → 性能、一致性和未稳定项。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
