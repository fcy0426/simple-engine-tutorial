---
title: 物理：CharacterVirtual 与布娃娃
slug: 物理charactervirtual-与布娃娃
chapter: characters
order: 6
summary: 当前角色控制器基于 Jolt 的 CharacterVirtual：
---
## CharacterVirtual 与凸包碰撞体

当前角色控制器基于 Jolt 的 `CharacterVirtual`：

- 碰撞形状**不是胶囊**，而是由角色自身网格顶点生成的 `JPH::ConvexHullShape`（在角色局部空间、脚底对齐 y=0；凸包创建失败时回退为包围盒）。纯胶囊无法包住四足角色伸出的四肢与尾巴，会出现“求解器说没碰到、画面里已经重叠”；凸包贴着渲染轮廓走，代价是顶点数太多时构建更贵、形状也更复杂。
- `CharacterVirtual` 是**运动学**控制器：Jolt 负责地面检测、斜坡、台阶、滑动，引擎每帧提交期望的水平速度与跳跃；它不会自己积分重力，所以代码显式处理 `grounded` 与垂直速度（当前使用 Jolt 求解器给出的接地状态，并把角色重力缩放暴露为运动模式参数）。
- 跳跃请求在地面时给约 3.9 m/s 的初速度；
- `CharacterVirtual` 不与另一个 `CharacterVirtual` 碰撞，所以多个角色重叠时需要引擎单独做分离逻辑，不能指望物理求解器；
- 角色推箱子/道具时，需要显式施加接触冲量；仅靠位置移动会让角色穿过箱子，或者只让它极轻微反应。
- 凸包的最低点/脚底关系需要按资产处理：代码会把顶点集对齐到最低点 y=0，使“控制器位置”对所有模型都表示脚底，而不是某个资产的网格原点。

## 布娃娃

布娃娃数据来自 glTF `extras`：

- 每个声明了 `collider` 的骨骼建一个刚体（胶囊/盒/球）；
- 每个声明了 `constraint` 的关节建约束（swing-twist、hinge 等），并带角度限位；
- 所有布娃娃刚体共享一个 `JPH::GroupFilterTable`，`selfCollision: false` 时关闭内部碰撞对，防止手臂折进胸腔；
- 没有 extras 的资产不使用布娃娃，不会从渲染网格自动推导碰撞体——这是有意的：自动生成代理既慢又不可控。

进入布娃娃后，动画组件被标记为 physics-owned，求解器写局部变换。恢复时不是瞬移：

1. `ragdoll_blend` 在 `blendToPhysics` 秒内从 0 到 1，逐骨骼在“动画姿态”和“模拟姿态”之间插值；
2. 起身时查找 GetUp 剪辑并播放，起身混合放在 `CharacterSystem::late_update()`（动画写入姿态之后）而不是 `update`，否则交叉淡化会被同帧的 clip 覆盖，表现为从布娃娃“啪”地弹回第一帧；
3. 若资产没有命名规范的起身剪辑，会走查找/降级并告警，而不是硬编码名字。

> [!WARNING] 帧顺序错了会怎样
> 文档里记录了两个经典症状：一帧延迟的姿态会让足部/物理校正对着上一帧的地面；调色板晚于骨架会让蒙皮“慢半拍”。正确的顺序是：`CharacterSystem::update`（物理、速度、碰撞体）→ `Entity::Update` / `AnimationComponent::Update`（采样、混合、可选的程序化回调、发布；程序化回调当前未接入）→ `late_update`（起身淡入等需要覆盖动画的混合）→ 相机跟随。任何把其中一步提前或挪后的修改都要重新审视这个顺序。

## 相机：角色拥有视角时的接管

当 Player control 开启，CharacterSystem 的 view rig 接管相机：

- 鼠标移动直接控制视角（不需要按住左键），指针被捕获（隐藏）；
- 按 Tab 时释放指针，面板重新可见，但角色不接受观察/WASD/跳跃输入；
- 按 Tab 时，轨道相机也能继续使用；相机摆放仍由 view rig 维持，避免视角跳回；
- 第三人称视角围绕角色，滚轮缩放，第一/第三人称切换由 rig 处理；
- 引擎里的自由相机、轨道相机与角色相机之间有明确的“归属”交接：角色接管时会暂停轨道相机，并做约 0.25 秒的朝向过渡，避免瞬间鞭抽。

具体输入路由与指针捕获见第 12 章；这里只强调：相机不是角色系统的私产，而是引擎与角色系统之间的一个显式所有权状态。

## 从官方教程走到这一页

官方 [Ragdoll handoff](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Physics_Integration/04_ragdoll_handoff.html) 与 [Physics basics](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Subsystems/04_physics_basics.html) 提供刚体/关节/约束的背景。本页的 CharacterVirtual、凸包、ragdoll 与相机 hook 是 SimpleEngine/Jolt 具体实现；先修是碰撞形状与关节约束。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **用动态刚体胶囊直接控制角色**：物理自然，但移动控制/台阶/无缝爬坡需要约束和力，难以稳定；CharacterVirtual 提供更适合的字符控制器。
> - **CharacterVirtual + 凸包/胶囊（本引擎）**：可做台阶/斜坡滑动，但不能自动与所有动画/IK 调和；凸包比胶囊更贴合也更容易出现卡住。
> - **射线/胶囊扫掠的自行控制器**：不引入 Jolt，轻量；需要自己处理台阶、斜坡和碰撞反应。
>
> **为什么本引擎没有采用、会遇到什么**：角色和布娃娃用手工状态切换/约束而不是全物理；没有完整程序化 IK/落脚。CharacterVirtual 不是刚体，推道具要显式施加冲量；动作与物理的边界有特例。Jolt 与自研 GPU PhysicsSystem 是两个世界，不互相传递状态。


> [!FUTURE] 如果继续扩展这个引擎
> 可把角色碰撞体和动画/IK 参数联动，或用 character 实体做布娃娃覆盖层；要处理与旧 PhysicsSystem 的桥接和数据交换。当前没有双向桥接。

## 读完自检

- CharacterVirtual 为什么适合控制角色却不会自动推动道具？
- 布娃娃与动画的切换需要哪些状态，缺哪一个会造成姿态跳变？

## 回到代码：按这个顺序

1. 在 `src/character/character_system.cpp` 搜 `JoltPhysicsWorld`/CharacterVirtual 的创建、move、地面与 step，确认 `physicsStep` 的顺序。
2. 在 `src/physics/jolt_world.cpp` 找角色形状、gravity/friction 参数与 ragdoll 的刚体；再查 `character_view.cpp` 的相机受影响点。
3. 调角色碰撞/布娃娃先做最小场景与日志；修改时同步考虑 update 的先后，另开实验分支再比较，避免影响 CharacterSystem 对实体所有权的假设。
