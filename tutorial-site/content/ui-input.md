---
title: UI 与输入：从窗口事件到 Gizmo
slug: ui-input
order: 12
part: 系统
summary: ImGui 不是外挂的调试工具，而是引擎的正式 UI。这一篇讲清自定义后端、事件如何先到 ImGui 再到相机/角色、视口为什么是例外、指针捕获与文本焦点的竞争，以及 Ctrl+左键拾取和 ImGuizmo 的完整路径。
level: 深入
tags: [ImGui, 输入, 拾取, ImGuizmo, 编辑器]
sources:
  - src/core/platform.cpp:114-139, 262-276, 431-487, 542-636, 653-664
  - src/core/engine.cpp:974-1394, 2016-2534, 2585-2855, 3788-4678, 6635-6815
  - src/ui/imgui_system.h:46-671
  - src/ui/imgui_system.cpp:172-398, 1721-2670, 2687-2845, 2867-3147, 3512-3668
  - src/ui/editor_area_system.h:1-298
  - src/render/renderer.h:725-740, 2695-2745, 3806-3816
  - src/render/renderer_resources.cpp:7282-7424
  - shaders/ui/imgui.slang:1-66
  - shaders/raytracing/pick_ray.slang:1-52
---

在游戏引擎里，“点一下按钮”背后其实是一场多方对鼠标的争夺：ImGui 想捕获它，自由相机想拖拽它，角色系统想用鼠标转视角，Gizmo 想沿某个轴拖动选中物体，粒子系统还想把指针当成排斥力场。SimpleEngine 的输入系统没有使用 ImGui 自带的 GLFW/Vulkan 后端，而是自己写接线，因此这些竞争关系必须显式地写清楚。

## 原始输入：GLFW 回调 → Engine

桌面端输入通过 `Platform`（`src/core/platform.cpp`）的 GLFW 回调进入：

```text
glfwSetCursorPosCallback       → MousePositionCallback → mouseCallback(x, y, buttons)
glfwSetMouseButtonCallback     → MouseButtonCallback   → mouseCallback(x, y, buttons)
glfwSetKeyCallback             → KeyCallback           → keyboardCallback(key, pressed)
glfwSetCharCallback            → CharCallback          → charCallback(codepoint)
glfwSetScrollCallback          → ScrollCallback        → scrollCallback(xOffset, yOffset)
glfwSetFramebufferSizeCallback → WindowResizeCallback  → resizeCallback(w, h)
```

`Engine::Initialize()` 只注册**一次**这些回调：

```cpp title="src/core/engine.cpp：输入接线（节选）"
platform->SetMouseCallback([this](float x, float y, uint32_t buttons) {
    handleMouseInput(x, y, buttons);
});
platform->SetKeyboardCallback([this](uint32_t key, bool pressed) {
    handleKeyInput(key, pressed);
});
platform->SetCharCallback([this](uint32_t c) {
    if (imguiSystem) imguiSystem->HandleChar(c);
});
platform->SetScrollCallback([this](double xo, double yo) {
    handleScrollInput(xo, yo);
});
```

一个真实历史 bug 是：一次重构把鼠标/键盘回调挪进了 `InitializeAndroid()`，而桌面路径从不调用它，结果面板完全收不到点击。现在这组注册只有一个来源。

> [!NOTE] 为什么要自己维护 Ctrl 状态
> ImGui 的 `io.KeyCtrl` 只反映上一帧的键盘状态。鼠标事件回调发生时，它可能还没更新，所以 Engine 自己记录 `ctrlHeldDown`，供 Ctrl+左键选择使用。这是事件时间与帧时间不同的典型例子。

## 自定义 ImGui 后端

引擎**没有**使用 `imgui_impl_glfw.cpp` 或 `imgui_impl_vulkan.cpp`：

