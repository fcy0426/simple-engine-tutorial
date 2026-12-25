---
title: 补遗：场景底座、相机、脚本与资源
slug: engine-foundations
order: 19
part: 补遗
summary: 前 18 章按效果讲渲染，这一章补上支撑它们的横向系统：Entity/Component/Transform、CameraComponent 与轨道相机、JSON 脚本运行时、MemoryPool/ThreadPool/ResourceManager、GPU-Driven/RenderGraph 的现状，以及纹理与异步上传。每一节都回到当前源码。
level: 深入
tags: [ECS, 相机, 脚本, 资源管理, 线程池, GPU-Driven, 纹理]
sources:
  - src/core/entity.h:1-201
  - src/core/component.h:1-126
  - src/core/transform_component.h:1-162
  - src/base/camera/camera_component.h:1-266
  - src/base/camera/orbit_camera_controller.h:1-92
  - src/script/script_runtime.h:1-193
  - src/script/script_vm.h:1-65
  - src/core/memory_pool.h:1-221
  - src/core/thread_pool.h:1-121
  - src/core/resource_manager.h:1-311
  - src/renderer/culling/gpu_driven_cull.h:1-118
  - src/renderer/render_graph/render_graph.h:1-151
---
> [!NOTE] 这一章补的“横向系统”，不是新渲染效果
> 前 18 章按效果或主题讲渲染。这一章补的是那些每帧都在背后工作、却还没有独立小节的东西：实体与组件、相机、脚本运行时、内存池/线程池/资源句柄、GPU-Driven/RenderGraph 的现状，以及纹理从文件到采样器的那条路。读完它，你应该能说清某个效果的数据由谁拥有、在哪个帧边界改变、如果换路线要动哪些文件。

## 章导读：为什么会有第 19 章

前面的章节反复出现几个“底座”名词：`Entity`、`TransformComponent`、`CameraComponent`、`RenderFeatures`、`CharacterSystem`、`MemoryPool`。它们支撑了整本书，但之前的页面大多只在使用时顺便提到。这一章把这些横向系统摘出来，按“谁拥有状态 → 数据怎么流动 → 代码从哪开始读”来补：

- [场景底座：Entity、Component 与 Transform](engine-foundations/01-场景底座entity-component-与-transform.md)：一个实体到底是什么，`TransformComponent` 怎样产生模型矩阵，以及为什么它**不是**官方课程里的 Scene Graph。
- [相机：视图矩阵、投影与轨道控制器](engine-foundations/02-相机组件轨道控制与视角所有权.md)：`CameraComponent` 的字段、视图/投影矩阵，`OrbitCameraController` 和角色视角之间的写入者顺序。
- [脚本运行时：数据驱动的动词解释器](engine-foundations/03-脚本运行时数据驱动的动词解释器.md)：`se::script::Runtime` 怎样把 `Assets/game` 的 JSON 变成触发、规则、动作和热重载。
- [内存池、线程池与资源句柄](engine-foundations/04-内存池线程池与资源句柄.md)：MemoryPool 的分块、ThreadPool 的纹理任务队列，以及仍在仓库里但主线未使用的 ResourceManager。
- [GPU-Driven、RenderGraph 与旧 SW 模块的现状](engine-foundations/05-gpu-driven渲染图与旧-sw-模块的现状.md)：源码里确实有的可选模块，和当前主线实际调用的关系。
- [纹理：从文件、异步上传到采样](engine-foundations/06-纹理加载采样与异步上传.md)：KTX2/BasisU 转码、PNG/JPEG 与 HDR 的入口、pendingTextureJobs 和加载门控。
- [覆盖审计：还有哪些系统没有独立小节](engine-foundations/07-覆盖审计还有哪些系统没有独立小节.md)：OpenXR、旧 OIT/布料、3DGS、Android、RenderGraph 等；哪些已讲、哪些只宜作旁支参考。

## 官方教程怎么接

