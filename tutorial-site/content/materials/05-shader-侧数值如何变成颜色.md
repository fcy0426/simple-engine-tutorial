---
title: Shader 侧：数值如何变成颜色
slug: shader-侧数值如何变成颜色
chapter: materials
order: 5
summary: 以 shaders/geometry/pbr.slang 为例（Ray Query 共用同一族公式）。
sources:
  - shaders/geometry/pbr.slang:36-44, 266-338, 405-415, 562-626
---
以 `shaders/geometry/pbr.slang` 为例（Ray Query 共用同一族公式）。

## 1. 采样与工作流

```slang title="shaders/geometry/pbr.slang（第 301–338 行：baseColor / MR / Spec-Gloss）"
    float4 baseColor = (material.baseColorTextureSet < 0) ? material.baseColorFactor : baseColorMap.Sample(uv) * material.baseColorFactor;

    float metallic = saturate(material.metallicFactor);
    float roughness = clamp(material.roughnessFactor, 0.04, 1.0);

    // ── Metallic-roughness / spec-gloss texture (binding 2) ─────────────────
    // glTF packs roughness in G and metallic in B, and the material factors
    // MULTIPLY the texel. This binding was declared but never sampled, so every
    // asset's MR map was ignored on the raster path: a metal panel rendered as
    // uniform as its flat factor said, no matter what the artist painted into it.
    // Spec-gloss assets use the same texel differently -- RGB is the specular
    // colour, A the glossiness -- and are handled in the same branch, because
    // that workflow selects this very binding for its texture.
    // ── 金属-粗糙 / 规格-光泽贴图（绑定 2）──
    // glTF 把粗糙度放在 G、金属度放在 B，材质的系数与纹素相乘。这个绑定此前**声明了却从没
    // 采样过**，因此光栅路径上每个资产的 MR 贴图都被忽略：一块金属板渲染得和它的扁平系数
    // 一样均匀，与美术画进去的东西无关。规格-光泽资产用同一个纹素表达别的含义——RGB 是镜面
    // 颜色、A 是光泽度——在同一个分支里处理，因为该工作流选中的正是这个绑定。
    float3 specGlossF0 = float3(1.0);
    if (material.physicalDescriptorTextureSet >= 0)
    {
        const float4 texel = metallicRoughnessMap.Sample(uvMR);
        if (material.useSpecGlossWorkflow != 0)
        {
            // Spec-gloss: F0 IS the texel colour (no 0.04 factor -- that is the
            // metal-roughness convention, and mixing the two is what used to turn
            // these materials matte when the colour was folded in).
            // 规格-光泽：F0 **就是**纹素颜色（不乘 0.04——那是金属-粗糙的约定；混用两种
            // 约定正是以前把颜色乘进去后这些材质变哑的原因）。
            specGlossF0 = saturate(texel.rgb);
            roughness   = clamp(1.0 - texel.a * material.glossinessFactor, 0.04, 1.0);
        }
        else
        {
            metallic  = saturate(metallic * texel.b);
            roughness = clamp(roughness * texel.g, 0.04, 1.0);
        }
    }
```

两套工作流互斥，但共用同一个纹理绑定。注意 metallic-roughness 里 **G 是粗糙度、B 是金属度**；这是 glTF 的约定，和随便找一张 ORM 贴图时的通道顺序容易混淆。

## 2. F0、金属与电介质

```slang title="shaders/geometry/pbr.slang（第 405–415 行：F0）"
    float3 dielectricF0 = (material.useSpecGlossWorkflow != 0)
                              ? saturate(specGlossF0 * material.specularFactor)
                              : saturate(float3(0.04, 0.04, 0.04) * material.specularFactor);
    // A metal's F0 IS its base colour, so the dielectric factor above can never
    // reach it -- which is why "Specular" looked dead the moment a stone had its
    // metallic set to 1. Metals get their own scale; both default to 1, so nothing
    // changes until someone turns one of them.
    // 金属的 F0 就是基色，上面那个电介质系数永远够不到它——"石头金属度设成 1 之后
    // Specular 就死了"正是这个原因。金属有自己的缩放；两者默认都是 1，没人动之前画面不变。
    float3 metalF0 = saturate(baseColor.rgb * material.metalSpecular);
    float3 F0 = lerp(dielectricF0, metalF0, metallic);
```

