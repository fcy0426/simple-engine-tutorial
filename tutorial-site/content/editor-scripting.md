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

## 章导读：让编辑器只发请求，让数据自己说话

官方 [Input handling](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/GUI/03_input_handling.html)、[Event systems](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Engine_Architecture/06_event_systems.html) 与 [Scene rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Loading_Models/07_scene_rendering.html) 为“面板、事件与场景”提供了基础；[Scene graph hierarchy](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Scene_Graph_Hierarchy/01_introduction.html) 讲场景层级。这一章是把这些概念落进一个会真的导入资产、保存工程、加载规则的编辑器：工程是目录（01），AssetRegistry 浏览器只读（02），资源走单线程导入队列（02），会话脏标记与退出保存（03），玩法数据/规则（04），从 UI 到落盘（05），观察与测试入口（06）。这说明为什么“加一个面板”不只是画 ImGui——你还得接资源生命周期、帧边界与持久化。

推荐按 01→06 的顺序；若要做编辑器扩展，先读 02/03 的队列与保存约定，再读 06 的探针。先修：路径与资产根、帧循环、JSON/序列化、UI 输入门控。当前工程是普通目录，不是数据库；编辑操作通常先改内存/请求，保存时写文本，撤销、自动保存、迁移与完整 schema 校验尚未建立。资源导入只有单线程推进/有限的异步，不能当线程安全平台。数据驱动的活动/任务规则是固定 schema，不是通用脚本。未来可做导入任务流水线、命令历史读写、完整自动截图/加载回归或 schema 检查。以上都是计划；COMPARE 框属于其它工程做法。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“工程 = 一个目录”到“观察与测试入口”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="editor-scripting-工程-一个目录.html"><b><span class="num">01</span>工程 = 一个目录</b><small>SimpleEngine 没有私有的工程数据库。一个工程就是一个目录：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="editor-scripting-资源进入引擎只读浏览器-单线程导入队列.html"><b><span class="num">02</span>资源进入引擎：只读浏览器 + 单线程导入队列</b><small>AssetRegistry / AssetBrowser：扫描资产根，按扩展名分类（gltf/glb 为 model，ktx/ktx2/png/jpg/... 为 texture，hdr/exr …</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="editor-scripting-会话保存一次退出只问一次.html"><b><span class="num">03</span>会话保存：一次退出只问一次</b><small>编辑期不落盘。 加载模型、生成角色/道具、换贴图、调材质、挪太阳都只改内存，画面立刻变；脏标记只有一面旗 Engine::sessionDirty，由 MarkSessionDirty() 置位。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="editor-scripting-数据驱动玩法引擎只给机制.html"><b><span class="num">04</span>数据驱动玩法：引擎只给机制</b><small>Assets/game/ 下的目录结构就是玩法扩展点：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="editor-scripting-从-ui-到落盘一次完整修改.html"><b><span class="num">05</span>从 UI 到落盘：一次完整修改</b><small>以“给一个材质换 base colour、生成一个角色并退出保存”为例：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="editor-scripting-观察与测试入口.html"><b><span class="num">06</span>观察与测试入口</b><small>SE_SCRIPT_TEST=1：不创建窗口，加载 Assets/game 并跑一遍定义自检后退出； SE_SPAWN_MODELS=0,2：自动生成角色，配合 SE_MOVE_TEST 验证区域…</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。工程目录 → 资产浏览器/导入队列 → 会话保存 → 数据驱动玩法 → 从 UI 到落盘 → 观察与测试入口。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
