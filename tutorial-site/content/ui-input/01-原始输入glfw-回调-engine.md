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

```cpp title="src/core/engine.cpp（第 1044–1067 行：桌面输入回调的唯一注册点）"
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

1. **注册**：桌面路径只在 `Engine::Initialize()` 注册一次鼠标、键盘、字符与滚轮回调（第 1044–1067 行）。历史 bug 是把它挪进了桌面不会调用的 `InitializeAndroid()`；修复后桌面与 Android 各自保留自己的注册点，不要出现第三条入口。
2. **入口**：鼠标进入 `Engine::handleMouseInput`，键盘进入 `handleKeyInput`，滚轮进入 `handleScrollInput`；字符回调单独把 Unicode 字符交给 `ImGuiSystem::HandleChar`。入口内部才做路由——是否进 UI、角色、Gizmo 或相机。
3. **状态**：按键的“是否按下”“Ctrl 是否按下”等状态由 Engine 自己记录；`io.KeyCtrl` 是 ImGui 上一帧的键盘状态，鼠标事件到达时可能还没更新。所以 `Ctrl + 左键` 选择要用 Engine 的 `ctrlHeldDown`，而不是 Query ImGui。

## 排查“输入完全没反应”

1. 全仓搜索 `SetMouseCallback`：桌面应在 `Engine::Initialize()` 注册，Android 在它自己的初始化函数注册；桌面构建不能只注册在 Android 路径里；
2. 在 `handleMouseInput` 设断点，点击面板：若断点不进，问题在 PLATFORM 回调注册；若进了但面板没反应，转到 [谁拿了鼠标](ui-input/07-一张谁拿了鼠标的决策图.md) 的路由顺序；
3. 在断点里看 `buttons`、坐标与 `ctrlHeldDown`：排除“按钮位映射错误”和“Ctrl 状态未更新”；
4. 注意模态未保存询问打开时，鼠标事件仍会转发给 ImGui，但 Engine 的路由到这里就停止——这不是回调没到，而是门控拦住了。

这条链的职责边界是：Platform 只翻译并派发事件，Engine 决定事件归谁，具体消费者（相机、角色、Gizmo、ImGui）不直接读 GLFW。