官方 [Camera Transformations](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Camera_Transformations/01_introduction.html) 从数学基础讲起，到 [camera implementation](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Camera_Transformations/04_camera_implementation.html)，正好覆盖本引擎 `CameraComponent` 的矩阵基础；官方 [Scene Graph Hierarchy](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Scene_Graph_Hierarchy/01_introduction.html) 则是本页 01 的“缺失对照组”——它强调节点父子层级，而当前 TransformComponent 没有 parent/children。纹理基础是 [Images](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/00_Images.html) 和 [KTX2 migration](https://docs.vulkan.org/tutorial/latest/15_GLTF_KTX2_Migration.html)；GPU-Driven 的官方高阶课程在 [Advanced Vulkan Compute: GPU-Driven Pipelines](https://docs.vulkan.org/tutorial/latest/Advanced_Vulkan_Compute/07_GPU_Driven_Pipelines/01_introduction.html)。脚本运行时并没有对应的官方 Vulkan 教程章节，本页只把它作为引擎的玩法扩展层，不冒充 Vulkan 教学。

> [!COMPARE] 横向系统的其它路线（本引擎未采用）
> **以下是通用技术背景，不是 SimpleEngine 的当前实现，也不是本仓库的实测结果。**
>
> - **真正的 Scene Graph**：每个节点有 parent/children、local/world 矩阵和脏标记树；改父变换自动传播子节点。当前 `TransformComponent` 只有 position/rotation/scale 和自身 model matrix，没有 parent 或 child 字段；骨架层级走 glTF skeleton 的专门数据。这是功能边界，不是 bug。
> - **成熟脚本语言（Lua/Wren/JS 等）或行为树**：有虚拟机、协程、热重载和工具化调试器；本引擎是一个以 JSON 动词表/表达式解释器为核心的 `se::script::Runtime`，更适合这套小规模玩法数据，但不是通用语言。官方 Vulkan 教程也没有教它。
> - **VMA/引用计数资源管理器/流式纹理**：提供 suballocation、eviction、链式依赖和后台流式页；本引擎是自写的 `MemoryPool`（按 PoolType 预分配的 DeviceMemory 块）、一个 2–8 线程的纹理任务 ThreadPool，以及一个主线未使用的 ResourceManager。不要把“类存在”当“已用于热路径”。
>
> **为什么本引擎没有走这些路线、会遇到什么**：当前是一个教学/原型式引擎：按单一渲染帧和可追踪的调用点排错，比引入大型通用系统更重要。真正的场景图层会要求所有消费者（动画、物理、渲染、脚本）都同步使用同一棵世界矩阵；脚本语言会把 JIT/GC/堆栈和调试器带进崩溃调查；资源管理器若没有统一所有加载入口，会变成第二份状态。现在的取舍是：每个系统有一个明确的 Owner（见第 2 节），先把数据链讲清楚。

> [!FUTURE] 如果要继续扩展这一面
> - 在 `TransformComponent` 上增加可选的 `parent` 与 local/world 矩阵，并先让动画、物理、相机都只读同一套世界矩阵，再谈 Scene Graph；
> - 为脚本运行时增加类型检查、错误位置与测试覆盖，保持 native verb 表可重放；而不是先埋一个 Lua；
> - 把 ResourceManager 的引用追踪接到实际 asset/texture 生命周期，或删除它的“看起来可用”的假象；
> - 给 `ThreadPool` 的任务加显式依赖、优先级和清晰的 main-thread GPU 上传边界，并测量吞吐。

## 读完自检

- 你能指出一个“存在的类但不在执行路径上”的例子，并拿出调用点证据吗？
- 在相机修改中，谁才是这一帧最后的写入者？它和角色视角、轨道相机、视口比例是什么关系？
- 为什么 MemoryPool 不是 VMA，ThreadPool 为什么不能直接调用 Vulkan 上传？ResourceManager 当前是什么状态？
- 对任何“新增方面”，你能先回答“哪个 owner、何时生效、两条路径如何、如何验收”吗？

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">第 19 章：从场景底座到资源与覆盖审计</strong></div>
  <div class="flow">
    <a class="flow-step hot" href="engine-foundations-场景底座entity-component-与-transform.html"><b><span class="num">01</span>场景底座：Entity、Component 与 Transform</b><small>SimpleEngine 的实体是一个带名字/active/sceneTag 的组件容器；TransformComponent 用 position、Euler rotation、scale 和懒…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
    <a class="flow-step" href="engine-foundations-相机组件轨道控制与视角所有权.html"><b><span class="num">02</span>相机：视图矩阵、投影与轨道控制器</b><small>CameraComponent 保存投影参数、view/projection 矩阵与 dirty 标记；OrbitCameraController 用 yaw/pitch/radius 在鼠标事件…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
    <a class="flow-step" href="engine-foundations-脚本运行时数据驱动的动词解释器.html"><b><span class="num">03</span>脚本运行时：数据驱动的动词解释器</b><small>CharacterSystem 持有 se::script::Runtime；它从 Assets/game 读取 JSON 世界、用 VM 解释动词/表达式、在每帧跑触发器和规则，并允许从插件 D…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
    <a class="flow-step" href="engine-foundations-内存池线程池与资源句柄.html"><b><span class="num">04</span>内存池、线程池与资源句柄</b><small>MemoryPool 用五类池把 DeviceMemory 分块（不是 VMA）；Renderer 的 ThreadPool 为纹理加载排 CPU 任务，主线程再上传；ResourceManage…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
    <a class="flow-step" href="engine-foundations-gpu-driven渲染图与旧-sw-模块的现状.html"><b><span class="num">05</span>GPU-Driven、RenderGraph 与旧 SW 模块的现状</b><small>仓库里确有 GPUDrivenCulling、MDIDrawManager、RenderGraph 和 sw_* pass，但主线的 Renderer::Render 并不经过它们；gpu_dri…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
    <a class="flow-step" href="engine-foundations-纹理加载采样与异步上传.html"><b><span class="num">06</span>纹理：从文件、异步上传到采样</b><small>KTX2 由 libktx 读取并可选 BasisU 转码，KTX1/PNG/JPEG/HDR 各有解码入口；Renderer 用 ThreadPool 把任务排入 pendingTextureJ…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
    <a class="flow-step" href="engine-foundations-覆盖审计还有哪些系统没有独立小节.html"><b><span class="num">07</span>覆盖审计：还有哪些系统没有独立小节</b><small>这页是一次诚实的源码盘点：哪些方面已有独立小节，哪些只有可选模块/实验代码，哪些只有文档计划。重点列出 OpenXR、Android、3DGS、旧 OIT/Deferred/布料、细分与可选 SW…</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与小节号一致。这不是渲染管线，也不是必须从头到尾串行的依赖：01–04 是底座（实体、相机、脚本、内存/线程/资源），05–07 是盘点与补充（GPU-Driven/RenderGraph、纹理、覆盖审计）。先读你最需要解决的底座，再回来看有哪些可选项没有独立小节。箭头只是建议阅读顺序；每节开头的“读完自检”会指出必须先修的概念。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
