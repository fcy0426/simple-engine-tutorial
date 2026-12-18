---
title: SSAO 的参数和输入
slug: ssao-的参数和输入
chapter: ssao
order: 3
summary: 把 SSAO 的每个 push constant 对应回 RenderFeatures、PostProcessSettings 与 shader 里的用途；本页同时给出 112 字节布局和一次调参验证。
sources:
  - shaders/sw_modules/ssao/ssao.slang:1-261
  - src/render/renderer_core.cpp:520-531
  - src/renderer/postprocess/post_process_manager.cpp:686-721
---
`PostProcessManager::settings` 里有：

```cpp
bool  ssaoEnabled   = false;
float ssaoRadius    = 0.22f;   // metres / 米
float ssaoBias      = 0.008f;
float ssaoIntensity = 1.0f;
```

这些值从 `RenderFeatures` 每帧复制过来（`ssao / ssaoRadius / ssaoBias / ssaoIntensity`），UI 的默认场景把它打开。push constant 里的数据如下（`ssao.slang`）：

```slang title="shaders/sw_modules/ssao/ssao.slang（第 57–72 行：SsaoPushConstants）"
struct SsaoPushConstants
{
    float texelSizeX;
    float texelSizeY;
    float radiusWorld;      // hemisphere radius, world units / 半球半径
    float bias;             // depth bias against self-occlusion / 自遮蔽偏置
    float nearZ;
    float farZ;
    float linearize;        // 1 = 0..1 perspective depth, 0 = view-ray distance
    float intensity;
    float _pad0;
    float _pad1;
    float _pad2;
    float _pad3;
    float4x4 invProj;       // flipped projection inverse: clip -> view space
};
```

大小 112 字节，仍在设备保证的 128 字节 push constant 之内。

## 每个参数从哪里来、到哪里去

| 参数 | CPU 来源 | 含义 |
|---|---|---|
| `ssaoRadius` | `RenderFeatures.ssaoRadius` → `PostProcessSettings` → `radiusWorld` | 半球采样半径，世界单位 |
| `ssaoBias` | 同上 → `bias` | 防自遮蔽的深度偏置 |
| `ssaoIntensity` | 同上 → `intensity` | 最终 AO 乘子强度 |
| `nearZ / farZ` | 相机参数 | 光栅深度线性化用 |
| `linearize` | Raster=1，Ray Query=0 | 判断深度输入是否需要线性化 |
| `invProj` | 引擎传入的翻转投影逆矩阵 | 从屏幕像素重建视空间位置 |

布局是 8 个 float（32 B）+ 4 个 padding（16 B）+ 一个 `float4x4`（64 B）= 112 B，落在 Vulkan 保证的 128 字节 push constant 预算内；如果加字段，仍然要检查 C++ 与 Slang 两侧的 offset。

## 从 UI 到 shader 的核对步骤

1. 在 `RenderFeatures` 找到 `ssaoEnabled / ssaoRadius / ssaoBias / ssaoIntensity`；
2. 在 `Renderer::ApplyRenderFeatures()` 找到这些字段复制到 `PostProcessSettings` 的地方（约第 520–531 行）；
3. 在 `PostProcessManager::render()` 找 `SsaoPush` 的构造（约第 701–720 行），确认它从 `settings` 读取而不是从别处；
4. 修改 `ssaoRadius` 与 `ssaoBias`，在同一场景对比缝隙压暗与自遮蔽伪影；再切换两条渲染路径确认 `linearize` 正确。
