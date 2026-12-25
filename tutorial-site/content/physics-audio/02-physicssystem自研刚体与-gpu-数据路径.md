---
title: PhysicsSystem：自研刚体与 GPU 数据路径
slug: physicssystem自研刚体与-gpu-数据路径
chapter: physics-audio
order: 2
summary: src/physics/physics_system.h 定义了一个抽象 RigidBody 接口，支持位置、旋转、缩放、质量、弹性、摩擦、力/冲量、线速度/角速度和运动学模式，以及碰撞形状枚举 Box / Sphere / Capsule / Mesh。PhysicsSystem 的职责是：
sources:
  - src/physics/physics_system.h:44-154, 215-500
  - shaders/physics/physics.slang:21-30, 79-95, 130-177, 218-278, 358-740
  - src/core/engine.cpp:4899-4906
---
`src/physics/physics_system.h` 定义了一个抽象 `RigidBody` 接口，支持位置、旋转、缩放、质量、弹性、摩擦、力/冲量、线速度/角速度和运动学模式，以及碰撞形状枚举 Box / Sphere / Capsule / Mesh。`PhysicsSystem` 的职责是：

- `CreateRigidBody(entity, shape, mass)`：给实体挂接刚体；
- `Update(deltaTime, timelineValue, frameIndex)`：积分、碰撞、把结果写回实体的 `TransformComponent`；
- `Raycast(...)`：射线查询；
- `ApplyRadialImpulse(center, radius, strength, upBias)`：爆炸等径向冲量；
- `DestroyRigidBody` / `DestroyBodiesForEntities`：销毁与场景卸载清理；
- 强制 GPU 加速：`SetGPUAccelerationEnabled(false)` 会被忽略；`Initialize()` 创建 `shaders/physics/physics.spv` 的 compute 管线和缓冲，失败时不会退回 CPU。

Engine 在 `Update` 里用它处理旧有/全局刚体系统，调用带一个单调递增的 timeline 值；这使物理完成可以与渲染的 timeline semaphore 对齐，也方便后面的 GPU 物理路径同步。物理缓冲和实例数据的更新走 `MemoryPool`/映射内存，不存在每帧 `vkQueueWaitIdle`。

```cpp title="src/core/engine.cpp（第 4899–4906 行：PhysicsSystem 更新）"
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

## GPU 物理的 compute 管线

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

## 从官方教程走到这一页

官方 [Vulkan physics](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Subsystems/05_vulkan_physics.html) 讨论 compute 处理物理的直觉；[Advanced Vulkan Compute](https://docs.vulkan.org/tutorial/latest/Advanced_Vulkan_Compute/introduction.html) 可作 compute dispatch/同步基础。本页的 PhysicsSystem 是自研 GPU 刚体，它不是 Jolt 的封装。先修是 storage buffer、刚体积分与碰撞求解。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **CPU 刚体/成熟引擎（Jolt 等）**：功能齐全、调试工具多；CPU 开销大，复杂约束要桥接。
> - **GPU 计算物理（本引擎）**：把刚体状态与求解放 compute；可将大量简单刚体并行，但要处理数据同步、CPU 读取与不稳定数值；
> - **混合/CPU 权威 + GPU 辅助**：稳定但复杂；当前没有统一方案。
>
> **为什么本引擎没有采用、会遇到什么**：本引擎的 PhysicsSystem 默认强制 GPU-only，且没有 CPU 回退；构造/初始化失败不是“切到 CPU 继续”。接口只有一些形状/刚体，不支持角色/道具/地形那些 Jolt 职责。它看不到 Jolt 的世界；物理步/信号/帧槽有自己的时间线。当前不能把它当成所有物理解。


> [!FUTURE] 如果继续扩展这个引擎
> 可把 self-研系统缩小到特定场景（如大量简单刚体），把一般物理给 Jolt；或反过来迁移并删除旧系统。需要数值稳定/性能对比与行为兼容性验证。当前都没做。

## 读完自检

- PhysicsSystem 的 GPU-only 是什么含义？失败时会怎样？
- 它和 CharacterSystem 的 Jolt 世界有自动同步吗？

## 回到代码：按这个顺序

1. 在 `src/physics/physics_system.cpp` 搜 `PhysicsSystem::Update`、状态缓冲与 compute pipeline，找初始化/上传/步进/回读的入口。
2. 打开 `shaders/compute` 中对应的刚体更新 shader，对照刚体结构、时间步以及写入的 transform 位置。
3. 要加形状/约束时，按“CPU 结构 → SSBO → shader → transform 写回 → 渲染”的顺序；用最小 falling body 验证同帧/下一帧位置，别只改 shader 参数。
