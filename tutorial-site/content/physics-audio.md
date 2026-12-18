---
title: 物理与空间音频
slug: physics-audio
order: 14
part: 系统
summary: 引擎里同时存在两个物理世界：一个自研的 PhysicsSystem，一个 CharacterSystem 持有的 Jolt 世界。它们各自负责什么、为什么不能互相“推”、角色的 CharacterVirtual 用什么形状、OpenAL 流式播放与 HRTF compute 如何工作，都在这一章。
level: 基础
tags: [物理, Jolt, 音频, OpenAL, HRTF]
sources:
  - src/physics/physics_system.h:44-154, 215-500
  - src/physics/physics_system.cpp:265-839, 1574-1699
  - src/physics/jolt_world.h:1-334
  - src/physics/jolt_world.cpp:192-205, 274-356, 409-420, 441-457, 474-485
  - shaders/physics/physics.slang:21-30, 79-95, 130-177, 218-278, 358-740
  - src/character/character_system.h:1-1161
  - src/character/character_system.cpp:3104-3216, 4948-6642
  - src/audio/audio_system.h:1-436
  - src/audio/audio_system.cpp:937-1244, 1341-1474, 1941-2004
  - src/render/renderer_compute.cpp:1-658
  - shaders/audio/hrtf.slang:1-262
  - src/core/engine.cpp:1575-1579, 4293-4302, 4505-4524, 4581-4635
  - src/core/engine.cpp:4498-4505
---
引擎里同时存在两个物理世界：一个自研的 PhysicsSystem，一个 CharacterSystem 持有的 Jolt 世界。它们各自负责什么、为什么不能互相“推”、角色的 CharacterVirtual 用什么形状、OpenAL 流式播放与 HRTF compute 如何工作，都在这一章。

