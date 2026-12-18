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

这一篇把“引擎内部”接到“做内容的人”这一侧：工程如何被找到、资源如何进入场景、修改何时落盘、以及为什么游戏逻辑可以是 JSON 而不是散落在 C++ 里的 `if (state == ...)`。

## 工程 = 一个目录

SimpleEngine 没有私有的工程数据库。一个工程就是一个目录：

```text
<ProjectName>/
  project.json          # 唯一的元数据文件，可省略（便携模式）
  Assets/               # 资产根：场景、模型、贴图、Assets/game 数据
  saves/                # 运行时产物：材质覆盖、贴图替换、场景内容……
```

`src/editor/project.h` 提供 `create_project` / `load_project` / `save_project` / `set_asset_root` / `clear_asset_root`。设计上有几个明确取舍：

- **选择目录，而不是专有文件**：工程可被 zip、git 或手工打开；
- **`project.json` 是可选的**：只有 `Assets/` 的目录也能被 `load_project` 识别为 `portable`；
- **切换资产根下一启动生效**：渲染器、物理世界、脚本运行时都在启动时解析路径，运行中热切换整套路径是另一类风险；
- **`set_asset_root` 写 JSON**：以 `"assetRoot"` 键写入配置（不是旧的 `key=value`）。历史上有一个 `asset_root=...` 只写不读的格式错误，导致“重启生效”从未生效。

当前工程入口：

- 启动页的 New Project / Open Project / 最近工程列表（最多 5 条）；
- File > Project菜单里同一组动作，另有 `Save Progress` / `Save Overrides As...`；
- `create_project` 的模板只有 `Empty` 与 `Sample`。Sample 不是复制一份 Sponza，而是额外写入引擎启动所需的五张玩法数据表：`params / modes / states / input / rules`。

### 资产根如何解析

`se::editor::resolve_asset_root(&rule)` 的顺序（注意不是“环境变量优先”）：

1. **配置文件** `%APPDATA%/SimpleEngine/editor.json` 的 `assetRoot`（如果目录存在）；
2. 环境变量 **`SE_ASSET_ROOT`**；
3. exe 同级的 `Assets/`；
4. 从 exe 目录向上最多 4 层寻找 `Assets/`（从构建目录运行时常用）；
5. 当前工作目录下的 `Assets/`；
6. 都找不到则返回空，日志会显示 `[Assets] root=... rule=...`。

源码树采用一种“便携检出”形态：资产根是仓库里的 `Assets/`，模块内部又用 `Assets/scenes/...` 或 `../Assets/...` 的相对路径；这也解释了为什么 `main.cpp` 在启动时要自动寻找同时包含 `shaders/` 与 `Assets/` 的目录并 `chdir`。

## 资源进入引擎：只读浏览器 + 单线程导入队列

资产系统分成两个角色：

- **AssetRegistry / AssetBrowser**：扫描资产根，按扩展名分类（gltf/glb 为 model，ktx/ktx2/png/jpg/... 为 texture，hdr/exr 为 environment），展示文件树与文件大小。浏览器**只读**；双击或选择只上报一个请求，不直接在 ImGui 回调里加载（解析 glTF 可能耗时数秒，会阻塞帧）。
- **AssetImportService**：所有“从文件加载…”按钮背后的统一队列。`request(slot, path)` 只登记；`Engine::Update()` 每帧 `pump()` **一条**请求，在帧边界调用对应的 handler。每条请求有状态（Idle / Pending / Running / Ready / Failed）、错误字符串与 revision，面板据此画“加载中/失败原因/已完成”徽标。

```cpp title="src/editor/asset_import.h：请求生命周期"
enum class ImportState { Idle, Pending, Running, Ready, Failed };
// request() 只排队；handler 在帧边界、引擎/UI 线程运行
// 一帧最多一条，避免点击一个大 glTF 时整帧卡死的观感
```

这样设计的收益：

- 不会在 `ImGui::Render` 或面板绘制过程中创建 GPU 资源、更新 TLAS；
- 连续恢复多条启动请求时，帧仍然可响应；
- 导入失败有可读错误，而不是静默无反应；
- 与场景切换共享“帧边界/安全点”的规则。

> [!NOTE] 为什么不用同步加载
> 一个 Bistro 规模的 glTF 包含上万个网格/几十张 KTX2，同步解析会阻塞帧数秒，期间窗口像死机、加载浮层也画不出来。导入服务把“请求”和“执行”分开，加载浮层可以在其执行期间持续绘制进度。渲染器内部还采用了“每帧最多预分配若干实体”的时间预算策略，避免加载一整帧的 GPU 资源造成长卡顿。

## 会话保存：一次退出只问一次

这是编辑器部分最值得学的机制。规则是：

> **编辑期不落盘。** 加载模型、生成角色/道具、换贴图、调材质、挪太阳都只改内存，画面立刻变；脏标记只有一面旗 `Engine::sessionDirty`，由 `MarkSessionDirty()` 置位。

