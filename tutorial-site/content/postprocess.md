---
title: HDR 与共享后处理链
slug: postprocess
order: 8
part: 渲染
summary: 六个 RGBA16F 中间目标如何被 SSAO、DOF、运动模糊、Bloom 与最终合成依次使用？为什么全屏 Pass 不需要顶点缓冲，色调映射算子又在哪一层选择？
level: 进阶
tags: [后处理, HDR, Bloom, DOF, 色调映射]
sources:
  - src/renderer/postprocess/post_process_manager.h:1-259
  - src/renderer/postprocess/post_process_manager.cpp:36-182, 329-362, 575-1042
  - shaders/sw_modules/hdr_bloom/bright.slang:1-61
  - shaders/sw_modules/hdr_bloom/blur.slang:1-58
  - shaders/sw_modules/hdr_bloom/bloom_composite.slang:1-154
  - shaders/sw_modules/dof/dof.slang:1-152
  - shaders/sw_modules/motion_blur/motion_blur.slang:1-171
  - src/render/render_features.h:1-216
---

场景渲染输出的是**线性 HDR 颜色**：一个白色灯泡的亮度可以是 50，阴影里是 0.01。显示器只能显示 0–1 的 sRGB 值，因此在最终写入交换链前，必须有人做“曝光 + 色调映射 + gamma/sRGB 编码”。SimpleEngine 把这套工作交给两条渲染路径共用的 `PostProcessManager`。

## 设计边界

PostProcessManager 的输入和输出很清晰：

- **输入**：一个线性 HDR 场景颜色 `sceneView`、一个可选的深度来源、目标交换链图像；
- **输出**：经过 SSAO / DOF / 运动模糊 / Bloom / 色调映射 / FXAA 的最终 sRGB 画面。

它不需要知道场景是怎么渲染的，只通过 `Renderer` 取得：

- 当前渲染模式（决定深度来源与线性化标志）；
- 交换链尺寸、格式（是否 sRGB）；
- 相机近远平面；
- 前后帧 view-projection（运动模糊）；
- `RenderFeatures` 中同步过来的参数（`ssaoEnabled`、`bloomThreshold` 等）。

> [!NOTE] 为什么不放在 Renderer 里各写一遍
> SSAO 和 DOF 都依赖深度，Ray Query 也有深度；如果每个路径各自做一套后处理，深度语义、颜色空间和色调映射都可能漂移。统一成 manager 后，Ray Query 只要输出“线性 HDR 颜色 + 可采样深度”，就能直接套用整条链。

## FullscreenPass：没有顶点缓冲的全屏三角形

后处理里所有 pass 都借助一个很薄的全屏绘制辅助类 `FullscreenPass`（定义在 `src/renderer/postprocess/post_process_manager.h` 顶部）。它做三件事：

1. 为一段 `.spv` 创建 pipeline layout、descriptor set layout 和 graphics pipeline；
2. 在 `render()` 里用 **dynamic rendering** 绑定目标 view、设置 viewport/scissor；
3. 调用 `cmd.draw(3, 1, 0, 0)` —— 顶点坐标和 UV 都由 `SV_VertexID` 在 vertex shader 中生成：

```slang title="所有全屏 pass 共用的顶点生成"
float2 pos = float2((vid == 2) ? 3.0 : -1.0,
                    (vid == 1) ? 3.0 : -1.0);
float2 uv  = float2((vid == 2) ? 2.0 : 0.0,
                    (vid == 1) ? 2.0 : 0.0);
```

这个“大三角形”（顶点在屏幕外）覆盖整个视口，不需要顶点/索引缓冲、不需要输入装配状态（input assembly 设为 triangle list 即可，完全没有顶点输入）。比两个三角形拼一个四边形少一次对角接缝，也少了顶点缓冲管理。

全屏 pass 的输入布局有三种：

- **单输入**：bright、blur、bloom 的 ping-pong；
- **双输入**：SSAO 去噪、最终合成（场景 + bloom）；
- **颜色 + 深度**：SSAO 核、DOF。

它们各自使用独立或复用的 descriptor set；SSAO/DOF/运动模糊因为输入图像随帧变化，会在 `render()` 里每帧更新对应 set。

## 六个 HDR 目标

`PostProcessManager::init()` 创建 6 个 **R16G16B16A16_SFLOAT** 目标（代码中的 `m_hdr[0..5]`）：