- 输入：Platform 的回调调用 `ImGuiSystem::HandleMouse` / `HandleKeyboard` / `HandleChar` / `HandleScroll`，这些函数内部再调用新版 ImGui 事件 API：`io.AddMousePosEvent`、`io.AddMouseButtonEvent`、`io.AddKeyEvent`、`io.AddInputCharacter`、`io.AddMouseWheelEvent`；
- 帧生命周期：手动 `ImGui::NewFrame()` 与 `ImGui::Render()`；
- 渲染：自己写 `shaders/ui/imgui.slang` 管线，把 ImGui 的 `ImDrawData` 复制到每帧的顶点/索引缓冲，再逐 command list 绑定字体图集、设 scissor、`drawIndexed`。

```slang title="shaders/ui/imgui.slang（第 43–66 行）"
// Vertex shader entry point
[[shader("vertex")]]
VSOutput VSMain(VSInput input)
{
    VSOutput output;

    // Transform position
    output.Position = float4(input.Position * pushConstants.Scale + pushConstants.Translate, 0.0, 1.0);

    // Pass UV and color to fragment shader
    output.UV = input.UV;
    output.Color = input.Color;

    return output;
}

// Fragment shader entry point
[[shader("fragment")]]
float4 PSMain(VSOutput input) : SV_TARGET
{
    // Sample font texture and multiply by color
    float4 color = input.Color * fontTexture.Sample(input.UV);
    return color;
}
```


### 两个映射坑

1. **GLFW key code 不能直接转成 `ImGuiKey`**。GLFW 字母键值就是 ASCII（`GLFW_KEY_A == 65`），而 ImGui 的具名键从 `ImGuiKey_NamedKey_BEGIN` 附近开始（数百），直接 cast 会触发 ImGui 的断言。代码里有显式的 `GlfwKeyToImGuiKey()` 做范围映射。
2. **事件必须每帧都被转发**。键盘处理曾经在“相机守卫”处提前返回，导致 ImGui 收不到 Backspace 等按键，输入框删不了字。现在的顺序是：除 Tab 的特殊情况外，**先 `HandleKeyboard`，再判断其他门控**。

### ImGui 帧跨 Update 与 Render

- `Engine::Update()` 里调用 `imguiSystem->NewFrame()`，随后绘制顶层菜单、Demo 选择页、Editor/Scene Hierarchy/Inspector/材质/环境等面板；
- 面板代码记录 ImGui draw list，并**在此时发出修改请求或直接改 `RenderFeatures`**；
- `Engine::Render()` → `Renderer::Render()` 的最后，`ImGuiSystem::Render(cmd, frame)` 调用 `ImGui::Render()`，把 draw list 变成真正的 Vulkan 命令。

这让“UI 修改何时生效”取决于消费者在 Update 中的位置：

| 修改 | 消费者 | 生效时间 |
|---|---|---|
| 勾选 Bloom / SSAO 等 `RenderFeatures` | `Renderer::ApplyRenderFeatures()`（Render 开始） | 同一帧的 Render |
| 材质滑杆（写 `Material::overrides`） | 下一帧的 UBO 打包 / AS 重建 | 通常同帧 Render，但 Ray Query 材质表要等上传 |
| 角色 spawn/despawn | `CharacterSystem::update()`（面板绘制之前） | 下一帧 |
| 场景切换、界面标题等 | `Engine::Update()` 开头的请求分发 | 下一帧或稍后的安全点 |

> [!WHY] 为什么要自定义后端
> 节省一个依赖不是主要原因。核心是输入路由、字体图集、场景视图的 `ImGui::Image` 以及按帧重建的 VB/IB，都需要与引擎自己的帧同步和 descriptor 管理对齐。自己写之后，可以在 `ImDrawCmd::UserCallback` 里安全地绑定视口的场景 descriptor set，不必让后端猜哪个 tex id 对应哪个 Vulkan 句柄。代价是所有这些逻辑都必须自己维护：事件、字体上传、动态缓冲大小变化、每帧的 draw command 打包。

### 字体与高 DPI

`createFontTexture()` 在 Windows 上尝试 `C:/Windows/Fonts/segoeui.ttf`（再退 tahoma/arial），以 `16px × contentScale` 烘焙，并传递 `GetGlyphRangesChineseSimplifiedCommon()`，让中文面板有可显示的字形。找不到字体时退回 ImGui 默认点阵字体——此时中文很可能显示为方块或缺失，需要安装系统字体或换字体路径。

