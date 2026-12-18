---
title: 与官方 SIGGRAPH 2026 课程的关系
slug: 与官方-siggraph-2026-课程的关系
chapter: overview
order: 2
summary: 官方课程 How to write a Vulkan application in 2026 是一份横向的现代 Vulkan 写法指南：它围绕 shader objects、dynamic rendering、descriptor heap 等新特性，讲解如何写出更简洁的 2026 年 Vulkan 应用。
---
官方课程 [How to write a Vulkan application in 2026](https://docs.vulkan.org/tutorial/latest/courses/siggraph2026_vk_tutorial/00_Overview.html) 是一份**横向的现代 Vulkan 写法指南**：它围绕 shader objects、dynamic rendering、descriptor heap 等新特性，讲解如何写出更简洁的 2026 年 Vulkan 应用。

本教程则是**纵向切开一个真实引擎**：

- 它一样使用 Vulkan 1.3 的 **dynamic rendering**、**synchronization2**、**descriptor indexing**、**buffer device address** 与 **ray query**；
- 但主线仍采用传统的 graphics pipeline + descriptor set，而**没有**改用 shader objects 或 descriptor heap；
- 因此它不能替代官方课程，也不应该被当成“标准答案”。它回答的是另一个问题：**当渲染、材质、输入、物理和编辑器需要共存时，这些现代特性怎么落到工程里？**

> [!OFFICIAL] 先修与对照
> 如果你还没读官方课程，建议先至少过一遍其 Overview 和 dynamic rendering、shader objects 相关章节，再回到本教程。这里会默认你理解 Vulkan 的 device、queue、command buffer、pipeline 与 descriptor 是什么。官方课程没有涉及的内容——AO、材质扩展、ImGui 输入路由、G-Buffer 缺失时的法线重建等——正是本教程的重点。
