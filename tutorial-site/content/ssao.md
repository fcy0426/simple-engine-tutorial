---
title: 环境光遮蔽：SSAO 的实现
slug: ssao
order: 7
part: 渲染
summary: 没有 G-Buffer 的前向渲染里，SSAO 怎么拿到位置与法线？深度约定错一步为什么整项效果就“几乎不起作用”？这一篇逐行拆开 20 样本半球核、4×4 旋转、5×5 模糊与两条路径的深度来源。
level: 深入
tags: [SSAO, 环境光遮蔽, 后处理]
sources:
  - shaders/sw_modules/ssao/ssao.slang:1-261
  - shaders/sw_modules/ssao/ssao_blur.slang:1-74
  - src/renderer/postprocess/post_process_manager.cpp:135-182, 329-437, 575-1042
  - src/renderer/postprocess/post_process_manager.h:1-259
  - src/render/render_features.h:1-216
  - src/render/renderer_core.cpp:487-543
---

环境光遮蔽（Ambient Occlusion，AO）描述的是“一个点能从半球里接收到多少环境光”。最朴素的近似是：在该点法线朝向的半球内撒一组方向，向场景发射线，看有多少条在很短的距离内被挡住。Screen-Space AO（SSAO）把“向场景发射线”换成“采样屏幕上的深度缓冲”：**只用当前帧的深度和法线来近似周围 geometries 对一点的遮挡**。它不是全局光照，但很便宜，能立刻让墙角、砖缝和物体接触面“落地”。

SimpleEngine 的 SSAO 是一个很有意思的案例：它经历了“没有法线 → 误判掠射面 → 深度约定用了 Vulkan 的 [0,1] 而不是引擎实际的 GL 投影 → 光栅模式下整项几乎不起作用”这条完整的踩坑链。最后留下的实现是一个教科书式的屏幕空间半球核，但它对深度约定的处理非常值得细看。

## 它在帧里的位置

SSAO 由 `PostProcessManager` 在 3D 渲染完成后执行，与 `PostProcessManager::render()` 里的后续阶段共用一个 RGBA16F 的 HDR 目标：

<!-- raw -->
<div class="flow">
  <div class="flow-step"><b>场景颜色</b><small>Raster 或 Ray Query 输出</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>深度来源</b><small>光栅深度附件 / RQ 线性深度</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step hot"><b>SSAO 核采样</b><small>20 样本半球 · 输出遮蔽项</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step hot"><b>5×5 高斯去噪</b><small>同时乘回场景颜色</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step cyan"><b>DOF / Bloom</b><small>随后读取已经过 AO 的 HDR</small></div>
</div>
<!-- /raw -->

这个顺序意味着两件事：

1. SSAO 需要深度，所以只有当帧的**可用深度**存在时才执行：
   - Raster：光栅深度附件（0..1 透视深度）；
   - Ray Query：compute shader 写入的线性视空间深度（`R32` storage image）。
2. 去噪 pass 直接把 AO 乘进场景颜色，然后写到一个新的 HDR 目标。也就是说 SSAO **位于光照之后**，被它压暗的是整幅 HDR 颜色，而不只是 PBR 环境项。这是一个工程折中（见后面的“局限”）。

## 为什么没有 G-Buffer 也能做

SSAO 通常从 G-Buffer 读视空间位置和法线。SimpleEngine 的主线仍是前向渲染，没有 G-Buffer，因此这两个量必须从深度重建：

| 需要 | Raster 来源 | Ray Query 来源 |
|---|---|---|
| 视空间位置 `P` | 采样深度附件 → 反投影 | 采样线性深度 → 沿该像素视线方向乘距离 |
| 法线 `N` | 重建出的 `P` 的屏幕空间导数（`ddx`/`ddy`） | 同样 |
| 深度 | 0..1 透视深度，需要线性化 | 已是线性距离，不需要线性化 |

`PostProcessManager::render()` 先选深度来源，再把对应描述符集与参数传给 pass：