- 电介质的 F0 约为 0.04，再乘 `KHR_materials_specular` 的强度与色调；
- 金属的 F0 就是基色，`metalSpecular` 是引擎给“金属镜面强度”留的独立旋钮；
- 虹彩扩展随后会按薄膜厚度与视角，对 F0 乘上干涉色；
- 清漆（clearcoat）不是混合进这层 F0，而是独立计算一个 0.04 电介质的第二 GGX lobe；绒毛（sheen）走 Charlie NDF。

## 3. 法线与双面

法线贴图采样为 `[0,1]`，解码成 `[-1,1]` 后先乘 XY 的 `normalScale`（来自 `matUvRot2.y`），再归一化。切线基的 T/B/N 构造成本发生在顶点之后、片元之中：

- tangent 来自 glTF 的 `TANGENT` 属性；
- 如果资产没写，加载时用 **MikkTSpace** 从位置/法线/UV 生成；
- B 的符号由切线的 `w`（手性）决定；
- 双面时用 `SV_IsFrontFace` 翻转法线和切线基，否则背面每盏灯都会 `N·L < 0` 而发黑。

这也是旧版“只关背面剔除”为什么看起来更糟：几何可见了，但光照进入了错误的半球。

## 4. 视差遮蔽（POM）

height 绑定启用且 `matUvRot2.z > 0` 时，在采样 base/normal/MR 之前先沿视线偏移 UV：

```slang title="shaders/geometry/pbr.slang（第 266–300 行：POM）"
    const float parallaxDepth = max(ubo.matUvRot2.z, 0.0);
    if (parallaxDepth > 0.0)
    {
        const float3 Ng = normalize(input.Normal);
        const float3 Tg = normalize(input.Tangent.xyz - Ng * dot(Ng, input.Tangent.xyz));
        const float3 Bg = cross(Ng, Tg) * (input.Tangent.w >= 0.0 ? 1.0 : -1.0);
        const float3 Vg = normalize(ubo.camPos.xyz - input.WorldPos);
        const float3 Vt = float3(dot(Vg, Tg), dot(Vg, Bg), dot(Vg, Ng));

        // Offset-limiting: the shift is bounded by the depth, so a grazing view
        // cannot walk the lookup off the texture.
        // 偏移限制：位移以深度为上限，掠射视角不会把采样点带出贴图。
        const int   steps    = 16;
        float2      maxShift = (Vt.xy / max(abs(Vt.z), 0.20)) * (parallaxDepth * 4.0);
        maxShift             = float2(-maxShift.x, maxShift.y);   // V axis is flipped V 轴翻转
        float2 delta         = maxShift / float(steps);
        float2 cur           = uv;
        float  layer         = heightMap.Sample(cur).r;
        float  depth         = 0.0;
        for (int i = 0; i < steps; ++i)
        {
            float layerDepth = 1.0 - depth;
            if (layer >= layerDepth) { break; }
            depth += 1.0 / float(steps);
            cur += delta;
            layer = heightMap.Sample(cur).r;
            if (depth >= 1.0) { break; }
        }
        const float2 parallaxOffset = cur - uv;
        uv   += parallaxOffset;
        uvN  += parallaxOffset;
        uvMR += parallaxOffset;
        uvO  += parallaxOffset;
        uvE  += parallaxOffset;
    }
```

几个设计细节：

- 步进用的是**几何法线**构造的切线基，而不是法线贴图——否则采样法线的位置会被它自己决定；
- 偏移限制到深度相关范围，掠射角不会把采样点带到贴图外；
- 16 步是固定值，性能和“砖缝的立体感”之间的折中；深度 0 时整段跳过，不花纹理采样；
- POM 目前**只用于光栅**。Ray Query 路径没有对应的 UV 位移，同一材质在两条路径下的深度感可能不同。

## GGX 与多 lobe

直接光部分由 `lighting_utils.slang` 的 `evaluateLight()` 计算。主波瓣是 GGX/Trowbridge-Reitz 的 D、高度相关的 Smith G（各向同性或各向异性版本）与 Schlick Fresnel；粗糙度会被钳到至少 0.04，避免镜面变成 Dirac δ。清漆、绒毛、各向异性与虹彩都在此基础上叠加：

