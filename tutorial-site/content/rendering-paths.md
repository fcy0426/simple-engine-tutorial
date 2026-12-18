---
title: 双渲染路径：光栅与 Ray Query
slug: rendering-paths
order: 4
part: 渲染
summary: 同一帧只选一条路：光栅管线逐三角形绘制，Ray Query 在 compute shader 里逐像素求交。看懂两条路径的边界、共享数据与“一致性铁律”，后面的材质、SSAO 和光追章节才不会割裂。
level: 进阶
tags: [Raster, RayQuery, Forward+]
sources:
  - src/render/renderer_rendering.cpp:1830-1994
  - src/render/renderer_core.cpp:487-593
  - src/render/render_features.h:1-216
  - src/render/renderer_ray_query.cpp:1-2746
  - shaders/geometry/pbr.slang:232-863
  - shaders/raytracing/ray_query.slang:19-19, 501-503, 1952-2431
---

SimpleEngine 有两套渲染实现，但只有**一条世界**：同一批实体、同一组灯光、同一份材质、同一个编辑器。两条路径只是“把一个像素变成颜色和深度”的方法不同；在这之后，它们必须收敛到相同的颜色空间、相同的深度约定和相同的后处理链。

## 两条路径的对照

| 维度 | Raster | Ray Query |
|---|---|---|
| 硬件能力 | 普通图形管线 | `VK_KHR_ray_query` + acceleration structure |
| 起点 | 场景实体 → 视锥剔除/排序 → draw jobs | TLAS + 每像素的相机射线 |
| 几何表示 | 顶点缓冲 + 索引缓冲 + graphics pipeline | BLAS（每个唯一网格一份）+ TLAS（每实例变换） |
| 可见性 | 深度测试、blend、管线状态 | `RayQuery<TraceRayInline>`，在 compute shader 里判定最近命中 |
| 光照 | Forward+ 分块列表 + PBR 片元着色 | compute shader 内的直接光 + 二次射线 + GI |
| 阴影 | **也走 TLAS ray query**（见 `shadow_utils.slang`） | TLAS ray query |
| 透明 | 按距离排序后混合 | 在像素内继续追踪，做覆盖/透射/折射 |
| 输出 | `opaqueSceneColorImages`（RGBA16F）+ 深度附件 | `rayQueryOutputImage`（RGBA16F）+ 线性深度 storage image |
| 之后 | 共享 `PostProcessManager` | 同样的 `PostProcessManager` |

> [!IMPORTANT] 光栅不等于“不追光”
> 主线代码里，光栅 PBR 的直射阴影已经统一由 `shaders/common/shadow_utils.slang` 通过 `RaytracingAccelerationStructure` 查询 TLAS。太阳、点光、聚光不再有 CSM 或单独的 PCF 路径。CSM 的代码/文档仍存在，但在当前主线中不是太阳阴影的实现。这也意味着：无论选择哪条着色路径，**TLAS 都是必需品**；没有 ray query 的设备无法完整运行当前渲染器。

## 开关：一个结构，一次同步

用户能改的渲染开关集中在 `src/render/render_features.h` 的 `RenderFeatures` 中。它是“唯一数据来源”：

```cpp title="src/render/render_features.h（节选）"
struct RenderFeatures
{
    bool  bloom  = true;
    bool  dof    = false;
    bool  ssao   = true;

    bool  shadows        = true;
    bool  environmentMap = false;   // 派生：由 SceneEnvironment 设置

    float exposure      = 1.0f;
    float bloomThreshold = 1.0f;
    ...
    bool  int   giEnabled = false;
    float ssaoRadius    = 0.22f;
    ...
};
```

由 `Renderer::ApplyRenderFeatures()` 每帧同步。关键点有三个：

1. **先解析环境**，再读 `environmentMap / skyPreset` 这些派生字段，否则天空会晚一帧响应。
2. **同时写两条路径的输入**：例如 `ssaoRadius` 会进 `PostProcessManager::settings`，`shadowSamples` 会进光栅帧 UBO 与 Ray Query UBO 的同名字段。
3. **路径分岔点只有一处**：在命令缓冲录制阶段的 `if (currentRenderMode == RayQuery) ... else ...`，而不是散落在各个 pass 里。

## Raster 路径：深度、分块光照与绘制

Raster 的命令序列（简化）如下：

<!-- raw -->
<div class="flow">
  <div class="flow-step"><b>天空盒</b><small>关闭深度写入的全屏/立方体视图</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>深度预通道</b><small>Forward+ 时先写深度，减少后序 overdraw</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step cyan"><b>Forward+ 分块</b><small>compute：每 16×16 像素瓦片筛光源</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step hot"><b>不透明 PBR</b><small>Frame UBO + 材质 push constant + 纹理数组</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>透明/玻璃</b><small>从远到近排序再混合</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>粒子 / 覆盖层</b><small>billboard、选中描边、Gizmo</small></div>
</div>
<!-- /raw -->

