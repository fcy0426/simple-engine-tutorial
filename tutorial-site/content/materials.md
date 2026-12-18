---
title: 材质系统：从 glTF 到像素
slug: materials
order: 5
part: 渲染
summary: 一块表面怎样从 glTF 的 JSON 变成 GPU 常量、纹理采样和 GGX 波瓣？这一章拆开材质的三层数据、两条绑定路径、24 个可覆写参数与多 lobe PBR，并解释法线、视差、各向异性、清漆和玻璃。
level: 进阶
tags: [PBR, glTF, 材质, 描述符]
sources:
  - src/scene/model_loader.h:51-359
  - src/scene/model_loader.cpp:578-1449
  - src/scene/pbr_overrides.h:1-398
  - shaders/common/common_types.slang:1-343
  - shaders/common/pbr_utils.slang:1-199
  - shaders/geometry/pbr.slang:36-44, 266-338, 405-415, 562-626
  - src/render/renderer_rendering.cpp:1214-1506, 1689-1820
  - src/render/renderer_ray_query.cpp:2640-2746
---
材质是渲染器里最容易“看起来很多、实际很乱”的部分：glTF 规范、扩展、资产默认值、编辑器覆写、光栅描述符集、光追材质表、push constant 限制、纹理热替换……每个环节都在改同一块表面的数据。这一章只抓主线：**一份数据如何被解析、覆写、打包，最后在两套 shader 里得到一致的公式。**
