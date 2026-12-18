---
title: 一帧的旅程：从窗口事件到 Present
slug: frame
order: 3
part: 开始
summary: 沿着 Engine::Run → Update → Render 走一遍真实主循环。你会看到子系统按什么顺序运行、实体快照为什么必须在锁外渲染，以及哪些 UI 修改同帧生效、哪些必须等下一帧。
level: 基础
tags: [主循环, 帧边界, 线程]
sources:
  - src/core/engine.cpp:99-123, 1396-1543, 1773-1888, 3788-4701, 5551-5562
  - src/core/engine.h:1-1370
  - src/render/renderer_rendering.cpp:1822-1994, 2404-2408
  - src/render/renderer_core.cpp:152-157, 487-543
  - src/scene/scene_loading.cpp:1-638
---

渲染教程常常从“创建 swapchain”开始，但真正的引擎 bug 大多数不在某条 Vulkan 命令里，而在**一帧之内各系统的时间顺序**。这一篇把 SimpleEngine 的主循环当作一台机器拆开：每帧先发生什么，什么可以立刻做，什么必须等下一帧。

## 三个层次的时间

先区分三种“时间”，后面就不会混淆：

| 时间 | 谁推进 | 在本引擎中的体现 |
|---|---|---|
| **事件时间** | GLFW 回调 / ImGui 事件队列 | 鼠标、键盘、字符输入；回调只记录或更新输入状态，不应直接拆场景 |
| **模拟时间** | `Engine::Update(deltaTime)` | 脚本、物理、角色、音频、动画、相机；可以被暂停/加载门控 |
| **GPU 时间** | 提交队列与 timeline semaphore | 一帧命令的完成、帧槽复用、延迟资源销毁；CPU 不靠猜 |

三者不是同一节奏。引擎用单调递增的 `deltaTime` 驱动模拟，用 timeline 值判断 GPU 是否真正用完某个帧槽；因此“CPU 已经提交”不等于“GPU 已经完成”，而“ImGui 已经画了”也不等于“世界已经被修改”。

## 主循环的骨架

桌面入口在 `main.cpp`，核心循环在 `Engine::Run()`（`src/core/engine.cpp`）。忽略退出处理与自动化脚本，它就是一个很传统的结构：

```cpp title="Engine::Run() 的结构"
while (running)
{
    if (!platform->ProcessEvents()) { /* 关窗请求 → RequestExit() */ }

    deltaTimeMs = CalculateDeltaTimeMs();
    // FPS 统计、窗口标题

    Update(deltaTimeMs);   // 模拟 + 帧边界请求
    Render();              // 提交这一帧 + 绘制 UI
}
```

真正需要读的是 `Update` 与 `Render` 之间那条看不见的边界。

### Update：把“请求”变成世界状态

`Engine::Update()` 一开始先处理上一帧积压的“结构性修改”：

- 后台线程请求删除的实体（`ProcessPendingEntityRemovals`）；
- 命令行 / 环境变量或上一帧 UI 发起的场景切换；
- 每帧最多一个的资产导入请求（`AssetImportService::pump()`）；
- 脚本驱动的渲染模式、脏会话等诊断开关。

然后才是常规模拟：输入与相机意图、脚本运行时、物理世界、角色系统、音频监听者、每个实体的组件（包含动画），以及最后的相机解算。你可以把它记成四段：

```text
请求落盘  →  输入/脚本意图  →  物理与角色模拟  →  动画/相机/组件更新
```

> [!NOTE] 为什么实体删除要放在帧首
> ImGui 在 `Render` 里绘制场景层级，面板和 Gizmo 可能持有 `Entity*`。如果某次点击的回调直接 `delete` 掉实体，同一帧稍后 Z 还能看到已经被释放的指针。把所有销毁推迟到下一帧开头，并且统一经过 `RemoveEntitiesBySceneTag` 之类的清理路径，才能同时处理物理刚体、GPU 缓冲、加速结构引用与 UI 选中状态。

### Render：先快照，再放手渲染

`Engine::Render()` 最开头做的事很少，但很关键：

1. 调用 `ProcessPendingEntityRemovals()`，确保渲染期间没有“已排队删除”的对象；
2. 在**短时间持有 `shared_lock`** 的情况下把 `entities` 里的裸指针复制到一个 `std::vector<Entity*> snapshot`；
3. **释放锁**，把 `snapshot` 交给 `renderer->Render(snapshot, activeCamera, imguiSystem.get())`。

这样做是为了不阻塞后台加载线程——后者需要独占锁创建实体和组件。渲染只需要在这一帧内保持实体存活，不需要冻结整个世界。

