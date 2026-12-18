---
title: 构建、依赖与第一次运行
slug: build
order: 2
part: 开始
summary: 从一台干净的机器开始：需要哪些工具与库，CMake 如何找到它们，着色器在哪一步变成 SPIR-V，以及第一次启动时该看什么日志。
level: 入门
tags: [构建, CMake, 依赖]
sources:
  - CMakeLists.txt:1-1186
  - CMakePresets.json:1-67
  - main.cpp:519-818
  - src/core/engine.cpp:1396-1543, 3788-4678
  - src/editor/asset_registry.cpp:1-289
---
如果你只是想把引擎跑起来看效果，这一章足够；如果要改渲染代码，请先读完再动手。SimpleEngine 的构建系统本身没有魔法，难点在于**依赖多、资产大、运行时还要找到正确的目录**。
