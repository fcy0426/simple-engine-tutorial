---
title: 材质系统：从 glTF 到像素
slug: materials
order: 5
part: 渲染
summary: 一块表面怎样从 glTF 的 JSON 变成 GPU 常量、纹理采样和 GGX 波瓣？这一篇拆开材质的三层数据、两条绑定路径、24 个可覆写参数与多 lobe PBR，并解释法线、视差、各向异性、清漆和玻璃。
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

材质是渲染器里最容易“看起来很多、实际很乱”的部分：glTF 规范、扩展、资产默认值、编辑器覆写、光栅描述符集、光追材质表、push constant 限制、纹理热替换……每个环节都在改同一块表面的数据。这一篇只抓主线：**一份数据如何被解析、覆写、打包，最后在两套 shader 里得到一致的公式。**

## 一句话架构

材质有“**两个层**”和“**一次选择**”：

<!-- raw -->
<div class="flow">
  <div class="flow-step"><b>Spec 默认值</b><small>Material 字段初值</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>资产扩展</b><small>tinygltf 解析 + 手工读 KHR_*</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step hot"><b>场景覆写</b><small>PbrMaterialOverrides<br>编辑器修改</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step cyan"><b>GPU</b><small>push constant + UBO<br>或 MaterialData 表</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step green"><b>Shader</b><small>pbr.slang / ray_query.slang</small></div>
</div>
<!-- /raw -->

注意“资产默认 → 覆写”之间没有全局材质模板：早期设计里的引擎级模板已被移除。现在 **资产或规范给出的值就是基准**，场景窗口只负责把用户显式改过的参数盖上去。

## 第一层：Material 里的资产数据

`ProcessMaterials()` 在 `src/scene/model_loader.cpp` 中把每个 `tinygltf::Material` 转换成一个 `Material`。解析遵循一个重要原则：**扩展不存在时，字段初值就是规范默认值；读取函数只在文件真的写了该字段时覆盖它**。下面这些扩展有专门的读取：

| glTF / KHR 扩展 | 进入 `Material` 的内容 | 备注 |
|---|---|---|
| 核心 metallic-roughness | baseColorFactor、metallicFactor、roughnessFactor、emissiveFactor、alphaMode、alphaCutoff、doubleSided | tinygltf 解析核心，引擎读取 |
| `KHR_materials_emissive_strength` | `emissiveStrength` | 没有该扩展时引擎会用一个小系数（历史兼容），不是 1 |
| `KHR_materials_transmission` | `transmissionFactor` | > 0.2 的物体在光栅侧进入透明/折射处理 |
| `KHR_materials_clearcoat` | `clearcoat`、`clearcoatRoughness` | 独立的清漆 GGX lobe |
| `KHR_materials_sheen` | `sheenColor`、`sheenRoughness` | Charlie NDF 的织物边缘光 |
| `KHR_materials_specular` | `specularStrength`、`specularColor` | 电介质的 F0 强度与色偏 |
| `KHR_materials_ior` | `ior` | 折射率 |
| `KHR_materials_anisotropy` | `anisotropyStrength`、`anisotropyRotation` | GGX 各向异性 |
| `KHR_materials_iridescence` | factor / IOR / 厚度上下限 | 薄膜干涉，作用在 F0 上 |
| `KHR_materials_volume` | `thicknessFactor`、`attenuationColor`、`attenuationDistance` | 光追厚玻璃用 |
| `KHR_materials_dispersion` | `dispersion` | 光追色散，按波长取不同 IOR |
| `KHR_materials_unlit` | `unlit` | 只凭存在与否生效 |
| `KHR_materials_pbrSpecularGlossiness` | spec-gloss 纹理、glossiness | 与 metallic-roughness 互斥的工作流 |

每个材质还有一个 **稳定 UUID**：优先读 `extras.materialUuid`，没有就退回材质名哈希。编辑器覆写与贴图替换都按 UUID 存在 JSON 里，所以只要美术给资产盖了 id，重命名材质不会丢外观。

> [!NOTE] 为什么不用“解析后的数值”反推扩展是否写了
> `metallicFactor = 1` 既是默认值，也可能是美术真的写的 1；引擎不能从数值区分“说了”和“没说”。所以材质覆写是否覆盖该参数，取决于 `PbrMaterialOverrides.enabled` 这一位，而不是值是否等于默认。扩展解析则按 `extensions.find(...)` 是否存在。

### 纹理槽与工作流

一个 PBR 材质有 5 个来自 glTF 的纹理槽：

