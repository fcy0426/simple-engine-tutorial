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