### Forward+：为什么不是简单地把所有灯都循环一遍

在 `shaders/compute/forward_plus_cull.slang` 里，一个 16×16 的 workgroup 负责屏幕上的一个 tile（瓦片）。每个 invocation 以步长 256 遍历灯列表，测试光源影响范围是否与该 tile 的矩形相交；随后用 `groupshared` 里的独占前缀和把“本 invocation 命中的灯索引”紧凑地写入全局 `tileLightIndices`。

- 平行光直接算作对所有 tile 可见；
- 点光/聚光先通过 `params.view` 变到视图空间，再用屏幕投影估算圆盘覆盖范围；
- 每个 tile 通过 `TileHeader{ offset, count }` 查到自己的光源列表。

PBR fragment shader 在 Forward+ 开启时只遍历当前 tile 的灯，而不是全场景灯。否则 Bistro 这种多灯街景中，每个像素都要遍历 20 多盏灯，开销会随灯数线性增长。

> [!NOTE] 当前实现是 2D tile 保守测试
> `forward_plus_cull.slang` 的注释明确说明：本实现按屏幕空间圆盘/瓦片做测试，深度分片 `slicesZ` 仍是配置中保留的概念。读/改这段代码时不要假设它已经是完整的 3D clustered shading。优化方向（更精确的球-瓦片测试、深度切片、子组归约）都写在了着色器注释里。

### 绘制任务与剔除

渲染器会先把实体整理成 `RenderJob` / opaque / transparent 等列表。开启视锥剔除时，CPU 用视锥平面与实例的世界 AABB 做测试；还支持按投影大小跳过过小的物体（Distance LOD）。透明物体会按相机距离从远到近排序，并处理液体与普通玻璃的相对顺序。

PBR 的管线有两个变体：

- 普通单面管线：背面剔除；
- `doubleSided` 变体：不剔除，并在片元里用 `SV_IsFrontFace` 翻转法线。双面物体不参加深度预通道，避免背面在等深比较中被丢弃导致“只显示半张”。

天空盒的开关同样只有一个来源：`ApplyEnvironment()` 决定是 HDR 立方图还是程序化天空；光栅天空盒与 Ray Query 的 `SampleEnvironment` 共用同一套环境状态，避免“相机看到的天空”和“逃逸射线采样到的天空”不是同一片。

## Ray Query 路径：一个 compute shader 的像素遍历

Ray Query 不是传统意义上的“光追管线”（没有 ray generation / miss / closest-hit shader 的分工），而是一个 compute shader 内联地执行：

```text
每个像素：
  构造 camera ray
  主射线：TraceRayInline(TLAS)
  若有命中 → 取材质、插值属性、计算 PBR
          → 反射/折射/透明继续用 RayQuery 追踪
  若无命中 → 采样天空/环境
  写 HDR 颜色与线性深度
```

它有两个关键数据结构：

1. **BLAS：每个唯一网格一份。** 三角几何使用顶点/索引缓冲的 `bufferDeviceAddress`，可变形网格额外启用 `eAllowUpdate`，便于每帧 refit。
2. **TLAS：每个实例一条记录。** `instanceCustomIndex` 是顺序实例号，shader 通过 `CommittedInstanceID()` 取回它，再去 `geometryInfoBuffer` 查网格地址、材质索引与贴图槽。

两条路径的材质来源不同：

- Raster：每个实体的 descriptor set 绑定了该材质所用的纹理；
- Ray Query：全球材质表 `materialBuffer[]` + `Sampler2D baseColorTex[RQ_MAX_TEX]` 纹理表，用 `geometryInfo.materialIndex` 索引。

但它们都从同一个 `Material::EffectiveValue(...)` 取值，因此你在材质面板里改粗糙度，两边看到同一个数。具体怎么组织这张表、为什么要限制 `RQ_MAX_TEX`，放在第 9 篇展开。

## 共享边界：功能必须回答的两条路径问题

这个项目有一条写入规范、也被反复验证的硬约束：**任何“看得见”的功能，必须在 Raster 与 Ray Query 下等价可用。**

实现上，它要求分三类处理：

### 1. 逻辑入口放在分岔之前

加载门控、蒙皮 dispatch、粒子更新、动画更新、TLAS refit 等，如果只写在光栅分支，Ray Query 就看不到。它们放在录制命令开头、`if (RenderMode::RayQuery)` 之前，并带加载门控。

### 2. 动态几何要有两条链

| 链 | 谁负责 | 作用 |
|---|---|---|
| CPU/GPU 顶点数据 | `CharacterRenderer::record_skinning` 写蒙皮输出缓冲 | 让后续 consumer 看到本帧姿态 |
| 加速结构 | `Renderer::refitSkinnedBLAS` | 让 TLAS 中对应 BLAS 的顶点来自蒙皮输出 |

只有前者，Ray Query 里会是一尊只会平移的雕像；只有后者，BLAS 引用的顶点数据仍然是旧姿态。初始化时 BLAS 必须从**静置姿态缓冲**构建——如果从未初始化的蒙皮输出建 BVH，后续 refit 会一直失败，这正是历史 bug。

