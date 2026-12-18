---
title: 一帧的旅程：从窗口事件到 Present
slug: frame
order: 3
part: 开始
summary: 沿着 Engine::Run → Update → Render 走一遍真实主循环。你会看到子系统按什么顺序运行、实体快照为什么必须在锁外渲染，以及哪些 UI 修改同帧生效、哪些必须等下一帧。
level: 基础
tags: [主循环, 帧边界, 线程]
sources:
  - src/core/engine.cpp:99-123, 1396-1543, 1773-1888, 3788-4701, 4731-4752, 5551-5562
  - src/core/engine.h:1-1370
  - src/render/renderer_rendering.cpp:1822-1994, 2404-2408
  - src/render/renderer_core.cpp:152-157, 487-543
  - src/scene/scene_loading.cpp:1-638
  - src/render/render_features.h:1-216
  - src/render/renderer.h:1889-1904
---
渲染教程常常从“创建 swapchain”开始，但真正的引擎 bug 大多数不在某条 Vulkan 命令里，而在**一帧之内各系统的时间顺序**。这一章把 SimpleEngine 的主循环当作一台机器拆开：每帧先发生什么，什么可以立刻做，什么必须等下一帧。
