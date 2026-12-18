---
title: 光照、阴影与环境光
slug: lighting
order: 6
part: 渲染
summary: 灯从哪里来、如何被分块，阴影为什么不再有“太阳专用路径”，HDR 环境探针又是怎样变成能照亮场景的 IBL。这一篇把直接光与环境光讲成同一套数据流。
level: 进阶
tags: [光照, 阴影, IBL, Forward+]
sources:
  - src/render/renderer.h:120-287
  - src/render/renderer_rendering.cpp:1830-1994
  - src/render/renderer_resources.cpp:3335-3517, 3644-3892
  - shaders/common/shadow_utils.slang:1-257
  - shaders/common/lighting_utils.slang:1-119
  - shaders/common/common_types.slang:1-343
  - src/render/scene_environment.h:1-181
---

光照在引擎里不是一个单独的“光照 Pass”，而是三条汇合的数据流：**逐帧灯光列表、统一阴影算法、环境探针**。它们在 Raster 与 Ray Query 中使用不同的执行方式，但输入必须是同一份。

## 灯从哪里来

`ExtractedLight`（`src/scene/model_loader.h`）是 CPU 侧每盏灯的表示，字段包括：

```cpp
struct ExtractedLight {
    enum class Type { Directional, Point, Spot, Emissive };
    Type type = Type::Point;
    bool enabled = true;
    std::string name;           // 来自 KHR_lights_punctual 的名字
    glm::vec3 position, direction, color;
    float intensity = 1.0f;
    float range = 100.0f;
    float innerConeAngle = 0.0f, outerConeAngle = 0.785398f;
    std::string sourceMaterial; // 自发光光源对应的材质
};
```

它们的来源有：

- glTF `KHR_lights_punctual` 相机/平行光/点光/聚光解析结果；
- 场景自带灯光组（不同场景用不同 rig；IBL Spheres 刻意没有灯，只靠 HDR 探针）；
- 由自发光材质派生的 `Emissive` 光源；
- 粒子发射器的聚合光源：每个启用的自发光发射器贡献**一盏**点光，由 CPU 从发射器参数与 GPU 回读的粒子质心、存活数聚合，位置不会随着每一粒粒子变化。

每帧开始，`Renderer::Render()` 从当前场景的灯光表读取（不是全局唯一的一份），加上粒子光源，上传为 GPU `LightData` 存储缓冲。**一个场景一份灯光数据**，所以切换场景时不会把上一场景的灯漏进来。

> [!NOTE] 场景灯光与场景 tag 绑定
> `Renderer` 里有按场景 tag 组织的 `sceneLights`；`SetSceneLights(sceneTag, lights)` 是设置入口。代码中不止一次出现过“缓存的灯光索引指向了被替换后的太阳”之类的 bug，因此粒子光源等动态更新按名字查找，而不是长期持有数组索引。

## 一张 LightData 包含什么

`LightData` 在 `src/render/renderer.h` 中定义，布局与 `shaders/common/common_types.slang` 对齐：

| 字段 | 含义 |
|---|---|
| position.xyz | 点光/聚光的世界位置 |
| color.rgb / color.w | 颜色与强度 |
| direction.xyz | 平行光/聚光方向 |
| lightType | 0 = Point、1 = Directional、2 = Spot、3 = Emissive |
| range | 影响半径 |
| innerConeAngle / outerConeAngle | 聚光内外锥 |
| lightSpaceMatrix | 为早期阴影贴图路径保留的字段，CPU 仍会填；当前主线的阴影不使用它（太阳阴影经 TLAS 查询） |

同一块 `lightStorageBuffers` 会被：

- 光栅 PBR 片元着色器（通过 Forward+ 的 `tileLightIndices` 间接访问）；
- Ray Query shader（在直接光循环中访问）；
- GI 的 NEE / 场景灯查询等路径

共同使用。这就是为什么改了灯的颜色，两条路径会同时响应。

## 直接光：统一的光源求值

`shaders/common/lighting_utils.slang` 的 `evaluateLight()` 负责把灯类型归一化为被着色点上的：

