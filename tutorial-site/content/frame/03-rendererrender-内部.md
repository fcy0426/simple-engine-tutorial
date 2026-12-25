---
title: Renderer::Render 内部
slug: rendererrender-内部
chapter: frame
order: 3
summary: Renderer::Render() 非常长（超过 5,000 行），但主干可以按顺序拆成这些阶段：
---
`Renderer::Render()` 非常长（超过 5,000 行），但主干可以按顺序拆成这些阶段：

<!-- raw -->
<div class="flow">
  <div class="flow-step hot"><b>同步开关</b><small>ApplyRenderFeatures()<br>环境 / 后处理 / 渲染模式</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>等待帧槽</b><small>timeline semaphore<br>回收延迟释放</small></div>
  <div class="flow-step"><b>资源推进</b><small>纹理上传 / 实体预分配<br>AS 构建或 refit</small></div>
  <div class="flow-step cyan"><b>录制命令</b><small>begin command buffer<br>共享蒙皮 dispatch</small></div>
  <div class="flow-step hot"><b>着色分岔</b><small>Ray Query 或 Raster<br>同一帧二选一</small></div>
  <div class="flow-step green"><b>共享后处理</b><small>SSAO / DOF / Bloom<br>Composite</small></div>
  <div class="flow-step"><b>UI 与提交</b><small>ImGui overlay<br>submit + present</small></div>
</div>
<!-- /raw -->

## 1. 先把开关同步成一个真相

文件顶部附近只有一处 `ApplyRenderFeatures()`。无论这个开关是面板、场景加载还是脚本改的，都在这一帧统一写进渲染器状态与环境解析里。这样避免了“UI 读 A 字段、渲染器读 B 字段”造成的“拨了没反应”。

环境解析放在最前，因为 `environmentMap` 与 `skyPreset` 是从 `SceneEnvironment` 派生出来的；如果先读派生字段再解析环境，改动会晚一帧到天空。

## 2. 通过 timeline 等待帧槽，而不是猜

当 `MAX_FRAMES_IN_FLIGHT > 1` 时，`currentFrame` 指向的 descriptor set、uniform buffer 可能还被上一轮使用。渲染器使用一个单调递增的 timeline semaphore：每个帧槽记录“最后一次使用对应的 value”，在复用前等 GPU 追上；被删除的 AS、缓冲和纹理也记录同一个值，等 GPU 完成后分批销毁。

这比“每帧 `vkDeviceWaitIdle`”复杂，但不会让 CPU 在提交阶段被强制同步。也是为什么很多修改必须在**安全点**进行：descriptor 更新、某个 buffer 的写入、AS 构建，都不能发生在 GPU 可能还读着它的时候。

> [!WHY] 为什么 AS 重建总是“全套搬家”
> 重建 BLAS/TLAS 时，旧结构不会立刻销毁，而是打包进 `PendingASDelete` 并附上当前 timeline 值；等对应帧完成后才释放。因为重建期间，“建造中的新 TLAS”和“上一帧还在被使用的旧 TLAS”必须同时存在。

## 3. 加载状态机

渲染器内部有两层加载状态：

- `InternalLoadingState`：`Parsing → Preallocating → PhysicsInit → Play`
  - 后台解析 glTF；
  - 渲染线程分帧创建实体 GPU 资源（每帧有时间预算，避免长时间卡死）；
  - 物理与基础纹理就绪；
  - 进入 `Play`。
- `LoadingPhase`：`Scene → Textures → Physics → AccelerationStructures → Finalizing`，为加载浮层提供阶段名与进度。

加载期间处理命令时，Ray Query 路径会等待 TLAS；如果 TLAS 还没就绪，渲染器可能回退到光栅路径来显示场景（并限频打印原因）。因此“加载时看不到光追画面”不一定是 Ray Query 坏了。

## 4. 共享入口：跨两条路径的工作

命令缓冲 `begin` 之后、进入 Ray Query / Raster 分支之前，有一段**两条路径都会执行**的代码。目前最典型的是计算蒙皮：

```cpp title="共享计算阶段（示意）"
commandBuffers[currentFrame].begin(...);

// 两条路径共用：加载期间运行，或加载完成超过 30 帧之后
if (characterRenderer && (IsLoading() || postLoadFrameCount > 30))
{
    characterRenderer->record_skinning(commandBuffers[currentFrame], currentFrame);
}

if (currentRenderMode == RenderMode::RayQuery && ...)
{
    // dispatch ray_query.slang
}
else
{
    // 光栅通道
}
```

这条规则来自项目里反复踩过的坑：如果蒙皮只写在光栅分支，切到 Ray Query 后顶点/法线缓冲会冻结，角色会停在最后一帧姿态。同样的逻辑也适用于粒子更新、加速结构 refit 和其他“着色路径切换后也要存在”的功能。

## 5. Ray Query 与 Raster 的路径选择

当场景可见、模式为 Ray Query 且 TLAS 有效时，渲染器 dispatch 一个 compute shader，让它把整幅图（在 `sceneRect` 范围内）写成线性 HDR；否则进入光栅分支。

光栅分支里也没有传统意义的 render pass——引擎用 **dynamic rendering**：

1. 可选的 Forward+ 深度预通道；
2. dispatch Forward+ 分块光照（`forward_plus_cull.slang`）；
3. 绑定天空盒管线；
4. 不透明 PBR；
5. 透明/玻璃按相机距离从远到近排序后绘制；
6. 粒子（以及条件启用的其他绘制）。