```cpp title="PostProcessManager::render()：选择深度来源"
const bool rasterMode    = (m_renderer->GetRenderMode() == RenderMode::Rasterization);
const bool rasterDepthOk = rasterMode && (*m_renderer->GetDepthImageViewRef() != VK_NULL_HANDLE);
const bool rtDepthOk     = !rasterMode && (*m_renderer->GetRayQueryDepthView() != VK_NULL_HANDLE);
const bool depthAvailable = rasterDepthOk || rtDepthOk;

// 光栅：深度附件转 ShaderReadOnly，交给 SSAO/DOF 采样
// 光追：线性深度 storage image 已在 GENERAL
const float depthLinearize = rasterDepthOk ? 1.0f : 0.0f;
```

光栅深度附件在用完后必须转回 `DEPTH_STENCIL_ATTACHMENT_OPTIMAL`，因为下一帧还要作为深度附件使用。Ray Query 的深度图则是 `R32` storage image，始终在 `GENERAL`，不能当光栅深度附件——这是“为什么 Ray Query 下粒子无深度测试”的硬件原因。

> [!DANGER] 在光栅模式下采样 Ray Query 深度图曾经导致 DeviceLost
> 旧代码没有区分模式，总是绑定 Ray Query 的线性深度图给 SSAO/DOF；在光栅模式下那张图从未被写入，读到未初始化内存，最终在 Sponza 上设备丢失。现在强制按模式选来源。任何从后处理采样深度的代码，都必须先问“这一帧是谁写的深度”。

## SSAO 的参数和输入

`PostProcessManager::settings` 里有：

```cpp
bool  ssaoEnabled   = false;
float ssaoRadius    = 0.22f;   // metres / 米
float ssaoBias      = 0.008f;
float ssaoIntensity = 1.0f;
```

这些值从 `RenderFeatures` 每帧复制过来（`ssao / ssaoRadius / ssaoBias / ssaoIntensity`），UI 的默认场景把它打开。push constant 里的数据如下（`ssao.slang`）：

```slang
struct SsaoPushConstants
{
    float texelSizeX, texelSizeY;
    float radiusWorld;   // 半球半径（世界单位）
    float bias;          // 防自遮蔽的深度偏置
    float nearZ, farZ;
    float linearize;     // 1 = 0..1 透视深度，0 = 视空间距离
    float intensity;
    float _pad0, _pad1, _pad2, _pad3;
    float4x4 invProj;    // 引擎 shader 使用的 Y 翻转投影的逆
};
```

大小 112 字节，仍在设备保证的 128 字节 push constant 之内。

## 第一步：把深度变成位置

### 引擎的投影约定

这是整段代码里最容易弄错的地方。引擎用 `glm::perspective` 构造投影且**没有定义 `GLM_FORCE_DEPTH_ZERO_TO_ONE`**，所以其裁剪空间 `z` 在 `[-1, 1]`（GL 风格）；而 Vulkan 的深度附件存储的是视口映射后的 `(z_ndc + 1) / 2 ∈ [0, 1]`。所以 shader 里先做：

```slang
float StoredToNdcZ(float raw) { return raw * 2.0 - 1.0; }

float LinearizeDepth(float ndcZ, float nearZ, float farZ)
{
    return (2.0 * nearZ * farZ) / (farZ + nearZ - ndcZ * (farZ - nearZ));
}
```

Ray Query 的深度不是这个约定：它是光线到命中点的**视线上距离**，本身线性。因此 `DepthDistance()` 用 `pc.linearize` 切换：

```slang
float DepthDistance(float raw)
{
    if (!(raw > 0.0)) return 0.0;
    float d = (pc.linearize > 0.5) ? LinearizeDepth(StoredToNdcZ(raw), pc.nearZ, pc.farZ) : raw;
    if (!(d > pc.nearZ * 0.5) || (d > pc.farZ * 0.95)) return 0.0; // 天空/远平面
    return d;
}
```