| 槽 | 用途 | 绑定 / 机制 |
|---|---|---|
| base colour | RGB 基色 / A 透明度 | 光栅 descriptor set 的 binding 1；光追纹理表 |
| normal | 切线空间法线 | 绑定 3 |
| metallic-roughness 或 spec-gloss | MR：G 粗糙度、B 金属度；SpecGloss：RGB 镜面色、A 光泽度 | 绑定 2 |
| occlusion | 环境光遮蔽（AO） | 绑定 4 |
| emissive | 自发光 | 绑定 5 |
| **height**（引擎扩展） | 视差遮蔽的高度场 | 绑定 15；glTF 没有这个槽，由编辑器/贴图存档赋值 |

height 槽是 PBR 管线自带的引擎扩展，而不是 `KHR_texture_transform` 或其他 glTF 材质扩展。`SetMaterialTexture(name, 5, ...)` 可以给材质换高度图。

双面材质（`doubleSided = true`）是 **管线状态** 而不是着色器参数：

- 光栅侧为它准备单独的“不剔除”PBR 管线变体；
- 片元用 `SV_IsFrontFace` 判断当前看到的是否背面，背面时翻转几何法线与切线基；
- 双面物体不参与深度预通道，否则共面的背面卡片在预通道就输掉等深测试，出现“只显示一半”。

## 第二层：场景覆写

`src/scene/pbr_overrides.h` 中的 `PbrMaterialOverrides` 是按材质保存的一组“启用位 + vec4 值”。共 **24** 个可覆写参数，全部由 `PbrParam` 枚举集中登记：

```cpp title="PbrParam（src/scene/pbr_overrides.h）"
enum class PbrParam : int
{
    BaseColor = 0, Metallic, Roughness,
    Specular, SpecularColour, MetalSpecular,
    Clearcoat, ClearcoatRoughness, SheenColour, SheenRoughness,
    Emissive, EmissiveStrength, Transmission, Ior,
    AlphaCutoff, Unlit,
    Anisotropy, AnisotropyRotation,
    Iridescence, IridescenceIor, IridescenceThicknessMin, IridescenceThicknessMax,
    NormalScale, ParallaxHeight,
    Count
};
```

每一个参数在 `kPbrParams` 里都有 JSON 键、显示名、类型（标量 / 颜色 / 开关）与滑杆范围。编辑器、JSON 序列化、重置和参数编辑本身不各自写一遍——它们都从这张表驱动。是否真正生效，取决于 `ModelLoader::AssetValue`（取规范默认/资产值）→ `Material::EffectiveValue`（若覆写启用则返回覆写值，否则返回基准值）这条求值链。

覆盖值和贴图替换都保存到可读的 JSON（例如 `saves/scene_material_overrides.json`、`saves/material_textures.json`）。保存比较使用容差，避免一次 JSON 往返导致浮点数差一个 ULP，从而每帧都判定“被编辑过”而重写文件。

### 编辑器里的材质面板

`ImGuiSystem::DrawMaterialPanel()` 做的事可以概括为：

1. 列出当前场景实际使用的材质（不是“进程里加载过的所有材质”）；
2. 每个参数显示三态：资产原值、是否被覆写、是否被用户显式打开；
3. 修改时只调整 `PbrMaterialOverrides`，然后触发材质缓存失效；
4. 贴图区允许对单个槽执行热替换；持久化按“材质稳定 id + 槽位”记录；
5. 顶部有一个“清除资产扩展字段”的动作（旧的模板补偿按钮），用来区分“资产写了”与“引擎默认”。

## 从 CPU 到 GPU：128 字节的艺术

PBR 的每实体材质常量分成两块：

### Push constant：标准 PBR 字段

Vulkan 规范只保证 **128 字节** push constant。`MaterialProperties`（C++）与 `PushConstants`（Slang）把这一块用满：

```cpp title="src/render/renderer.h（节选）"
struct MaterialProperties
{
    glm::vec4 baseColorFactor;   //   0
    glm::vec3 emissiveFactor;    //  16
    float     emissiveStrength;  //  28
    glm::vec3 specularFactor;    //  32
    float     ior;               //  44
    ...
    int       baseColorTextureSet;   // 92，-1 = 没有纹理
    ...
    int       materialFlags;     // 120
    float     metalSpecular;     // 124
};                               // 128
static_assert(sizeof(MaterialProperties) == 128);
```

这里的 `int textureSet` 是一个“有没有纹理”的开关，而不是纹理表索引——光栅侧纹理已绑定在当前实体的 descriptor set 上；光追侧 MaterialData 另有真正的纹理索引。对 `MaterialProperties` 的每个关键字段都有 `offsetof` `static_assert`，与 `common_types.slang` 对齐。没有这些断言，一个字段错位只会让颜色悄悄不对，很难定位。

