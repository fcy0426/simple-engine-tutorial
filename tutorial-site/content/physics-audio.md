---
title: 物理与空间音频
slug: physics-audio
order: 14
part: 系统
summary: 引擎里同时存在两个物理世界：一个自研的 PhysicsSystem，一个 CharacterSystem 持有的 Jolt 世界。它们各自负责什么、为什么不能互相“推”、角色的 CharacterVirtual 用什么形状、OpenAL 流式播放与 HRTF compute 如何工作，都在这一篇。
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
---

## 先说一个容易踩的事实：两个物理世界

在 SimpleEngine 里，“物理”不是一个单例。查看主循环和 CharacterSystem 会发现：

| 世界 | 类型 | 拥有者 | 主要用途 |
|---|---|---|---|
| `PhysicsSystem` | 自研刚体积分；**GPU compute-only（无 CPU 回退）** | Engine | 旧有刚体玩法、生成物、弹跳/拾取等 |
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
- 强制 GPU 加速：`SetGPUAccelerationEnabled(false)` 会被忽略；`Initialize()` 创建 `shaders/physics/physics.spv` 的 compute 管线和缓冲，失败时不会退回 CPU。

Engine 在 `Update` 里用它处理旧有/全局刚体系统，调用带一个单调递增的 timeline 值；这使物理完成可以与渲染的 timeline semaphore 对齐，也方便后面的 GPU 物理路径同步。物理缓冲和实例数据的更新走 `MemoryPool`/映射内存，不存在每帧 `vkQueueWaitIdle`。

```cpp title="src/core/engine.cpp（第 4447–4454 行）：PhysicsSystem 更新"
	// Derive the next frame's base timeline value from the renderer's CURRENT timeline
	// to avoid races where Render advanced farther than our "next" snapshot.
	uint64_t currentTimeline = renderer ? renderer->GetCurrentTimelineValue() : 0;
	// Ensure we round to the next available 10-unit base.
	uint64_t nextFrameBaseValue = ((currentTimeline / 10ULL) + 1ULL) * 10ULL;
	uint64_t physicsSignalValue = nextFrameBaseValue + Renderer::TimelineMilestones::ePhysicsFinished;

	physicsSystem->Update(deltaTime, physicsSignalValue, static_cast<uint32_t>(nextFrameBaseValue / 10ULL));
```

> [!IMPORTANT] GPU-only 是 PhysicsSystem 的契约
> `PhysicsSystem` 构造时强制打开 GPU 物理，`SetGPUAccelerationEnabled(false)` 会被忽略；初始化失败时没有 CPU 回退。它只管理旧有 / 全局刚体，**不负责角色、道具、地形**——那些由 Jolt 的 `JoltPhysicsWorld` 处理。不要把它理解成“所有物理都在 GPU 上”。

### GPU 物理的 compute 管线

`PhysicsSystem::SimulatePhysicsOnGPU()` 每帧按固定顺序 dispatch 同一份 `physics.spv` 中的入口，之间用 `vk::BufferMemoryBarrier2` 隔开：

| 顺序 | Shader 入口 | 作用 |
|---|---|---|
| 1 | `IntegrateCS` | 重力、力与速度积分、四元数旋转积分 |
| 2 | `BroadPhaseCS` | 用时间步位移膨胀 AABB，扫出候选对并原子追加到 pair buffer |
| 3 | `NarrowPhaseCS` | 对候选对做形状相关碰撞，写入接触点/法线/穿透深度 |
| 4 | `ResolveCS` | 法向冲量、Coulomb 摩擦、角速度响应与位置修正 |

下面是 `IntegrateCS` 的源码节选。它先跳过 kinematic body，再把力积分进线速度、把扭矩积分进角速度，最后积分位置与旋转：

