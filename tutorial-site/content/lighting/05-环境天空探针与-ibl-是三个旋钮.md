---
title: 环境：天空、探针与 IBL 是三个旋钮
slug: 环境天空探针与-ibl-是三个旋钮
chapter: lighting
order: 5
summary: 环境状态集中在 SceneEnvironment（src/render/scene_environment.h）：
sources:
  - src/render/scene_environment.h:1-181
---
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

## 从 HDR 探针到 IBL 立方图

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

## Shader 中的 IBL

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

各向异性材质的弯曲反射、清漆的第二层环境反射、绒毛的环境边缘光都在第 5 章里讲过；它们与主 IBL 使用同一个立方图，只是方向与 mip 不同。
