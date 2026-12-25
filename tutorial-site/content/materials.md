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

## 章导读：从 glTF 字段到屏幕上的能量

官方 [PBR Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Loading_Models/05_pbr_rendering.html)、[Lighting Models](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Lighting_Materials/02_lighting_models.html) 和 [GLTF/KTX2](https://docs.vulkan.org/tutorial/latest/15_GLTF_KTX2_Migration.html) 分别介绍了材质、光照模型和资产格式；官方示例停在“一个模型用几个纹理与参数渲染”。这一章把一个材质从 glTF 到屏幕上颜色的全部路程拆开：资产字段是什么、场景覆写怎样叠加、CPU 怎样把数据放进 128 B push constant 和逐实体 UBO、shader 怎样采样并求 BRDF，以及各向异性/清漆/绒毛/透射这些扩展各自的边界。

先修：glTF 材质（metallic-roughness）、纹理采样、法线/切线空间、Fresnel 与 GGX 的直觉，以及描述符/UBO 的基本用法。推荐路线：[一句话架构](materials/01-一句话架构.md) → [第一层：资产数据](materials/02-第一层material-里的资产数据.md) → [第二层：场景覆写](materials/03-第二层场景覆写.md) → [CPU 到 GPU](materials/04-从-cpu-到-gpu128-字节的艺术.md) → [Shader 侧](materials/05-shader-侧数值如何变成颜色.md)；随后按兴趣读 [各向异性/清漆/绒毛](materials/06-各向异性清漆与绒毛如何进入环境光.md)、[透射与玻璃](materials/07-透射玻璃与光栅光追的边界.md)、[一次修改的时间线](materials/08-一个真实材质从面板修改到屏幕的时间线.md)、[尚未打通的地方](materials/09-尚未打通-需要核实的地方.md) 与 [新增参数](materials/10-如果我要新增一个-pbr-参数.md)。任何一节都不要跳过：资产的默认值、覆写位、对齐和两条路径的消费共同决定最终画面。

本引擎的材质是固定字段 + 若干 glTF/KHR 扩展 + 24 个可覆写参数，不是通用节点材质图。这样 UI 与两条 shader 可以共享语义，但新扩展往往需要修改结构、上传和两条 shader；Ray Query 的材质表/纹理表与 Raster 的 descriptor 集是两条不同的访问路线。阴影/直接光公式在本章前已经讲过，与本章的材质 BxDF 相互依赖。未来可加 LTC、多重散射、完整 DFG LUT、透明厚度校正、schema 驱动代码生成或更可靠的两路径验证。上述都是方向，不是已经接好的功能；文中所有 COMPARE 框是通用技术背景，不应当作本引擎的承诺。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“一句话架构”到“如果我要新增一个 PBR 参数”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="materials-一句话架构.html"><b><span class="num">01</span>一句话架构</b><small>用“一个材质参数”的主线看懂整章：资产/规范默认、场景覆写、GPU 上传与两条 shader 路径如何接在一起。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="materials-第一层material-里的资产数据.html"><b><span class="num">02</span>第一层：Material 里的资产数据</b><small>ProcessMaterials() 在 src/scene/model_loader.cpp 中把每个 tinygltf::Material 转换成一个 Material。解析遵循一个重要原则：…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="materials-第二层场景覆写.html"><b><span class="num">03</span>第二层：场景覆写</b><small>src/scene/pbr_overrides.h 中的 PbrMaterialOverrides 是按材质保存的一组“启用位 + vec4 值”。共 24 个可覆写参数，全部由 PbrParam…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="materials-从-cpu-到-gpu128-字节的艺术.html"><b><span class="num">04</span>从 CPU 到 GPU：128 字节的艺术</b><small>Vulkan 规范只保证 128 字节 push constant。MaterialProperties（C++）与 PushConstants（Slang）把这一块用满：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="materials-shader-侧数值如何变成颜色.html"><b><span class="num">05</span>Shader 侧：数值如何变成颜色</b><small>以 shaders/geometry/pbr.slang 为例（Ray Query 共用同一族公式）。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="materials-各向异性清漆与绒毛如何进入环境光.html"><b><span class="num">06</span>各向异性、清漆与绒毛如何进入环境光</b><small>直接光有灯和阴影，环境光没有“每个光源”可循环，因此扩展 lobe 在 IBL 里要单独处理：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="materials-透射玻璃与光栅光追的边界.html"><b><span class="num">07</span>透射、玻璃与光栅/光追的边界</b><small>transmissionFactor &gt; 0.2 的材质在光栅侧进入混合通道。混合只能“染色”已有画面，不能折射，所以 pbr.slang 增加了一段屏幕空间折射：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="materials-一个真实材质从面板修改到屏幕的时间线.html"><b><span class="num">08</span>一个真实材质从面板修改到屏幕的时间线</b><small>假设你在面板里把某个 Sponza 材质的 roughness 从 0.8 拖到 0.3：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="materials-尚未打通-需要核实的地方.html"><b><span class="num">09</span>尚未打通 / 需要核实的地方</b><small>源码和设计文档并不总一致，材质部分尤其明显。当前可以确认的边界：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="materials-如果我要新增一个-pbr-参数.html"><b><span class="num">10</span>如果我要新增一个 PBR 参数</b><small>在 PbrParam 枚举与 kPbrParams 表中登记（JSON 键、显示名、类型、范围）； 在 Material::AssetValue 中为它返回基准值； 决定它放 MaterialPr…</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。从资产默认值与场景覆写，到 GPU 常量与 shader 消费；再读扩展 lobe、玻璃边界与新增参数流程。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
