---
title: 扩展指南：加场景、参数、面板与 Pass
slug: extension-guide
order: 17
part: 工程
summary: 把前 16 章的知识落成可执行的“加功能”流程。按场景、开关、材质参数、桌面面板、后处理 Pass 与 Ray Query 功能分别给出改动顺序、安全点与验收方式。
level: 实用
tags: [扩展, 架构, 流程, 验收]
sources:
  - src/core/scene_descriptor.h:1-165
  - src/core/simple_engine_config.h:1-179
  - src/render/render_features.h:1-216
  - src/render/renderer_core.cpp:487-543
  - src/scene/pbr_overrides.h:1-398
  - src/scene/model_loader.h:51-359
  - src/scene/model_loader.cpp:578-1449
  - src/ui/editor_area_system.h:1-298
  - src/core/engine.cpp:3788-4585, 4942-5317, 5863-6046
  - src/renderer/postprocess/post_process_manager.cpp:36-182, 329-362, 575-1042
---
前面的章节解释“现在是怎么工作的”；这一章回答“如果我要加东西，应该按什么顺序改”。SimpleEngine 的代码量大，但多数扩展都遵循同一组契约：**数据放在数据层，状态在帧边界改，GPU 数据经安全点上传，两条路径都验收。**
