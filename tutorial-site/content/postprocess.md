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
  - src/render/renderer_core.cpp:519-543
---
场景渲染输出的是**线性 HDR 颜色**：一个白色灯泡的亮度可以是 50，阴影里是 0.01。显示器只能显示 0–1 的 sRGB 值，因此在最终写入交换链前，必须有人做“曝光 + 色调映射 + gamma/sRGB 编码”。SimpleEngine 把这套工作交给两条渲染路径共用的 `PostProcessManager`。

## 章导读：在光照之后，还能改什么？

官方主教程的 [Depth buffering](https://docs.vulkan.org/tutorial/latest/07_Depth_buffering.html)、[Multisampling](https://docs.vulkan.org/tutorial/latest/10_Multisampling.html) 和 [Images](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/00_Images.html) 讲的是如何把渲染结果写进图像、如何采样/过滤；它们不直接教后处理链，但都是 prerequisite。SimpleEngine 在 3D 之后有一整段 `PostProcessManager` 流程：SSAO/DOF/运动模糊/ Bloom/色调映射/FXAA 共享若干 HDR 目标和一张线性深度输入。如果你只懂 PBR 光照，第一次看这些效果很容易把“之后处理颜色”的 pass 误当光照本身。

本章建议顺序：[设计边界](postprocess/01-设计边界.md) 先认清输入输出；[FullscreenPass](postprocess/02-fullscreenpass没有顶点缓冲的全屏三角形.md) 与 [六个 HDR 目标](postprocess/03-六个-hdr-目标.md) 给基础设施；[执行顺序](postprocess/04-一条执行的顺序.md) 和 [深度从哪里来](postprocess/05-深度从哪里来.md) 决定后面的前提；然后依次读 [DOF](postprocess/06-dofcoc-与环采样.md)、[运动模糊](postprocess/07-运动模糊没有速度缓冲的相机模糊.md)、[Bloom](postprocess/08-bloom亮部提取可分离模糊叠加.md)、[最终合成/FXAA](postprocess/09-最终合成色调映射与-fxaa.md)；最后用 [布局与同步](postprocess/10-布局与同步看似琐碎但最容易崩.md)、[参数路径](postprocess/11-参数如何从面板到达-shader.md)、[最小复现](postprocess/12-最小复现清单.md) 查工程问题。每个小节都依赖一个共同前提：知道哪张 HDR 目标是当前“清晰图”。

这个链是教学可读的单线程、手工资源安排：没有 temporal（TAA 代码在但未启用）、没有速度缓冲的物体运动模糊、没有 mip-chain Bloom 或商用级 DOF；FXAA 取代了更贵的采样 AA。它仍然有 DOF gather 的全分辨率代价、整幅 AO 乘暗、布局转移和中间目标维护等成本。未来可做 mip-chain、temporal、velocity buffer、RenderGraph、自动截图回归或色彩管理；这些都还没接入当前主线，不应当作已能用的功能。所有 COMPARE 框是通用替代方案。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“设计边界”到“最小复现清单”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="postprocess-设计边界.html"><b><span class="num">01</span>设计边界</b><small>PostProcessManager 的输入和输出很清晰：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-fullscreenpass没有顶点缓冲的全屏三角形.html"><b><span class="num">02</span>FullscreenPass：没有顶点缓冲的全屏三角形</b><small>后处理里所有 pass 都借助一个很薄的全屏绘制辅助类 FullscreenPass（定义在 src/renderer/postprocess/post_process_manager.h 顶部）…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-六个-hdr-目标.html"><b><span class="num">03</span>六个 HDR 目标</b><small>PostProcessManager::init() 创建 6 个 R16G16B16A16_SFLOAT 目标（代码中的 m_hdr[0..5]）：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-一条执行的顺序.html"><b><span class="num">04</span>一条执行的顺序</b><small>假设 SSAO、DOF、运动模糊、Bloom、FXAA 全开：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-深度从哪里来.html"><b><span class="num">05</span>深度从哪里来</b><small>每一帧，manager 先决定 activeDepthInfo 与 depthLinearize：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-dofcoc-与环采样.html"><b><span class="num">06</span>DOF：CoC 与环采样</b><small>focusDistance 与 focusRange 决定每个像素的 CoC，linearize 区分光栅深度与 Ray Query 的线性距离；本页按 PSMain 逐步解释黄金角环形采样、样本…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-运动模糊没有速度缓冲的相机模糊.html"><b><span class="num">07</span>运动模糊：没有速度缓冲的相机模糊</b><small>SimpleEngine 只有相机重投影运动模糊：用当前世界位置经上一帧 view-proj 重投影得到屏幕速度，再沿它采样；本页按 PSMain 逐步说明它的边界与开关。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-bloom亮部提取可分离模糊叠加.html"><b><span class="num">08</span>Bloom：亮部提取、可分离模糊、叠加</b><small>bright.slang 使用 Rec.709 亮度权重（0.2126, 0.7152, 0.0722），在阈值附近做 Unreal 风格的 soft knee：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-最终合成色调映射与-fxaa.html"><b><span class="num">09</span>最终合成：色调映射与 FXAA</b><small>最终合成使用的是 shaders/sw_modules/hdr_bloom/bloom_composite.slang，而不是名字更像的 postprocess/composite.slang（后…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-布局与同步看似琐碎但最容易崩.html"><b><span class="num">10</span>布局与同步：看似琐碎但最容易崩</b><small>把目标图从 SHADER_READ_ONLY_OPTIMAL 转成 COLOR_ATTACHMENT_OPTIMAL 才能渲染； 渲染后把颜色附件转回 SHADER_READ_ONLY_OPTIM…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-参数如何从面板到达-shader.html"><b><span class="num">11</span>参数如何从面板到达 shader</b><small>后处理参数要穿过 RenderFeatures、ApplyRenderFeatures()、PostProcessSettings、push/UBO 与 shader 五站；本页用 motion …</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="postprocess-最小复现清单.html"><b><span class="num">12</span>最小复现清单</b><small>用逐项开关的方式验证共享后处理链：先让所有效果关闭、再逐项打开、最后连同 Ray Query 一起对比；每一步只看一个变量并留下可重复的截图。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。先认设计边界和基础设施，再读执行顺序、深度来源；接着是 DOF、运动模糊、Bloom、FXAA 四个效果，最后查同步、参数链和复现。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
