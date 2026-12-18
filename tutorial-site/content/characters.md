---
title: 角色：蒙皮、动画状态与物理
slug: characters
order: 11
part: 系统
summary: 一个角色不只是“会动的网格”。从 glTF 骨架、姿态图、蒙皮调色板到计算着色器、Jolt CharacterVirtual、布娃娃和第三人称相机，这一章串起完整的角色帧顺序。
level: 深入
tags: [角色, 蒙皮, 动画, Jolt, 布娃娃]
sources:
  - src/character/character_system.h:76-1159
  - src/character/character_system.cpp:3104-3216, 4085-4160, 4948-6642, 6799-7360, 7500-7556, 7677-8636
  - src/character/character_document.h:1-176
  - src/character/character_view.h:1-390
  - src/scene/animation_component.h:1-366
  - src/scene/animation_component.cpp:90-136
  - src/render/character_render.cpp:464-611, 695-709
  - shaders/character/skinning.comp.slang:1-158
  - src/scene/skeleton.cpp:1-384
  - src/scene/gltf_extras.cpp:187-263, 280-393
---
> [!NOTE] 本章的实现边界
> 当前主线已接入骨架、姿态图、动画混合、morph、计算蒙皮、Jolt `CharacterVirtual`、布娃娃与相机接管；**程序化 IK / 落脚 / 注视只有扩展回调挂点，没有实现，也没有被主线注册**。

角色管线是 SimpleEngine 里耦合最多的子系统之一：它同时读 glTF、驱动动画、向物理提交由自身顶点构成的碰撞凸包、在 GPU 上做形变、给光栅提供顶点缓冲、给 Ray Query 提供可 refit 的 BLAS，还要让第一/第三人称相机和编辑器面板保持一致。理解它的最好方式不是逐个文件读，而是记住**所有权分层**与**每帧的固定顺序**。
