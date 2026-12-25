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

## 从官方教程走到这一页

官方 [Images](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/00_Images.html)、[Mipmaps](https://docs.vulkan.org/tutorial/latest/09_Generating_Mipmaps.html) 与 [Multisampling](https://docs.vulkan.org/tutorial/latest/10_Multisampling.html) 涉及采样和 mip；Bloom 自己用多级 HDR 目标。本页把亮部提取—可分离模糊—合成放回后处理链。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **两遍可分离高斯（本引擎）**：实现简单、成本可预测；大半径需要多次迭代/下采样，否则成本上升。
> - **Mip 链生成 + 上采样合并（Karis/Unreal 式）**：高质量、便宜，适合大范围光晕；需要 mip 生成、逐级加权/下采样约定，当前未走。
> - **物理镜头衍射/光晕**：光学真实但昂贵、需要相机参数；本引擎是非物理的阈值 Bloom。
>
> **为什么本引擎没有采用、会遇到什么**：当前 Bloom 的 soft knee、阈值/强度/迭代/传播参数是与具体 HDR 范围绑定的视觉调参；它不会从光源能量推导真实 bloom，也容易把 UI/高亮误当亮部。多数 pass 的中间目标是固定数量，增加迭代会增成本；没有动态分辨率。


> [!FUTURE] 如果继续扩展这个引擎
> 可以尝试 mip-chain bloom 改善大半径质量/成本，或把权重设计成能量守恒；需要对比光晕形状和过曝光。当前没有。

## 读完自检

- 阈值 soft knee 的作用是避免哪种视觉硬边？
- 为什么可分离高斯“可分离”能减少采样次数，但大半径仍贵？

## 回到代码：按这个顺序

1. 打开 `shaders/sw_modules/hdr_bloom/bright.slang`、`blur.slang` 与 `bloom_composite.slang`，分清亮部提取、可分离模糊与合成各自读写的目标。
2. 在 `post_process_manager.cpp` 搜 Bloom 相关 pass 的创建/调用及 `bloomThreshold`/`bloomIterations`/`bloomSpread` 的传递，确认迭代与目标数量怎样对应。
3. 调参用同一曝光和场景；如果改 mip 链/模糊算法，先记录现有高亮形状与耗时，再在 bloom pass 内部替换，不要把色调映射一起改掉。
