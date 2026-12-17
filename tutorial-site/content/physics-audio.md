---
title: 物理与空间音频
slug: physics-audio
order: 14
part: 系统
summary: 引擎里同时存在两个物理世界：一个自研的 PhysicsSystem，一个 CharacterSystem 持有的 Jolt 世界。它们各自负责什么、为什么不能互相“推”、角色的 CharacterVirtual 用什么形状、OpenAL 流式播放与 HRTF compute 如何工作，都在这一篇。
level: 基础
tags: [物理, Jolt, 音频, OpenAL, HRTF]
sources:
  - src/physics/physics_system.h
  - src/physics/physics_system.cpp
  - src/physics/jolt_world.h
  - src/physics/jolt_world.cpp
  - src/character/character_system.h
  - src/character/character_system.cpp
  - src/audio/audio_system.h
  - src/audio/audio_system.cpp
  - src/render/renderer_compute.cpp
  - shaders/audio/hrtf.slang
---

## 先说一个容易踩的事实：两个物理世界

在 SimpleEngine 里，“物理”不是一个单例。查看主循环和 CharacterSystem 会发现：

| 世界 | 类型 | 拥有者 | 主要用途 |
|---|---|---|---|
| `PhysicsSystem` | 自研刚体积分与可选的 GPU 数据路径 | Engine | 旧有刚体玩法、生成物、弹跳/拾取等 |
| `JoltPhysicsWorld` | Jolt Physics | CharacterSystem | 角色 `CharacterVirtual`、静态场景三角网格、道具、布娃娃 |

它们**不是同一个求解器，也不共享碰撞体**。CharacterSystem 的头文件甚至把这一点写成了明确注释：道具生活在它自己的 Jolt 世界里，不在 `PhysicsSystem` 里；一次爆炸若只发给 `PhysicsSystem`，会看到“日志说推动了刚体，屏幕上的物体却不动”。

这看起来像历史包袱，但它也是迁移过程中的验证策略：在移除旧求解器之前，让两套并存、逐项对照。对扩展者的实际要求是：

> **给某种物体加冲量/设置变换之前，先确认它由哪个物理世界更新。** 两个世界更新同一个实体时，最后写入者获胜，这就是“物体抖动/漂移”的常见原因。

如果你要统一两套物理，建议先梳理所有 `CreateRigidBody / create_prop / create_character` 的调用点，再谈替换；不要从“删除 PhysicsSystem 的头文件”开始。

## PhysicsSystem：自研刚体与 GPU 数据路径

`src/physics/physics_system.h` 定义了一个抽象 `RigidBody` 接口，支持位置、旋转、缩放、质量、弹性、摩擦、力/冲量、线速度/角速度和运动学模式，以及碰撞形状枚举 Box / Sphere / Capsule / Mesh。`PhysicsSystem` 的职责是：

- `CreateRigidBody(entity, shape, mass)`：给实体挂接刚体；
- `Update(deltaTime, timelineValue, frameIndex)`：积分、碰撞、把结果写回实体的 `TransformComponent`；
- `Raycast(...)`：射线查询；
- `ApplyRadialImpulse(center, radius, strength, upBias)`：爆炸等径向冲量；
- `DestroyRigidBody` / `DestroyBodiesForEntities`：销毁与场景卸载清理；
- 可选 GPU 加速：`SetGPUAccelerationEnabled`、`SetMaxGPUObjects`、GPU 缓冲与 compute 物理模拟。

Engine 在 `Update` 里用它处理旧有/全局刚体系统，调用带一个单调递增的 timeline 值；这使物理完成可以与渲染的 timeline semaphore 对齐，也方便后面的 GPU 物理路径同步。物理缓冲和实例数据的更新走 `MemoryPool`/映射内存，不存在每帧 `vkQueueWaitIdle`。

```cpp title="src/core/engine.cpp：PhysicsSystem 更新（示意）"
uint64_t currentTimeline = renderer ? renderer->GetCurrentTimelineValue() : 0;
uint64_t nextFrameBase    = ((currentTimeline / 10ULL) + 1ULL) * 10ULL;
uint64_t physicsSignal    = nextFrameBase + Renderer::TimelineMilestones::ePhysicsFinished;
physicsSystem->Update(deltaTime, physicsSignal, nextFrameBase / 10ULL);
```

