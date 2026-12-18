---
title: 光照、阴影与环境光
slug: lighting
order: 6
part: 渲染
summary: 灯从哪里来、如何被分块，阴影为什么不再有“太阳专用路径”，HDR 环境探针又是怎样变成能照亮场景的 IBL。这一章把直接光与环境光讲成同一套数据流。
level: 进阶
tags: [光照, 阴影, IBL, Forward+]
sources:
  - src/render/renderer.h:120-287, 293-439
  - src/render/renderer_rendering.cpp:1830-1994
  - src/render/renderer_resources.cpp:3335-3517, 3644-3892
  - shaders/common/shadow_utils.slang:1-257
  - shaders/common/lighting_utils.slang:1-119
  - shaders/common/common_types.slang:1-343
  - src/render/scene_environment.h:1-181
  - shaders/common/pbr_utils.slang:1-199
  - shaders/geometry/pbr.slang:500-590
  - shaders/raytracing/ray_query.slang:1520-1675
  - src/render/render_features.h:1-216
---
光照在引擎里不是一个单独的“光照 Pass”，而是三条汇合的数据流：**逐帧灯光列表、统一阴影算法、环境探针**。它们在 Raster 与 Ray Query 中使用不同的执行方式，但输入必须是同一份。