### Per-entity UBO：装不下的扩展

各向异性、薄膜厚度、体积厚度、色散等放进逐实体 UBO 的 `matExt0` / `matExt1` 两个 `vec4`；光栅与 Ray Query 都使用同样的字段含义、同样的偏移断言。光追侧对应的 `MaterialData` 固定 368 字节，也有一组 `static_assert` 与 `ray_query.slang` 对齐。

> [!WHY] 为什么不全塞进 push constant
> 设备规范保证的上限是 128 字节。引擎在桌面 GPU 上当然可以申请更多，但一旦依赖“本机支持 256 字节”，换到另一块卡就会时好时坏。SimpleEngine 把核心字段放进 128 字节，把扩展搬到已有的逐实体 UBO，是为了让 ABI 可移植、可静态断言；代价是打包代码稍多。

### 两条打包路径

- **Raster**：每个实体一个 descriptor set，绑定 base、MR、normal、occlusion、emissive、光照存储缓冲、反射贴图、TLAS、IBL 立方图、POM 高度图等。`ensureEntityMaterialCache()` 根据 `Material::EffectiveValue` 填充 `MaterialProperties`、`matExt` 与 `matUvRot2`。
- **Ray Query**：场景加载/TLAS 构建时，把所有用到的材质复制为 `MaterialData[]`，贴图写入合并的 `Sampler2D baseColorTex[2048]` 纹理表；`RefreshRayQueryMaterials` 在编辑材质后刷新。纹理表有上限 `RQ_MAX_TEX = 2048`，越界会跳过需要谨慎处理。

两条路径都调用同一个 `Material::EffectiveValue` / `PackUvTransforms`，所以“在编辑器里改清漆值，光栅与光追同时变”是数据结构保证的，不是两处各写一遍的对齐。

## Shader 侧：数值如何变成颜色

以 `shaders/geometry/pbr.slang` 为例（Ray Query 共用同一族公式）。

### 1. 采样与工作流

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

### 2. F0、金属与电介质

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

### 3. 法线与双面

法线贴图采样为 `[0,1]`，解码成 `[-1,1]` 后先乘 XY 的 `normalScale`（来自 `matUvRot2.y`），再归一化。切线基的 T/B/N 构造成本发生在顶点之后、片元之中：

- tangent 来自 glTF 的 `TANGENT` 属性；
- 如果资产没写，加载时用 **MikkTSpace** 从位置/法线/UV 生成；
- B 的符号由切线的 `w`（手性）决定；
- 双面时用 `SV_IsFrontFace` 翻转法线和切线基，否则背面每盏灯都会 `N·L < 0` 而发黑。

这也是旧版“只关背面剔除”为什么看起来更糟：几何可见了，但光照进入了错误的半球。

### 4. 视差遮蔽（POM）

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

### GGX 与多 lobe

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

## 各向异性、清漆与绒毛如何进入环境光

直接光有灯和阴影，环境光没有“每个光源”可循环，因此扩展 lobe 在 IBL 里要单独处理：

- **清漆的环境反射**：用清漆粗糙度映射到 mip，再采样预过滤立方图，按 `EnvBRDFApprox(0.04, coatRoughness, NdotV) * coatFactor` 加回镜面项；不增加额外立方图。
- **绒毛的环境边缘光**：织物在掠射角“甩”出环境光，代码用 `pow(1 - NdotV, 5)` 的 rim 项乘以 sheenColor 与辐照度，归入漫反射侧。
- **各向异性环境光**：没有完整各向异性 split-sum 所需的 3D DFG LUT，因此使用近似——把反射探针采样方向沿切线方向“弯折”，并按两轴 alpha 的几何平均选取 mip。这写在 `pbr_utils.slang` 的 `AnisoBentReflection` 中，文档也明确标注它是近似而非闭式解。
- **虹彩**：先计算薄膜干涉得到的颜色，再乘到 F0 上；因为与视角相关，必须逐像素求值。

## 透射、玻璃与光栅/光追的边界

`transmissionFactor > 0.2` 的材质在光栅侧进入混合通道。混合只能“染色”已有画面，不能折射，所以 `pbr.slang` 增加了一段**屏幕空间折射**：

1. 用视线、法线、IOR 与厚度估算一个屏幕偏移；
2. 对已绑定的场景颜色在偏移处做粗糙度相关的模糊采样；
3. 用基色给背景染色，同时保留表面自身反射，最后用 `transmissionFactor` 插值。

