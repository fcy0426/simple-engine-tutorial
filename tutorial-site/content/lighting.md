---
title: 光照、阴影与环境光
slug: lighting
order: 6
part: 渲染
summary: 灯从哪里来、如何被分块，阴影为什么不再有“太阳专用路径”，HDR 环境探针又是怎样变成能照亮场景的 IBL。这一章把直接光与环境光讲成同一套数据流。
level: 进阶
tags: [光照, 阴影, IBL, Forward+]
sources:
  - src/render/renderer.h:120-287, 293-439
  - src/render/renderer_rendering.cpp:1830-1994
  - src/render/renderer_resources.cpp:3335-3517, 3644-3892
  - shaders/common/shadow_utils.slang:1-257
  - shaders/common/lighting_utils.slang:1-119
  - shaders/common/common_types.slang:1-343
  - src/render/scene_environment.h:1-181
  - shaders/common/pbr_utils.slang:1-199
  - shaders/geometry/pbr.slang:500-590
  - shaders/raytracing/ray_query.slang:1520-1675
  - src/render/render_features.h:1-216
---
光照在引擎里不是一个单独的“光照 Pass”，而是三条汇合的数据流：**逐帧灯光列表、统一阴影算法、环境探针**。它们在 Raster 与 Ray Query 中使用不同的执行方式，但输入必须是同一份。

## 章导读：把灯、阴影、环境放进同一套光

官方 [Lighting and Materials](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Lighting_Materials/01_introduction.html) 从经典光照模型讲到实现；[Shadows](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Lighting_Materials/07_shadows.html) 用阴影贴图；[Forward+ Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/ForwardPlus_Rendering.html) 讨论灯多时怎样分块；[Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 则给 TLAS 与光追。这一章把四者接起来：先从资产与场景提取灯（01），认清 GPU 的 LightData（02），看四种灯如何统一求直接光（03），再把阴影从“太阳专用”变成共享的 TLAS 可见性（04），最后用 SceneEnvironment/IBL 处理环境（05）、用两个一致性检查（06）和排障顺序（07）收束。

推荐路径：[灯从哪里来](lighting/01-灯从哪里来.md) → [LightData](lighting/02-一张-lightdata-包含什么.md) → [直接光](lighting/03-直接光统一的光源求值.md) → [阴影](lighting/04-阴影同一算法两种-tlas-适配器.md) → [环境/IBL](lighting/05-环境天空探针与-ibl-是三个旋钮.md) → [同一开关保证](lighting/06-两道同一开关的保证.md) → [排障顺序](lighting/07-排查光照问题的顺序.md)。先修是 Lambert/GGX 直觉、Fresnel、纹理 LOD 与 TLAS；各节都假设你能把材质与 BRDF 作为“积木”，把灯数据作为“输入”。

本引擎的取舍：当前主线阴影统一经 Ray Query，不使用 CSM/阴影贴图；“共享算法”不等于“共享循环”，Raster 的分块光照与 Ray Query 的循环仍要各自维护。IBL 是预过滤环境图 + 近似几何项，不是真实全局光照；灯单位与曝光没有标准化。未来可比较 CSM/PCSS、面积光、SH、动态 IBL 或统一灯循环生成器。以上都是方向，不是本引擎已做过的实验；每页的 COMPARE 框讨论通用替代方案，不属于当前实现。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“灯从哪里来”到“排查光照问题的顺序”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="lighting-灯从哪里来.html"><b><span class="num">01</span>灯从哪里来</b><small>ExtractedLight（src/scene/model_loader.h）是 CPU 侧每盏灯的表示，字段包括：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="lighting-一张-lightdata-包含什么.html"><b><span class="num">02</span>一张 LightData 包含什么</b><small>LightData 在 src/render/renderer.h 中定义，布局与 shaders/common/common_types.slang 对齐：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="lighting-直接光统一的光源求值.html"><b><span class="num">03</span>直接光：统一的光源求值</b><small>沿着 evaluateLight → 阴影可见性 → BRDF 累加的顺序读完一次直接光，并对照 Ray Query 自己的直接光循环，弄清哪些代码真正共享、哪些是各自实现。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="lighting-阴影同一算法两种-tlas-适配器.html"><b><span class="num">04</span>阴影：同一算法，两种 TLAS 适配器</b><small>阴影算法的唯一实现在 shaders/common/shadow_utils.slang。它定义了一个接口：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="lighting-环境天空探针与-ibl-是三个旋钮.html"><b><span class="num">05</span>环境：天空、探针与 IBL 是三个旋钮</b><small>环境状态集中在 SceneEnvironment（src/render/scene_environment.h）：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="lighting-两道同一开关的保证.html"><b><span class="num">06</span>两道“同一开关”的保证</b><small>阴影字段与环境状态都要从唯一状态源写入两条渲染路径；本页给出在源码与画面中核对这两个“同一”的具体步骤。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="lighting-排查光照问题的顺序.html"><b><span class="num">07</span>排查光照问题的顺序</b><small>遇到“场景变黑 / 阴影消失 / 环境没反应”时，按这个顺序检查，比盲改 shader 快：</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。从灯源数据到 LightData，再进入统一直接光、阴影、IBL 与两个一致性检查；结尾是排查顺序。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
