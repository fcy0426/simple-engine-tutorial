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

<!-- depth-expansion-v2 -->

## 章导读：把粒子当作数据流，而不是一堆 sprite

官方主教程的 [Compute shader](https://docs.vulkan.org/tutorial/latest/11_Compute_Shader.html) 是这里最直接的先修：storage buffer、dispatch、原子/归约；[Vertex input description](https://docs.vulkan.org/tutorial/latest/04_Vertex_buffers/00_Vertex_input_description.html) 和 [Vertex buffer creation](https://docs.vulkan.org/tutorial/latest/04_Vertex_buffers/01_Vertex_buffer_creation.html) 支撑实例化 billboard，[Multiple objects](https://docs.vulkan.org/tutorial/latest/16_Multiple_Objects.html) 让你熟悉实例数据。SimpleEngine 的粒子系统是一条闭合数据流：JSON emitter → GPU 粒子池（64 B/粒子）→ compute 更新 → vertex/fragment billboard → Raster/Ray Query 合成；特殊一点的是用子组归约回读质心，来驱动一盏点光。

建议按 [一句话架构](particles/01-一句话架构.md) → [数据驱动：emitter](particles/02-数据驱动一个-emitter-由什么组成.md) → [粒子池与数据布局](particles/03-粒子池与数据布局.md) → [生命周期、力与碰撞](particles/04-生命周期力与碰撞.md) → [渲染：六顶点片元](particles/05-渲染一个顶点着色器六顶点片元.md) → [质心回读](particles/06-从粒子到点光源质心的回读.md) → [性能预算与边界](particles/07-性能预算与已知边界.md) → [添加新效果](particles/08-如何添加一个新粒子效果.md) 读。01 先给全貌；03 的 AoS 布局/槽位与 04 的生命周期决定 05 的 vertex 读取方式；06 的回读又让 GPU 数据进入 CPU 灯表，不能当免费功能。

本引擎的取舍：用 GPU compute + 固定池 + 数据 emitter 代替 CPU 粒子；billboard 没有体积阴影、没有真正软粒子、没有 GPU 排序；碰撞只是简单近似，不能用 Jolt 逐粒子。性能受 overdraw、预算、回读与图集层数限制，自动降级尚未实现。未来可做软粒子、GPU 排序、体素/深度碰撞、SoA 或压缩布局；这些还不是当前功能。COMPARE 框只讨论其它引擎的常见实现。

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
