---
title: DOF：CoC 与环采样
slug: dofcoc-与环采样
chapter: postprocess
order: 6
summary: focusDistance 与 focusRange 决定每个像素的 CoC，linearize 区分光栅深度与 Ray Query 的线性距离；本页按 PSMain 逐步解释黄金角环形采样、样本权重与边界。
sources:
  - shaders/sw_modules/dof/dof.slang:1-152
  - src/renderer/postprocess/post_process_manager.cpp:811-819
---
DOF shader 的逻辑：

```slang title="dof.slang：弥散圆（节选）"
float computeCoC(float depth, float focus, float range) {
    float coc = (depth - focus) / max(range, 0.001);
    return clamp(coc, -1.0, 1.0);
}
```

- `focusDistance` 是对焦平面（世界单位/从相机算起的线性深度）；
- `focusRange` 是保持清晰的深度范围；
- 负 CoC 表示焦点前的近景，正 CoC 表示焦点后的远景；`abs(coc)` 决定模糊半径。

实现不是便宜的 3×3 模糊，而是从中心向外取**16 个黄金角环形样本**，每个样本的权重由它自己的 CoC 决定，再加上中心样本的清晰颜色。这样可以避免清晰的近景边缘渗入虚化背景。深度接近远平面的天空/超远像素 CoC 会被 clamp 到 ±1，并按 `bokehRadius` 模糊；如果深度无效（0、NaN 或 >1e6），shader 会退回 `focusDistance`，此时 CoC 为 0。

`bokehRadius` 以像素为单位限制最大半径；`nearZ/farZ` 只对光栅深度线性化需要。它没有单独的下采样 DOF 链，直接在全分辨率上做 16 次采样，成本随像素数增长，换来简单的实现和没有额外目标。

## 从 PSMain 一步步读

1. **深度来源**：`pc.linearize > 0.5` 时，采样到的是光栅深度附件（0..1 透视深度），先转回 NDC 再做透视线性化；Ray Query 路径给的是已经是线性的视空间距离，不能再线性化。
2. **无效深度保护**：`rawDepth` 为 0、NaN 或超过 `1e6` 时退回 `focusDistance`，避免黑块；天空在有效深度接近远平面时通常会得到较大的 CoC。
3. **CoC**：`computeCoC(depth, focusDistance, focusRange)` 把“离焦平面的有符号距离”归一化并 clamp 到 [-1,1]；只有绝对值参与模糊半径。
4. **环形采样**：16 个样本按黄金角 `2.39996323` 分布在半径 `t * bokehRadius * |CoC|` 上；中心样本贡献 1.0 权重。
5. **样本权重**：每个样本按自身 CoC 加权（`lerp(1.0, sampleCoc, cocAbs)`），这样清晰前景边缘不会大量渗入虚化背景。
6. **除权**：最终颜色是累积值除以总权重；不是简单平均。

```slang title="shaders/sw_modules/dof/dof.slang（第 114–151 行：黄金角环形采样与权重）"
    // Ring gather: 16 samples distributed on a golden-angle spiral.
    // 环形聚集：16 个按黄金角螺旋分布的采样点。
    const int   SAMPLE_COUNT = 16;
    float3      accumulated  = center;
    float       totalWeight  = 1.0;
    const float goldenAngle  = 2.39996323;

    [unroll]
    for (int s = 0; s < SAMPLE_COUNT; ++s)
    {
        float t = (float(s) + 0.5) / float(SAMPLE_COUNT);
        // Radius grows with the ring index and the CoC.
        // 半径随环索引与 CoC 增大。
        float radius = t * pc.bokehRadius * cocAbs;
        float angle  = float(s) * goldenAngle;
        float2 offset = float2(cos(angle), sin(angle)) * radius * texelSize;

        float2 sampleUv = i.uv + offset;
        float3 sampleColor = sceneColor.SampleLevel(sampleUv, 0).rgb;
        float  sampleRaw   = linearDepth.SampleLevel(sampleUv, 0).r;
        if (pc.linearize > 0.5)
        {
            const float sampleNdc = sampleRaw * 2.0 - 1.0;
            sampleRaw = (2.0 * pc.nearZ * pc.farZ) / (pc.farZ + pc.nearZ - sampleNdc * (pc.farZ - pc.nearZ));
        }
        float  sampleDepth = (sampleRaw > 0.0f && sampleRaw < 1e6f && !isnan(sampleRaw)) ? sampleRaw : pc.focusDistance;
        float  sampleCoc   = abs(computeCoC(sampleDepth, pc.focusDistance, pc.focusRange));

        // Weight samples by their own CoC so sharp foreground edges do not bleed
        // into blurred backgrounds (and vice versa).
        // 按采样点自身 CoC 加权，避免清晰前景边缘渗入模糊背景（反之亦然）。
        float weight = lerp(1.0, sampleCoc, cocAbs);
        accumulated += sampleColor * weight;
        totalWeight += weight;
    }

    float3 blurred = accumulated / totalWeight;
    return float4(blurred, 1.0);
```

## 动手调一次

- 将 `focusDistance` 调到场景中一个前景物体的深度，观察它变清晰、背景变糊；再调小 `focusRange`，清晰区间变窄。
- 把 `bokehRadius` 从 2 调到 8，观察同一 CoC 下的采样半径与成本；它直接乘在每个样本的像素偏移上。
- 分别切换 Raster / Ray Query，确认同一深度值没有被二次线性化；如果 Ray Query 画面“整体失焦”，优先检查 `linearize` 与深度来源。