| 索引 | 用途 |
|---|---|
| 0 / 1 | Bloom 的 ping-pong（亮部提取后轮流做水平/竖直模糊） |
| 2 | SSAO 的遮蔽项（20 样本核的输出） |
| 3 | DOF 的输出 |
| 4 | 运动模糊的输出 |
| 5 | SSAO 去噪后的图像（AO × 场景色） |

**每个特效独占目标**是后处理链能叠加的前提。早期 SSAO 与 DOF 共用一个中间目标，只要 DOF 开着，SSAO 的结果就被覆盖；代码注释把它称为“为什么打开 DOF 后 SSAO 像没生效”的根因。把数组扩到 6 个并把 sharp 引用在每一步重新指向不同目标后，SSAO → DOF → 运动模糊可以同帧叠加。

> [!WHY] 为什么不用一个通用的“全屏后处理链”抽象（比如后处理图）
> 这些 pass 的顺序与共享数据是有依赖的：SSAO 的结果要先于 DOF，运动模糊必须作用在用户最终看到的锐利图像上，Bloom 要在它们之后、色调映射之前。把它们显式写成一个线性序列，比引入一个只服务五个固定 pass 的图系统更容易调试；每次只换一个 sharpView 与目标，状态都在眼前。未来需要更复杂的分支（如 TAA 插入位置）再抽象也不迟。

## 一条执行的顺序

假设 SSAO、DOF、运动模糊、Bloom、FXAA 全开：

<!-- raw -->
<div class="flow">
  <div class="flow-step cyan"><b>场景 HDR</b><small>Raster / RQ 输出</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>SSAO 核</b><small>hdr[2] · 20 样本</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>SSAO 去噪</b><small>hdr[5] · color × AO</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>DOF</b><small>hdr[3]</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>运动模糊</b><small>hdr[4]</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step hot"><b>Bright + Blur</b><small>hdr[0]/hdr[1] · 乒乓</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step green"><b>最终合成</b><small>色调映射 + FXAA → swapchain</small></div>
</div>
<!-- /raw -->

代码里用 `sharpView` 和 `brightSet` 这两个变量表示“目前最新的清晰图”和“供亮部提取及其后续使用的图”：

- 初始 `sharpView = sceneView`；
- SSAO 运行后 `sharpView = hdr[5]`；
- DOF 运行后 `sharpView = hdr[3]`；
- 运动模糊运行后 `sharpView = hdr[4]`；
- Bright pass 读取 `sharpView`，输出 hdr[0]；
- 模糊循环在 hdr[0]/hdr[1] 之间来回；
- 最终合成读 `sharpView + current bloom target`。

> [!NOTE] 为什么运动模糊要在 Bloom 之前
> 运动拖影应当发生在线性 HDR 空间、色调映射之前。否则高光会被映射器裁掉、Bloom 也无法从拖影中产生亮部。DOF 同理：它的散景应该影响 Bloom 的输入，而不是在色调映射后再糊一次。

## 深度从哪里来

每一帧，manager 先决定 `activeDepthInfo` 与 `depthLinearize`：

- **Raster**：用深度附件作为 `ShaderReadOnly` 采样源，并给它做 `DEPTH_STENCIL_ATTACHMENT → SHADER_READ_ONLY → 回 DEPTH_STENCIL_ATTACHMENT` 的布局往返；`depthLinearize = 1`；
- **Ray Query**：用 `R32_SFLOAT` 的线性深度图，已经在 `GENERAL`；`depthLinearize = 0`。

使用这个深度的 pass 有 SSAO、DOF、运动模糊。运动模糊需要**视空间 z**来重建世界位置；光栅的 0..1 深度经近远平面反投影，Ray Query 的距离则要用当前像素的视线方向转成 z。两种来源的区别被封装在各自的 shader 里，由 `linearize` / `depthIsLinear` 标志选择。

> [!DANGER] 对 Ray Query 深度做透视线性化
> 光栅深度需要 `LinearizeDepth`；Ray Query 深度已经是线性距离，再套一次公式会得到负值或极大值，导致“每个像素都失焦”或运动模糊方向乱飞。DOF 着色器注释专门警告了这一点。任何深度使用者都必须先看 `linearize` 标志。

## DOF：CoC 与环采样

DOF shader 的逻辑：

```slang title="dof.slang：弥散圆"
float computeCoC(float depth, float focus, float range) {
    float coc = (depth - focus) / max(range, 0.001);
    return clamp(coc, -1.0, 1.0);
}
```