字体图集上传为单独的 `R8G8B8A8_UNORM` 图像，配采样器和单个 descriptor set，最终由 ImGui shader 采样。面板缩放通过 `content_scale` 调整字体与间距，避免高 DPI 下文字发虚。

## 输入路由：一串有顺序的门

### 鼠标：先问 ImGui，但视口是例外

`handleMouseInput()` 的核心判断：

```cpp title="src/core/engine.cpp"
bool imguiWantsMouse = imguiSystem &&
    (imguiSystem->WantCaptureMouse() || imguiSystem->IsDraggingWindowOrTab()) &&
    !imguiSystem->IsViewportHovered();

if (!imguiWantsMouse) {
    // 相机、选择、Gizmo 等世界输入
}
```

这段逻辑里有三个关键设计：

1. **视口本身就是 ImGui 窗口**。如果只看 `io.WantCaptureMouse`，指针在 3D 视口上时它恒为 true，相机就永远拖不动。因此需要 `IsViewportHovered()` 作为例外。
2. **拖动面板标题/标签时 `WantCaptureMouse()` 可能反而是 false**。ImGui 通过 drag source 持有鼠标，不一定存在 hovered window；若只判断 capture，拖动面板时相机仍会旋转。因此显式加上 `IsDraggingWindowOrTab()`，并在 `IsViewportHovered()` 中排除 `MovingWindow / DragDropActive`。
3. **弹窗、模态、输入框在视口上方时视口不算 hovered**。`IsViewportHovered()` 会检查 `WantTextInput`、任意 popup 打开、窗口拖动/停靠拖放。这样浮在视口上的弹出菜单不会被当成画布。

> [!DANGER] 一个已经踩过的坑
> 视口曾经是 `PassthruCentralNode` 的中心节点，ImGui 自动把鼠标透传给相机；改成真正的停靠窗口后这段自动行为没了，相机拖拽与 Ctrl 拾取全被 ImGui 吞掉。现在用“WantCapture 且非视口”的显式条件替代。以后调整停靠布局时不要删除这个例外。

### 指针捕获：角色视角的“整块 UI 关闭”

当角色接管相机且指针没有被 Tab 释放时，引擎直接调用 `imguiSystem->SetMouseSuppressed(true)`。这个标志在 `NewFrame()` 之前生效：

- `NewFrame()` 设置 `ImGuiConfigFlags_NoMouse`，并把 `io.MousePos` 置为 `-FLT_MAX`；
- `HandleMouse` 在源头上直接丢弃位置/按键事件；
- `HandleChar` 丢弃字符事件；
- `WantTextInput()` 与 `WantCaptureMouse()` 相关的门控也会把“键盘属于角色”置于优先；
- 若捕获开始时有一个正在编辑的输入框，会调用 `ReleaseTextInput()`，把“释放激活输入”标记推迟到下一次 `NewFrame()` 之后执行。

最后这一点有严格的时序要求：`ImGui::NewFrame()` 会把 `ActiveId` 快照为 `ActiveIdPreviousFrame`，而滑杆/输入框依赖这两个值判断 `IsItemDeactivated()`。如果在 `NewFrame` 之前就清零，控件永远收不到“失活”事件，会卡在文本输入模式。注释里记录了这个 bug。

Tab 键的处理也特别：

```cpp title="src/core/engine.cpp：Tab 在 ImGui 看到之前被消费"
if (key == GLFW_KEY_TAB && pressed && ... && m_characterSystem->owns_camera()) {
    uiPointerReleased = !uiPointerReleased;
    m_characterSystem->set_pointer_captured(!uiPointerReleased);
    if (!uiPointerReleased && imguiSystem) imguiSystem->ReleaseTextInput();
    return; // ImGui 与下面的门都看不到 Tab
}
```

为什么 Tab 要特殊？ImGui 即使在未启用键盘导航时，也会把 Tab 当作“聚焦下一个可输入控件”。如果转发 Tab，数值输入框会在当前框失焦后被下一个框抢走；而 `WantTextInput()` 旧门控又会吞掉 Tab，导致“按 Tab 没释放指针、WASD 被打进输入框”。所以 Tab 在角色驾驶视角时只属于引擎，不进入 ImGui。