| lobe | 公式核心 | 出现条件 |
|---|---|---|
| 主镜面 | GGX D + Smith V + Fresnel Schlick | 所有非 unlit 材质 |
| 各向异性 | 沿切线/副切线两轴不同的 alpha，DFG 也分轴 | `anisotropyStrength > 0` |
| 清漆 | 独立 GGX，粗糙度独立，固定 0.04 电介质 F0 | `clearcoatFactor > 0` |
| 绒毛 | Charlie NDF，偏漫反射的边缘光 | `sheenColor > 0` |
| 虹彩 | 薄膜干涉色调乘到 F0，随视角/厚度变化 | `iridescenceFactor > 0` |

在环境光部分，代码用 Karis 的 `EnvBRDFApprox` 解析拟合替代预计算 BRDF LUT：它直接返回 `F0 * A + B`，只需两个解析式。环境立方图的 mip 布局则是：前 `maxMip` 个 mip 按粗糙度做 GGX 预过滤，最后一个 mip 是余弦卷积得到的辐照度。反射方向在两者之间按粗糙度插值，产生从镜面到漫反射的连续过渡。

```slang title="shaders/geometry/pbr.slang（第 562–626 行：各向异性、清漆、绒毛的直接光）"
        if (useAniso)
        {
            // ── Anisotropic specular (brushed metal, hair, satin) ───────────
            // The isotropic lobe assumes the microfacets are statistically round;
            // a brushed surface has them stretched along one direction, so the
            // highlight becomes a streak that follows the tangent. Same BRDF, two
            // roughnesses instead of one.
            // ── 各向异性高光（拉丝金属、头发、缎面）──
            // 各向同性波瓣假设微表面在统计上是圆的；拉丝表面把微表面沿一个方向拉长，
            // 高光因此变成沿切线方向的一条光带。同一个 BRDF，用两个粗糙度而不是一个。
            const float3 H      = normalize(V + le.L);
            const float  NdotVc = max(dot(N, V), 0.0);
            const float  NdotH  = saturate(dot(N, H));
            const float  HdotV  = saturate(dot(H, V));
            const float  Dc     = D_GGXAniso(NdotH, dot(anisoT, H), dot(anisoB, H), atAniso, abAniso);
            const float  Vc     = V_GGXAniso(NdotVc, le.NdotL, dot(anisoT, V), dot(anisoB, V),
                                             dot(anisoT, le.L), dot(anisoB, le.L), atAniso, abAniso);
            const float3 F      = FresnelSchlick(HdotV, F0);
            specularLighting += Dc * Vc * F * le.radiance * le.NdotL;
            const float3 kD     = (1.0 - F) * (1.0 - metallic);
            diffuseLighting  += kD * albedo / PI * le.radiance * le.NdotL;
        }
        else
        {
            accumulateLighting(le, N, V, albedo, metallic, roughness, F0,
                               diffuseLighting, specularLighting);
        }

        if (!le.valid) { continue; }

        // ── Clearcoat: a second, smoother specular layer on top ─────────────
        // Own GGX lobe with its own roughness and a fixed 0.04 dielectric F0,
        // scaled by the coat weight. This is what makes lacquer read as a
        // separate skin over the pigment instead of "shinier paint".
        // ── 清漆：叠在上面的一层更光滑的高光 ──
        // 自带 GGX 波瓣、自带的粗糙度，以及固定的 0.04 电介质 F0，再乘清漆权重。
        // 正是这一点让车漆读作颜料之上的一层独立表皮，而不是"更亮的漆"。
        if (coatFactor > 0.0)
        {
            const float3 H     = normalize(V + le.L);
            const float  NdotH = saturate(dot(N, H));
            const float  HdotV = saturate(dot(H, V));
            const float  NdotVc = max(dot(N, V), 0.0);
            const float  Dc    = DistributionGGX(NdotH, coatRoughness);
            const float  Gc    = GeometrySmith(NdotVc, le.NdotL, coatRoughness);
            const float  Fc    = 0.04 + 0.96 * pow(1.0 - HdotV, 5.0);
            const float  spec  = (Dc * Gc * Fc) / max(4.0 * NdotVc * le.NdotL, 0.0001);
            coatLighting += spec * le.radiance * le.NdotL * coatFactor;
        }

        // ── Sheen: the grazing-angle glow of cloth ──────────────────────────
        // Charlie NDF + the Estevez-Kulla visibility term. Velvet and felt are
        // defined by this rim; without it they render as flat painted plastic.
        // ── 光泽：织物在掠射角上的那层辉光 ──
        // Charlie NDF + Estevez-Kulla 可见性项。丝绒与毛毡的质感就是这圈边缘光定义的；
        // 少了它，它们看起来只是涂了漆的塑料。
        if (hasSheen)
        {
            const float3 H      = normalize(V + le.L);
            const float  NdotH  = saturate(dot(N, H));
            const float  NdotVc = max(dot(N, V), 0.0);
            const float  Ds     = CharlieD(NdotH, sheenRough);
            const float  vis    = 1.0 / max(4.0 * (le.NdotL + NdotVc - le.NdotL * NdotVc), 0.0001);
            sheenLighting += sheenColor * Ds * vis * le.radiance * le.NdotL;
        }
```

