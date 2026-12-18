---
title: 地形、开放世界与可选模块
slug: terrain-world
order: 15
part: 系统
summary: 地形不自动加载，而是由面板把高度图在运行时变为 glTF 与 Jolt 碰撞块；视觉与碰撞来自同一份高度网格。顺带梳理开放世界计划里哪些已完成、哪些仍是实验或设计。
level: 基础
tags: [地形, 开放世界, 3DGS, OpenXR]
sources:
  - src/world/terrain_import.h:1-65
  - src/world/terrain_import.cpp:105-196, 252-452
  - src/world/terrain_collision.h:1-39
  - src/world/terrain_collision.cpp:1-127
  - src/core/engine.cpp:3788-4585
  - src/render/renderer.h:1030-1060, 3600-3628
  - src/renderer/passes/gs_splat.h:1-173
  - docs/backlog.md:1-89
  - docs/open_world_plan.md:1-176
  - src/core/engine.cpp:1155-1255, 4013-4172
  - src/ui/imgui_system.cpp:1458-1490
---
地形不自动加载，而是由面板把高度图在运行时变为 glTF 与 Jolt 碰撞块；视觉与碰撞来自同一份高度网格。顺带梳理开放世界计划里哪些已完成、哪些仍是实验或设计。