```slang title="shaders/physics/physics.slang（第 130–176 行：IntegrateCS）"
// Integration shader - updates positions and velocities
[shader("compute")]
[numthreads(64, 1, 1)]
void IntegrateCS(uint3 dispatchThreadID : SV_DispatchThreadID) {
    uint index = dispatchThreadID.x;

    // Check if this thread is within the number of bodies
    if (index >= params.numBodies) {
        return;
    }

    // Get physics data for this body
    PhysicsData body = physicsBuffer[index];

    // Skip kinematic bodies
    if (body.force.w > 0.5) {
        return;
    }

    // Apply gravity if enabled
    if (body.torque.w > 0.5) {
        float3 gravityForce = params.gravity.xyz * body.position.w;
        body.force.xyz += gravityForce;
    }

    // Integrate forces
    float3 velocityChange = body.force.xyz * body.position.w * params.deltaTime;
    body.linearVelocity.xyz += velocityChange;
    body.angularVelocity.xyz += body.torque.xyz * params.deltaTime;

    // Apply damping
    const float linearDamping = 0.01;
    const float angularDamping = 0.01;
    body.linearVelocity.xyz *= (1.0 - linearDamping);
    body.angularVelocity.xyz *= (1.0 - angularDamping);

    // Integrate velocities
    float3 positionChange = body.linearVelocity.xyz * params.deltaTime;
    body.position.xyz += positionChange;

    // Update rotation
    float4 angularVelocityQuat = float4(body.angularVelocity.xyz * 0.5, 0.0);
    float4 rotationDelta = quatMul(angularVelocityQuat, body.rotation);
    body.rotation = quatNormalize(body.rotation + rotationDelta * params.deltaTime);

    // Write updated data back to buffer
    physicsBuffer[index] = body;
```

`ResolveCS` 的核心是法向冲量与摩擦冲量；当前引擎没有逐刚体惯性张量，因此用碰撞形状近似对角线逆惯量，并把切向冲量作用到接触点产生角速度：

```slang title="shaders/physics/physics.slang（第 612–652 行：ResolveCS 节选）"
    // Restitution. A resting contact must not keep bouncing, so the bounce is
    // suppressed for slow approaches; two-sided contacts use the bouncier of the
    // two materials (min of the "deadness" values).
    float restitution = min(bodyA.linearVelocity.w, bodyB.linearVelocity.w);
    if (bodyA.force.w > 0.5 || bodyB.force.w > 0.5) {
        restitution = min(restitution, 0.25);   // do not gain energy off the ground
    }
    const float restitutionThreshold = 0.5;     // m/s
    if (-velocityAlongNormal < restitutionThreshold) {
        restitution = 0.0;
    }

    // Normal impulse
    float j = -(1.0 + restitution) * velocityAlongNormal / invMassSum;
    float3 impulse = n * j;
    if (bodyA.force.w < 0.5) {
        bodyA.linearVelocity.xyz -= impulse * invMassA;
    }
    if (bodyB.force.w < 0.5) {
        bodyB.linearVelocity.xyz += impulse * invMassB;
    }
    // force.w is the kinematic flag (1.0 = infinite mass): kinematic bodies never
    // take velocity, position or angular corrections.
    // force.w 是运动学标记（1.0 = 无穷大质量）：运动学刚体不接受速度、位置与角修正。

    // --- Coulomb friction ---
    // Without this, bodies slid forever and stack piles crept apart. Tangential
    // friction is clamped to mu * |normal impulse| per the Coulomb cone.
    float3 tangentVelocity = relativeVelocity - n * velocityAlongNormal;
    float tangentSpeed = length(tangentVelocity);
    if (tangentSpeed > 1e-5) {
        float3 tangentDir = tangentVelocity / tangentSpeed;
        float mu = max(bodyA.angularVelocity.w, bodyB.angularVelocity.w);
        float jt = clamp(-tangentSpeed / invMassSum, -mu * j, mu * j);
        float3 frictionImpulse = tangentDir * jt;

        if (bodyA.force.w < 0.5) {
            bodyA.linearVelocity.xyz -= frictionImpulse * invMassA;
        }
        if (bodyB.force.w < 0.5) {
            bodyB.linearVelocity.xyz += frictionImpulse * invMassB;
```

> [!OPTIONAL] 同文件里还有未接线的约束 kernel
> `physics.slang` 还定义了 `ConstraintSolveCS` 与 binding 5，但宿主当前只创建并 dispatch `IntegrateCS / BroadPhaseCS / NarrowPhaseCS / ResolveCS` 四个管线，没有创建约束求解管线，也没有在 `SimulatePhysicsOnGPU()` 中绑定约束缓冲或 dispatch 它。请把它当成扩展点，不要当作现有物理功能。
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