> [!NOTE] "GPU physics" 不是默认的物理路径
> `PhysicsSystem` 确实有 GPU 物理相关的成员、compute 管线与读回代码，但它不是角色/道具的主求解器。当前角色、道具、地形碰撞都委托给 Jolt。调试 GPU 物理加速路径时，要先确认该功能是否真的在当前场景里启用，而不是假设“物理都在 GPU 上”。

## JoltPhysicsWorld：角色与可交互道具

`src/physics/jolt_world.h` 是对 Jolt 的直接封装。初始化时创建：

- `JPH::TempAllocatorImpl`（每帧临时分配）；
- `JPH::JobSystemThreadPool`（多线程任务）；
- `JPH::PhysicsSystem`；
- 对象层（Object Layers）：`World / Character / Prop / Ragdoll`；
- Broadphase 层：`NonMoving / Moving`；
- 碰撞过滤表（`GroupFilterTable`）。

对象层与 broadphase 层的使用不是 Jolt 强制，而是这个项目为了让“静态场景、角色、道具、布娃娃”能在过滤与查询时区分开而做的工程约定。

### 静态场景：三角网格碰撞

场景加载完成后（或切换时），引擎会把渲染用的网格顶点/索引转换成 Jolt 的 `MeshShape` 静态刚体，从而让角色真正撞上柱子、地板、楼梯。相关经验都写成了注释：

- 旧版把 `MeshShapeSettings` 交给 `CreateBody()` 却没检查返回值，导致“日志说有 25 个形状，柱子却没有碰撞”（失败看起来像成功）；
- 切场景前必须 `clear_static_geometry()`，否则上一场景的碰撞体留在世界里，角色会撞到已经看不见的墙；
- 对复杂场景，按 chunk 拆分静态碰撞（每块可以独立加载/剔除）也是地形碰撞的构建方式。

### 角色：CharacterVirtual 与凸包

角色的运动由 Jolt 的 `CharacterVirtual` 负责，它提供贴地、斜坡、台阶、贴墙滑动等控制器行为。当前代码创建的形状是**由网格自身顶点生成的凸包**：

```cpp title="src/physics/jolt_world.cpp：凸包形状"
JPH::Array<JPH::Vec3> points;
for (const glm::vec3 &p : local_points) points.push_back(JPH::Vec3(p.x, p.y, p.z));

JPH::ConvexHullShapeSettings hull_settings(points);
auto hull_result = hull_settings.Create();
// 失败时回退为 AABB 大小的 BoxShapeSettings
```

为什么不用胶囊？四足角色（Fox）的身体与尾巴远伸出胶囊半径，造成“求解器报告没接触，画面中四肢已经穿插”。凸包贴住轮廓，代价是构建更贵、形状更复杂。

几个几何细节：

- 传给 Jolt 的点会先对齐到最低点 `y = 0`。对于 CesiumMan 这类网格原点在身体中心的资产，这一步让“角色位置”对所有资产都表示脚底，不需要逐模型的偏移常数；
- `CharacterVirtual` 自己保存的是形状中心，所以引擎提供 `character_feet_position` 与 `ground_height_below_static`，避免把中心当脚底导致悬浮；
- 控制器是运动学的，Jolt 不会自动给它重力；引擎显式管理垂直速度/接地状态，并把模式下发的重力缩放通过 `set_character_gravity_scale` 传进去；
- `CharacterVirtual` 之间不相撞，所以多个角色需要引擎单独的分离逻辑。

### 推道具：位置驱动的控制器要显式施加冲量

`CharacterVirtual` 是位置驱动的，它滑过道具时不会像动态刚体那样把动量传过去。于是引擎在角色与道具接触时显式施加冲量。这也是为什么“把道具换成角色不能推”这类问题有统一解法。

### 布娃娃与自碰撞过滤

布娃娃的刚体和约束由 glTF `extras` 决定：

- 每个有 `collider` 的骨骼建一个刚体（胶囊/盒/球，由 extras 指定）；
- 每个有 `constraint` 的关节建一个约束（swing-twist、hinge 等）；
- 所有刚体共享一个 `JPH::GroupFilterTable`，`selfCollision: false` 时禁用所有内部配对；
- 进入/离开布娃娃时用 `ragdoll_blend` 在动画与物理姿态之间混合，并配合 `SetPhysicsOwned`，而不是硬切。