- 单位方向 `L`；
- 入射辐亮度 `le.radiance`；
- `N·L` 与有效性判断；
- 阴影采样所需的参数。

不同灯型的区别只在：

- **平行光**：沿固定方向，无衰减、无范围；
- **点光/聚光**：按距离衰减，聚光再按内外锥做角度衰减；
- **Emissive**：由光源记录的光色与强度参与，视觉上按点光/面光源近似处理。

```slang title="shaders/common/lighting_utils.slang（第 89–119 行：accumulateLighting）"
// Accumulate lighting contribution from a single light using GGX BRDF
// Adds diffuse and specular contributions to the provided accumulators
void accumulateLighting(
    LightEvaluation lightEval,
    float3 N,
    float3 V,
    float3 albedo,
    float metallic,
    float roughness,
    float3 F0,
    inout float3 diffuseLighting,
    inout float3 specularLighting)
{
    if (!lightEval.valid) return;
    
    float3 H = normalize(V + lightEval.L);
    float NdotV = max(dot(N, V), 0.0);
    float NdotH = max(dot(N, H), 0.0);
    float HdotV = max(dot(H, V), 0.0);
    
    // GGX microfacet BRDF
    float D = DistributionGGX(NdotH, roughness);
    float G = GeometrySmith(NdotV, lightEval.NdotL, roughness);
    float3 F = FresnelSchlick(HdotV, F0);
    
    float3 spec = (D * G * F) / max(4.0 * NdotV * lightEval.NdotL, 0.0001);
    float3 kD = (1.0 - F) * (1.0 - metallic);
    
    specularLighting += spec * lightEval.radiance * lightEval.NdotL;
    diffuseLighting += (kD * albedo / PI) * lightEval.radiance * lightEval.NdotL;
}
```

> [!WHY] 为什么太阳不应有专属阴影代码
> 旧实现里太阳走 CSM + PCF，点光/聚光走另一套固定圆锥采样。结果是同一个“softness”滑杆让太阳和灯泡产生不同的半影，Raster 与 Ray Query 的阴影也无法逐像素对应。现在所有光源都由 `shadow_utils.slang` 统一采样，渲染路径只提供“如何查询 TLAS”这个最小接口。

## 阴影：同一算法，两种 TLAS 适配器

阴影算法的唯一实现在 `shaders/common/shadow_utils.slang`。它定义了一个接口：

```slang title="shaders/common/shadow_utils.slang"
interface IShadowTracer {
    bool occluded(float3 origin, float3 direction, float tMin, float tMax);
};
```

- 光栅路径提供 `RasterShadowTracer`：在 `pbr.slang` 中绑定 `RaytracingAccelerationStructure tlas`，调用 `TraceRayInline`；
- Ray Query 路径在自己的 shader 中提供同名实现，使用已有的 Ray Query 流程。

### 太阳与灯泡如何变成同一种发射体

代码把一切光源都抽象成“在方向 `L` 周围的发射圆盘/球”：

- **太阳**：无穷远的圆盘，`softness = 1` 时最大角半径为 `SHADOW_SUN_MAX_RADIUS = 0.1 rad`；默认 0.35 对应约 2°；
- **点光/聚光**：距离 `d` 处半径为 `softness * SHADOW_LOCAL_MAX_RADIUS`（最大 0.15 m）的球，张开的半角与上者同形。

每条阴影射线的方向在圆盘/球内采样，采样数由 `shadowSamples` 决定（1–16）。不是简单地随机抖动，而是用**Vogel 黄金角螺旋**在单位圆盘上分布，再按被着色点的位置旋转。这保证：

- 任意采样数下覆盖都比较均匀；
- 邻近像素旋转接近，半影平滑，同时尽量保持 warp 相干性；
- 局部光源的阴影射线在发光体表面之前停止，发光体自身不会遮住自己。

### 关键的数值约束