天空、PBR、透明与粒子的具体绑定和混合模式会在后续章节展开。这里只要记住：**两条路径最终都把线性 HDR 颜色与可供后处理使用的深度交给同一个 `PostProcessManager`。**

## 6. 后处理与 UI

`PostProcessManager::render(...)` 是一串全屏 pass：SSAO（可选）→ DOF（可选）→ 运动模糊（可选）→ Bloom → 最终合成（曝光、色调映射、FXAA）。无论 3D 是光栅画的还是 Ray Query 画的，后处理链都会执行（只要深度来源可用）。

最后的 ImGui 在合成输出到 swapchain 之后绘制（或作为叠加通道），包括视口内的编辑器覆盖层：选中描边、ImGuizmo 手柄、调试线框。此时 3D 画面已是 UI 的底层资源。

> [!NOTE] ImGui 的“一帧”横跨 Update 与 Render
> `ImGuiSystem::NewFrame()` 在 `Engine::Update()` 里调用，各个面板的绘制代码也在这时执行（记录 draw list 并发请求）；真正把 draw list 变成 GPU 命令的 `ImGuiSystem::Render()` 则在 `Renderer::Render()` 的最后。因此“渲染开关”在面板里改动后，同一帧稍后的 `ApplyRenderFeatures()` 就能读到；而 `CharacterSystem::update()` 在面板绘制之前已运行，它的 spawn/despawn 请求要到下一帧才会被应用。判断一个 UI 修改何时生效，要看对应消费者排在面板绘制之前还是之后。


<!-- raw -->
<figure class="diagram">
  <div class="diagram-head"><span class="diagram-kicker">流程图 · PER FRAME</span><strong class="diagram-title">Renderer::Render 的阶段顺序（主干）</strong></div>
  <div class="flow">
    <div class="flow-step hot"><b>ApplyRenderFeatures</b><small>先把开关和派生环境同步到一条真相</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>等待帧槽</b><small>用 timeline/fence 等上一轮 GPU 用完槽</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>加载/资源阶段</b><small>加载状态、纹理任务、实体预分配</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>共享入口</b><small>两路径共用的数据、蒙皮、AS 更新</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>选择路径</b><small>Raster 或 Ray Query 的主输出</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>后处理链</b><small>SSAO→DOF→Motion Blur→Bloom→合成</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step green"><b>UI 与提交</b><small>ImGui 绘制合成、提交与 Present</small></div>
  </div>
  <figcaption><b>怎么读：</b>图中只画主干，很多分支（加载时早期返回、Ray Query 回退 Raster、无深度/无场景跳过）在页正文里展开。注意“开关同步”是帧首的一步，而“选择路径”不是唯一读取模式的代码：描述符更新、TLAS refit、粒子和 UI 都有各自的判断。读这张图时把每个框当作源码阶段，遇到名字就回到 Render() 的实际调用点确认。</figcaption>
</figure>
<!-- /raw -->

## 从官方教程走到这一页

官方 [Rendering Pipeline](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Engine_Architecture/05_rendering_pipeline.html) 先讲 command buffer 的录制、提交与等待，并把渲染流程拆成可管理的阶段；本页面对的是一个超过数千行、仍在同一个函数里的实现。读它时应先把“多阶段”当作章节的索引，而不是试图一次记住所有变量。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它实现，不是 SimpleEngine 当前实现或本仓库实测。**
>
> - **Render Graph**：声明每个 pass 的读写资源，由框架自动插入 barrier、安排别名与资源生命周期；大型项目常用，但实现成本高、调试更抽象。本引擎有实验性 RenderGraph 文件，不过它不是主线驱动；主线仍手工安排许多 pass。
> - **多线程 command recording**：每个线程录自己的命令，主线程提交；可以提升 CPU 利用率，但要注意描述符/资源生命周期和同步。本引擎当前的大部分录制仍是单线程显式顺序。
> - **延迟渲染/G-Buffer 管线**：先写位置/法线再统一光照，几何 pass 与光照关系不同；本引擎主体是前向渲染 + 可选后处理，约束了 SSAO 获得法线的方式。
>
> **本引擎为什么没有采用、会遇到什么**：当前是手工管理资源和 barirer 的渲染器，多个“只用一次/实验性”的路径仍在仓库里，读起来很容易误判。RenderGraph 与旧的 `sw_*` pass 没有驱动主帧；而手工管理会重复很多同步/绑定代码，也更容易产生生命周期错误。


> [!FUTURE] 如果继续扩展
> 先把主入口拆成有名称的阶段和可观察的计时区间，再尝试把一个独立后处理 pass 交给简化版 render graph；同时保留旧路径的对照截图。直接整体替换成 commercial render graph 会同时改变同步和调试方式，不适合作为第一步。当前未实现。

## 读完自检

- 你能指出一个 Render 中“只碰共享数据”的阶段和一个“决定路径”的阶段吗？
- 看到仓库里有 RenderGraph 文件时，为什么不能直接认为当前主循环使用它？

## 回到代码：按这个顺序

1. 打开 `src/render/renderer_rendering.cpp` 的 `Renderer::Render()`，用函数内的标题/注释切出：开关同步、帧槽等待、资源推进、共享 work、路径选择、后处理与 UI。
2. 在 `src/render/renderer.h` 对照 `RenderFeatures`/render mode/资源成员，确认每个阶段改的是共享状态还是某一路径的 GPU 资源。
3. 对想改的 pass，先在入口记录“输入目标、输出目标、依赖的路径”，再到 `renderer_rendering.cpp` 搜该 pass 的调用点；改完用同场景 Raster 与 Ray Query 截图对比。
