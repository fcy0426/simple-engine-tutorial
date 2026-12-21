---
title: UI 与输入：从窗口事件到 Gizmo
slug: ui-input
order: 12
part: 系统
summary: ImGui 不是外挂的调试工具，而是引擎的正式 UI。这一章讲清自定义后端、事件如何先到 ImGui 再到相机/角色、视口为什么是例外、指针捕获与文本焦点的竞争，以及 Ctrl+左键拾取和 ImGuizmo 的完整路径。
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
  - src/ui/imgui_system.cpp:2833-3115
---
在游戏引擎里，“点一下按钮”背后其实是一场多方对鼠标的争夺：ImGui 想捕获它，自由相机想拖拽它，角色系统想用鼠标转视角，Gizmo 想沿某个轴拖动选中物体，粒子系统还想把指针当成排斥力场。SimpleEngine 的输入系统没有使用 ImGui 自带的 GLFW/Vulkan 后端，而是自己写接线，因此这些竞争关系必须显式地写清楚。

<!-- depth-expansion-v2 -->

## 章导读：一个事件先经过多少道门

官方 [GUI introduction](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/GUI/01_introduction.html) 到 [Vulkan integration](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/GUI/05_vulkan_integration.html) 讲怎样把 ImGui 放进 Vulkan 应用；[Window surface](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/01_Presentation/00_Window_surface.html) 是窗口基础。SimpleEngine 的额外难点是输入路由：官方示例通常只考虑“UI 是否想要鼠标”，本引擎同时还存在 3D 视口（它是 ImGui 窗口）、Gizmo、Ctrl 拾取、角色指针捕获、编辑器拖拽、模态保存询问。你按门控顺序读，才能预测一个事件最终归谁。

推荐：[原始输入](ui-input/01-原始输入glfw-回调-engine.md) 与 [自定义 ImGui 后端](ui-input/02-自定义-imgui-后端.md) 先看事件如何进来；[输入路由](ui-input/03-输入路由一串有顺序的门.md) 和 [谁拿了鼠标的决策图](ui-input/07-一张谁拿了鼠标的决策图.md) 是核心规则；[Ctrl 拾取](ui-input/04-拾取ctrl-左键优先问-gpu.md) 与 [ImGuizmo](ui-input/05-imguizmo选择之后怎么动.md) 用实际交互验证；[区域系统](ui-input/06-编辑器区域系统面板的登记处.md) 看 UI 面板生命周期；[调试](ui-input/08-调试输入问题的工具与经验.md) 教诊断。不同页面的门控顺序不完全一样：鼠标/键盘/滚轮的 handler 各有分支，不能把一张图当成源码的逐行 if。

本引擎没有用 ImGui 官方 GLFW/Vulkan 后端，而是自写输入/上传/渲染；这让视口与区域系统能定制，但也带来键位映射、Ctrl 状态、字符事件、捕获等坑。事件通常在回调中同步进入 handler；模态询问优先、指针捕获在 ImGuiSystem 侧抑制鼠标/字符、文本焦点才挡世界键盘。当前没有正式的输入录放/自动测试，全屏 UI/多平台/IME 也尚未完备。未来可做输入 trace、可测试路由表、DPI/IME 等；对照方案（官方后端、CPU/GPU 拾取、其他 UI 系统）见 COMPARE，未接在当前引擎。

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
