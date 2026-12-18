---
title: 编辑器、资源与数据驱动玩法
slug: editor-scripting
order: 13
part: 系统
summary: 工程就是一个目录，资产根有确定的搜索顺序；导入、生成角色、改材质都只改内存，直到退出或切场景才通过“保存确认”事务落盘。最后看不用写 C++ 的 JSON 玩法规则与插件扩展。
level: 进阶
tags: [编辑器, 工程, 存档, 脚本, 资产]
sources:
  - src/editor/asset_registry.cpp:1-289
  - src/editor/project.cpp:232-458, 517-578
  - src/editor/asset_import.h:1-207
  - src/editor/asset_import.cpp:1-348
  - src/editor/asset_browser_panel.cpp:1-299
  - src/core/engine.cpp:226-250, 769-836, 3788-4678, 5551-5562
  - src/ui/imgui_system.cpp:172-175, 2687-2802
  - src/script/script_runtime.h:1-193
  - src/script/script_runtime.cpp:310-353, 661-710
  - src/script/script_loader.cpp:1-272
  - src/script/script_plugin.h:1-46
---
这一章把“引擎内部”接到“做内容的人”这一侧：工程如何被找到、资源如何进入场景、修改何时落盘、以及为什么游戏逻辑可以是 JSON 而不是散落在 C++ 里的 `if (state == ...)`。
