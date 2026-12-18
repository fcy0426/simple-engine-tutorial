---
title: Bloom：亮部提取、可分离模糊、叠加
slug: bloom亮部提取可分离模糊叠加
chapter: postprocess
order: 8
summary: bright.slang 使用 Rec.709 亮度权重（0.2126, 0.7152, 0.0722），在阈值附近做 Unreal 风格的 soft knee：
sources:
  - shaders/sw_modules/hdr_bloom/bright.slang:1-61
  - shaders/sw_modules/hdr_bloom/blur.slang:1-58
---
## 亮部提取

`bright.slang` 使用 Rec.709 亮度权重（0.2126, 0.7152, 0.0722），在阈值附近做 Unreal 风格的 soft knee：

```slang
float knee = threshold * softThreshold + 1e-5;
float soft = l - threshold + knee;
soft = clamp(soft, 0.0, 2.0 * knee);
soft = soft * soft / (4.0 * knee + 1e-5);
float contribution = max(soft, l - threshold) / max(l, 1e-5);
```

`RenderFeatures.bloomThreshold` 是唯一开关；默认 1.0，意味着只有亮度高于 1 的部分进入 Bloom。`softThreshold` 在 `PostProcessManager` 中固定为 0.5。

## 可分离高斯模糊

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
