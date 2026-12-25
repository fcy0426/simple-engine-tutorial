---
title: 项目导览：SimpleEngine 到底是什么
slug: overview
order: 1
part: 开始
summary: 一个从 Khronos SimpleEngine 生长出来的 Vulkan 1.3 工程型渲染引擎。先弄清它是什么、有什么、能表现什么，再决定从哪一章下手。
level: 入门
tags: [项目导览, 架构, Vulkan]
home: true
sources:
  - main.cpp:519-818
  - CMakeLists.txt:1-1186
  - src/render/render_features.h:1-216
  - src/render/renderer_rendering.cpp:1830-1994
  - src/core/engine.cpp:1396-1543, 3788-4678
---
<!-- raw -->
<section class="hero">
  <div class="hero-copy">
    <div class="hero-eyebrow"><span class="pulse-dot"></span> VULKAN 2026 · 工程化补篇</div>
    <h1>把 Vulkan 原理，<br><span class="grad-text">放进一个能跑的引擎</span></h1>
    <p class="hero-lead">官方课程告诉你 2026 年该怎么写 Vulkan；这个仓库则展示了，当渲染、材质、角色、物理、音频、编辑器和玩法数据全部长在一起之后，一个引擎到底要处理哪些真实问题。本教程只补充源码里实际发生的部分。</p>
    <div class="hero-actions">
      <a class="btn btn-primary" href="build.html">拿到仓库，先跑起来 <svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>
      <a class="btn btn-ghost" href="ssao.html">直接看 SSAO 实现</a>
    </div>
    <div class="hero-stats">
      <div class="hero-stat"><strong>2</strong><span>双渲染路径</span></div>
      <div class="hero-stat"><strong>24</strong><span>PBR 可调参数</span></div>
      <div class="hero-stat"><strong>3</strong><span>内置场景 + 地形</span></div>
      <div class="hero-stat"><strong>12+</strong><span>KHR 材质扩展</span></div>
    </div>
  </div>
  <div class="hero-visual" aria-hidden="true">
    <div class="frame-card">
      <div class="frame-bar">
        <div class="frame-dots"><i></i><i></i><i></i></div>
        <span class="frame-bar-title">SIMPLEENGINE / FRAME 042</span>
        <span class="frame-bar-status">GPU 16.6 ms</span>
      </div>
      <div class="frame-body">
        <div class="frame-lane">
          <div class="frame-lane-head"><span>RASTER</span><span>forward / pbr</span></div>
          <div class="frame-rail">
            <span class="frame-node">Sky</span><span class="frame-arrow">›</span>
            <span class="frame-node">Depth</span><span class="frame-arrow">›</span>
            <span class="frame-node hot">Forward+</span><span class="frame-arrow">›</span>
            <span class="frame-node">PBR</span><span class="frame-arrow">›</span>
            <span class="frame-node">Particles</span>
          </div>
        </div>
        <div class="frame-lane">
          <div class="frame-lane-head"><span>RAY QUERY</span><span>compute · tlas</span></div>
          <div class="frame-rail">
            <span class="frame-node cyan">TLAS</span><span class="frame-arrow">›</span>
            <span class="frame-node">Primary</span><span class="frame-arrow">›</span>
            <span class="frame-node hot">Shadow</span><span class="frame-arrow">›</span>
            <span class="frame-node">GI</span><span class="frame-arrow">›</span>
            <span class="frame-node cyan">Post</span>
          </div>
        </div>
        <div class="frame-lane">
          <div class="frame-lane-head"><span>SHARED</span><span>hdr16f · imgui</span></div>
          <div class="frame-rail">
            <span class="frame-node">SSAO</span><span class="frame-arrow">›</span>
            <span class="frame-node">DOF</span><span class="frame-arrow">›</span>
            <span class="frame-node">Bloom</span><span class="frame-arrow">›</span>
            <span class="frame-node">Composite</span><span class="frame-arrow">›</span>
            <span class="frame-node hot">ImGui</span>
          </div>
        </div>
      </div>
      <div class="frame-foot">
        <span><b>Sync2</b> · Dynamic Rendering · Descriptor Sets · Ray Query</span>
        <span class="frame-bars"><i></i><i></i><i></i><i></i><i></i></span>
      </div>
    </div>
    <div class="frame-legend">
      <span><i></i> 光栅通道</span>
      <span><i class="cyan"></i> 光线查询</span>
      <span><i class="green"></i> 共享后处理与 UI</span>
    </div>
  </div>
</section>
<!-- /raw -->

这本教程按官方 Vulkan 教程的做法组织：**每一章是一个章节导览页，每一个小节都是一个独立页面。** 左侧导航展开章节就能看到全部小节；每页底部有“上一篇 / 下一篇”，按顺序可以逐页跟做。建议先读下面的项目导览页，了解这个仓库现在能做什么、哪些能力尚未接线，再从章节目录进入具体实现。

## 这份扩展教程怎么读：先分清“事实、对照与展望”

前面八节已经把项目定位和阅读方法铺开。这里统一说明你会在后面每一章、每一节反复遇到的三类文字，避免把它们混在一起：

