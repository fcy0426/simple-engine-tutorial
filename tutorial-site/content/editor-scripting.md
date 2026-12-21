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

<!-- depth-expansion-v2 -->

## 章导读：让编辑器只发请求，让数据自己说话

官方 [Input handling](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/GUI/03_input_handling.html)、[Event systems](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Engine_Architecture/06_event_systems.html) 与 [Scene rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Loading_Models/07_scene_rendering.html) 为“面板、事件与场景”提供了基础；[Scene graph hierarchy](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Scene_Graph_Hierarchy/01_introduction.html) 讲场景层级。这一章是把这些概念落进一个会真的导入资产、保存工程、加载规则的编辑器：工程是目录（01），AssetRegistry 浏览器只读（02），资源走单线程导入队列（02），会话脏标记与退出保存（03），玩法数据/规则（04），从 UI 到落盘（05），观察与测试入口（06）。这说明为什么“加一个面板”不只是画 ImGui——你还得接资源生命周期、帧边界与持久化。

推荐按 01→06 的顺序；若要做编辑器扩展，先读 02/03 的队列与保存约定，再读 06 的探针。先修：路径与资产根、帧循环、JSON/序列化、UI 输入门控。当前工程是普通目录，不是数据库；编辑操作通常先改内存/请求，保存时写文本，撤销、自动保存、迁移与完整 schema 校验尚未建立。资源导入只有单线程推进/有限的异步，不能当线程安全平台。数据驱动的活动/任务规则是固定 schema，不是通用脚本。未来可做导入任务流水线、命令历史读写、完整自动截图/加载回归或 schema 检查。以上都是计划；COMPARE 框属于其它工程做法。

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