<!-- raw -->
<figure class="diagram">
  <div class="diagram-head"><span class="diagram-kicker">数学原理图 · CoC</span><strong class="diagram-title">DOF：CoC 如何随深度变化</strong></div>
  <svg class="diagram-svg" viewBox="0 0 800 400" role="img" aria-label="DOF 的 CoC 随深度变化曲线">
<title>DOF：CoC 随深度的分段线性曲线</title>
<line x1="80" y1="310" x2="760" y2="310" stroke="var(--border-strong)" stroke-width="2"/>
<line x1="80" y1="80" x2="80" y2="330" stroke="var(--border-strong)" stroke-width="2"/>
<line x1="80" y1="210" x2="760" y2="210" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="3 6"/>
<line x1="80" y1="110" x2="760" y2="110" stroke="var(--border)" stroke-width="1" stroke-dasharray="2 8"/>
<line x1="80" y1="310" x2="760" y2="310" stroke="var(--border)" stroke-width="1" stroke-dasharray="2 8"/>
<polyline points="80,290 263,210 491,110 760,110" fill="none" stroke="var(--accent-2)" stroke-width="3"/>
<line x1="263" y1="210" x2="263" y2="310" stroke="var(--accent-warm)" stroke-width="1.5" stroke-dasharray="4 5"/>
<text x="270" y="334" fill="var(--accent-warm)" font-size="13">focusDistance f</text>
<text x="90" y="104" fill="var(--muted)" font-size="13">+1（clamp）</text>
<text x="90" y="207" fill="var(--muted)" font-size="13">0</text>
<text x="90" y="317" fill="var(--muted)" font-size="13">−1（clamp）</text>
<text x="55" y="215" fill="var(--text-2)" font-size="13">CoC</text>
<text x="600" y="337" fill="var(--text-2)" font-size="13">线性深度 d →</text>
<text x="290" y="65" fill="var(--text-2)" font-size="13" font-family="Consolas,monospace">CoC = clamp((d − f) / max(r, 0.001), −1, 1)</text>
<text x="472" y="268" fill="var(--muted)" font-size="13">负：焦点前   正：焦点后</text>
<text x="472" y="288" fill="var(--muted)" font-size="12">这张示例曲线取 f=20、r=25；过限后平台是 clamp</text>
</svg>
  <figcaption><b>怎么读：</b>横轴是线性视空间深度 d，纵轴是 <b>CoC</b>（焦距/焦点前后用有符号数表示）。曲线在 d=f 处穿过 0：焦点前为负、焦点后为正，超出 ±1 后 clamp。示例取 f=20、r=25，所以 d=0 时约 −0.8，d=45 以后为 +1。DOF 环形采样用 <b>abs(CoC)</b> 乘 bokehRadius 决定半径，同时用中心/样本的 CoC 调整权重；图的平台不是“无限模糊”，最大半径仍受 bokehRadius 和 16 个样本限制。</figcaption>
</figure>
<!-- /raw -->

## 从官方教程走到这一页

官方 [Depth buffering](https://docs.vulkan.org/tutorial/latest/07_Depth_buffering.html)、[Multisampling](https://docs.vulkan.org/tutorial/latest/10_Multisampling.html) 与 [Combined image sampler](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/02_Combined_image_sampler.html) 提供深度/采样基础。本页实现的是 gather DOF（从中心向外环采样），不是真实镜头散射。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **Gather DOF（本引擎）**：每个输出像素反查周围样本，权重按 CoC；实现清晰，但全分辨率 16 次采样成本高。
> - **Scatter/点精灵（bokeh quads）**：每个像素根据 CoC 画散斑；对极度失焦更像镜头，但重叠/排序和填充率问题多。
> - **分层降采样/半屏固定镜头**：工业常用，能降成本；需要 tile-max CoC、上下采样混合等基础设施，当前没有。
>
> **为什么本引擎没有采用、会遇到什么**：当前没有单独降采样 DOF 链，16 个全分辨率 ring 样本随着分辨率增长；它用 5×5/有限采样近似散景，不支持真正的圆/多边形光圈。最大半径由 `bokehRadius` 限定；近距离 CoC 为负会用于权重，采样域也受屏幕边界限制。


> [!FUTURE] 如果继续扩展这个引擎
> 可以先做 tile 化半采样、COC 屏幕下采样或圆形 bokeh shaping；要处理深度不连续、半透明与性能。当前只作为扩展方向。

## 读完自检

- CoC 正负分别代表焦点前还是后？为什么权重同时看中心与样本的 CoC？
- Gather DOF 为什么会对边缘过渡产生 halo，而不是真实镜头散景？

## 回到代码：按这个顺序

1. 打开 `shaders/sw_modules/dof/dof.slang`，按 PSMain 读：depth 来源与 linearize → computeCoC → 16 个环形样本 → 权重与最终混合。
2. 在 `post_process_manager.cpp` 搜 `DofPush`/`focusDistance`/`bokehRadius`，确认设置如何进 push constant，深度图从哪来。
3. 调参先从 `RenderFeatures` 的 focusDistance/focusRange/bokehRadius 改起，一次只改一个；同时对比 Raster/RQ，确认线性深度没被二次 linearize。