旧实现有四处“各自的默认保存”：贴图替换立即写、预设立即写、环境 700ms 防抖写、导入成功后写书签表。结果是：

- 用户点 Save 与不 Save 没有区别；
- 写一半失败时磁盘状态不可预测；
- 退出询问看起来像在骗人。

现在：

- **SaveSession()** 一次写完本次会话碰过的全部六份数据：材质覆盖、贴图替换、材质预设、场景环境、导入书签表、按场景的**场景内容**（生成的角色与道具）。写一半被视为最糟结果，因此宁可失败并保留脏标记；
- 生成/删除角色和道具也会 `MarkSessionDirty`（之前 Ctrl+S 只管材质，用户抱怨“只对 material 有效”）；
- 只在两个地方询问：窗口关闭按钮（先 `CancelCloseRequest` 撤回，再走统一关卡）与“Back/切换场景/关闭工程/退出”；询问按钮是 Save / Save As… / Don't Save / Cancel；
- **Don't Save = 什么都不写**，不是“回退到默认值”。下次启动读到的自然就是最后一次保存的状态；
- **Discard** 把六份存档从磁盘读回并复位材质覆盖，让进程重新与文件一致；贴图替换没法原地撤销（原路径在 glTF 处理后已不在内存中），会保留到场景/进程重建；
- 标题和 `Material *` 标签显示未保存状态，窗口标题末尾的 `*` 让任何面板在前时也可见；
- 工程 A 的 Save As 路径不会带到工程 B；切换/新建/关闭工程时会清除对应配置。

`SaveSession` 默认写 `<project>/saves/`；便携检出时仍写 `./saves`。场景内容（角色/道具）落在 `saves/scene_content.json`，进入场景且加载结束后由 `UpdateSceneContent` 重建。读回存档不标脏（`restoring_content_`），否则每次启动都会立刻弹出“有未保存修改”。

> [!DANGER] 退出时不要绕过这条事务
> 新增任何“会改变用户工作”的功能（生成物体、替身材质、改环境、导入模型）时，必须调用 `MarkSessionDirty()` 并把数据纳入 `SaveSession` 的写入清单。否则用户会失去工作，而且下次启动“恢复得不对”会被误诊为加载器 bug。自动保存/析构兜底写盘都不是正确替代：它会让“不保存”这个选择失去意义。

### 面板与编辑器层

编辑器界面大致分为：

- **Scene Hierarchy / Inspector**：层级、组件属性、变换；Inspector 里编辑的变换与 Gizmo 同步；
- **Asset Browser**：只读文件树；
- **Material / Environment / Renderer**：材质覆盖、贴图槽热替换、天空/环境与渲染特性；
- **Character / Game Studio（F10）**：角色生成、模型导入、状态/区域/对话/任务/规则编辑；
- **Particles / Console / Performance Stats**：粒子发射器、日志、GPU 计时。

这些面板的输入与停靠规则在第 12 篇；它们的共同约束是：**面板只读世界状态或提交请求，不直接销毁实体/重建 GPU 资源**。编辑器的 F10 与标题按钮绑定同一个 `studio_open_` 布尔值（`attachOpenFlag`），避免菜单、快捷键和关闭按钮各说各话。

> [!NOTE] 项目对话框为什么画在最后
> 新建/打开工程、保存询问这些对话框由 `ImGuiSystem` 的 `post_ui_callback` 在所有面板、加载浮层、资产选择器之后调用。这样它们永远压在最上层，不会出现“对话框被加载浮层盖住，用户点不到”的情况。模态保存询问还会让 Engine 的输入路径提前返回（见第 12 篇）。

## 数据驱动玩法：引擎只给机制

`Assets/game/` 下的目录结构就是玩法扩展点：

```text
Assets/game/
  params.json          世界/玩法参数（save:true 的进存档）
  modes.json           运动模式（gravity / buoyancy / drag / max_speed）
  states.json          动画状态（条件 + clips + priority）
  input.json           动作名 → 按键
  rules.json           事件 → 动作
  quests.json          任务（目标 = 事件 + 匹配）
  dialogue_*.json      对话（台词 + on_end）
  loot.json            掉落表
  entities/*.json      区域（盒/球/旋转；进出/tick 钩子）
  plugins/*.dll        原生扩展（加载后注册新动词）
  saves/slot0..2.json  存档位
```

运行时（`src/script/script_runtime.*`，当前由 CharacterSystem 持有）由几个部分组成：

