---
title: 一帧的旅程：从窗口事件到 Present
slug: frame
order: 3
part: 开始
summary: 沿着 Engine::Run → Update → Render 走一遍真实主循环。你会看到子系统按什么顺序运行、实体快照为什么必须在锁外渲染，以及哪些 UI 修改同帧生效、哪些必须等下一帧。
level: 基础
tags: [主循环, 帧边界, 线程]
sources:
  - src/core/engine.cpp:99-123, 1396-1543, 1773-1888, 3788-4701, 5163-5184, 5551-5562
  - src/core/engine.h:1-1370
  - src/render/renderer_rendering.cpp:1822-1994, 2404-2408
  - src/render/renderer_core.cpp:152-157, 487-543
  - src/scene/scene_loading.cpp:1-638
  - src/render/render_features.h:1-216
  - src/render/renderer.h:1889-1904
---
渲染教程常常从“创建 swapchain”开始，但真正的引擎 bug 大多数不在某条 Vulkan 命令里，而在**一帧之内各系统的时间顺序**。这一章把 SimpleEngine 的主循环当作一台机器拆开：每帧先发生什么，什么可以立刻做，什么必须等下一帧。

## 章导读：一帧不是“调用 Render”那么简单

这一章把一个渲染引擎拆成时间。官方教程里的 [Frames in flight](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/03_Drawing/03_Frames_in_flight.html) 讲的是多帧并行时 CPU 与 GPU 谁等谁；[Building a Simple Engine — Rendering Pipeline](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Engine_Architecture/05_rendering_pipeline.html) 把它扩展成有资源管理、命令录制与同步的管线；[Synchronization 2: Frame Pacing](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Synchronization_2_Frame_Pacing.html) 再讨论帧节奏。SimpleEngine 把这套概念放进一个非常长的 `Engine::Run` → `Engine::Update` → `Renderer::Render` 调用链，读法应从“时间”开始，而不是从某个结构体开始。

### 先修与全章路线

先确认你知道：交换链图像、命令缓冲、fence/semaphore 的作用，以及 delta time 与游戏逻辑的关系。本章五节可以这样串起来：

1. [三个层次的时间](frame/01-三个层次的时间.md)：事件时间、模拟时间、GPU 时间不是同一个钟。
2. [主循环的骨架](frame/02-主循环的骨架.md)：`Run()` 的 Update/Render/Present 分界与加载门控。
3. [Renderer::Render 内部](frame/03-rendererrender-内部.md)：同一个大函数内部的阶段和分支。
4. [帧边界约定](frame/04-帧边界约定引擎最值得学的设计.md)：UI 写请求、帧边界统一消费；为什么不能中途销毁资源。
5. [读这一章时打开哪些文件](frame/05-读这一篇时打开哪些文件.md)：把前面的路线变成一份可操作的源码清单。

节与节之间不是可以省略的“背景”：第 1 节决定你如何解读其它计时数字，第 4 节决定所有子系统的动态数据是否安全，第 3 节则是任何渲染改动都要面对的主干。

### 本引擎的取舍与其它路线

SimpleEngine 的主要循环是显式而单线程的：更新所有系统、开始录制、按模式选择路径、提交、等待帧槽；它没有通用 RenderGraph 自动 barrier，也没有把所有系统都放进一个依赖图调度器。好处是初学者能按函数顺序追踪，代价是耦合、重复管理与“为什么必须现在改”的约定都要手动记住。官方课程还展示了多线程与更现代的同步工具；本项目的架构里存在实验性的 RenderGraph 和若干旧 pass，但它们不在主线。若要采用，必须先解决资源所有权、同步和调试可见性，不能只拿一个图来替换。

### 未来与自检

未来可以把阶段、等待和资源依赖显式化，再加上帧内计时摘要，让你看到“到底卡在 CPU 还是 GPU”；也可以为固定时间步与插值设计实验。它们都是修改方向，不是已经有了的功能。读完请能回答：一个事件到屏幕上到底经过哪几个钟？为什么 GPU 时间戳不能当 delta time？哪些修改只能在帧边界做？如果这些问题还答不出，回到对应小节而不是只记住术语。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“三个层次的时间”到“读这一章时，打开哪些文件”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="frame-三个层次的时间.html"><b><span class="num">01</span>三个层次的时间</b><small>事件时间、模拟时间与 GPU 时间是三套不同的钟；本页给出三者在源码里的入口、一次观察练习，以及把它们混为一谈时的典型误判。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="frame-主循环的骨架.html"><b><span class="num">02</span>主循环的骨架</b><small>桌面入口在 main.cpp，核心循环在 Engine::Run()（src/core/engine.cpp）。忽略退出处理与自动化脚本，它就是一个很传统的结构：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="frame-rendererrender-内部.html"><b><span class="num">03</span>Renderer::Render 内部</b><small>Renderer::Render() 非常长（超过 5,000 行），但主干可以按顺序拆成这些阶段：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="frame-帧边界约定引擎最值得学的设计.html"><b><span class="num">04</span>帧边界约定：引擎最值得学的设计</b><small>SimpleEngine 对世界结构变更坚持“UI 只发请求，不直接改世界”；对渲染参数则有明确的帧内安全点。落到代码里是几种不同的机制：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="frame-读这一篇时打开哪些文件.html"><b><span class="num">05</span>读这一章时，打开哪些文件</b><small>不要按目录横向浏览：这一章按 Run → Update → Render → 场景加载纵向追踪调用；本页给出推荐打开顺序和读完后应能回答的问题。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。时间 → 主循环 → Renderer::Render 内部 → 帧边界约定 → 打开文件清单；读完这一条线，再看任何子系统都知道它会落在哪一帧。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
