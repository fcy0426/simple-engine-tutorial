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