<!-- raw -->
<div class="lab-card" data-lab="ggx">
  <div class="lab-head"><span class="lab-tag">LAB · GGX</span><span class="lab-title">粗糙度如何改变高光波瓣</span><span class="lab-note">概念演示 · 不是引擎截图</span></div>
  <div class="lab-body">
    <div class="lab-canvas-wrap"><canvas data-ggx-canvas width="540" height="250"></canvas><span class="lab-badge tr">D(θ) = α² / (π ((N·H)²(α²−1)+1)²)</span></div>
    <div class="lab-controls">
      <div class="lab-control">
        <label for="ggx-roughness">roughness <output data-ggx-out>0.35</output></label>
        <input id="ggx-roughness" data-ggx-input type="range" min="0.04" max="1" step="0.01" value="0.35">
      </div>
      <div class="lab-control">
        <label for="ggx-alpha">α = roughness² <output data-ggx-alpha>0.1225</output></label>
        <span style="display:block;height:4px;border-radius:99px;background:linear-gradient(90deg,var(--accent),var(--accent-2));opacity:.35"></span>
      </div>
      <div class="lab-readout" data-ggx-readout></div>
    </div>
  </div>
</div>
<!-- /raw -->

> [!NOTE] 实验看什么
> 当 roughness 从 0.04 增加到 1，半高宽急剧变宽、峰值下降。这就是“粗糙表面高光散开”的数学本体。引擎在直接光、清漆、各向异性波瓣里使用不同参数的同族 GGX；IBL 则把粗糙度映射到预过滤立方图的 mip。


<!-- raw -->
<figure class="diagram">
  <div class="diagram-head"><span class="diagram-kicker">数学原理图 · BRDF</span><strong class="diagram-title">GGX：视线、光线与半程向量</strong></div>
  <svg class="diagram-svg" viewBox="0 0 800 440" role="img" aria-label="GGX 半程向量与微表面几何关系图">