- `focusDistance` 是对焦平面（世界单位/从相机算起的线性深度）；
- `focusRange` 是保持清晰的深度范围；
- 负 CoC 表示焦点前的近景，正 CoC 表示焦点后的远景；`abs(coc)` 决定模糊半径。

实现不是便宜的 3×3 模糊，而是从中心向外取**16 个黄金角环形样本**，每个样本的权重由它自己的 CoC 决定，再加上中心样本的清晰颜色。这样可以避免清晰的近景边缘渗入虚化背景。天空、超远像素的 CoC 为 1，完全按 `bokehRadius` 模糊。

`bokehRadius` 以像素为单位限制最大半径；`nearZ/farZ` 只对光栅深度线性化需要。它没有单独的下采样 DOF 链，直接在全分辨率上做 16 次采样，成本随像素数增长，换来简单的实现和没有额外目标。

## 运动模糊：没有速度缓冲的相机模糊

SimpleEngine 没有物体速度缓冲（object velocity buffer），唯一的运动源估计是**相机**：用上一帧的 view-projection 和当前帧的逆 view-projection，对每个像素做重投影，得到屏幕空间二维速度，然后沿该方向采样。

```slang title="motion_blur.slang 的核心思路"
float4 prevClip = mul(params.prevViewProj, float4(world, 1.0));
float2 prevUv = prevClip.xy / prevClip.w * 0.5 + 0.5;
float2 velocity = (input.uv - prevUv) * params.blurStrength;
// 沿 velocity 方向做 sampleCount 次采样
```

- 第一帧没有历史时，`HasFrameViewProj()` 为假，pass 直通不启用；
- `motionBlurSamples` 被钳制在 2–16；
- `depthIsLinear` 区分光栅 0..1 深度与 Ray Query 视线距离；
- 因为只有相机速度，角色/粒子等自身运动不会产生物体运动模糊。这是一个明确的能力边界，不是实现 bug。

## Bloom：亮部提取、可分离模糊、叠加

### 亮部提取

`bright.slang` 使用 Rec.709 亮度权重（0.2126, 0.7152, 0.0722），在阈值附近做 Unreal 风格的 soft knee：

```slang
float knee = threshold * softThreshold + 1e-5;
float soft = l - threshold + knee;
soft = clamp(soft, 0.0, 2.0 * knee);
soft = soft * soft / (4.0 * knee + 1e-5);
float contribution = max(soft, l - threshold) / max(l, 1e-5);
```

`RenderFeatures.bloomThreshold` 是唯一开关；默认 1.0，意味着只有亮度高于 1 的部分进入 Bloom。`softThreshold` 在 `PostProcessManager` 中固定为 0.5。

### 可分离高斯模糊

`blur.slang` 是一个 9-tap 中间对称高斯（5 个权重：0.227027、0.1945946、0.1216216、0.054054、0.016216），通过 push constant 的 `direction` 做水平或竖直一趟。每一轮迭代包含两趟，目标在 hdr[0] 与 hdr[1] 之间乒乓；下一次水平模糊前先把源图转成 `SHADER_READ_ONLY`，目标转成 `COLOR_ATTACHMENT`，保证同步正确。

```slang title="shaders/sw_modules/hdr_bloom/blur.slang（第 39–58 行：9-tap 可分离高斯）"
[shader("fragment")] float4 PSMain(VSOut i) : SV_TARGET
{
    float2 dir = (pushConsts.direction == 0) ?
                     float2(pushConsts.texelSize.x, 0.0) :
                     float2(0.0, pushConsts.texelSize.y);
    dir *= pushConsts.spread;

    float w[5] = {
        0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216
    };

    float3 result = inputImage.Sample(i.UV).rgb * w[0];
    for (int t = 1; t < 5; ++t)
    {
        float2 offset = dir * float(t);
        result += inputImage.Sample(i.UV + offset).rgb * w[t];
        result += inputImage.Sample(i.UV - offset).rgb * w[t];
    }
    return float4(result, 1.0);
}
```

`bloomIterations`（默认 4）与 `bloomSpread` 控制扩散范围和成本。它们都是 `RenderFeatures` 的字段，由 ImGui 面板直接编辑。

> [!NOTE] 这是单级全分辨率 Bloom
> 当前实现不是常见的多级降采样金字塔 + 上采样合成，而是全分辨率的亮部提取 + 多轮可分离模糊。这样做实现简单、参数直观，但大半径模糊在 4K 下成本较高。如果想改成多级 mip 链，需要在 PostProcessManager 增加降采样目标与对应的合成权重；现有资源布局已经为额外目标留出了空间（但数组大小要同步扩大）。