### 键盘：只有文本焦点能挡住世界

`handleKeyInput()` 的顺序：

1. 模态保存询问存在时，只把事件转给 ImGui，然后返回；
2. 除 Tab 的特殊情况外，**先** `imguiSystem->HandleKeyboard(key, pressed)`；
3. 若 `imguiSystem->WantTextInput()` 为真（有聚焦的文本输入），清空相机的移动状态并返回；
4. 否则处理 W/S/A/D/Q/E（移动自由相机）、F12（请求截图）、Ctrl 状态；
5. 最后才转发给 `CharacterSystem::handle_key()`。

这里为什么要用 `WantTextInput()` 而不是 `WantCaptureKeyboard()`？后者在鼠标悬停某个 ImGui 窗口时也可能为真，那会导致“点一下面板，WASD 就失灵”。真正需要归还键盘的是“有输入框正在接收文本”这一件事。

> [!NOTE] 角色与相机共享键位
> 角色被驱动时，方向键走进角色，WASD 让视点绕角色移动；自由相机下 WASD 移动相机。引擎把原始键事件同时转发给 CharacterSystem，是为了保持单一输入源而不是第二次轮询 GLFW。角色系统内部再用 `set_pointer_captured` 门控：指针释放给 UI 时，角色仍由相机 rig 跟随但不再接受观察/WASD/跳跃输入。这套语义比“UI 是否捕获”更准确。

### 滚轮：永远先给 UI，再决定是否缩放

`handleScrollInput()` 第一行是：

```cpp
ImGui::GetIO().AddMouseWheelEvent(static_cast<float>(xOffset), static_cast<float>(yOffset));
```

因为自定义后端没有安装 ImGui 的 GLFW 回调，不显式转发，所有面板都无法滚动。转发之后：

- 模态询问存在时停止（相机不能缩放）；
- 若 `(WantCaptureMouse() || IsDraggingWindowOrTab()) && !IsViewportHovered()`，滚轮归 UI，直接返回；
- 否则在视口上：角色拥有视角时由 view rig 缩放（第三人称推拉摇臂，第一人称调 FOV），自由相机时由轨道相机缩放。

这一段还带一个开关 `SE_UI_INPUT_DEBUG=1`，每次滚轮打印 ImGui 认为光标所在的窗口与 `wantCaptureMouse / viewportHovered`，专门用来诊断“只有 Console 能滚”这类命中测试问题。

### 模态保存询问：转发给 UI，但世界冻结

未保存内容的退出询问是一个自绘的 ImGui 模态，但它不仅要拦截 ImGui，还要拦截 Engine 自己的输入路径。`handleMouseInput` 开头就检查 `unsavedPromptVisible`：先把鼠标事件转给 ImGui（让对话框按钮能用），然后直接返回，相机、脚本、拾取都看不到这次输入。键盘与滚轮同样处理。

历史症状是：保存询问显示期间点击“窗口外”，相机仍在动，甚至脚本的 `Action:attack` 仍在触发。原因就是对话框虽然画了模态遮罩，Engine 的原生回调路径并未检查它。

## 拾取：Ctrl + 左键，优先问 GPU

### 选择事件

当前的选择规则（`handleMouseInput`）：

- **Ctrl + 左键** 是选择手势；普通左键拖拽归相机；
- 若鼠标位于 Gizmo 手柄上（`gizmoHoveredThisFrame` 或 `ImGuizmo::IsUsing()`），不触发选择；
- 对已经选中的物体再次 Ctrl 点击，会把它从选择集合移除；否则选中它（当前 Gizmo 只驱动**一个**主实体）；
- 在空白处 Ctrl 拖拽启动橡皮筋框选（`SelectEntitiesInRect`），松开左键结束；
- 选中后，渲染器高亮描边，并在 Inspector 显示属性和 Gizmo。

### GPU 射线拾取

首选路径分两步：