### 3. 纯光栅表现层在 Ray Query 合成之后叠加

粒子 billboard、选中描边、ImGuizmo 这类东西：

- 在 Raster 下跟随正常深度/混合；
- 在 Ray Query 下，它们没有进入 TLAS，也不会自动出现在 compute 输出里。因此必须在 Ray Query 输出上再做光栅绘制/全屏合成，并且不能绑定光栅深度附件（Ray Query 的线性深度是 `R32` storage image，不能当 depth attachment）。

引擎的做法是：在 Ray Query compute 写完之后，把 `rayQueryOutputImage` 临时切回颜色附件，使用无深度管线把粒子直接混合上去，然后再做合成与 ImGui；这是两条路径能共用同一个编辑器 UI 的前提。

> [!NOTE] 一个细节：Ray Query 下粒子没有沿几何的深度遮挡
> 根据旧规范与代码注释，粒子在 Ray Query 分支中走无深度管线（`withDepth == false`）并使用专门的合成。它可见、受光照与粒子物理影响，但遮挡精度低于光栅路径。这是一条已知的折中，不是“忘了加深度测试”。

## 切换模式时发生了什么

`Renderer::RequestRenderModeSwitch(mode)` 会检查：

- 目标就是当前模式：直接返回；
- 目标为 Ray Query 但设备/管线不可用：打印拒绝原因并返回 `false`；
- 否则切换 `currentRenderMode`，必要时请求一次 TLAS 构建。

两条路径的管线、目标、descriptor layout 在会话期间一直存在，所以切换本身通常不会重建资源；可能造成卡顿的是首次构建 BLAS/TLAS 或尚未完成的重建。把两条路径都在同一进程里保留，也是项目能用截图/对比自动验证“一致性”的原因。

可以通过命令行/环境变量直接进入 Ray Query：

```powershell
$env:SE_RENDER_MODE="rt"
.\out\build\x64-Debug\SimpleEngine.exe --scene=bistro
```

## 哪些“路径”容易误认

读源码时，你会在仓库里看到不少名字，但它们在当前主线中**不由 Renderer::Render 驱动**：

| 名字 | 真实状态 |
|---|---|
| `renderer/render_graph/render_graph.*` | 框架代码存在，但没有接入主帧；当前使用 Renderer 手写录制 + Sync2 barrier |
| `renderer/passes/sw_passes/*`、`sw_*` 着色器 | 早期“移植 Sascha Willems demo”的独立 Pass；很多可编译，但主线不调用 |
| `sw_deferred_pass` / `sw_oit_pass` | 实验性独立模块，不是当前 G-Buffer/OIT 实现（当前也没有 G-Buffer） |
| `renderer/culling/gpu_driven_cull.*` | 通用 GPU 剔除/MDI 代码未被主渲染器调用；3DGS 只借用了其中提取视锥平面的辅助逻辑 |
| `ENABLE_SW_IBL` 等宏 | 多来自早期扩展阶段，默认值不等于主线启用；实际生效开关以 `RenderFeatures` 为准 |
| 平面反射 | `enablePlanarReflections` 默认 false；有 `SetPlanarReflectionsEnabled()` / `TogglePlanarReflections()`，但当前没有 UI 或快捷键调用 |
| 3D Gaussian Splatting | 有 `LoadGaussianSplat()` 实现，但当前主循环/编辑器没有调用入口 |
| OMM 课程模块 | 所有源码可编译，但没有在主循环实例化，也没有填充 shader 的 OMM 开关 |
| Ray Query TAA | `ray_query.slang` 有代码，但 CPU 侧 UBO 写死 `taaEnabled = 0` |

> [!SOURCE] 着色器算法在哪里
> 本章讲两条路径的边界与共享数据，不重复抄写完整 shader。光栅入口在 `shaders/geometry/pbr.slang`（`PSMain` / `GlassPSMain`），光追入口在 `shaders/raytracing/ray_query.slang`（计算着色器 `main`）；共用的光照、阴影、材质算法见第 5–9 篇，后处理链见第 8 篇。每一项源码坐标末尾也给出了行号区间。

> [!DANGER] 不要被文件名骗了
> 判断某个功能是否在主线，方法只有一个：**从 `Renderer::Render()` 里搜它是否被调用**；如果它是开关，再看它是否从 `RenderFeatures` 同步到实际 shader/UBO。只看文件名或 `simple_engine_config.h` 的 `#define` 很容易做出错误结论。

## 小结

- 两条路径共享：实体/灯光/材质数据、阴影算法、后处理、编辑器、资源生命周期。
- 两条路径不共享：几何可见性判定、材质纹理查找方式、透明排序与二次射线策略。
- 任何跨路径可见的新功能，都需要明确它属于“共享逻辑”“路径内实现”还是“光栅叠加层”。

下一篇进入两条路径都要消费的数据核心：材质。