<title>GGX 半程向量与粗糙度波瓣</title>
<defs><marker id="ggxArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 Z" fill="var(--accent-2)"/></marker></defs>
<line x1="60" y1="320" x2="740" y2="320" stroke="var(--border-strong)" stroke-width="2"/>
<path d="M270 320 Q380 180 490 320 Z" fill="var(--accent-warm)" fill-opacity="0.15" stroke="var(--accent-warm)" stroke-width="1.5" stroke-dasharray="4 4"/>
<line x1="380" y1="320" x2="380" y2="75" stroke="var(--accent-2)" stroke-width="2.5" marker-end="url(#ggxArrow)"/>
<line x1="380" y1="320" x2="227" y2="137" stroke="var(--accent-2)" stroke-width="2" marker-end="url(#ggxArrow)"/>
<line x1="380" y1="320" x2="555" y2="146" stroke="var(--accent-2)" stroke-width="2" marker-end="url(#ggxArrow)"/>
<line x1="380" y1="320" x2="439" y2="102" stroke="var(--purple)" stroke-width="2" marker-end="url(#ggxArrow)"/>
<circle cx="380" cy="320" r="4.5" fill="var(--text)"/>
<text x="393" y="92" fill="var(--text)" font-size="16" font-weight="700">N</text>
<text x="197" y="132" fill="var(--text)" font-size="16" font-weight="700">V</text>
<text x="568" y="142" fill="var(--text)" font-size="16" font-weight="700">L</text>
<text x="452" y="103" fill="var(--purple)" font-size="16" font-weight="700">H</text>
<text x="564" y="238" fill="var(--muted)" font-size="13">D_GGX 波瓣（粗/细由 roughness 控制）</text>
<text x="62" y="365" fill="var(--text-2)" font-size="15" font-family="Consolas,monospace">H = normalize(V + L)</text>
<text x="62" y="392" fill="var(--text-2)" font-size="15" font-family="Consolas,monospace">D = α² / [π((N·H)²(α²−1)+1)²]</text>
<text x="62" y="419" fill="var(--text-2)" font-size="15" font-family="Consolas,monospace">F = F0 + (1−F0)(1−V·H)⁵</text>
</svg>
  <figcaption><b>怎么读：</b>这是 GGX 微表面模型的一半几何关系。紫色 <b>H</b> 是视线与光线的半程向量：法线分布 <b>D</b> 用 <b>N·H</b>，Fresnel <b>F</b> 用 <b>V·H</b>；<b>N·L</b> 仍决定光是否照到表面。橙色轮廓是粗糙度改变后的高光波瓣——粗糙度同时影响直接光波瓣和 IBL 的预过滤 mip，不是单纯“把高光颜色弄糊”。本引擎的 pbr.slang / pbr_utils.slang 会把 D、G、F、NdotL 与阴影相乘后再累加到 HDR。公式是针对本图的教学写法，具体代码以源码坐标为准。</figcaption>
</figure>
<!-- /raw -->

## 从官方教程走到这一页

官方 [PBR Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Loading_Models/05_pbr_rendering.html) 与 [Lighting Models](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Lighting_Materials/02_lighting_models.html) 已经介绍 BRDF 直觉；本页是沿 `pbr.slang` 走采样→F0→法线→POM→GGX 多 lobe 的阅读。先修：法线/切线空间、金属度-粗糙度工作流、Fresnel 与 NDF。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面讨论的是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库的实测结果。**
>
> - **Blinn-Phong/Beckmann/Ashikhmin 等传统镜面模型**：便宜、容易调参；但缺少能量守恒/微表面直觉，和金属度-粗糙度工作流不完全一致。
> - **漫反射 Lambert 或 Burley/Disney diffuse**：Burley 更好地保留粗糙表面的能量感，计算更贵；本引擎主 diffuse 仍是较简单的形式。
> - **LTC/球谐或实测 BRDF 数据**：适合特定材质或探针表达，但准备和集成更复杂。
>
> **为什么本引擎没有采用、会遇到什么**：本引擎采用 GGX 家族来统一直接光和 IBL，追求可读与一致，而不是实现所有物理效果。各向异性/清漆/绒毛要单独接入环境光时缺少完整的 split-sum DFG，因此使用弯折反射、rim 等近似；POM 在掠射和轮廓处也会失真。当前没有多重散射补偿或完整 LTC。


> [!FUTURE] 如果继续扩展这个引擎
> 可以用 LTC 改善面光源，或增加多重散射项、准确的 DFG LUT；先建立同一场景的多 lobe 对照和能量守恒检查。还要处理 Ray Query 与 Raster 两边不同调用点，避免一边更新。

## 读完自检

- 金属为什么没有明显 diffuse？F0 在这里由什么决定？
- 为什么粗糙度不仅决定“颜色”，还会决定环境探针采样和 mip？

## 回到代码：按这个顺序

1. 从 `shaders/geometry/pbr.slang` 的材质读取开始，跟到 baseColor、metallic/roughness、normal、F0 的处理；重点找 `DistributionGGX`、`GeometrySmith`、`FresnelSchlick`。
2. 在 `shaders/common/pbr_utils.slang` 查这些 helper 与 IBL 近似，确定哪些是共享代码、哪些是 Raster 独有的调用。
3. 修改前用固定灯光/材质抓基线；改完检查相同材质在 Ray Query 路径是否也变化。若只想改 Raster，明确在 UI 或文档标成单路径能力。
