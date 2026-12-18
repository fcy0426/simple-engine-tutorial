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
