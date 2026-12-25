---
title: 最终合成：色调映射与 FXAA
slug: 最终合成色调映射与-fxaa
chapter: postprocess
order: 9
summary: 最终合成使用的是 shaders/sw_modules/hdr_bloom/bloom_composite.slang，而不是名字更像的 postprocess/composite.slang（后者是 HDR 链不可用时的简化回退）。它的顺序是：
sources:
  - shaders/sw_modules/hdr_bloom/bloom_composite.slang:1-154
---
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

## FXAA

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

## 从官方教程走到这一页

官方 [Multisampling](https://docs.vulkan.org/tutorial/latest/10_Multisampling.html) 与 [Swap chain recreation](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/04_Swap_chain_recreation.html) 讲采样/输出格式。最终合成要做 HDR→LDR 的 tonemap 和边沿抗锯齿；本页还区分了真实使用的 bloom_composite.slang 与名字相近的回退 composite。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **ACES/AgX/Reinhard 等 tonemap**：不同高光压缩和色相行为；本引擎有 `tonemapOp` 选择，但不是任意 LUT/色彩管理。
> - **FXAA（本引擎）**：屏幕空间边缘检测/混色，便宜，适合作为简单 AA；会模糊细节并受文字/细线影响。
> - **TAA/MSAA**：TAA 需要历史/运动（代码有但 UBO 关闭）；MSAA 需要几何管线采样与解析，当前没有把两者作为主线抗锯齿。
>
> **为什么本引擎没有采用、会遇到什么**：FXAA 不能修复闪烁和几何走样，对细线/文字会有副作用；当前它和 tonemap 在同一个合成 pass 中。TAA resolve 的代码存在但当前未启；不要把它当作已生效。最终输出可能与色彩空间/sRGB 约定相关，改用 HDR 显示器方案需要重新验证。


> [!FUTURE] 如果继续扩展这个引擎
> 可以启用 TAA（先解决历史失效/速度缓冲）或研究 MSAA/超采样；也可以引入 ACES/AgX LUT，但色彩管线需要统一。当前未实现这些的可靠切换。

## 读完自检

- FXAA 为什么属于后处理，而 MSAA 不是？
- 为什么“代码里有 TAA”不能说明这个引擎已经启用了 TAA？

## 回到代码：按这个顺序

1. 在 `shaders/sw_modules/hdr_bloom/bloom_composite.slang` 找最终 PSMain 与 FXAA 分支，确认 tone mapping、曝光和边缘混合的先后。
2. 在 `post_process_manager.cpp` 搜 `tonemapOp` 等设置与 composite pipeline 的绑定；确认当前实际读的是哪个 composite shader、是否启用了 FXAA。
3. 若要换 tonemap/AA，先固定一张 HDR 场景和曝光，再只改 composite；TAA 若未启用，不要用它的代码存在来宣称已生效。改完重新检查 sRGB 输出和细线的表现。