> [!DANGER] 如果用 Vulkan 的 [0,1] 深度约定解释光栅深度
> 反投影会得到错误的 `P`，法线也会随之错掉。由于 SSAO 判断的是“比核点更近”的微小差值，错误不表现为明显畸变，而是“SSAO 好像几乎没效果”，很容易被误判成数值太小或半径不够。Ray Query 路径深度本来就是线性的，所以它一直正常——这也是为什么这个 bug 只在光栅路径显现。

### 光栅与光追的两条重建路径

`ViewPosition()` 按 `linearize` 分支：

- 光栅：`mul(invProj, float4(ndc, StoredToNdcZ(raw), 1.0)) / w`；
- Ray Query：先用 `invProj` 反投影出该像素在近平面上的视空间方向 (`nearV.xyz / nearV.w`)，归一化后乘深度距离得到 `P`。

注意 Ray Query 的“深度距离”是沿视线的长度，不是相机空间的 `-z`；在透视投影下两者并不相同。用方向向量乘距离，得到的是正确的视空间位置。

### 法线从屏幕导数来

```slang title="ssao.slang：法线与可靠性检查"
float3 P = ViewPosition(i.uv, rawCenter, dCenter);
float3 N = normalize(cross(ddx(P), ddy(P)));
if (dot(N, P) > 0.0) N = -N;   // 视空间相机看向 -Z，法线应朝向相机

if (!(dot(N, -P) > 0.05) || any(isnan(N))) {
    return float4(1.0, 1.0, 1.0, 1.0);   // 掠射/轮廓处导数跨面，法线不可信
}
```

这是一个几何近似：在光滑表面上，邻域位置差分可以估出切平面；但在轮廓处，`ddx`/`ddy` 会跨过两个深度差巨大的表面，得到的法线指向随机方向。如果不做掠射角保护，轮廓像素就会被错误地大面积压暗，产生“物体边缘黑边”。阈值 `dot(N, -P) > 0.05` 加上 `isnan` 检查是防这一点。

> [!NOTE] 为什么不用法线贴图里的法线
> SSAO 需要的是**表面朝向**；法线贴图描述的凹凸细节在同一几何表面上。使用扰动后的法线会让采样半球跟着小凹凸转，导致 AO 噪点和错误的自遮挡。对屏幕空间 AO 来说，几何法线 + 深度才是稳定输入。PBR 的环境项则相反，它要用扰动法线——两者不要混。

## 第二步：构造半球核

### 探针半球与 20 个方向

`ssao.slang` 不依赖噪声纹理，而是直接循环 20 个样本：

```slang title="ssao.slang"
const int kSamples = 20;
const float goldenAngle = 2.39996323;
float occlusion = 0.0;

for (int s = 0; s < kSamples; ++s) {
    float t = (float(s) + 0.5) / float(kSamples);
    float r = sqrt(t);
    float theta = float(s) * goldenAngle + ang;
    float3 dir = float3(r * cos(theta), r * sin(theta), sqrt(saturate(1.0 - r * r)));
    float3 S = P + mul(TBN, dir) * (pc.radiusWorld * lerp(0.35, 1.0, t));
    ...
}
```

- `(r, theta)` 用平方根分布与黄金角把 2D 采样点在圆盘上均匀铺开；
- `dir.z = sqrt(1 - r²)` 保证方向落在单位半球；
- `lerp(0.35, 1.0, t)` 让短的样本更多——遮挡主要来自近处。
- 这个核在世界空间中绕法线分布。

### 从法线得到 TBN

```slang
float3 rvec = float3(cos(ang), sin(ang), 0.0);
float3 T = normalize(rvec - N * dot(rvec, N));  // Gram-Schmidt
float3 B = cross(N, T);
float3x3 TBN = transpose(float3x3(T, B, N));
```

其中 `transpose` 是为了让 `TBN * dir` 等价于 `dir.x * T + dir.y * B + dir.z * N` 的列向量组合；这是 HLSL/Slang 矩阵行/列约定的常见写法。

### 为什么用 4×4 角度表而不是逐像素随机

旋转角 `ang` 来自屏幕像素取模 `4×4` 的固定角度表：