> [!DANGER] 给“看起来同一个”的物体施力前先看世界
> 例如爆炸：Engine 的 `ApplyRadialImpulse` 可能走旧 `PhysicsSystem`，而角色和道具活在 CharacterSystem 的 `JoltPhysicsWorld`。正确做法是同时/分别通知相关世界，并确认该物体由谁拥有；否则日志与画面不一致。这是本仓库里非常有代表性的一类“架构债”——在写新功能前先读注释和调用链。

## 帧顺序：物理、角色、动画谁先谁后

`Engine::Update()` 里的顺序是：

```text
1. PhysicsSystem::Update（旧刚体）
2. CharacterSystem::update（Jolt 步进、CharacterVirtual、布娃娃、道具）
3. 实体更新 → AnimationComponent::Update（姿态、蒙皮调色板）
4. CharacterSystem::late_update（起身淡入等需要覆盖动画的混合）
5. 相机控制器（以及最后应用角色相机）
```

这个顺序不是随意排的：

- 角色物理必须在动画之前，否则动画会问“地面在哪里”时拿到的是上一帧；
- GPU 蒙皮必须在绘制之前，并且要在加载门控之后；
- 相机取头部位置必须在动画之后，否则第一人称会滞后一帧；
- 物理与世界切换、生成/删除请求同样遵守帧边界。

## 音频：OpenAL Soft 与 HRTF

### 播放后端

桌面端音频使用 **OpenAL Soft**：

- `AudioSystem::Initialize()` 调用 `alcOpenDevice / alcCreateContext / alcMakeContextCurrent` 创建输出上下文；
- 每个音源对应一个 OpenAL source；播放线程 (`AudioThreadFunction`) 定期检查已处理缓冲，把混合好的 16-bit PCM 推入 OpenAL 缓冲队列，保持流式播放；
- 音源支持位置、速度、循环、音量；监听者位置/朝向由当前相机的视图矩阵驱动，`AudioSystem::Update` 会同步；
- `LoadAudio()` 读取的是 WAV 文件（RIFF/WAVE 头，当前按 16-bit PCM 解析；不支持的格式会报错）；
- Android 端另有 OpenSL ES 输出路径（同文件内条件编译）。

### HRTF：从默认数据到 compute shader

`AudioSystem::Initialize()` 在无外部文件时会调用 `LoadHRTFData("")` 生成一组**默认的合成 HRTF 脉冲响应**（256 个采样，44.1kHz 约定），并默认启用 HRTF。`LoadHRTFData(filename)` 还支持读取特定格式的 HRTF 文件。

`renderer_compute.cpp` 里有一条专门为音频准备的 compute 管线：`hrtf.spv`。`shaders/audio/hrtf.slang` 接收：

- 输入/输出音频缓冲；
- HRTF 脉冲响应表；
- 监听者与声源的位置/朝向、采样数、输入/输出声道、距离衰减、Doppler 参数等。

shader 根据声源相对监听者的方位/仰角选择最近的 HRTF 位置，对音频做卷积，并应用距离衰减与混合。CPU 侧把音频任务交给后台线程 `audioThreadLoop` / `processAudioTask`，避免阻塞主线程。当前实现强制 GPU-only：`SetHRTFCPUOnly(true)` 会被忽略。

> [!NOTE] 音频代码的边界
> 这不是一个成熟的商用音频中间件：没有 HRTF 数据集质量保证、没有遮挡/混响空间（除了 shader 参数里的简单混响混合）、WAV 解析器也相对简单。角色与场景中的调试 ping 源才是主要演示内容。修改时优先保证“不阻塞主线程、听者与相机同步、失败不崩”。

## 最小验证流程

物理：

1. 加载 Sponza 后生成角色，走台阶/斜坡/柱子，看是否被正确阻挡且不被弹出；
2. 站在地面看 `SE_GROUND_CHECK=1` 的 feet/mesh/ground 数值；
3. 生成道具/球，验证角色能推、爆炸/冲量能推动正确的物体；
4. 切换场景 2–3 次，确认上一场景的碰撞体不会残留（隐形墙）；
5. Ray Query 下移动道具，确认 TLAS refit 后光追里也可见。

音频：

1. 启动后确认日志中 OpenAL 设备/上下文初始化成功；无音频设备时优雅降级而不是崩；
2. 启用 HRTF 的音源移动时，左右声道/空间感变化；
3. 检查音频线程关闭时是否 join 干净（否则退出会被卡住）。

下一篇进入地形与开放世界：一张高度图如何在运行时变成网格和 Jolt 碰撞，以及哪些“开放世界能力”仍处在设计/实验阶段。

