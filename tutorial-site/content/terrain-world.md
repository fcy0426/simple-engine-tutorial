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

<!-- depth-expansion-v2 -->

## 章导读：一张高度图变成网格与碰撞，然后停在哪里

官方主教程的 [Vertex input description](https://docs.vulkan.org/tutorial/latest/04_Vertex_buffers/00_Vertex_input_description.html)、[Loading models](https://docs.vulkan.org/tutorial/latest/08_Loading_models.html)、[Mipmaps](https://docs.vulkan.org/tutorial/latest/09_Generating_Mipmaps.html) 是网格/资产/采样基础；[Culling](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Culling.html) 与 [Mipmaps and LOD](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Mipmaps_and_LOD.html) 给你大场景的术语。官方的这些模块不等于本仓库已经实现的地形；本仓库当前做的是：Terrain 面板手动导入高度图 → HeightField → WriteTerrainGLTF/WriteTerrainCollision → Jolt chunk 静态网格；地形默认不会自动加载（SE_TERRAIN_IMPORT / SE_TERRAIN_AUTO 是测试入口）。如果没读清这点，很容易把“导入成功”与“开放世界”混淆。

读法：[地形当前是什么状态](terrain-world/01-地形当前是什么状态.md) 先总览入口；[高度图解码](terrain-world/02-高度图解码.md) 处理格式/尺寸（注意 png/ktx2 的面板分类与解码器支持的边界）；[生成地形网格](terrain-world/03-生成地形网格.md) 读 grid/缩放/法线/UV；[按 chunk 的 Jolt 碰撞](terrain-world/04-碰撞按-chunk-的-jolt-静态网格.md) 读碰撞数据/角色站立；[还没做的开放世界](terrain-world/05-还没做的开放世界部分.md) 与 [其它实验模块](terrain-world/06-其它可选与实验模块.md) 分清计划/可选；最后 [下一步](terrain-world/07-下一步.md) 给自己留证据。先修是高度场、三角网格、Jolt 碰撞和资产导入流程。

当前边界：固定 resolution 的规则网格、静态碰撞 chunk；没有 LOD/流式/分层 splat 材质/可变形地形，地形细分管线没有接入绘制，3DGS/OpenXR 等实验模块也不在主线。未来可以加流式、LOD、GPU 位移、KTX2/PNG 解码、自动验收；这些只是计划。COMPARE 框中的开放世界方案是其它技术背景，未在本引擎实现。

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
