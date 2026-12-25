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

## 从官方教程走到这一页

官方 [Descriptor layout and buffer](https://docs.vulkan.org/tutorial/latest/05_Uniform_buffers/00_Descriptor_set_layout_and_buffer.html) 与 [Push constants](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Lighting_Materials/03_push_constants.html) 讲常量如何进 shader。本页把 SSAO 的每个 push 字段对应回 `RenderFeatures`、`PostProcessSettings` 与 shader 的用途；先修是常量布局和相机的近远平面/投影逆矩阵。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库的实测结果。**
>
> - **用普通 UBO 传 SSAO 参数**：容量大/可调试，但要频繁绑定 descriptor，且小常量通过 push 更直接。
> - **把参数烘到噪声纹理**：对随机旋转/采样核有用，但调参反应慢；本引擎用 4×4 角度表近似随机。
> - **更复杂的面板预设/参数档案**：可保存多个 AO 预设，但需要 UI/序列化，当前只是数字滑杆。
>
> **为什么本引擎没有采用、会遇到什么**：当前的参数结构 112 B（8 个 float + padding + mat4），在 Vulkan 保证的 128 B 内；增加字段要同时改 C++ 结构与 Slang 的 offset，如果 padding 算错，shader 可能把矩阵读错位。当前没有参数合法性检查（例如 radius 为负）的中央校验，也没有 per-material AO 设置。


> [!FUTURE] 如果继续扩展这个引擎
> 可以让参数受一个结构化的 UI/schema 管理，并自动验证大小/对齐；也可以加 debug view 显示 radius、sample 质量和深度线性化开关。尚未实现。

## 读完自检

- 哪几个参数是“世界单位”，哪几个是“无单位/强度”？
- 为什么改 radius 只是扩大采样半球，并不构成自阴影？

## 回到代码：按这个顺序

1. 在 `src/render/render_features.h` 找 ssao* 字段，在 `renderer_core.cpp` 的 `ApplyRenderFeatures()` 找它们写入 `PostProcessSettings` 的位置。
2. 在 `post_process_manager.cpp` 的 `SsaoPush` 构造处对照 `shaders/sw_modules/ssao/ssao.slang` 的 `SsaoPushConstants`；数清 8 个 float、padding 与 mat4 的大小。
3. 加参数时同时改 C++ push struct 与 Slang struct 并检查 128B；用 radius/bias 两个变量的一次实验确认是 GPU 读到了新值，不是 UI 单项。