shader 根据声源相对监听者的方位/仰角选择最近的 HRTF 位置，对音频做卷积，并应用距离衰减与混合。CPU 侧把音频任务交给后台线程 `audioThreadLoop` / `processAudioTask`，避免阻塞主线程。`SetHRTFCPUOnly(true)` 会被忽略，正常路径强制 GPU compute；代码里仍保留 renderer 不可用时的 CPU 回退分支（`forceGPUFallback` 是静态标志，当前没有赋值点）。


### HRTF shader：方向查找与卷积

表查找与卷积在 `shaders/audio/hrtf.slang` 中完成；当前实现用固定的 10°/15° 网格做最近邻查找，并在卷积循环里把 HRTF 长度限制到 32 个采样（源码自己标注为 simplified implementation）：

```slang title="shaders/audio/hrtf.slang（第 44–74 行：方向与最近 HRTF 索引）"
// Helper function to calculate the index of the closest HRTF in the dataset
uint FindClosestHRTF(float azimuth, float elevation) {
    // This is a simplified implementation
    // In a real implementation, this would find the closest HRTF in the dataset
    // based on the azimuth and elevation angles

    // Normalize azimuth to [0, 360) degrees
    azimuth = fmod(azimuth + 360.0, 360.0);

    // Clamp elevation to [-90, 90] degrees
    elevation = clamp(elevation, -90.0, 90.0);

    // Calculate indices based on a typical HRTF dataset layout
    // Assuming 10-degree resolution in azimuth and 15-degree in elevation
    uint azimuthIndex = uint(round(azimuth / 10.0)) % 36;
    uint elevationIndex = uint(round((elevation + 90.0) / 15.0)) % 13;

    // Calculate the final index
    return elevationIndex * 36 + azimuthIndex;
}

// Helper function to calculate azimuth and elevation angles
void CalculateAngles(float3 sourceDir, float3 listenerForward, float3 listenerUp, out float azimuth, out float elevation) {
    // Simplified angle calculation - directly use source direction
    // Calculate azimuth (horizontal angle) - angle around Y axis
    azimuth = atan2(sourceDir.x, -sourceDir.z) * 57.2957795; // Convert to degrees, negate z for correct orientation

    // Calculate elevation (vertical angle) - angle from horizontal plane
    float horizontalLength = sqrt(sourceDir.x * sourceDir.x + sourceDir.z * sourceDir.z);
    elevation = atan2(sourceDir.y, horizontalLength) * 57.2957795; // Convert to degrees
}
```

```slang title="shaders/audio/hrtf.slang（第 183–225 行：卷积循环）"
    // STAGE 4: HRTF CONVOLUTION LOOP WITH ULTRA-SAFE MEMORY ACCESS
    float leftConvolution = 0.0f;
    float rightConvolution = 0.0f;
    uint convolutionSamples = 0;

    if (hrtfIndexValid && hrtfDataValid && params.hrtfSize > 0) {
        // Calculate base offsets for this HRTF position
        uint leftChannelBase = hrtfIndex * params.hrtfSize * 2;
        uint rightChannelBase = leftChannelBase + params.hrtfSize;
        uint maxHrtfBufferSize = params.numHrtfPositions * params.hrtfSize * 2;

        // Limit convolution size for safety and performance
        uint safeHrtfSize = min(params.hrtfSize, 32u); // Limit to 32 samples for safety

        // HRTF Convolution loop with ultra-safe bounds checking
        for (uint i = 0; i < safeHrtfSize; i++) {
            // Check if we can access the input audio sample
            if (index >= i) {
                uint inputIndex = index - i;

                // Ultra-safe input buffer bounds check
                if (inputIndex < uint(params.sampleCount) && inputIndex < 1024) {
                    float audioSample = inputAudioBuffer[inputIndex];

                    // Calculate HRTF sample indices with bounds checking
                    uint leftHrtfIndex = leftChannelBase + i;
                    uint rightHrtfIndex = rightChannelBase + i;

                    // Ultra-safe HRTF buffer bounds check
                    if (leftHrtfIndex < maxHrtfBufferSize && rightHrtfIndex < maxHrtfBufferSize &&
                        leftHrtfIndex < 500000 && rightHrtfIndex < 500000) {

                        float leftHrtfSample = hrtfData[leftHrtfIndex];
                        float rightHrtfSample = hrtfData[rightHrtfIndex];

                        // Apply convolution
                        leftConvolution += audioSample * leftHrtfSample;
                        rightConvolution += audioSample * rightHrtfSample;
                        convolutionSamples++;
                    }
                }
            }
        }
```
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

