---
title: JoltPhysicsWorld：角色与可交互道具
slug: joltphysicsworld角色与可交互道具
chapter: physics-audio
order: 3
summary: src/physics/jolt_world.h 是对 Jolt 的直接封装。初始化时创建：
sources:
  - src/physics/jolt_world.h:1-334
  - src/physics/jolt_world.cpp:192-205, 274-356, 409-420, 441-457, 474-485
---
`src/physics/jolt_world.h` 是对 Jolt 的直接封装。初始化时创建：

- `JPH::TempAllocatorImpl`（每帧临时分配）；
- `JPH::JobSystemThreadPool`（多线程任务）；
- `JPH::PhysicsSystem`；
- 对象层（Object Layers）：`World / Character / Prop / Ragdoll`；
- Broadphase 层：`NonMoving / Moving`；
- 碰撞过滤表（`GroupFilterTable`）。

对象层与 broadphase 层的使用不是 Jolt 强制，而是这个项目为了让“静态场景、角色、道具、布娃娃”能在过滤与查询时区分开而做的工程约定。

## 静态场景：三角网格碰撞

场景加载完成后（或切换时），引擎会把渲染用的网格顶点/索引转换成 Jolt 的 `MeshShape` 静态刚体，从而让角色真正撞上柱子、地板、楼梯。相关经验都写成了注释：

- 旧版把 `MeshShapeSettings` 交给 `CreateBody()` 却没检查返回值，导致“日志说有 25 个形状，柱子却没有碰撞”（失败看起来像成功）；
- 切场景前必须 `clear_static_geometry()`，否则上一场景的碰撞体留在世界里，角色会撞到已经看不见的墙；
- 对复杂场景，按 chunk 拆分静态碰撞（每块可以独立加载/剔除）也是地形碰撞的构建方式。

## 角色：CharacterVirtual 与凸包

角色的运动由 Jolt 的 `CharacterVirtual` 负责，它提供贴地、斜坡、台阶、贴墙滑动等控制器行为。当前代码创建的形状是**由网格自身顶点生成的凸包**：

```cpp title="src/physics/jolt_world.cpp：凸包形状（节选）"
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

## 推道具：位置驱动的控制器要显式施加冲量

`CharacterVirtual` 是位置驱动的，它滑过道具时不会像动态刚体那样把动量传过去。于是引擎在角色与道具接触时显式施加冲量。这也是为什么“把道具换成角色不能推”这类问题有统一解法。

## 布娃娃与自碰撞过滤

布娃娃的刚体和约束由 glTF `extras` 决定：

- 每个有 `collider` 的骨骼建一个刚体（胶囊/盒/球，由 extras 指定）；
- 每个有 `constraint` 的关节建一个约束（swing-twist、hinge 等）；
- 所有刚体共享一个 `JPH::GroupFilterTable`，`selfCollision: false` 时禁用所有内部配对；
- 进入/离开布娃娃时用 `ragdoll_blend` 在动画与物理姿态之间混合，并配合 `SetPhysicsOwned`，而不是硬切。

> [!DANGER] 给“看起来同一个”的物体施力前先看世界
> 例如爆炸：Engine 的 `ApplyRadialImpulse` 可能走旧 `PhysicsSystem`，而角色和道具活在 CharacterSystem 的 `JoltPhysicsWorld`。正确做法是同时/分别通知相关世界，并确认该物体由谁拥有；否则日志与画面不一致。这是本仓库里非常有代表性的一类“架构债”——在写新功能前先读注释和调用链。

## 从官方教程走到这一页

官方 [glTF Physics Integration](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Physics_Integration/01_introduction.html) 与 [Physics basics](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Subsystems/04_physics_basics.html) 讲碰撞体/约束/角色/布娃娃；本页是 Jolt 的具体接入：静态三角形、CharacterVirtual 凸包、位置驱动道具、布娃娃与自碰撞过滤。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **使用 Jolt 的动态刚体做角色**：自然受力，但角色控制不稳、台阶/斜坡/卡住难处理；
> - **CharacterVirtual + 道具刚体（本引擎）**：角色由专用虚拟角色控制，道具是动态刚体；要显式施加冲量/位置驱动，非自动；
> - **纯射线/胶囊自写控制**：轻量，但碰撞形状/复杂场景和交互要自己做。
>
> **为什么本引擎没有采用、会遇到什么**：CharacterVirtual 不是刚体，不会自动推道具；位置驱动道具需显式冲量和接触过滤。凸包更适合复杂轮廓但不一定优于胶囊，且角色尺寸/动画/物理体一致性是难点。当前没有完整布娃娃到动画的覆盖/混合、没有 IK/落脚，CharacterSystem 与旧 PhysicsSystem 也不通。


> [!FUTURE] 如果继续扩展这个引擎
> 可做更好的角色-道具交互、布娃娃/动画混合或软约束；需要接入帧顺序、动画姿态和碰撞过滤，不只是改 Jolt 参数。当前只有部分基础。

## 读完自检

- 为什么角色不能直接靠“碰撞”自然推动道具，而要额外施加冲量？
- 凸包与胶囊碰撞体对台阶/狭窄通道各有什么倾向？

## 回到代码：按这个顺序

1. 在 `src/physics/jolt_world.cpp` 搜物理世界初始化、body creation、step/character interface 的调用；在 `src/character/character_system.cpp` 找谁用 `JoltPhysicsWorld`。
2. 看 CharacterVirtual 的 shape/capsule 与 move/ground state 如何转成角色变换与动画状态；在 `src/character/character_system.cpp` 中搜 Update 读取的顺序。
3. 修改角色物理：先说清是 CharacterVirtual 还是刚体布娃娃；先最小场景测试，再观察 CharacterSystem 写回是否覆盖了动画/相机，防止两个写者。
