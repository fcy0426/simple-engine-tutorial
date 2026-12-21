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
  - src/render/renderer_core.cpp:518-542
---
场景渲染输出的是**线性 HDR 颜色**：一个白色灯泡的亮度可以是 50，阴影里是 0.01。显示器只能显示 0–1 的 sRGB 值，因此在最终写入交换链前，必须有人做“曝光 + 色调映射 + gamma/sRGB 编码”。SimpleEngine 把这套工作交给两条渲染路径共用的 `PostProcessManager`。

<!-- depth-expansion-v2 -->

## 章导读：在光照之后，还能改什么？

官方主教程的 [Depth buffering](https://docs.vulkan.org/tutorial/latest/07_Depth_buffering.html)、[Multisampling](https://docs.vulkan.org/tutorial/latest/10_Multisampling.html) 和 [Images](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/00_Images.html) 讲的是如何把渲染结果写进图像、如何采样/过滤；它们不直接教后处理链，但都是 prerequisite。SimpleEngine 在 3D 之后有一整段 `PostProcessManager` 流程：SSAO/DOF/运动模糊/ Bloom/色调映射/FXAA 共享若干 HDR 目标和一张线性深度输入。如果你只懂 PBR 光照，第一次看这些效果很容易把“之后处理颜色”的 pass 误当光照本身。

本章建议顺序：[设计边界](postprocess/01-设计边界.md) 先认清输入输出；[FullscreenPass](postprocess/02-fullscreenpass没有顶点缓冲的全屏三角形.md) 与 [六个 HDR 目标](postprocess/03-六个-hdr-目标.md) 给基础设施；[执行顺序](postprocess/04-一条执行的顺序.md) 和 [深度从哪里来](postprocess/05-深度从哪里来.md) 决定后面的前提；然后依次读 [DOF](postprocess/06-dofcoc-与环采样.md)、[运动模糊](postprocess/07-运动模糊没有速度缓冲的相机模糊.md)、[Bloom](postprocess/08-bloom亮部提取可分离模糊叠加.md)、[最终合成/FXAA](postprocess/09-最终合成色调映射与-fxaa.md)；最后用 [布局与同步](postprocess/10-布局与同步看似琐碎但最容易崩.md)、[参数路径](postprocess/11-参数如何从面板到达-shader.md)、[最小复现](postprocess/12-最小复现清单.md) 查工程问题。每个小节都依赖一个共同前提：知道哪张 HDR 目标是当前“清晰图”。

这个链是教学可读的单线程、手工资源安排：没有 temporal（TAA 代码在但未启用）、没有速度缓冲的物体运动模糊、没有 mip-chain Bloom 或商用级 DOF；FXAA 取代了更贵的采样 AA。它仍然有 DOF gather 的全分辨率代价、整幅 AO 乘暗、布局转移和中间目标维护等成本。未来可做 mip-chain、temporal、velocity buffer、RenderGraph、自动截图回归或色彩管理；这些都还没接入当前主线，不应当作已能用的功能。所有 COMPARE 框是通用替代方案。

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