1. 用相机 `projection * view` 的逆矩阵，把鼠标的屏幕坐标反投影成近、远点，得到世界空间射线；
2. 调用 `Renderer::PickRayGPU(origin, dir, customIndex)`：一个 1×1×1 的 compute dispatch，对 **TLAS** 做 inline ray query，结果写入 host-visible buffer，返回 `instanceCustomIndex`。

GPU 拾取的价值在于：它返回的是 **TLAS 实例序号**，因此可以区分“同一个实体的不同实例”。Sponza/Bistro 会把许多同材质的副本打包成一个实体，如果只做实体级检测，选中一块布就会把整组都选上，Gizmo 一拖整组一起动。

`PickRayGPU()` 的实现细节也值得知道：

- 它使用一个 1 线程的 `pick_ray.slang` compute shader 与专用 descriptor set，需要 TLAS 有效；
- 为了等结果，它创建临时 command pool / command buffer，提交后 `waitIdle` 并检查 host 映射缓冲。这是**点击时的一次性停顿**，不应在每帧按鼠标位置调用；
- 日志写到 `out/dev/pick.log`，因为在 GUI 进程中 stdout 可能丢失/交错；
- 若 TLAS 不可用或初始化失败，返回 false，进入 CPU 回退。

```slang title="shaders/raytracing/pick_ray.slang（第 30–52 行：1 线程 compute）"
[shader("compute")]
[numthreads(1, 1, 1)]
void main(uint3 dispatchThreadId : SV_DispatchThreadID)
{
    RayDesc ray;
    ray.Origin    = pickPush.origin;
    ray.TMin      = 0.001f;
    ray.Direction = pickPush.dir;
    ray.TMax      = 1.0e30f;

    RayQuery<RAY_FLAG_NONE> q;
    q.TraceRayInline(pickTlas, RAY_FLAG_NONE, 0xFF, ray);
    while (q.Proceed()) {}

    uint4 outValue = uint4(0u, 0u, 0u, 0u);
    if (q.CommittedStatus() == COMMITTED_TRIANGLE_HIT)
    {
        outValue.x = q.CommittedInstanceID();      // TLAS custom index
        outValue.y = q.CommittedPrimitiveIndex();  // triangle index
        outValue.z = 1u;                           // hit flag
    }
    pickResult[0] = outValue;
}
```


### CPU 回退

`Engine::PickEntityAt()` 是一个纯 CPU 的实体/实例级求交：

- 对每个活动实体读取 `MeshComponent` 的局部 AABB 与 `TransformComponent` 的模型矩阵，变换 8 个角点得到世界 AABB，用 `RayAabb` 做粗筛；
- 候选按进入距离排序；
- 对每个实例做精确三角形求交，维护最近命中（有三角形数预算 `6000000`，避免极端场景点击卡死）；
- 返回命中的实体、实例与命中点。

它在 GPU 拾取失败的场景有用，但复杂度显然高于 TLAS 查询。设计上 GPU 是首选，CPU 是兜底。

> [!NOTE] 拾取为什么要带实例
> 因为编辑器的变换单位是“实体 × 实例矩阵”。Bistro 里一把椅子可能只是某个大 mesh 的一个实例。如果选择不感知实例，Gizmo 就只能挂在实体原点——而实例化网格的实体原点和几何体常常相隔很远，表现为“手柄卡在世界原点/无法移动”。现在 Gizmo 锚点优先用命中实例的世界矩阵；命中点只在非实例网格上作为回退。

## ImGuizmo：选择之后怎么动

Gizmo 在同一 ImGui 帧内由 Engine 安装的 editor overlay 回调绘制，使用相机原始（GL 约定）的投影矩阵，而非渲染 shader 里翻转 Y 之后的投影：

```cpp title="src/core/engine.cpp（节选）"
ImGuizmo::BeginFrame();
ImGuizmo::SetOrthographic(false);
ImGuizmo::SetDrawlist(ImGui::GetBackgroundDrawList());
ImGuizmo::SetRect(0.0f, 0.0f, io.DisplaySize.x, io.DisplaySize.y);

const glm::mat4 view = activeCamera->GetViewMatrix();
const glm::mat4 proj = activeCamera->GetProjectionMatrix(); // GL 约定

ImGuizmo::Manipulate(..., op, ImGuizmo::LOCAL, glm::value_ptr(gizmoMatrix), ...);
```

