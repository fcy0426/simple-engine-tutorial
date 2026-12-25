---
title: 场景底座：Entity、Component 与 Transform
slug: 场景底座entity-component-与-transform
chapter: engine-foundations
order: 1
summary: SimpleEngine 的实体是一个带名字/active/sceneTag 的组件容器；TransformComponent 用 position、Euler rotation、scale 和懒计算的 model matrix 表达变换。它没有 parent/children，和官方 Scene Graph 课程讲的层级是两回事。
sources:
  - src/core/entity.h:1-201
  - src/core/component.h:1-126
  - src/core/transform_component.h:1-162
---
## Entity 是一个容器，不是“会渲染的自己”

`src/core/entity.h` 开头的注释把 Entity 定义为“带名字的组件容器，带 active 标记”。源码里的成员很直观：名字、`active`、`sceneTag`，以及一个 `std::vector<std::unique_ptr<Component>>`。`AddComponent<T>()` 用 `static_assert(std::is_base_of_v<Component,T>)` 限制 T，创建后调用 `SetOwner(this)`，再把指针放进 vector。`GetComponent<T>()` 遍历并做 dynamic_cast 风格的类型筛选（具体实现以头文件为准）。

`active` 的作用不是删除：注释说明把它设为 false 可以让实体从渲染中隐藏而不销毁组件，适合低成本地隐藏/恢复场景实体。`sceneTag` 是场景归属标记（0=通用，1=Bistro，2=Sponza），不是 GPU 的 instance ID。要真的删除组件或实体，是另一条所有权路径；不要用 active 代替生命周期管理。

## Component 的契约

`src/core/component.h` 的 `Component` 是很薄的生命周期接口：有名字、有 owner，派生类可重写 `Initialize()`、`Update(deltaTime)`、`Render()`。`Entity::Update()` 会遍历自己的 components 并调用更新；`Entity::Render()` 同理。这意味着组件不能假设“我一定是这个实体唯一的系统”，也不能在 Update 中插入新的组件后还假设迭代安全——先查源码再决定是否延迟修改。

## TransformComponent：三个量 + 一个懒矩阵

`src/core/transform_component.h` 用 `position`、`rotation`（Euler 角度，头文件中大量 API 用弧度约定）、`scale` 三个向量工作；任何 setter/Translate/Rotate/Scale 都会把 `matrixDirty` 置 true。`GetModelMatrix()` 在需要时才重新计算 `T · R · S`，返回 glTF/绘制/光追实例共用的 model matrix。这样做的代价是：一次改写 position 后，所有读矩阵的消费者必须在同一个帧边界看到更新后的值。

**当前没有 parent / children / local-to-world 链**。在 TransformComponent 和 Entity 头文件里都搜不到层级字段；每个实体的 `GetModelMatrix()` 是独立的世界变换。glTF 的骨骼父子关系被 `src/scene/skeleton.h` 等专门数据单独处理，不是通过 TransformComponent 递归得到的。这是理解“改父节点为何没有带动子物体”最关键的事实。

## 官方教程走到这一页

官方 [Scene Graph Hierarchy](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Scene_Graph_Hierarchy/01_introduction.html) 从节点、父子关系和世界矩阵出发，接着讲 engine expansion、physics syncing 与 extras。本引擎只实现了它的一个叶子：`Entity` + 组件 + 独立的 `TransformComponent`。官方 [Loading Models: Scene rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Loading_Models/07_scene_rendering.html) 给的是“把场景节点渲染出来”的路径，而本引擎的渲染入口要经过 `RenderFeatures`、Raster/Ray Query 与实例数据，不能只拿官方 loop 套。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **通用技术背景，不是当前实现的代码，也不是本仓库的实测结果。**
>
> - **真正的 Scene Graph**：每个节点有 parent/children、local/world 矩阵和脏标记树。改父变换会递归更新子 world matrix；渲染/物理/脚本共享同一棵世界矩阵。当前没有这些字段。
> - **SOA/AoS 的 ECS 数据布局**：组件表按类型连续存储，系统按 archetype 遍历；本引擎是 `Entity` 内 `unique_ptr<Component>` 的经典对象组合，更直接、也更容易追踪对象地址，但不适合十万实体的连续批处理。
> - **继承式 GameObject 层次**：`MeshObject : RenderableObject : GameObject` 一类结构；本引擎用 Component 组合减少类爆炸，但每个组件仍要负责自己的 owner 协议。
>
> **为什么本引擎没有这样做、会遇到什么**：当前角色用 glTF skeleton + 专门的 skinning 数据；增加通用 parent 链会让所有消费者（物理、动画、Ray Query 实例）都必须同步同一套 world matrix。若只把 parent 字段加进 Transform 而其它系统仍各自读旧矩阵，结果只会出现“有的物体跟、有的慢一帧”的半套层级。先统一 owner 与读取顺序，比增加节点类型更重要。

> [!FUTURE] 如果继续扩展这个引擎
> - 在 `TransformComponent` 上增加可选 `parent`，提供 `GetWorldMatrix()` 与变更传播；先让动画/物理/光线实例全部改用这个入口。
> - 把 active/sceneTag 和实体生命周期审计整理成调试视图（当前只能看源码/日志）；
> - 若实例数上来，再考虑 SoA 或 ECS 化；先量测 `GetModelMatrix()` 与遍历成本，不要为了“现代”先重写。

## 读完自检

- 一个 `Entity` 有几个组件？`active=false` 后它的组件还在吗？`sceneTag` 与 GPU 的 `instanceCustomIndex` 是什么关系？
- 为什么改父物体的 Transform 不一定带动子骨骼？当前骨骼层级存储在哪里？
- `GetModelMatrix()` 的 dirty flag 是谁置 true 的？在 Update/Render 之间修改 position 会不会被这一帧读到？

## 回到代码：按这个顺序

1. 在 `src/core/entity.h` 找 `AddComponent/GetComponent/Update`，在 `src/core/transform_component.cpp/.h` 找 `GetModelMatrix`；先读它们，不要先找“场景树”。
2. 在 `src/core/engine.cpp` 搜实体列表与 `entity->Update(deltaTime)` 的调用，确认哪些消费者在 Update 后读 model matrix（Raster 实例、TLAS instance、物理/脚本）。
3. 若要加 parent 层级，按“Transform API → 统一 GetWorldMatrix → 动画/物理/光线实例 → 测试”的顺序接；先在树编辑器里验证一个简单父子组。 
