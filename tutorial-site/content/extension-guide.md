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

<!-- depth-expansion-v2 -->

## 章导读：把“看懂”变成“安全地改得动”

官方 [Architectural patterns](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Engine_Architecture/02_architectural_patterns.html)、[Event systems](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Engine_Architecture/06_event_systems.html) 与 [ImGui setup](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/GUI/02_imgui_setup.html) 的很多原则，在本章被转成实际“菜谱”。这会反复遇到一个框架：**先问唯一消费者、生效时机、两条路径和验收证据**（01）；然后依次是场景数据（02）、渲染开关（03）、材质参数（04）、编辑器面板（05）、全屏 pass（06）、Ray Query 动态几何（07）。08 的架构红线把“何时不能改”集中起来；09/10 讲提交前的双路径检查与最低验收命令；11 是操作习惯总结。先修是帧边界、描述符/UBO、GPU 资源生命周期和编辑器的输入顺序。

这个章不是“复制一段就完事”的模板库：每个扩展都要同时改数据结构、CPU 更新、GPU 上传、UI/存档、两条渲染路径，并留下可重复的证据。本引擎没有通用插件/热重载或参数 schema 生成器；很多改动仍需要手改多处，而且检查表不是 CI 强制。没有接入、只编译的代码（RenderGraph、旧 pass）不能当作可复用的答案。未来可做 schema 驱动的字段/UI 生成、PR 自动检查、RenderGraph 或统一注册表；这些是方向，不在当前实现。请把每个 COMPARE 框当成“另一种项目的设计”，先用本引擎的四问判断。

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