在这之前，`Engine::Render` 还做了一件和 SSAO、运动模糊与 Ray Query GI 都有关的事：把**上一帧 VP 与当前帧 VP**、**翻转 Y 后的投影逆矩阵**、相机位置交给渲染器。SSAO 从深度重建视空间位置依赖这个逆投影；投影矩阵在 shader 里使用了翻转 Y 的约定，所以逆矩阵也必须先翻转再用。运动模糊与 GI 的时间累积则使用前后帧 VP。

### 视口不是一个装饰

编辑器里的 3D 视图只是 ImGui 停靠布局中的一个矩形。`Engine::Render` 每帧把 `ImGuiSystem::ViewportRect()` 的屏幕矩形交给 `Renderer::SetSceneRect(...)`，并把相机宽高比设为该矩形的宽高比。

因此拖动分隔条改变的不只是“遮住多少”，而是：

- 光栅几何通道的 scissor 矩形；
- 相机投影矩阵的 aspect；
- Ray Query compute shader 把像素坐标映射到 NDC 时使用的 `sceneRect`。

ImGui 最后再把面板画在场景之上。这是“UI 与 3D 真正共处一帧”的第一个例子，后面讲输入路由时还会遇到同样的问题。

## Renderer::Render 内部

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

### 1. 先把开关同步成一个真相

文件顶部附近只有一处 `ApplyRenderFeatures()`。无论这个开关是面板、场景加载还是脚本改的，都在这一帧统一写进渲染器状态与环境解析里。这样避免了“UI 读 A 字段、渲染器读 B 字段”造成的“拨了没反应”。

环境解析放在最前，因为 `environmentMap` 与 `skyPreset` 是从 `SceneEnvironment` 派生出来的；如果先读派生字段再解析环境，改动会晚一帧到天空。

### 2. 通过 timeline 等待帧槽，而不是猜

当 `MAX_FRAMES_IN_FLIGHT > 1` 时，`currentFrame` 指向的 descriptor set、uniform buffer 可能还被上一轮使用。渲染器使用一个单调递增的 timeline semaphore：每个帧槽记录“最后一次使用对应的 value”，在复用前等 GPU 追上；被删除的 AS、缓冲和纹理也记录同一个值，等 GPU 完成后分批销毁。

这比“每帧 `vkDeviceWaitIdle`”复杂，但不会让 CPU 在提交阶段被强制同步。也是为什么很多修改必须在**安全点**进行：descriptor 更新、某个 buffer 的写入、AS 构建，都不能发生在 GPU 可能还读着它的时候。

> [!WHY] 为什么 AS 重建总是“全套搬家”
> 重建 BLAS/TLAS 时，旧结构不会立刻销毁，而是打包进 `PendingASDelete` 并附上当前 timeline 值；等对应帧完成后才释放。因为重建期间，“建造中的新 TLAS”和“上一帧还在被使用的旧 TLAS”必须同时存在。

### 3. 加载状态机

渲染器内部有两层加载状态：

- `InternalLoadingState`：`Parsing → Preallocating → PhysicsInit → Play`
  - 后台解析 glTF；
  - 渲染线程分帧创建实体 GPU 资源（每帧有时间预算，避免长时间卡死）；
  - 物理与基础纹理就绪；
  - 进入 `Play`。
- `LoadingPhase`：`Scene → Textures → Physics → AccelerationStructures → Finalizing`，为加载浮层提供阶段名与进度。

加载期间处理命令时，Ray Query 路径会等待 TLAS；如果 TLAS 还没就绪，渲染器可能回退到光栅路径来显示场景（并限频打印原因）。因此“加载时看不到光追画面”不一定是 Ray Query 坏了。

### 4. 共享入口：跨两条路径的工作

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

### 5. Ray Query 与 Raster 的路径选择

当场景可见、模式为 Ray Query 且 TLAS 有效时，渲染器 dispatch 一个 compute shader，让它把整幅图（在 `sceneRect` 范围内）写成线性 HDR；否则进入光栅分支。

光栅分支里也没有传统意义的 render pass——引擎用 **dynamic rendering**：

1. 可选的 Forward+ 深度预通道；
2. dispatch Forward+ 分块光照（`forward_plus_cull.slang`）；
3. 绑定天空盒管线；
4. 不透明 PBR；
5. 透明/玻璃按相机距离从远到近排序后绘制；
6. 粒子（以及条件启用的其他绘制）。

