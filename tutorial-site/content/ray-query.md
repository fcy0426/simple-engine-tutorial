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
