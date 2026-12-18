---
title: 附录：Opacity Micromaps 课程模块
slug: omm
order: 18
part: 附录
summary: Alpha 遮罩植被与栅栏为什么让光追阴影变慢？Opacity Micromaps 用硬件 2-bit 状态替代逐候选 alpha 测试。本附录拆开 Courses/ 里的三阶段构建器、集成接缝与当前接线状态。
level: 深入
tags: [OMM, RayQuery, 课程模块, Vulkan扩展]
sources:
  - Courses/README.adoc:1-154
  - Courses/opacity_micromap_builder.h:1-285
  - Courses/opacity_micromap_builder.cpp:242-265, 347-450, 471-912
  - Courses/omm_integration.h:1-114
  - Courses/omm_integration.cpp:1-234
  - Courses/omm_imgui_panel.cpp:1-237
  - src/render/renderer_ray_query.cpp:395-421
  - shaders/raytracing/ray_query.slang:19-19, 1005-1008, 1952-2431
  - CMakeLists.txt:1-1186
---
官方 SIGGRAPH 2026 课程覆盖了 Vulkan 的新扩展与最佳实践，其中就包括 **Opacity Micromaps（OMM）**。SimpleEngine 在 `Courses/` 目录下放了一个对应的课程模块，目标是把 OMM 接到已有的 Ray Query 阴影路径里。这个附录解释它要解决什么问题、三阶段构建怎么做、引擎接口如何预留，以及**一个必须诚实说明的接线现状**。

> [!OPTIONAL] 当前状态：可选扩展，主线未接通
> 当前主线只把 `Courses/` 下的 OMM C++ 源码编进构建：没有实例化 `OmmIntegration`、没有注册 micromap provider、没有填 `useOpacityMicromapShadows`，工程里也没有给 `ray_query.slang` 声明 `SPV_KHR_opacity_micromap` 执行模式。默认运行不会获得 OMM 加速，阴影仍走候选 alpha 测试。