天空、PBR、透明与粒子的具体绑定和混合模式会在后续章节展开。这里只要记住：**两条路径最终都把线性 HDR 颜色与可供后处理使用的深度交给同一个 `PostProcessManager`。**

### 6. 后处理与 UI

`PostProcessManager::render(...)` 是一串全屏 pass：SSAO（可选）→ DOF（可选）→ 运动模糊（可选）→ Bloom → 最终合成（曝光、色调映射、FXAA）。无论 3D 是光栅画的还是 Ray Query 画的，后处理链都会执行（只要深度来源可用）。

最后的 ImGui 在合成输出到 swapchain 之后绘制（或作为叠加通道），包括视口内的编辑器覆盖层：选中描边、ImGuizmo 手柄、调试线框。此时 3D 画面已是 UI 的底层资源。

> [!NOTE] ImGui 的“一帧”横跨 Update 与 Render
> `ImGuiSystem::NewFrame()` 在 `Engine::Update()` 里调用，各个面板的绘制代码也在这时执行（记录 draw list 并发请求）；真正把 draw list 变成 GPU 命令的 `ImGuiSystem::Render()` 则在 `Renderer::Render()` 的最后。因此“渲染开关”在面板里改动后，同一帧稍后的 `ApplyRenderFeatures()` 就能读到；而 `CharacterSystem::update()` 在面板绘制之前已运行，它的 spawn/despawn 请求要到下一帧才会被应用。判断一个 UI 修改何时生效，要看对应消费者排在面板绘制之前还是之后。

## 帧边界约定：引擎最值得学的设计

SimpleEngine 对**世界结构变更**坚持“UI 只发请求，不直接改世界”；对渲染参数则有明确的帧内安全点。落到代码里是几种不同的机制：

| 请求 | 在哪里登记 | 在哪里执行 | 为什么不立即执行 |
|---|---|---|---|
| 切换场景 | ImGui 回调写 `pendingSceneSwitch` | 下一帧 `Update` 开头 | 拆场景会使本帧 UI 持有的指针与选中状态失效 |
| 资产导入 | `AssetImportService::request()` | `Engine::Update` 每帧 `pump()` 一条 | 解析 glTF 可能很慢；一帧内存峰值与卡顿要可控 |
| 角色 spawn/despawn | `CharacterRequests` | `CharacterSystem::update()` / `apply_requests()` | 与动画、物理、GPU 缓冲同步；不能在面板回调里删网格 |
| 删除实体 | 按场景 tag 标记 | `ProcessPendingEntityRemovals` / 场景卸载 | 必须同时清理物理、AS、GPU 资源与 UI 引用 |
| 材质编辑 | 面板写 `Material::overrides` | `Renderer::Render` 的安全点重新打包 UBO / 重写 descriptor；Ray Query 材质表等下一次上传 | 不能在命令缓冲录制中途更新 descriptor set；不同 GPU 阶段的安全点不同 |

这不是“所有东西都立即生效”：结构类请求通常延迟一帧，渲染参数则在当帧的 ApplyRenderFeatures() 统一同步，材质修改在 Renderer::Render 的安全点重新打包。只要记住：**UI 不拥有世界；结构变更走请求，渲染参数走安全点**，很多“切场景崩溃”“面板关闭后指针悬空”“修改材质导致 device lost”的问题就不会出现。

> [!DANGER] 三条历史教训
> - 曾经在 ImGui 回调里直接删除角色实体，导致光追实例表留下悬空指针，窗口卡死。
> - 曾经用“实体数量是否变化”判断场景切换，结果加载过程中误判并每帧生成一个角色。
> - 曾经在场景卸载时忘记清角色记录，下一次切场景时记录持有已销毁实体的指针，退出即崩。
> 这些都不在 Vulkan API 本身，而在帧边界和所有权。

## 读这一篇时，打开哪些文件

- `src/core/engine.cpp`：`Run()`、`Update()`、`Render()` 与相机、输入、场景切换。建议从 `Run()` 开始，只跟着函数调用跳转。
- `src/render/renderer_rendering.cpp`：真正的每帧录制。搜索 “Timeline”“Safe point”“PASS 1” 等注释锚点。
- `src/render/renderer_core.cpp`：`ApplyRenderFeatures()`、设备、交换链与渲染模式切换。
- `src/render/renderer.h`：找到 `RenderFeatures` 的定义与 `InternalLoadingState / LoadingPhase`。
- `src/scene/scene_loading.cpp`：场景注册表如何变成实体与 GPU 资源。

下一篇开始进入渲染内部：先解释两条着色路径各自怎么走、为什么同时保留，以及哪些数据是共享的。