- **正文中的“本引擎”**：以仓库当前源码、构建产物和可以复跑的实验为依据。页面末尾的源码坐标和代码块标题告诉你去哪里核对。
- **标为 COMPARE 的框**：讨论其它项目或图形学资料里的做法，以及“它怎么样、代价是什么、本引擎为何没采用、真正做会遇到什么问题”。**这些在当前 SimpleEngine 中没有实现，也不是本仓库的测试结果**。它们是帮助你建立判断能力的对照材料，不是新功能的宣传。
- **标为 FUTURE 的框**：具体的扩展方向，通常还没有接线或没有经过性能验证。它回答“下一步能改什么、怎样验收”，不等于已承诺的路线图。

看到“只在这个仓库里”的表述时，可以先去源码坐标；看到其它方法时，请先问“它属于 COMPARE 吗？”再决定是否把它当作本引擎的功能。官方教程的 [Introduction](https://docs.vulkan.org/tutorial/latest/00_Introduction.html) / [Overview](https://docs.vulkan.org/tutorial/latest/01_Overview.html)、[SIGGRAPH 2026 课程](https://docs.vulkan.org/tutorial/latest/courses/siggraph2026_vk_tutorial/00_Overview.html) 与 [Building a Simple Engine](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/introduction.html) 是推荐的起点：它们提供概念和官方口径；本站做的是把一个开源实现剖开、标出它与那些口径之间的距离。

> [!COMPARE] 从官方教程学完后，常见的三条延伸路线（通用背景）
> **以下是学习路径的比较，不是 SimpleEngine 新增的功能。**
> - **继续横向读更多 API 文档**：能补齐 Vulkan 的规范知识，却不一定会解释一个引擎为什么把资源安排成这样。
> - **直接读一个大型开源引擎**：能看见现实中的复杂架构，但对新手，很多系统相互依赖、符号和宏、构建门槛都很高。
> - **选一个可构建的中等引擎，沿一帧纵切**：本项目就是这个选择。它不代表只读这里的代码就够；规范、官方教程和调试经验仍然是基础。

## 这本书的知识地图怎么用

[这些章节怎么读](overview/06-这些章节怎么读.md) 给出了按目标跳读的路线；每一章导览现在还会解释它在官方教程里的位置、全章各小节的逻辑链、当前取舍、其它路线和未来。若你是第一次读，先完成“它是什么 → 它能表现什么 → 前置条件 → 构建 → 帧”这条最短主线，再扩大范围。遇到某节里的专业名词，不要直接跳到更后面的效果；沿着“官方先修 → 本页的源码 → 对照和未来”三问读回去。

## 你能从这一章带走什么

读完整章后，应能判断：一个功能是默认主线、仅编译、已关闭，还是纯属介绍；“源码注释与设计文档不一致”时怎样选择证据；以及当别人说某个效果“可以用另一种方法做”时，怎样把它翻译成当前仓库里要改的数据、着色器与验证步骤。未来方向的清单仍是开放的——你可以从任何一节的 FUTURE 框里挑一个，先做最小实验，再决定它是否值得接入。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“它是什么”到“接下来”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="overview-它是什么.html"><b><span class="num">01</span>它是什么</b><small>SimpleEngine 是这份仓库里那个 CMake 目标的名字，也是一套以 Vulkan 1.3 为基座的实时渲染引擎。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="overview-与官方-siggraph-2026-课程的关系.html"><b><span class="num">02</span>与官方 SIGGRAPH 2026 课程的关系</b><small>官方课程 How to write a Vulkan application in 2026 是一份横向的现代 Vulkan 写法指南：它围绕 shader objects、dynamic ren…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="overview-它能表现什么.html"><b><span class="num">03</span>它能表现什么</b><small>下面把主线能直接触发的实现和可选扩展 / 未接线代码分开。判断标准不是“仓库里有没有这个文件”，而是：默认构建会不会编译到、主循环有没有调用、有没有能触发它的入口。每章与每个小节页面末尾的源码坐标…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="overview-一次运行里到底有哪些东西.html"><b><span class="num">04</span>一次运行里到底有哪些东西</b><small>从 main.cpp 的 main() 进入后，程序先完成三件“与渲染无关但决定后面所有事情”的准备：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="overview-开始之前前置条件.html"><b><span class="num">05</span>开始之前：前置条件</b><small>你需要先学习下面这些课程与资料，再回头来学习本教程。不要求每一项都精通，但至少要达到“看到光栅化、PBR、描述符、帧调试器时知道它在做什么”的程度。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="overview-这些章节怎么读.html"><b><span class="num">06</span>这些章节怎么读</b><small>同一个教程可以按目标跳读：先读哪几章打底、按什么路线进入渲染/编辑器/角色/排障，以及页面之间如何导航。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="overview-一条重要的诚实说明.html"><b><span class="num">07</span>一条重要的诚实说明</b><small>这个仓库变化很快，旧 README、设计文档和当前源码并不总是一致。比如：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="overview-接下来.html"><b><span class="num">08</span>接下来</b><small>读完导览后，从这里回到执行：按目标选择入口，用检查表完成构建与回归，并知道下一个页面该去哪里。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。从“它是什么”一直走到“接下来”：先确认项目与官方课程的关系，再认能力、运行结构和阅读路线，最后对照诚实说明。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->

<!-- raw -->
<div class="home-chapters-head">
  <span class="home-chapters-kicker">CHAPTERS</span>
  <h2>按章节开始</h2>
  <p>每一章的导览页会列出本章全部小节页面；每个小节都能单独阅读、单独修改，并有自己的源码坐标。</p>
</div>
<!-- chapter-cards -->
<!-- /raw -->
