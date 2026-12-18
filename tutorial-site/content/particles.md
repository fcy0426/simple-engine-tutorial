---
title: GPU 粒子系统
slug: particles
order: 10
part: 渲染
summary: 一份 shader 管所有效果：粒子池如何用 compute 积分、用 6 顶点 billboard 绘制、用质心回读驱动点光源；以及“数据驱动 emitter”与两条渲染路径的合成方式。
level: 进阶
tags: [粒子, Compute, SSBO, Billboard]
sources:
  - src/render/renderer_particles.cpp:75-92, 174-666, 1110-1597
  - src/particles/emitter_desc.h:1-243
  - src/particles/emitter_loader.cpp:1-643
  - shaders/particles/particle_update.comp.slang:16-22, 73-78
  - shaders/particles/particle_billboard.vert.slang:1-172
  - shaders/particles/particle_billboard.frag.slang:1-213
  - Assets/particles/snow.json:1-93
---
粒子看起来像是“渲染里的小问题”，但要让雪、雨、火星、烟、爆炸在同一个引擎里同时工作，还要对帧率、光照和光追模式友好，就需要一套清晰的数据流。SimpleEngine 的粒子系统采用一个很干净的设计：**CPU 只负责发射器配置与提交，GPU 负责每个粒子的生命周期、积分、billboard 展开与绘制；唯一从 GPU 回到 CPU 的数据是每个发射器的质心，用来驱动点光源。**