## 最终合成：色调映射与 FXAA

最终合成使用的是 `shaders/sw_modules/hdr_bloom/bloom_composite.slang`，而不是名字更像的 `postprocess/composite.slang`（后者是 HDR 链不可用时的简化回退）。它的顺序是：

1. **FXAA（可选）** 作用于 `sceneColor`（当前的 sharp 图）；
2. 叠加 Bloom：`color = scene + bloom * bloomIntensity`；
3. 乘曝光；
4. 选择并应用色调映射算子：
   - `tonemapOp = 0`：ACES 拟合（Narkowicz，形状 clamp((x(2.51x+0.03))/(x(2.43x+0.59)+0.14))）；
   - `tonemapOp = 1`：Reinhard `x/(1+x)`；
   - `tonemapOp = 2`：Uncharted2/Hable 曲线，并除以白点归一化；
5. 若交换链不是 sRGB 格式，手动做 `pow(color, 1/2.2)`；若支持 sRGB，直接写线性值并在存储时由硬件编码。

`PostProcessSettings` 里 `tonemapOp` 的注释就是 0 = ACES、1 = Reinhard、2 = Uncharted2。`PostProcessManager::render()` 把它经 push constant 传入；如果只改 shader 不传这个值，UI 上换算子不会生效。

### FXAA

FXAA 在每个像素上读取 3×3 邻域的 luma：

- 平坦区域直接返回；
- 用上下左右邻居的二阶导数判断边缘方向；
- 沿估计方向取 ±1.5 像素的两个样本，按中心与邻域均值的关系混合，最多 0.75 权重。

阈值被刻意调低（`range < max(0.01, lMax * 0.05)` 直接跳过），否则在 HDR 输入上常规阈值会跳过几乎所有边缘，看起来“FXAA 勾了没效果”。FXAA 是**无历史**的，所以不会拖影、不会闪烁；代价是质量低于正确实现的 TAA。它放在最终合成内部，是为了同时覆盖 Raster 与 Ray Query——任何只改 3D 场景的 AA 都无法修饰 UI 或后处理边缘。

```slang title="shaders/sw_modules/hdr_bloom/bloom_composite.slang（第 98–115 行：FXAA 边缘判定与混合）"
    const float lMin  = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    const float lMax  = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    const float range = lMax - lMin;
    if (range < max(0.01, lMax * 0.05))
    {
        return center;
    }

    const float  edgeV = abs(lN + lS - 2.0 * lM);
    const float  edgeH = abs(lW + lE - 2.0 * lM);
    const float2 dir   = (edgeH >= edgeV) ? float2(texel.x, 0.0) : float2(0.0, texel.y);

    const float3 cA = sceneColor.Sample(uv - dir * 1.5).rgb;
    const float3 cB = sceneColor.Sample(uv + dir * 1.5).rgb;
    const float  lA = Luma(cA);
    const float  lB = Luma(cB);
    const float  blend = saturate(1.0 - abs(lM - 0.5 * (lA + lB)) / max(range, 1e-5));
    return lerp(center, (cA + cB) * 0.5, 0.75 * blend);
```

```slang title="shaders/sw_modules/hdr_bloom/bloom_composite.slang（第 118–154 行：最终合成 PSMain）"
[shader("fragment")] float4 PSMain(VSOut i) : SV_TARGET
{
    float3 scene = sceneColor.Sample(i.UV).rgb;
    if (pushConsts.fxaaEnabled > 0.5)
    {
        scene = ApplyFXAA(i.UV, scene);
    }
    float3 bloom = bloomColor.Sample(i.UV).rgb;

    // Add bloom, then apply exposure.
    // 叠加 Bloom，再应用曝光。
    float3 color = scene + bloom * pushConsts.bloomIntensity;
    color *= pushConsts.exposure;

    // Select the tone mapping operator.
    // 选择色调映射算子。
    if (pushConsts.tonemapOp == 0)
        color = acesTonemap(color);
    else if (pushConsts.tonemapOp == 1)
        color = reinhardTonemap(color);
    else
        color = uncharted2Tonemap(color);
    if (pushConsts.tonemapOp == 2)
    {
        float3 w = uncharted2Tonemap(float3(11.2, 11.2, 11.2));
        color = color / max(w, float3(1e-6, 1e-6, 1e-6));
    }

    // When the attachment is SRGB the hardware encodes at store, otherwise gamma.
    // 附件为 SRGB 时硬件在写入时编码，否则手动 gamma。
    if (pushConsts.outputIsSRGB == 0)
        color = pow(max(color, 0.0), float3(1.0 / 2.2));
    else
        color = saturate(color);

    return float4(color, 1.0);
}
```