若返回 `IsUsing()`：

- 计算 `delta = gizmoMatrix * inverse(gizmoBefore)`；
- 若目标是角色，把变换施加到它的**根实体**而不是实例矩阵：否则角色会绕远处的实例原点旋转（像旋转木马），相机读的实体位置和画面对不上；
- 否则根据是否为实例，写入实例矩阵或实体变换；
- 实例数据是 host-visible 直接供 GPU 读取的，拖动期间修改会撕裂在飞帧，因此会 `waitIdle` 后上传（`UpdateDirtyInstanceBuffers`）；这只发生在用户按住 Gizmo 手柄时，可以接受。

Gizmo 显示期间，鼠标属于 Gizmo：`ImGuizmo::IsUsing()` 为真时相机拖动会被抑制，否则拖动物体会同时转动相机。Gizmo 的 hover 也会阻断 Ctrl 选择。

> [!WARNING] ImGuizmo 的 SetRect 与停靠视口
> 当前 overlay 把 Gizmo 的矩形设为整个窗口 `(0,0,DisplaySize)`，而 3D 场景通过 `SetSceneRect` 被 scissor 到停靠视口矩形。两者并不相同；实践中这可能导致鼠标在面板上方时 Gizmo 的命中区域与画面不一致。修改编辑器布局时，应把 `ImGuizmo::SetRect` 也改为视口矩形（或经过坐标转换），并测试拖动手柄的命中位置。这是当前实现留给扩展者的一个明确注意点，而不是已经完成的自动适配。

## 编辑器区域系统：面板的登记处

引擎使用 `EditorAreaSystem`（`src/ui/editor_area_system.h`）管理停靠布局，而不是在各面板里硬写位置。核心设计：

- **六个固定区域**：`Center`（3D 视口独占）、`Left`（层级/编辑器）、`LeftBottom`（资源）、`Right`（属性/角色/粒子）、`Bottom`（控制台）、`BottomRight`（渲染器/音频）；
- 每个面板通过 `AreaDesc` 登记：`id`、窗口标题（也是 DockBuilder 的键）、所属区域、同区顺序、默认打开、是否可关闭、是否显示在 Window 菜单、快捷键提示；
- 布局有 `Default / Modeling / Debug` 三种预设，可切换、重置、单区最大化（其余面板本帧不绘制）；
- 状态持久化到 `saves/editor_areas.json`，恢复打开状态、预设、最大化；
- ImGui 自己的窗口几何则由 `imgui.ini` 保存；二者分工：区域系统管“属于哪块、开没开”，ini 管“窗口大小/停靠位置”。

每帧的调用顺序是硬约束（来自头文件注释）：

```text
1. buildDockLayout()   // 必须在 DockSpace() 之后、任何面板绘制之前
2. handleShortcuts()   // 每帧一次
3. drawWindowMenu()    // 主菜单内
4. prepareWindow(id)   // 每个面板 Begin() 之前
5. save() / load()     // 退出/启动
```

如果顺序错了，典型症状是“全新安装时默认布局不生效”或“面板标题一改就再也停不回去”。代码里记录了 DockBuilder 需要真实宿主尺寸，且在 `DockSpace(0,0)` 之后查询尺寸会得到 0 的问题。

### 如何添加一个面板

1. 在区域系统登记 `AreaDesc`（id、标题、区域、顺序、是否可见）；
2. 在 `ImGuiSystem` 的帧绘制流程里调用 `prepareWindow(id)`，然后 `ImGui::Begin(title, openFlag)` 绘制内容；
3. 若面板有外部状态（如角色 Game Studio 的 `studio_open_`），用 `attachOpenFlag` 绑定同一个 bool，避免菜单/F10/关闭按钮各自维护状态；
4. 不要在面板回调里直接删实体或重建 GPU 资源，发请求给对应系统；
5. 若面板要显示 3D 场景，使用 `ImGui::Image` 并为它绑定场景 descriptor（用 `UserCallback` 设置正确资源/布局）；这会改变 ImGui 的绑定状态，绘制结束后应通过 `ImDrawCallback_ResetRenderState` 重新绑定字体图集。

