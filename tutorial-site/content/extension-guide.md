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

## 章导读：把“看懂”变成“安全地改得动”

官方 [Architectural patterns](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Engine_Architecture/02_architectural_patterns.html)、[Event systems](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Engine_Architecture/06_event_systems.html) 与 [ImGui setup](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/GUI/02_imgui_setup.html) 的很多原则，在本章被转成实际“菜谱”。这会反复遇到一个框架：**先问唯一消费者、生效时机、两条路径和验收证据**（01）；然后依次是场景数据（02）、渲染开关（03）、材质参数（04）、编辑器面板（05）、全屏 pass（06）、Ray Query 动态几何（07）。08 的架构红线把“何时不能改”集中起来；09/10 讲提交前的双路径检查与最低验收命令；11 是操作习惯总结。先修是帧边界、描述符/UBO、GPU 资源生命周期和编辑器的输入顺序。

这个章不是“复制一段就完事”的模板库：每个扩展都要同时改数据结构、CPU 更新、GPU 上传、UI/存档、两条渲染路径，并留下可重复的证据。本引擎没有通用插件/热重载或参数 schema 生成器；很多改动仍需要手改多处，而且检查表不是 CI 强制。没有接入、只编译的代码（RenderGraph、旧 pass）不能当作可复用的答案。未来可做 schema 驱动的字段/UI 生成、PR 自动检查、RenderGraph 或统一注册表；这些是方向，不在当前实现。请把每个 COMPARE 框当成“另一种项目的设计”，先用本引擎的四问判断。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“动手前先做的四件事”到“最后的建议”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="extension-guide-动手前先做的四件事.html"><b><span class="num">01</span>动手前先做的四件事</b><small>每次改引擎前，先用四个问题固定范围：唯一消费者、生效时间、路径覆盖和验收证据；本页把四项检查落成开工单和常见误判。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="extension-guide-菜谱-1新增一个场景.html"><b><span class="num">02</span>菜谱 1：新增一个场景</b><small>场景是数据，不是 SwitchToScene 里的一段分支。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="extension-guide-菜谱-2新增一个渲染开关参数.html"><b><span class="num">03</span>菜谱 2：新增一个渲染开关/参数</b><small>在 src/render/render_features.h 增加字段并给出合理默认值；在注释里说明语义、单位和与另一条路径的对应关系； 在 Renderer::ApplyRenderFeatur…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="extension-guide-菜谱-3新增一个可覆写材质参数.html"><b><span class="num">04</span>菜谱 3：新增一个可覆写材质参数</b><small>材质的参数表在 src/scene/pbr_overrides.h，渲染结构与 shader 布局是严格 ABI。完整步骤：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="extension-guide-菜谱-4新增一个编辑器面板.html"><b><span class="num">05</span>菜谱 4：新增一个编辑器面板</b><small>在 EditorAreaSystem 注册 AreaDesc：选择六区之一（Center/Left/LeftBottom/Right/Bottom/BottomRight），设置 id、标题、顺序…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="extension-guide-菜谱-5新增一个全屏后处理-pass.html"><b><span class="num">06</span>菜谱 5：新增一个全屏后处理 Pass</b><small>以 PostProcessManager 的结构为例：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="extension-guide-菜谱-6新增一个-ray-query-可见的动态几何效果.html"><b><span class="num">07</span>菜谱 6：新增一个 Ray Query 可见的动态几何/效果</b><small>动态几何进入 Ray Query 需要“两条链 + 一个请求”：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="extension-guide-架构红线.html"><b><span class="num">08</span>架构红线</b><small>六条架构红线决定哪些事只能在帧边界做、哪些 GPU 资源只能在安全点动；本页说明每条红线的现场表现与提交前自问。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="extension-guide-ray-query-一致性检查表提交流程.html"><b><span class="num">09</span>Ray Query 一致性检查表（提交流程）</b><small>Ray Query 一致性检查表不是形式清单，而是提交前的双路径回归流程；这页说明每个勾选项要做什么、留下什么证据。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="extension-guide-构建与运行的最低验收命令.html"><b><span class="num">10</span>构建与运行的最低验收命令</b><small>用最少的命令验证构建、脚本自检与同一场景下的 Raster/Ray Query 自动截图；本页解释每组环境变量证明了什么、怎么清理。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="extension-guide-最后的建议.html"><b><span class="num">11</span>最后的建议</b><small>把扩展工作的经验固化为可复用习惯：解释为什么、记录数据与生效时机、先做最小验证、保持文档与代码一致。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。先做四问，再按“场景→开关→材质参数→面板→全屏 Pass→Ray Query 动态几何”的六个菜谱扩展，最后读架构红线和验收流程。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
