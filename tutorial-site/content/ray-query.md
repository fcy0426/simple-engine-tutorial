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

<!-- depth-expansion-v2 -->

## 章导读：没有 raygen 的“光追”也能做什么

官方主教程的 [Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 和 [2025 Hands-on Vulkan Ray Tracing](https://docs.vulkan.org/tutorial/latest/courses/18_Ray_tracing/00_Overview.html) 用完整的 ray tracing pipeline 讲 TLAS/BLAS、raygen/hit/miss、SBT；[Ray Query Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Rendering.html) 与 [Reflections and Transparency](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Reflections_and_Transparency.html) 则展示在 compute 中直接用 Ray Query。SimpleEngine 选的是后者：一个 compute shader，每线程每像素，自己做候选循环、阴影与二次射线。你仍然需要官方教程里关于 BLAS/TLAS 与 instance 的知識；只是不搭完整光追管线。

推荐先读 [数据准备](ray-query/01-数据准备blastlas-与两张表.md) 与 [材质表/纹理表](ray-query/02-材质表与统一纹理表.md) 认识输入，再读 [主流程](ray-query/03-主流程一个线程一个像素.md) 与 [traceRay 候选循环](ray-query/04-traceray候选循环与-alpha-测试.md)；接着是[直接光/阴影/二次射线](ray-query/05-直接光阴影与二次射线.md)、[GI/NEE](ray-query/06-gi余弦收集与自发光三角形-nee.md)；[性能旋钮](ray-query/07-性能旋钮与降级策略.md)、[一致性检查](ray-query/08-与-raster-的一致性检查.md)、[未稳定部分](ray-query/09-尚未完成或不稳定的部分.md) 是工程边界。没有 01/02 的布局，后面的射线基本是黑盒。

本引擎没有 SBT、硬件 any-hit、完整路径追踪或默认开启的时间降噪/ReSTIR；GI 只是一次漫反射弹射的可选实验（默认关闭，噪声/成本明显）。TAA 等还是实验/关闭状态。未来可做 OMM、更多降噪、自适应采样、Ray Query pipeline 对照，或把二次射线变可配置；这些都不属于当前默认功能。对照框里的各种 GI/降噪方案是通用背景。

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