- **Loader**：扫描 `Assets/game/**/*.json`，把任意 `kind` 的定义装进命名表；
- **VM / NativeRegistry**：一个很小的值/表达式解释器 + “动词”注册表（`set_param`、`set_mode`、`start_dialogue`、`advance_dialogue` 等）。数据里的“逻辑”是动作列表与条件树，**不是**嵌入的 Lua/JS；
- **Runtime**：订阅/派发事件，维护当前参数、区域触发、任务目标、对话推进、输入映射、存档；CharacterSystem 把引擎事件（进入区域、速度变化、动画状态、交互键）变成运行时事件；
- **Save**：存 `params` 与 `quests` 标志（任务目标进度）；`LoadFrom` 缺文件时从头开始，坏 JSON 时报错并保留旧值；
- **Plugins**：扫描 `Assets/game/plugins/*.dll`，`LoadLibrary` 后找导出符号 `SeScriptRegister`，把插件提供的动词注册到同一个 `NativeRegistry`。引擎本身不包含任何玩法名词，新的能力通过“动词 + 分支”加入。

### 三个小例子

```json title="Entities 里的一个水域区域"
{ "kind": "trigger", "name": "pond", "tags": ["water"],
  "shape": { "center": [0,0,0], "half": [40,10,40] },
  "on_enter": [["set_param","in_water",true], ["set_mode","swim"]],
  "on_exit":  [["set_param","in_water",false], ["set_mode","walk"]] }
```

```json title="input.json + rules.json：按 E 触发交互"
// input.json
{ "actions": { "interact": ["E"] } }
// rules.json
"Action:interact": [["start_dialogue","elder_intro"]]
```

```json title="quests.json：走进区域完成目标"
{ "kind": "quest", "name": "find_the_pond", "title": "Find the pond",
  "objectives": [{ "id": "reach", "text": "Reach the pond",
                   "on": "EnteredZone", "match": "pond" }] }
```

任务目标要匹配事件类型与名称；全部完成时写入 `quest/<name>/__done`。对话按顺序推进，`on_end` 是动作列表，可以继续触发任务、给物品或设参数。

### 设计原则（值得沿用的五条）

1. **引擎里不出现玩法名词**：没有 `water`、`punch`、`swim` 的 C++ 分支；
2. **数据用相对量**：最低点、增量、包围盒，资产换了逻辑仍然成立；
3. **输入都要能退化**：缺 clip 走退化链、缺文件用默认值、JSON 坏了保留旧值而不是清空；
4. **动词表固定、可扩展**：新增能力注册一个动词，不发明新语法；
5. **关键状态可观测**：`[Script]` / `[Quest]` / `[Save]` / `[Input]` / `[Mode]` / `[Clips]` 前缀日志。

> [!WARNING] 数据驱动不是“没有引擎规则”
> 状态/动画的兜底、任务完成条件、存档格式、输入优先级仍然是引擎代码的契约。扩展时应在这些契约内加数据，而不是把一套新的隐藏语义塞进某个自定义字段。比如角色动画的 walk↔run 混合与播放速率仍由 CharacterSystem 计算，`states.json` 只负责决定选哪条剪辑。

## 从 UI 到落盘：一次完整修改

以“给一个材质换 base colour、生成一个角色并退出保存”为例：

1. Material 面板写 `Material::overrides`，显示值立刻更新；渲染器在安全点读 `EffectiveValue` 并刷新 GPU 数据；
2. Character 面板写 `CharacterRequests`；本帧的 `CharacterSystem::update()` 已经运行过，因此下一帧开场才真正 spawn；
3. 两步都调用 `MarkSessionDirty()`，窗口标题出现 `*`；
4. 关闭窗口 → Platform 请求被取消并转成 `RequestExit` → 会话有脏数据 → 显示 Save / Save As / Don't Save / Cancel；
5. 选 Save → `SaveSession` 一次写六份 JSON；成功后清脏；如果任何一份失败，保持脏并报告；
6. 菜单的 `File > Save Progress` 是同一个 `SaveSession` 的入口，不是另一套保存逻辑。

如果你要新增一种可编辑数据：

- 在相应面板里只修改内存对象；
- 标记 `MarkSessionDirty()`；
- 在 `SaveSession` 的写入清单与启动恢复路径里有对称的一对读/写；
- 恢复过程不要标脏；
- 用 `SE_NO_SAVE=1` 和临时目录工程各验证一次。

## 观察与测试入口

- `SE_SCRIPT_TEST=1`：不创建窗口，加载 `Assets/game` 并跑一遍定义自检后退出；
- `SE_SPAWN_MODELS=0,2`：自动生成角色，配合 `SE_MOVE_TEST` 验证区域/状态；
- `SE_SAVE_SLOT=1` / `SE_SAVE_PATH`：固定存档位或路径，便于回归；
- `SE_NO_SAVE=1`：关闭存档，测试纯净启动；
- `SE_POSTURE=crouch`：写 `stance` 参数，触发状态条件；
- `SE_IMPORT_OBJECT=<file>` / `SE_TERRAIN_IMPORT=<file>`：无头触发导入路径；
- `SE_SESSION_DIRTY`：构造未保存会话，验证保存询问；
- Game Studio（F10）的 `Test run` / `Duplicate` / `Revert` 用于单条定义的快速验证。

下一篇看物理、音频与地形：它们更“系统”，但同样通过“帧边界 + 数据契约”与编辑器协作。