Ray Query 侧则可以直接追踪折射路径：有 Fresnel 选择反射/折射，有 `KHR_materials_volume` 的厚度与 Beer-Lambert 吸收（按 `attenuationColor` 与 `attenuationDistance` 衰减），还有按 650/550/450nm 三个波长分别折射的色散。两条路径在“厚介质内部多次散射/吸收”上不等价：**体积吸收只在 Ray Query 成立**，光栅的玻璃是屏幕空间近似。这就是为什么材质覆写面板里没有把 volume 参数登记为两条路径通用的可调参数。

## 一个真实材质从面板修改到屏幕的时间线

假设你在面板里把某个 Sponza 材质的 `roughness` 从 0.8 拖到 0.3：

1. 面板把 `PbrParam::Roughness` 的覆写启用位打开，值写入 `Material::overrides`；
2. 自动保存标记该场景为脏，并写回 `saves/scene_material_overrides.json`；
3. `Renderer::InvalidateMaterialCaches()` 让该材质的逐实体缓存失效；下一次 UBO 写入用 `EffectiveValue(Roughness)` 重新打包；
4. 光栅路径的下一次 draw 使用新的 UBO；
5. Ray Query 的材质数组在下一次 TLAS/材质上传时刷新（`RefreshRayQueryMaterials` / `RebuildAccelerationStructure` 会限频请求）；面板修改频率高于重建频率时，光追结果会晚几帧，这是刻意的成本控制；
6. 贴图热替换还多一步：解码图像、上传纹理资源、重写该材质所有实体的 descriptor set、请求 Ray Query 贴图表重建。

> [!WHY] 为什么修改材质不是“直接改 uniform”
> 光栅侧材质常量是为每个实体写入的；Ray Query 侧材质是一张在加速结构构建时生成的表。两张表各有生命周期，不能混用。把“用户意图”存到 `Material::overrides`，让两条路径在各自的安全点读取，比在 UI 回调里硬改 GPU 内存可靠得多。

## 尚未打通 / 需要核实的地方

源码和设计文档并不总一致，材质部分尤其明显。当前可以确认的边界：

- **`KHR_texture_transform`**：材质结构里有 5 个 `UvTransform` 与打包函数，两个 shader 也已经在做逐槽变换；但在 `model_loader.cpp` 的当前加载路径中，没有找到把这些字段从 glTF 的 `textureInfo.extensions` 写入 `uvTransforms` 的代码。数据结构和 shader 消费侧在位，资产解析侧需要自行核对/补全，不能假定所有 glTF 查看器里的 UV 变换都已生效。
- **体积材质**：只登记为资产字段，Ray Query 侧生效；光栅侧没有体积吸收。
- **旧“引擎材质模板”** 已移除，代码中不再存在第二层全局模板。
- **`KHR_materials_iridescence` 的厚度贴图**：当前参数只有 factor / IOR / min/max，没有逐像素 thickness texture 的解析；需要更完整的材质资产时，这是扩展方向。
- **纹理表上限**：Ray Query 的 `Sampler2D baseColorTex[2048]` 是固定长度数组；极大材质数量场景要关注上限。

> [!DANGER] 看到注释说“有”不等于加载器做了
> `model_loader.h` 里关于 `KHR_texture_transform` 的注释写得非常完整，但只有定义和打包。判断一个材质功能是否真正落地，至少要跟到：**加载器解析 → CPU 结构填充 → UBO/材质表打包 → shader 实际采样**。任何一环缺失，都可能表现为“改资产没反应”。

## 如果我要新增一个 PBR 参数

路径是固定的，第 17 篇会作为练习再过一遍：

1. 在 `PbrParam` 枚举与 `kPbrParams` 表中登记（JSON 键、显示名、类型、范围）；
2. 在 `Material::AssetValue` 中为它返回基准值；
3. 决定它放 `MaterialProperties` 还是逐实体 UBO 的扩展槽；
4. 同步 C++ 与 Slang 两侧结构，并加上 `static_assert` 检查大小与偏移；
5. 光栅打包（`ensureEntityMaterialCache`）与 Ray Query 打包（`RefreshRayQueryMaterials`/AS 构建）两边都写；
6. 在 `pbr.slang` 与 `ray_query.slang` 中消费；
7. 编辑器直接由参数表生成控件，保存/读取交给 JSON 序列化；
8. 用一张“资产不写该扩展”的场景验证默认值不改变像素，再验证覆写后两条路径都变化。

下一章从单个表面转向整个场景：灯光提取、Forward+、IBL 和统一阴影。