```slang
int cellX = int(pixel.x) % 4;
int cellY = int(pixel.y) % 4;
float ang = kAngles[cellY * 4 + cellX]; // 16 个角度，按 22.5° 步进覆盖一整圈
```

初版用逐像素 hash 旋转，结果在墙上产生斜向摩尔纹；3×3 盒式模糊又不够把它抹掉。改成 4×4 低差异旋转（类似参考实现的 4×4 噪声纹理）+ 5×5 高斯后，旋转图案被平均掉。注释里仍能看到旧的 `Hash12` 函数，但主路径已不使用它。

> [!WHY] 为什么选“固定图案 + 模糊”而不是“每个像素随机”
> 逐像素随机确实没有规则条纹，但它把噪声频率推到单个像素，需要更大的模糊核才能消除，容易糊掉接触阴影并产生闪烁。低差异的小尺寸旋转纹理把噪声限制在固定低频，再用 5×5 高斯平滑，用更少的样本得到更干净的接触 AO。这是低成本实时 AO 的经典取舍。

## 第三步：把样本投回屏幕

光栅 GPU 上没有任意视角的投影矩阵，但这里只对**当前相机投影**投影，因此只需 `invProj` 的对角元素：

```slang
float2 projScale = rcp(float2(pc.invProj[0][0], pc.invProj[1][1]));

for (...) {
    float3 S = ...;
    if (S.z >= -pc.nearZ * 0.5) continue;         // 相机后方
    float2 suv = float2(S.x * projScale.x, S.y * projScale.y) / (-S.z) * 0.5 + 0.5;
    if (any(suv < 0.0) || any(suv > 1.0)) continue; // 屏幕外
    ...
}
```

这要求投影矩阵的 x/y 块确实是对角的（标准透视投影，无离轴/切变项）；引擎只使用对称透视相机，所以成立。注意它没有把 Y 翻转写在这里——`invProj` 已经是引擎 shader 用的翻转投影的逆，符号在逆矩阵对角元素里被带进去了。

### 深度比较与 range check

```slang
float dSample = DepthDistance(sceneDepth.SampleLevel(suv, 0).r);
if (dSample <= 0.0) continue;

float sampleZ = -dSample;                          // 视空间 z 为负
float rangeCheck = smoothstep(0.0, 1.0,
    pc.radiusWorld / max(abs(P.z - sampleZ), 1e-4));
occlusion += (sampleZ >= S.z + pc.bias ? 1.0 : 0.0) * rangeCheck;
```

- **为什么是 `sampleZ >= S.z + bias`**：相机看的是 -Z，越近的物体 z 越接近 0（越大）。若屏幕采样到的表面比核点更靠近相机，说明核点在其后面 → 被遮挡。
- **`bias`** 防止同一平面自遮挡（深度精度误差导致 `sampleZ` 略大于 `S.z`）。
- **`rangeCheck`** 是 SSAO 的关键：如果不管距离，墙后的物体、轮廓另一侧的远处几何都会对当前点产生遮挡，形成亮边/黑影。这里用 `radius / |P.z - sampleZ|` 的 smoothstep 让越远的采样点贡献越小。注意它用的是**视空间 z 差**而不是欧氏距离——便宜，且对屏幕空间的遮挡判断基本够用。

最终：

```slang
float occlusionRatio = occlusion / float(kSamples);
float ao = saturate(1.0 - occlusionRatio * pc.intensity);
ao = pow(ao, 1.35);
return float4(ao, ao, ao, 1.0);
```

如果当前像素是天空（`dCenter == 0`）或法线不可信，直接输出 1，不遮蔽。最终只输出 AO 标量，没有顺带乘颜色——这是刻意的：单像素 20 样本直接乘会留下明显噪点。

## 第四步：去噪并乘回颜色

`ssao_blur.slang` 是一个 5×5 高斯：

