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
  - src/core/engine.cpp:1594-1598, 4331-4331, 4527-4553, 4610-4663
  - src/core/engine.cpp:4797-4804
---
引擎里同时存在两个物理世界：一个自研的 PhysicsSystem，一个 CharacterSystem 持有的 Jolt 世界。它们各自负责什么、为什么不能互相“推”、角色的 CharacterVirtual 用什么形状、OpenAL 流式播放与 HRTF compute 如何工作，都在这一章。

## 章导读：两个物理世界与一套声音

官方 [Physics basics](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Subsystems/04_physics_basics.html)、[Vulkan physics](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Subsystems/05_vulkan_physics.html)、[Audio basics](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Subsystems/02_audio_basics.html) 与 [glTF Physics Integration](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Physics_Integration/01_introduction.html) 提供了物理/音频的基础词汇。SimpleEngine 的情况更复杂：**自研 PhysicsSystem（GPU-only）**和 CharacterSystem 持有的 **Jolt 世界**是两个独立世界；音频用 OpenAL Soft 播放，并在其之上有 HRTF compute 路径。读这一章要先接受“引擎里可能同时存在多套系统”，再学会分清谁负责什么。

读法：[两个物理世界](physics-audio/01-先说一个容易踩的事实两个物理世界.md) 先统一定位；[PhysicsSystem](physics-audio/02-physicssystem自研刚体与-gpu-数据路径.md) 与 [Jolt 世界](physics-audio/03-joltphysicsworld角色与可交互道具.md) 分别深入；[帧顺序](physics-audio/04-帧顺序物理角色动画谁先谁后.md) 看谁先更新、一帧里哪些系统被加载门控；[音频与 HRTF](physics-audio/05-音频openal-soft-与-hrtf.md) 是另一条时钟/线程线；[最小验证](physics-audio/06-最小验证流程.md) 把观察闭环。先修是刚体、碰撞形状、CharacterVirtual 和采样/声源的基础；不要把 02 的 GPU-only 约束套到 03 的 Jolt 世界。

当前取舍：自研 PhysicsSystem 是 GPU-only 且无 CPU 回退，它不负责角色/道具/地形；Jolt 负责角色/道具和部分静态世界，两个世界不互相推动。音频有 OpenAL Soft 的常规路径与自定义 HRTF；监听者更新在相机控制之前，可能滞后一帧。没有统一物理 API、物理桥接、音频遮挡/混响、确定性无头测试。未来可统一或桥接物理、同步音频/相机与做固定场景的回放。以上仅为方向；COMPARE 框里的路线是通用背景。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“先说一个容易踩的事实：两个物理世界”到“最小验证流程”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="physics-audio-先说一个容易踩的事实两个物理世界.html"><b><span class="num">01</span>先说一个容易踩的事实：两个物理世界</b><small>在 SimpleEngine 里，“物理”不是一个单例。查看主循环和 CharacterSystem 会发现：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="physics-audio-physicssystem自研刚体与-gpu-数据路径.html"><b><span class="num">02</span>PhysicsSystem：自研刚体与 GPU 数据路径</b><small>src/physics/physics_system.h 定义了一个抽象 RigidBody 接口，支持位置、旋转、缩放、质量、弹性、摩擦、力/冲量、线速度/角速度和运动学模式，以及碰撞形状枚举 …</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="physics-audio-joltphysicsworld角色与可交互道具.html"><b><span class="num">03</span>JoltPhysicsWorld：角色与可交互道具</b><small>src/physics/jolt_world.h 是对 Jolt 的直接封装。初始化时创建：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="physics-audio-帧顺序物理角色动画谁先谁后.html"><b><span class="num">04</span>帧顺序：物理、角色、动画谁先谁后</b><small>Engine::Update 里真正发生的是 CharacterSystem → PhysicsSystem → AudioSystem → ImGui → 相机控制 → 实体/动画 → late…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="physics-audio-音频openal-soft-与-hrtf.html"><b><span class="num">05</span>音频：OpenAL Soft 与 HRTF</b><small>AudioSystem::Initialize() 调用 alcOpenDevice / alcCreateContext / alcMakeContextCurrent 创建输出上下文； 每个音…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="physics-audio-最小验证流程.html"><b><span class="num">06</span>最小验证流程</b><small>加载场景后，按“站得住 → 能推 → 场景可切换 → 光追里可见”的顺序验证物理，再验证音频设备、HRTF 与线程关闭；本页列出每一项的观察值与失败定位。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。先区分两个物理世界，再读 GPU PhysicsSystem 与 Jolt，随后看帧顺序、音频/HRTF 和最小验证。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