| 常量 | 值 | 作用 |
|---|---|---|
| `SHADOW_NORMAL_BIAS` | 0.03 m | 阴影射线起点沿法线偏移，避免自遮挡 |
| `SHADOW_RAY_EPS` | 0.02 | 射线 `tMin`，也是局部光 `tMax` 前的余量 |
| `SHADOW_MAX_DISTANCE` | 10000 | 方向光射线的“足够远”长度 |
| `SHADOW_MIN_CONTRIBUTION` | 5e-4 | 局部光贡献过小时不投阴影射线 |
| `SHADOW_RAY_MASK` | 0x01 | 只让场景几何遮挡；环境/天空不参与 |

`shadowFade` 是单独的压暗/提亮控制：正 fade 把可见度向 1 插值，负 fade 用幂函数加深阴影；受光面保持在 1。

```slang title="shaders/common/shadow_utils.slang（第 247–257 行：阴影可见度）"
float evaluateShadowVisibility<T : IShadowTracer>(T tracer, ShadowSample s)
{
    float lit = 0.0;
    for (int i = 0; i < s.count; ++i)
    {
        const float2 o   = shadowDiskTap(i, s.count, s.rotation);
        const float3 dir = normalize(s.L + (s.tangent * o.x + s.bitangent * o.y) * s.spread);
        lit += tracer.occluded(s.origin, dir, SHADOW_RAY_EPS, s.tMax) ? 0.0 : 1.0;
    }
    return shadowApplyFade(lit / float(s.count), s.fade);
}
```

### 采样预算

局部光很多时，每盏光都投 8–16 条阴影射线会非常贵。`shadowRayBudget` 是逐像素的局部光阴影射线预算（1–32），光栅与 Ray Query 使用同一个值。`shadowSamples` 与 `shadowSoftness` 也分别写入两边 UBO 的同名字段。

> [!WARNING] 半透明物体的阴影
> TLAS 实例会按材质设置 `FORCE_NO_OPAQUE`：玻璃、透射或混合材质的实例不强制作为不透明遮挡。阴影射线遇到它们不会提交为普通三角形命中，因此窗玻璃不会投出整块实心黑。这个策略与 Ray Query 的 alpha 处理保持一致；但这也意味着半透明材质的阴影在物理上只是近似。

## 环境：天空、探针与 IBL 是三个旋钮

环境状态集中在 `SceneEnvironment`（`src/render/scene_environment.h`）：

```cpp
struct SceneEnvironment {
    EnvironmentKind kind = EnvironmentKind::ProceduralSky; // None / HDRFile / ProceduralSky
    std::string hdrPath;
    int   skyPreset = 0;       // 0 白天 / 1 黄昏 / 2 夜晚
    float intensity = 1.0f;    // 天空可见亮度（背景）
    float rotationY = 0.0f;
    bool  ibl = false;         // 是否用这份环境照亮 PBR 表面
    float lighting = 1.0f;     // 环境对场景的照明强度（与服务背景亮度分开）
    bool  flipY = false;       // 立方图垂直翻转
    bool  proceduralFlipY = false;
};
```

请特别注意三个独立概念：

1. **显示哪片天空**（`kind`）：可以是 HDR 立方图、程序化天空，或故意没有天空；
2. **天空照多亮**（`intensity`）：背景与逃逸射线乘这个数；
3. **环境照亮场景多亮**（`lighting`，且需 `ibl = true`）：只进 PBR 的环境项与 GI，不缩放背景。

场景描述里的默认环境由 `EnvironmentKind / hdrPath / ibl / lighting` 等构成。例如 IBL Spheres 使用 `Assets/hdr/uffizi_cube.ktx` 并显式打开 `ibl`，没有点光源；Bistro 与 Sponza 使用程序化天空、不默认启用探针照明。

> [!NOTE] 为什么把“显示 HDR”和“用 HDR 照明”拆开
> 一张庭院照片可能很适合当背景，却会让室内墙面的漫反射亮度失真。旧实现把两者焊死，导致“只想换个背景”就必然改变整个场景的曝光。把 `ibl` 与 `lighting` 独立后，美术可以只改天空、只改环境光，或两者一起改。光栅 PBR 与 Ray Query 读同一个 `SceneEnvironment`，不会出现“光栅里天空换了、光追还是旧天空”。