## 一张“谁拿了鼠标”的决策图

把上面的规则压缩成一个顺序判断，顺序本身就是答案：

```text
1. 模态保存询问？        → ImGui（事件仍转发），世界停止
2. 指针被角色捕获？      → 角色视角；ImGui 完全收不到鼠标/键盘文本
3. 正在拖动面板标题/标签？ → UI；相机不转
4. ImGui 捕获且鼠标不在视口？ → UI
5. Gizmo 正在使用/悬停？  → Gizmo；相机不转；不触发选择
6. Ctrl + 左键？          → GPU/CPU 拾取，选中实体/实例
7. 其余鼠标/滚轮/键盘   → 相机、角色或自由相机
```

<!-- raw -->
<div class="lab-card" data-lab="route">
  <div class="lab-head"><span class="lab-tag">LAB · INPUT ROUTER</span><span class="lab-title">这一次点击/按键归谁？</span><span class="lab-note">按引擎门控顺序推演</span></div>
  <div class="route-lab">
    <label class="switch-row"><input type="checkbox" data-route="modal"> 未保存询问（模态）打开</label>
    <label class="switch-row"><input type="checkbox" data-route="captured"> 角色接管视角且指针被捕获（未按 Tab）</label>
    <label class="switch-row"><input type="checkbox" data-route="dragging"> 正在拖动/停靠面板的标题或标签</label>
    <label class="switch-row"><input type="checkbox" data-route="text"> ImGui 有获得焦点的文本输入框</label>
    <label class="switch-row"><input type="checkbox" data-route="viewport" checked> 鼠标位于 3D 视口上</label>
    <label class="switch-row"><input type="checkbox" data-route="gizmo" checked> Gizmo 手柄可见</label>
  </div>
  <div class="lab-controls" style="padding:0 16px 10px">
    <div class="lab-toggle-row" data-route-modes>
      <button type="button" data-route-mode="drag" class="on">左键拖拽</button>
      <button type="button" data-route-mode="key">按 W</button>
      <button type="button" data-route-mode="wheel">滚轮</button>
    </div>
  </div>
  <div class="route-gates" data-route-gates></div>
  <div class="lab-verdict" data-route-verdict></div>
</div>
<!-- /raw -->

> [!NOTE] 实验的使用方式
> 勾选前置条件、切换事件类型，看每一步门控是“放行”还是“拦截”，以及最终消费者。它是对上文 if 顺序的概念推演，不执行真实渲染；例如“在视口上按 W”时，键位可能同时进入自由相机与角色系统，具体由角色是否接管相机决定。实际代码以 `Engine::handleMouseInput / handleKeyInput / handleScrollInput` 为准。

## 调试输入问题的工具与经验

- `SE_UI_INPUT_DEBUG=1`：滚轮时打印 ImGui 命中窗口、鼠标位置、`wantCaptureMouse`、`viewportHovered`。先判断是“事件没到”还是“到了错误的窗口”。
- 输入框删不了字：查是否在 ImGui 之前提前 return，导致 Backspace 没转发；
- 拖动面板相机仍转：查是否只看了 `WantCaptureMouse` 而漏了 `IsDraggingWindowOrTab` / `MovingWindow`；
- WASD 打进输入框：Tab 是否在 ImGui 之前被正确处理； `ReleaseTextInput` 是否发生在 `NewFrame` 之后；
- 点击 3D 选中不稳定：先查 GPU pick 日志 `out/dev/pick.log`，再查 TLAS 是否已构建、相机射线矩阵是否用了 GL 约定、Gizmo 是否占用了鼠标；
- 切换 ImGui 版本后编译错误：确认 docking 分支 API（`DockBuilder`、`ImGuiConfigFlags_DockingEnable`）可用，并检查键码映射函数是否需要补新键。

输入系统的原则可以总结成一句话：**事件顺序即优先级，且任何“UI 应该捕获它”的判断都必须考虑视口、拖动状态与指针捕获这三个例外。** 下一篇看与输入、资源直接相关的编辑器层：资产、工程、导入队列与数据驱动玩法。

