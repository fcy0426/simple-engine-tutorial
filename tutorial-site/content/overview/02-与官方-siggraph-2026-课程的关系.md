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

## 从官方教程走到这一页

官方 [SIGGRAPH 2026: How to write a Vulkan application in 2026](https://docs.vulkan.org/tutorial/latest/courses/siggraph2026_vk_tutorial/00_Overview.html) 是一门横向课程：它关心现代 Vulkan 的写法（如 dynamic rendering、shader objects、descriptor heap 等）。本教程选择纵向切开一个引擎：同一帧的资产、光照、阴影、后处理和调试如何相互支付代价。两者不是替代关系：官方课程给你“2026 年应该怎么写”的方向，本项目给你“把这条路线放进一个真实工程后要处理什么”的深读。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景，不是 SimpleEngine 当前实现的代码或实测结果。**
>
> - **从官方课程直接跳到商业引擎源码**：知识前沿，但对新手的符号、抽象和构建门槛高。
> - **只看传统 Vulkan 教程**：会把较旧的渲染管线初始化习惯当作必须；本教程更适合作为官方课程的补充案例，而不是替代材料。
> - **只看本教程不读官方主教程**：会记住这个实现，却缺少 API 的普遍约定；我们建议先完成官方基础与 SIGGRAPH 课程的概览，再进入工程章节。
>
> **本引擎为什么没有采用、若采用会碰到什么**：官方课程不是按照本仓库的模块逐节组织的，本教程也不能假装自己代表 Khronos 的立场。它标为社区补充项目；官方需求变化时，文档与实现可能不同步。当前没有“官方课程 → 本教程小节”的完整自动索引，我们只能手动提供对应链接并注明差别。


> [!FUTURE] 如果继续扩展这个项目
> 可以维护一张官方课程专题与本站页面的双向对照表，并随官方页面更新；还可以为每个官方专题标上“本站实现、本站未实现、通用背景”的状态。现在只在相关页分散提及，没有统一生成。

## 读完自检

- 官方 SIGGRAPH 课程“横向”讲法和本教程“纵向”讲法分别回答什么问题？
- 如果二者的建议不同，你会如何判断哪些是 Vulkan 规范要求、哪些只是这个引擎的取舍？

## 回到代码：按这个顺序

1. 选官方课程里一个你感兴趣的主题，记录它使用的 Vulkan 特性与前提；先不要改代码。
2. 在本仓库用功能名或特性名作关键词搜索：入口从 `main.cpp` 还是 `src/core/engine.cpp`，数据从哪个结构体来，最终在哪条 shader 使用。把“官方建议”和“本引擎已接线路径”分开记录。
3. 如果要做实验，在 `RenderFeatures`（运行时开关）或扩展指南中选择一处最小入口，按“改前截图 → 改一行 → 构建与验证 → 改回”的顺序做对照；不要把官方长文里的所有特性塞进一个改动。