### 从 HDR 探针到 IBL 立方图

HDR 探针自己的 mip 链来自盒式滤波，不能直接当“按粗糙度预过滤的镜面探针”：漫反射辐照度也不应该只是 1×1 的平均色。因此加载 HDR/KTX 立方图时，`Renderer::BuildPrefilteredIBL()` 会在 CPU 上额外构建一张 64×64 基底的 5 级立方图（RGBA16F，约 200 KB），语义如下：

| mip | 粗糙度 / 用途 | 采样方式 |
|---|---|---|
| 0 | roughness = 0 | 探针降采样，镜面清晰 |
| 1 | roughness = 0.33 | GGX 重要性采样 |
| 2 | roughness = 0.66 | GGX 重要性采样 |
| 3 | roughness = 1.0 | GGX 重要性采样 |
| 4 | 余弦卷积辐照度 | 漫反射环境光 |

非辐照度级使用 Hammersley 序列做 GGX 重要性采样（基础 64 样本/纹素）；辐照度级使用 256 个余弦加权方向的样本。构建完成后再上传 GPU，运行时只做立方图采样与 mip 插值，**每帧没有构建成本**。

> [!WHY] 为什么是 CPU 构建而不是计算着色器
> 这是一次性、可容忍毫秒级耗时的加载任务；用 CPU 实现更容易和 KTX 解码、上传线程合并，也不需要额外的临时 render target / pipeline / 同步路径。代价是首次进入含 HDR 立方图的场景时会有一次停顿——该场景本就在加载流程里。若未来需要运行时频繁换探针，再考虑改成 GPU 预过滤 pass 会更划算。

### Shader 中的 IBL

`pbr.slang` 的环境项分成三块：

- **漫反射**：`irradiance = envCube.SampleLevel(N, maxMip)`，乘 `kD * albedo`；系数包含 `(1 - metallic)` 的能量守恒；
- **镜面**：反射向量按粗糙度在预过滤 mip 之间插值，再乘 `EnvBRDFApprox(F0, roughness, NdotV)`；
- **解析天空回退**：若环境不是 HDR 或关闭了 IBL，则用解析天空函数计算环境辐照度与镜面近似，而不是读立方图。

```slang title="shaders/geometry/pbr.slang（第 716–753 行：环境采样与 split-sum 合成）"
        const float specMip = envRoughness * max(maxMip - 1.0, 0.0);
        // A probe is a PHOTOGRAPH: its radiance is in whatever exposure it was
        // taken at, so it is not comparable with the analytic sky below. Scaling it
        // by the environment's intensity is what Unity ("Environment Lighting >
        // Intensity") and Unreal (SkyLight / HDRI Backdrop intensity) do; without
        // it an outdoor courtyard probe lights an interior several times brighter
        // than the analytic sky does, and every surface reads as wet stone.
        // 探针是**照片**：它的辐亮度取自拍摄时的曝光，与下面的解析天空不在同一量纲。
        // 用环境强度缩放它，正是 Unity（"Environment Lighting > Intensity"）与
        // Unreal（SkyLight / HDRI Backdrop intensity）的做法；不缩放的话，一张户外
        // 庭院探针会把室内照得比解析天空亮好几倍，每个表面都读作"湿石头"。
        const float envScale = max(ubo.envIntensity, 0.0);
        irradiance   = envCube.SampleLevel(normalize(N), maxMip).rgb * envScale;
        prefiltered  = envCube.SampleLevel(normalize(lerp(envReflectDir, N, envRoughness * envRoughness)), specMip).rgb * envScale;
    }
    else
    {
        // Analytic fallback (sky gradient + sun lobe).
        // 解析天空回退（天空梯度 + 太阳 lobe）。
        irradiance  = SkyRadiance(normalize(N + float3(0.0, 0.35, 0.0)), 1.0, keyDir, keyColor);
        prefiltered = SkyRadiance(normalize(lerp(envReflectDir, N, envRoughness * envRoughness)), envRoughness, keyDir, keyColor);
    }

    float  NdotV  = max(dot(N, V), 0.0);
    float3 Fenv   = FresnelSchlickRoughness(NdotV, F0, envRoughness);
    float3 kD     = (1.0 - Fenv) * (1.0 - metallic);
    // Karis' analytic approximation of the split-sum environment BRDF.
    // The old "envBRDF = (1-rough, rough²)" was a placeholder: it never darkens at
    // grazing angles and gets the rough/fresnel balance wrong, which is why metal
    // read as either chrome or flat. This is the standard EnvBRDFApprox fit -- the
    // idea of a BRDF LUT without the texture.
    // Karis 的 split-sum 环境 BRDF 解析近似。旧的 (1-rough, rough²) 是占位公式：
    // 掠射角不变暗、粗糙度与菲涅尔配比错误，所以金属要么像电镀要么发平。
    // 这里换成 EnvBRDFApprox 标准拟合——与 BRDF LUT 同思路，但不需要贴图。
    float3 envBRDF = EnvBRDFApprox(F0, envRoughness, NdotV);

    float3 ambientDiffuse = kD * albedo * irradiance;
    float3 ambientSpecular = prefiltered * envBRDF;
```

