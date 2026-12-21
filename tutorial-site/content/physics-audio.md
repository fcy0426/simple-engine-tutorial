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
  - src/core/engine.cpp:1591-1595, 4328-4328, 4524-4550, 4607-4660
  - src/core/engine.cpp:4524-4531
---
引擎里同时存在两个物理世界：一个自研的 PhysicsSystem，一个 CharacterSystem 持有的 Jolt 世界。它们各自负责什么、为什么不能互相“推”、角色的 CharacterVirtual 用什么形状、OpenAL 流式播放与 HRTF compute 如何工作，都在这一章。

<!-- depth-expansion-v2 -->

## 章导读：两个物理世界与一套声音

官方 [Physics basics](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Subsystems/04_physics_basics.html)、[Vulkan physics](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Subsystems/05_vulkan_physics.html)、[Audio basics](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Subsystems/02_audio_basics.html) 与 [glTF Physics Integration](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Physics_Integration/01_introduction.html) 提供了物理/音频的基础词汇。SimpleEngine 的情况更复杂：**自研 PhysicsSystem（GPU-only）**和 CharacterSystem 持有的 **Jolt 世界**是两个独立世界；音频用 OpenAL Soft 播放，并在其之上有 HRTF compute 路径。读这一章要先接受“引擎里可能同时存在多套系统”，再学会分清谁负责什么。

读法：[两个物理世界](physics-audio/01-先说一个容易踩的事实两个物理世界.md) 先统一定位；[PhysicsSystem](physics-audio/02-physicssystem自研刚体与-gpu-数据路径.md) 与 [Jolt 世界](physics-audio/03-joltphysicsworld角色与可交互道具.md) 分别深入；[帧顺序](physics-audio/04-帧顺序物理角色动画谁先谁后.md) 看谁先更新、一帧里哪些系统被加载门控；[音频与 HRTF](physics-audio/05-音频openal-soft-与-hrtf.md) 是另一条时钟/线程线；[最小验证](physics-audio/06-最小验证流程.md) 把观察闭环。先修是刚体、碰撞形状、CharacterVirtual 和采样/声源的基础；不要把 02 的 GPU-only 约束套到 03 的 Jolt 世界。

当前取舍：自研 PhysicsSystem 是 GPU-only 且无 CPU 回退，它不负责角色/道具/地形；Jolt 负责角色/道具和部分静态世界，两个世界不互相推动。音频有 OpenAL Soft 的常规路径与自定义 HRTF；监听者更新在相机控制之前，可能滞后一帧。没有统一物理 API、物理桥接、音频遮挡/混响、确定性无头测试。未来可统一或桥接物理、同步音频/相机与做固定场景的回放。以上仅为方向；COMPARE 框里的路线是通用背景。

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
