---
title: 原始输入：GLFW 回调 → Engine
slug: 原始输入glfw-回调-engine
chapter: ui-input
order: 1
summary: 输入从 GLFW 事件到 Platform 回调，再到 Engine 的 handleMouseInput / handleKeyInput / handleScrollInput；本页解释唯一注册点、同步入口与为什么 Ctrl 状态要自己维护。
sources:
  - src/core/platform.cpp:114-139, 262-276, 431-487, 542-636, 653-664
  - src/core/engine.cpp:974-1394, 2016-2534, 2585-2855, 3788-4678, 6635-6815
---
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

```cpp title="src/core/engine.cpp（第 1047–1070 行：桌面输入回调的唯一注册点）"
	platform->SetMouseCallback([this](float x, float y, uint32_t buttons) { handleMouseInput(x, y, buttons); });

	platform->SetKeyboardCallback([this](uint32_t key, bool pressed) {
		handleKeyInput(key, pressed);
	});


	// Set mouse callback

	// Set keyboard callback
	// Keyboard/mouse callbacks are registered exactly once, at the end of Initialize.
	// 键盘/鼠标回调只在 Initialize 末尾注册一次。

	// Set char callback
	platform->SetCharCallback([this](uint32_t c) {
		if (imguiSystem)
		{
			imguiSystem->HandleChar(c);
		}
	});

	// Set scroll callback (drives the orbit camera zoom).
	// 设置滚轮回调（驱动轨道相机缩放）。
	platform->SetScrollCallback([this](double xOffset, double yOffset) { handleScrollInput(xOffset, yOffset); });
```

一个真实历史 bug 是：一次重构把鼠标/键盘回调挪进了 `InitializeAndroid()`，而桌面路径从不调用它，结果面板完全收不到点击。现在这组注册只有一个来源。

> [!NOTE] 为什么要自己维护 Ctrl 状态
> ImGui 的 `io.KeyCtrl` 只反映上一帧的键盘状态。鼠标事件回调发生时，它可能还没更新，所以 Engine 自己记录 `ctrlHeldDown`，供 Ctrl+左键选择使用。这是事件时间与帧时间不同的典型例子。

## 从 GLFW 到 Engine 的三个观察点

1. **注册**：桌面路径只在 `Engine::Initialize()` 注册一次鼠标、键盘、字符与滚轮回调（第 1047–1070 行）。历史 bug 是把它挪进了桌面不会调用的 `InitializeAndroid()`；修复后桌面与 Android 各自保留自己的注册点，不要出现第三条入口。
2. **入口**：鼠标进入 `Engine::handleMouseInput`，键盘进入 `handleKeyInput`，滚轮进入 `handleScrollInput`；字符回调单独把 Unicode 字符交给 `ImGuiSystem::HandleChar`。入口内部才做路由——是否进 UI、角色、Gizmo 或相机。
3. **状态**：按键的“是否按下”“Ctrl 是否按下”等状态由 Engine 自己记录；`io.KeyCtrl` 是 ImGui 上一帧的键盘状态，鼠标事件到达时可能还没更新。所以 `Ctrl + 左键` 选择要用 Engine 的 `ctrlHeldDown`，而不是 Query ImGui。

## 排查“输入完全没反应”

1. 全仓搜索 `SetMouseCallback`：桌面应在 `Engine::Initialize()` 注册，Android 在它自己的初始化函数注册；桌面构建不能只注册在 Android 路径里；
2. 在 `handleMouseInput` 设断点，点击面板：若断点不进，问题在 PLATFORM 回调注册；若进了但面板没反应，转到 [谁拿了鼠标](ui-input/07-一张谁拿了鼠标的决策图.md) 的路由顺序；
3. 在断点里看 `buttons`、坐标与 `ctrlHeldDown`：排除“按钮位映射错误”和“Ctrl 状态未更新”；
4. 注意模态未保存询问打开时，鼠标事件仍会转发给 ImGui，但 Engine 的路由到这里就停止——这不是回调没到，而是门控拦住了。

这条链的职责边界是：Platform 只翻译并派发事件，Engine 决定事件归谁，具体消费者（相机、角色、Gizmo、ImGui）不直接读 GLFW。

## 从官方教程走到这一页

官方 [Window surface](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/01_Presentation/00_Window_surface.html) 先讲窗口/平台；[GUI: Input handling](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/GUI/03_input_handling.html) 讲输入怎样到达 UI。本页的特别之处是这里用 GLFW 回调 → Platform → Engine 的显式链，且 ImGui 的 Ctrl 状态不可靠地只反映上一帧，所以 Engine 自己记录 `ctrlHeldDown`。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **使用 ImGui 官方 GLFW 后端**：少写转发，但引擎还需要自己的输入路由/拾取/角色相机，会在谁先消费事件上冲突。
> - **每帧轮询键盘状态**：能读“现在是否按下”，但不是事件；会漏快速按下/松开和字符输入。
> - **回调直接改变相机/角色（本引擎路由前）**：代码短，但会绕过 UI/Gizmo/模态的门控；输入顺序不能保证。
>
> **为什么本引擎没有采用、会遇到什么**：当前桌面和 Android 各自注册一次回调；他们共用引擎的 handle* 入口，但平台/扩展不同。输入时间的语义（回调发生在帧外）和 ImGui 上一帧的 KeyCtrl 是两个时间源；如果新加一个后端或事件源，必须同步路由与门控，否则会出现面板抢不到或多触发。


> [!FUTURE] 如果继续扩展这个引擎
> 可以加“输入日志/门控 trace”开关，记录每个事件被哪条规则消费；也可能做输入重放用于测试。都是展望，当前没有正式的输入录制/回放。

## 读完自检

- 为什么不能只看 `ImGui::GetIO().KeyCtrl` 来判断 Ctrl+左键？
- 如果一个面板完全收不到点击，你先验证注册是否存在于桌面路径，还是先查 UI 绘制？

## 回到代码：按这个顺序

1. 在 `src/core/engine.cpp` 搜 GLFW 回调注册（`glfwSetCursorPosCallback`、按键/滚轮/鼠标按钮）与静态 trampoline，确认唯一注册点和 window user pointer。
2. 顺着每个回调进入 ImGui_ImplGlfw 与 Engine 的处理器，分清“更新按键状态”和“消费一次事件”；看 UI 后端何时 NewFrame。
3. 要加一个输入事件：先改 callback 状态机，再在 `Engine::Update()` 或对应帧边界处理，最后更新 UI；不要在 GLFW 回调里直接改 GPU 资源。