各向异性材质的弯曲反射、清漆的第二层环境反射、绒毛的环境边缘光都在第 5 篇里讲过；它们与主 IBL 使用同一个立方图，只是方向与 mip 不同。

## 两道“同一开关”的保证

1. **阴影设置**：`shadowSamples / shadowSoftness / shadowFade / shadowRayBudget` 从 `RenderFeatures` 同时写入光栅 UBO 与 Ray Query UBO，含义一致。
2. **环境设置**：`ApplyEnvironment()` 是唯一把 `SceneEnvironment` 变成 GPU 状态的地方；光栅天空盒、Ray Query 的 `SampleEnvironment()` 和 IBL 都读同一份结果。旧的“分别在菜单回调里重载立方图”的写法已移除。

## 排查光照问题的顺序

遇到“场景变黑 / 阴影消失 / 环境没反应”时，按这个顺序检查，比盲改 shader 快：

1. **灯在不在**：看日志 `[Sun] lights=... directional=... lightCountSent=... shadows=...`；若 `directional=0`，UI 上的强度滑杆怎么调都没用。
2. **两条路径有没有拿到同样的数据**：阴影/环境参数有同名字段两处写入；若只有 Raster 生效，先比较 UBO 字段。
3. **环境开关**：`kind` 是什么？`ibl` 是否真的为 true？`lighting` 是否被设成 0？光栅天空盒可能换了，但表面照明没变，因为 `ibl` 没开。
4. **TLAS 是否有效**：阴影是 ray query 查询，TLAS 未构建或刚重建中会让阴影策略走偏。看 AS 构建日志与是否有加载中的回退。
5. **是否被 SSAO/曝光误导**：整体变暗可能来自后处理曝光、`ambientIntensity` 或 SSAO；逐项关掉再看。
6. **仅在某条路径出错**：检查该功能是否只在路径分支内，尤其是动态几何与光栅叠加层（参见第 4 篇的共享边界）。

> [!SOURCE] 直接读源码的位置
> 阴影核心：`shaders/common/shadow_utils.slang`；光栅适配器：`shaders/geometry/pbr.slang` 里的 `RasterShadowTracer`；Ray Query 适配器：`shaders/raytracing/ray_query.slang`；环境构建：`renderer_resources.cpp` 的 `BuildPrefilteredIBL`；每帧灯光同步：`renderer_rendering.cpp` 的 `PrepareFrameUboTemplate` 与 `ApplyEnvironment`。

下一篇进入屏幕空间里最有“画面感”的廉价效果：环境光遮蔽。你会看到，当引擎没有 G-Buffer 时，法线和位置怎样从深度里被重建出来。