```slang
static const float w[5] = {1.0, 4.0, 6.0, 4.0, 1.0};  // 1-4-6-4-1
for (int y = -2; y <= 2; ++y)
for (int x = -2; x <= 2; ++x)
    sum += aoTexture.SampleLevel(input.uv + float2(x, y) * texel, 0).r
         * w[x+2] * w[y+2];
float ao = sum / 256.0;
float3 color = sceneColor.SampleLevel(input.uv, 0).rgb;
return float4(color * ao, 1.0);
```

两个设计点：

1. **去噪 pass 同时做乘法**。AO 的目标（`m_hdr[2]`）与输出目标分开；如果不做分离，把 AO 直接写回原场景颜色，模糊会读到自己刚写的半成品。这里 AO pass 写独立目标，blur pass 读 AO + 原始场景颜色，写第三个目标。
2. **5×5 权重归一化为 256**。旧版 3×3 盒式太小，平均不掉 4×4 的旋转平铺，墙面残留斜向摩尔纹。5×5 的 1-4-6-4-1 核能覆盖大部分旋转周期。

Pass 的管线在 `PostProcessManager::createPipelines()` 创建，描述符集在 `allocateDescriptorSets()` 分配：SSAO 使用“颜色+深度”布局，blur 使用“两个输入图像”布局；两者都是全屏三角形 + 普通 graphics pipeline，不是 compute shader。着色器源码在 `shaders/sw_modules/ssao/`。

## 一个具体的帧：两条路径下的 SSAO 参数

`PostProcessManager::render()` 在 SSAO 开启且深度可用时，准备 `SsaopPush`：

- `texelSize` = 1 / 附件尺寸；
- `radiusWorld / bias / intensity` = `settings`（来自 `RenderFeatures`）；
- `nearZ / farZ` = 相机近远平面；
- `invProj` = 引擎传下来的翻转投影逆矩阵；
- `linearize` = 光栅 1、Ray Query 0。

之后：
- AO pass 输出到独立的 HDR 目标；
- blur pass 用全屏三角形读 AO + 原场景色，写另一个目标；
- 后续 DOF 的输入于是变成“已乘 AO 的图”，而不是原来的场景图。之前 SSAO 和 DOF 共用目标，导致打开 DOF 时 SSAO 被静默跳过——现在每个 pass 独占目标。

## 局限与可改进方向

### 1. 屏幕空间 AO 只处理可见几何

SSAO 只采样当前帧的深度缓冲。屏幕外的遮挡物、背面或被其他物体挡住的环境遮蔽当然看不见；屏幕边缘的样本也可能因为投影越界被直接跳过。这是 SSAO 的固有性质，不是 bug。

### 2. 不区分直接光与间接光

在当前实现里 SSAO 是一个**全画面颜色乘子**，直接光、自发光、环境反射都被压暗。物理上 AO 主要应该作用于环境/间接光，以及一部分镜面遮挡。更精细的做法包括：

- 把 AO 输出成纹理，在 PBR 的 ambient 项中使用（类似 PBR 的 occlusion 贴图），而不乘直接光；
- 区分 direct specular 的遮蔽（specular occlusion）与 diffuse AO；
- 用 bent normal 做方向性环境光遮蔽。

这样做会改变后处理链的资源流和 UI 预期，当前工程选择了能让 Raster 与 Ray Query 共用后处理的简单方案。

### 3. 屏幕空间核的尺度

SSAO 的世界半径是固定米数，不随像素距离缩放；相机拉远时一个 0.22 m 的核可能只覆盖很少像素，导致远距离 AO 减弱。半径由美术在 `RenderFeatures.ssaoRadius` 中控制；代码的 UI 注释强调半径应取小，否则会读成“第二层软阴影”而不是接触压暗。

### 4. 法线重建的边界

屏幕导数法线在非常粗糙/凹多边形三角化表面上会因邻域跨面出现噪声；`dot(N,-P)` 检查只能挡住掠射与 NaN，挡不住所有细碎几何。若未来切换到延迟渲染/G-Buffer，这里应直接读几何法线。

## 动手做：调参观察清单

