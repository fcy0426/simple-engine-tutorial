---
title: 环境光遮蔽：SSAO 的实现
slug: ssao
order: 7
part: 渲染
summary: 没有 G-Buffer 的前向渲染里，SSAO 怎么拿到位置与法线？深度约定错一步为什么整项效果就“几乎不起作用”？这一章逐行拆开 20 样本半球核、4×4 旋转、5×5 模糊与两条路径的深度来源。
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