> [!OPTIONAL] Ray Query 里的 TAA resolve 目前没有启用
> Ray Query 主 shader 内有亚像素抖动、历史重投影、用历史 alpha 存深度做去遮挡判断的 TAA resolve 代码，但渲染器在填充 Ray Query UBO 时写死了 `ubo.taaEnabled = 0`、`taaBlend = 0`、`taaHistoryValid = 0`，也没有对应的 UI 开关。这是一条保留但未接入的路径，不要把它算进当前画面质量。实际生效的抗锯齿是两条路径共享的最终合成 FXAA。

## 布局与同步：看似琐碎但最容易崩

后处理代码里大量出现：

- 把目标图从 `SHADER_READ_ONLY_OPTIMAL` 转成 `COLOR_ATTACHMENT_OPTIMAL` 才能渲染；
- 渲染后把颜色附件转回 `SHADER_READ_ONLY_OPTIMAL` 才能被下一个 pass 采样；
- 在目标之间乒乓时，源和目标不能是同一张图（否则 read/write hazard）；
- 每帧用 `imageLayout = eShaderReadOnlyOptimal` 写 descriptor；
- 用 `vk::ImageMemoryBarrier2` + `DependencyInfo` 而非旧式 `vkCmdPipelineBarrier`。

这套逻辑与交换链布局跟踪（`swapChainImageLayouts`）一样，都是“状态表必须与实际布局一致”的问题。一个非常典型的历史错误是：offscreen 场景颜色在创建时第一次用 `UNDEFINED → COLOR_ATTACHMENT`，之后忘记在某个分支把布局写回 `SHADER_READ_ONLY`，就会出现 “expects COLOR_ATTACHMENT, current SHADER_READ_ONLY” 并可能崩在驱动里。

> [!DANGER] 后处理调试的三个高频原因
> 1. **颜色空间错**：输出到 sRGB 附件时手动 gamma，或对光栅/RQ 的颜色做了两次色调映射导致发灰/过曝；
> 2. **深度语义错**：把 Ray Query 的线性距离当 0..1 深度线性化；
> 3. **布局/目标复用错**：源与目标同一张图，或者两个 Pass 共用一个中间目标。它们都表现为“画面花/黑”，但不是 shader 数学问题。先打开验证层，再审每张图的 old/new layout。

## 参数如何从面板到达 shader

以 Bloom 为例：

```text
ImGui slider → RenderFeatures.bloomThreshold
            → Renderer::ApplyRenderFeatures()
            → PostProcessManager::settings.bloomThreshold
            → render(): BrightPush{ threshold = settings.bloomThreshold, ... }
            → pushConstants → bright.slang
```

SSAO、DOF、exposure、tonemapOp 都遵循同一条路径。`RenderFeatures` 是持久/可序列化的用户意图，`PostProcessSettings` 是“这一帧要传给 manager 的解析结果”，两部分不是同一个结构，但每帧保持同步。

如果你新增一个后处理参数，至少需要改四处：`RenderFeatures`、`Renderer::ApplyRenderFeatures()`、`PostProcessSettings`、manager 的 push/UBO——否则就会得到一个“UI 里存在但不生效”的滑杆。这个检查表会在第 17 篇扩展指南中再次出现。

## 最小复现清单

想验证后处理链是否完整，可以按这个顺序开关：

1. 关闭所有后处理（`bloom = off`、`ssao = off`、`dof = off`、`fxaa = off`），确认场景仍能直接显示；
2. 只开 Bloom：看高亮区域扩散、背景不变；
3. 只开 SSAO：缝隙变暗，平面保持；
4. SSAO + DOF 同开：确认 SSAO 不再被 DOF 覆盖（回归点）；
5. SSAO + DOF + 运动模糊 + Bloom：检查序列确实按四步链执行；
6. 切到 Ray Query：确认 FXAA、SSAO、Bloom 与光栅的观感一致；检查 Ray Query 的 TAA 是否仍应保持关闭。

下一篇进入 Ray Query 的深层：TLAS/BLAS 的构建、二次射线、GI、厚玻璃与 OMM。它是这个引擎里最“现代 Vulkan”也最复杂的一段。