- 打开 `SSAO`，把半径从 0.22 拉到 0.8：观察大尺度压暗是否让画面“脏”。半径扩大并不一定更好，AO 不是阴影。
- 把强度调到 2.0：平面本身会被 rangeCheck 和 bias 保护，仍应保持 1；如果平面开始变暗，说明 bias 太小或法线重建有问题。
- 只关掉 `SSAO` 再比较：接触阴影消失而轮廓不应出现大面积黑边。
- 切换 Raster 与 Ray Query：同一场景、同一组半径/强度，AO 应该给出接近的视觉结构；如果只在一边出现，先查深度来源选择。
- 打开 `DOF` 再打开 `SSAO`：确认两者能同帧生效（这是之前共享目标问题的回归测试点）。

<!-- raw -->
<div class="lab-card" data-lab="ssao">
  <div class="lab-head"><span class="lab-tag">LAB · SSAO</span><span class="lab-title">半球核、半径与 AO 强度</span><span class="lab-note">概念演示 · 同构算法 · 非引擎截图</span></div>
  <div class="lab-body">
    <div class="lab-canvas-wrap"><canvas data-ssao-canvas width="560" height="340"></canvas><span class="lab-badge">屏幕空间深度重建 · 20 样本 · 5×5 高斯</span></div>
    <div class="lab-controls">
      <div class="lab-control">
        <label for="ssao-radius">radius (m) <output data-ssao-radius-out>0.22</output></label>
        <input id="ssao-radius" data-ssao-radius type="range" min="0.05" max="0.70" step="0.01" value="0.22">
      </div>
      <div class="lab-control">
        <label for="ssao-bias">bias <output data-ssao-bias-out>0.008</output></label>
        <input id="ssao-bias" data-ssao-bias type="range" min="0.001" max="0.05" step="0.001" value="0.008">
      </div>
      <div class="lab-control">
        <label for="ssao-strength">intensity <output data-ssao-strength-out>1.00</output></label>
        <input id="ssao-strength" data-ssao-strength type="range" min="0" max="2" step="0.01" value="1">
      </div>
      <div class="lab-readout" data-ssao-readout></div>
    </div>
  </div>
</div>
<!-- /raw -->

> [!NOTE] 这个实验在演示什么
> 画布用与引擎同构的流程渲染一个简化场景：解析求交生成深度 → 从深度重建视空间位置与法线 → 20 个半球样本投回屏幕 → range check 与 bias → 5×5 高斯去噪。它没有纹理、没有多光源、没有引擎的 PBR；目的是让“半径/偏置/强度”对 AO 图像的影响可交互观察。真正的半径取值、深度约定和性能预算以源码为准。

## 与 Ray Query 的微妙关系

你可能会问：Ray Query 已经有真实光线了，为什么还需要 SSAO？

- Ray Query 的 GI 是可选的、只有一次漫反射弹射，并且默认关闭（噪声、成本）；
- 环境/IBL 项本身没有遮蔽信息，AO 是最便宜的接触阴影；
- SSAO 在两条路径上共用后处理，可以让 Raster 与 Ray Query 的观感差得不至于太远；
- 对性能敏感的场景，关闭 GI 但保留 SSAO 是一种常见配置。

当 Ray Query 的 GI 与 NEE 打开时，SSAO 会与真实遮蔽重复压暗；这时应降低 `ssaoIntensity` 或关闭 SSAO，而不是期待 GI 自动把 AO “抵掉”。

## 总结

- SSAO = 20 样本半球核 + 深度比较 + range check，法线与位置都从深度重建；
- 深度约定是光栅路径最容易错的细节，`StoredToNdcZ` 与 `LinearizeDepth` 的注释值得反复读；
- 4×4 旋转表 + 5×5 高斯的组合，是为了低成本去除低差异采样图案；
- 两条路径共享同一套后处理，但深度来源由渲染模式决定；
- 当前实现是整幅颜色乘子，未来若要更物理，可把 AO 送入材质环境项并拆分 direct/indirect。

下一篇把 SSAO 放进完整后处理链：HDR 目标、DOF、运动模糊、Bloom、色调映射和 FXAA 如何排布，才能让 3D 与 UI 共处一帧。

