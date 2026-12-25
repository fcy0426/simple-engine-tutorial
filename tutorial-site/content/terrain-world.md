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

## 章导读：一张高度图变成网格与碰撞，然后停在哪里

官方主教程的 [Vertex input description](https://docs.vulkan.org/tutorial/latest/04_Vertex_buffers/00_Vertex_input_description.html)、[Loading models](https://docs.vulkan.org/tutorial/latest/08_Loading_models.html)、[Mipmaps](https://docs.vulkan.org/tutorial/latest/09_Generating_Mipmaps.html) 是网格/资产/采样基础；[Culling](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Culling.html) 与 [Mipmaps and LOD](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Mipmaps_and_LOD.html) 给你大场景的术语。官方的这些模块不等于本仓库已经实现的地形；本仓库当前做的是：Terrain 面板手动导入高度图 → HeightField → WriteTerrainGLTF/WriteTerrainCollision → Jolt chunk 静态网格；地形默认不会自动加载（SE_TERRAIN_IMPORT / SE_TERRAIN_AUTO 是测试入口）。如果没读清这点，很容易把“导入成功”与“开放世界”混淆。

读法：[地形当前是什么状态](terrain-world/01-地形当前是什么状态.md) 先总览入口；[高度图解码](terrain-world/02-高度图解码.md) 处理格式/尺寸（注意 png/ktx2 的面板分类与解码器支持的边界）；[生成地形网格](terrain-world/03-生成地形网格.md) 读 grid/缩放/法线/UV；[按 chunk 的 Jolt 碰撞](terrain-world/04-碰撞按-chunk-的-jolt-静态网格.md) 读碰撞数据/角色站立；[还没做的开放世界](terrain-world/05-还没做的开放世界部分.md) 与 [其它实验模块](terrain-world/06-其它可选与实验模块.md) 分清计划/可选；最后 [下一步](terrain-world/07-下一步.md) 给自己留证据。先修是高度场、三角网格、Jolt 碰撞和资产导入流程。

当前边界：固定 resolution 的规则网格、静态碰撞 chunk；没有 LOD/流式/分层 splat 材质/可变形地形，地形细分管线没有接入绘制，3DGS/OpenXR 等实验模块也不在主线。未来可以加流式、LOD、GPU 位移、KTX2/PNG 解码、自动验收；这些只是计划。COMPARE 框中的开放世界方案是其它技术背景，未在本引擎实现。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“地形当前是什么状态”到“下一步”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="terrain-world-地形当前是什么状态.html"><b><span class="num">01</span>地形当前是什么状态</b><small>地形不是自动加载资源：它从 Terrain 面板按高度图导入，生成 glTF 网格与 Jolt 碰撞；本页区分手动导入、无头探针与 SE_TERRAIN_AUTO 自动路径。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="terrain-world-高度图解码.html"><b><span class="num">02</span>高度图解码</b><small>LoadHeightField 只接受 KTX1 R16/R8 与裸 16 位高度图；本页按源码拆开签名识别、尺寸校验、归一化与错误路径，并标出面板文件类型与解码器之间的已知差异。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="terrain-world-生成地形网格.html"><b><span class="num">03</span>生成地形网格</b><small>WriteTerrainGLTF(field, grid, world_size, height, out_path) 把高度场重采样到 grid × grid 个顶点（面板默认 257×257，…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="terrain-world-碰撞按-chunk-的-jolt-静态网格.html"><b><span class="num">04</span>碰撞：按 chunk 的 Jolt 静态网格</b><small>WriteTerrainCollision(field, world_size, chunks, path) 把高度场写出为一个二进制高度网格描述（默认 chunks = 8，即 8×8 = 64…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="terrain-world-还没做的开放世界部分.html"><b><span class="num">05</span>还没做的开放世界部分</b><small>docs/backlog.md（2026-12-01 的状态）把当前阶段标为 P2 地形，已完成/进行中的是：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="terrain-world-其它可选与实验模块.html"><b><span class="num">06</span>其它可选与实验模块</b><small>这一节列出的模块都不属于默认主线：3DGS 有实现但没有调用入口，地形细分管线没有接入绘制，OpenXR 默认编译关闭，RenderGraph / 旧 sw_* Pass 也不驱动主帧。请按扩展项…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="terrain-world-下一步.html"><b><span class="num">07</span>下一步</b><small>走之前确认地形哪些已经实现、哪些还只是计划；再用几条无头命令复查导入、网格与碰撞，最后带着这张边界表进入调试章节。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。先看地形的当前状态与高度图解码，再读网格生成、chunk 碰撞、尚未完成的开放世界与其它可选模块。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
