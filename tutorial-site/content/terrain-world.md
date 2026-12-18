---
title: 地形、开放世界与可选模块
slug: terrain-world
order: 15
part: 系统
summary: 地形不自动加载，而是由面板把高度图在运行时变为 glTF 与 Jolt 碰撞块；视觉与碰撞来自同一份高度网格。顺带梳理开放世界计划里哪些已完成、哪些仍是实验或设计。
level: 基础
tags: [地形, 开放世界, 3DGS, OpenXR]
sources:
  - src/world/terrain_import.h:1-65
  - src/world/terrain_import.cpp:105-196, 252-452
  - src/world/terrain_collision.h:1-39
  - src/world/terrain_collision.cpp:1-127
  - src/core/engine.cpp:3788-4585
  - src/render/renderer.h:1030-1060, 3600-3628
  - src/renderer/passes/gs_splat.h:1-173
  - docs/backlog.md:1-89
  - docs/open_world_plan.md:1-176
---

## 地形当前是什么状态

一句话：**地形的“导入 → 可见 → 可站立”链路已经实现，开放世界的分块流式、LOD 与分层材质混合还没有。**

当前实现入口非常明确：

1. 用户通过 Terrain 面板选择高度图文件；
2. 运行时把它解码成 `HeightField`（归一化到 [0,1] 的高度样本）；
3. 生成一个 glTF 地形网格（顶点位置、法线、UV、顶点色）；
4. 写入碰撞二进制，由 Jolt 世界按 chunk 构建静态三角网格；
5. 生成的 glTF 交给 `AssetImportService` 走普通模型导入，渲染器**没有地形特例**。

设计上，地形**不会在启动时自动加载**。注释反复强调：“没有导入就没有地形”，包括碰撞也不会为没在屏幕上的地形白花约 5.8 秒启动时间。自动化测试可用 `SE_TERRAIN_AUTO=1` 打开“自动导入烘焙资产”的辅助路径（这时会在 `Engine::Update` 中重试构建碰撞，直到 Jolt 世界就绪或约 10 秒超时）。

<!-- raw -->
<div class="flow">
  <div class="flow-step"><b>高度图</b><small>.ktx R16/R8<br>.r16 / .raw</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>HeightField</b><small>归一化 [0,1]<br>row-major</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step hot"><b>WriteTerrainGLTF</b><small>grid 网格 · 顶点色<br>嵌入 base64 缓冲</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step cyan"><b>正常模型导入</b><small>Scene / TLAS / PBR<br>无地形特例</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step green"><b>Jolt 碰撞 chunk</b><small>WriteTerrainCollision<br>BuildTerrainCollision</small></div>
</div>
<!-- /raw -->

## 高度图解码

`LoadHeightField()` 支持：

- **KTX**：R16 或 R8 的无符号高度格式（例如烘焙好的 `Assets/terrain/terrain_heightmap_r16.ktx`）；
- **裸格式**：`.r16 / .raw` 的 16 位高度数据，需要宽度/高度；传入 0 时按文件大小假定为正方形。

解码结果统一为：

```cpp title="src/world/terrain_import.h"
struct HeightField {
    int                width = 0;
    int                height = 0;
    std::vector<float> samples;   // [0,1]，row-major
    bool valid() const { ... }
};
```

如果文件既不是 KTX 也不是可解析的裸高度数据，函数返回 `false` 并填写可读的 `error`；Terrain 面板/日志会把它显示出来。对于“JSON 描述”这类其它 kind，引擎当前只记录文件，没有生成器（注释里明确说不会因为未知格式崩溃）。

## 生成地形网格

`WriteTerrainGLTF(field, grid, world_size, height, out_path)` 把高度场重采样到 `grid × grid` 个顶点（面板默认 257×257，可调），生成 800 m 见方、最高 120 m 的地形（数值来自面板而非写死）；每个顶点写入位置、法线、UV 与顶点色，三角形数约为 `2 * (grid-1)²`。输出 `_imported_terrain.gltf` 使用嵌入 base64 缓冲，因此不需要额外管理一个 .bin 文件。

> [!NOTE] 为什么输出 glTF 而不是直连渲染器
> 把程序化生成的地形伪装成普通模型，可以复用它已经成熟的加载、材质、GPU 资源、实例化、加速结构与编辑器选择链路。渲染器不需要知道“这是地形”，Ray Query 的 BLAS/TLAS 构建也不需要特例。代价是顶点色材质混合只是粗粒度近似；分块 LOD/流式需要真正的地形渲染系统，这是下一步，而不是靠“glTF 里再塞点东西”能解决的。

地形网格来自高度场重采样，面板的 grid、world_size、height 会影响视觉和碰撞的尺度；碰撞二进制也按相同的 world_size 生成，所以两者一致。

## 碰撞：按 chunk 的 Jolt 静态网格

`WriteTerrainCollision(field, world_size, chunks, path)` 把高度场写出为一个二进制高度网格描述（默认 `chunks = 8`，即 8×8 = 64 块）。`src/world/terrain_collision.cpp` 的 `BuildTerrainCollision(physics, path, chunks)`：

- 读取二进制；
- 对每个 chunk 生成三角网格数据，调用 `JoltPhysicsWorld` 添加静态 `MeshShape`；
- 返回成功加入的 chunk 数，或文件缺失/不可读时返回 -1。

分块的意义有两层：

1. 每块碰撞体的大小适中，未来可以做基于区域/视线的加载与剔除；
2. 与渲染的 chunk 划分对齐，未来才能把视觉网格与碰撞块一起流式加载。

> [!IMPORTANT] 视觉网格与碰撞“由同一份高度网格生成”
> 这是地形系统唯一不能妥协的不变量。只要碰撞是另一次任意采样（更低分辨率、不同世界尺寸、不同高度比例），角色就会悬浮或陷入地面，且很难从日志发现。当前代码在同一个导入回调里生成两者，并共享 `world_size`、height；修改地形导入时，请保持这两个输出由同一个 `HeightField` 派生，并对比统计信息。

### 导入时到底发生什么

`Engine::Update` 的 Terrain 回调（由面板触发的 `terrain_import_callback`）中：

- `kind == "heightmap"`：解码 → 用面板值写出 glTF 与碰撞二进制 → 若勾选碰撞且 Jolt 世界已存在，立即 `BuildTerrainCollision` → 写面板统计信息 → 把 glTF 路径交给 `pending_terrain_gltf_`，由帧循环重试提交给 AssetImportService；
- `terrain_rebuild_callback`：根据当前碰撞文件重新构建 Jolt 碰撞（修改 chunk/参数时用）；
- `SE_TERRAIN_IMPORT=<file>`：无头触发同一导入路径；
- `SE_TERRAIN_AUTO`：自动导入/构建的自动化辅助（见上文）。

“重试”是必要的：`AssetImportService` 在当前场景仍加载时会拒绝请求，一次性提交会在那个时机被静默丢弃。现在由 `Engine::Update` 每帧检查 `pending_terrain_gltf_`，直到服务接受为止；同样，碰撞构建也重试直到 Jolt 世界就绪。

### 碰撞与可见性验收

1. 在 Terrain 面板导入 `Assets/terrain/terrain_heightmap_r16.ktx`（或使用已有 `_imported_terrain.gltf` 重新生成）；
2. 确认统计信息（verts / tris / 米 / 高度 / collider chunks）；
3. 生成角色并走到地形上：`SE_GROUND_CHECK=1` 查看 feet 与 ground 数值，应接近一致；
4. 开关碰撞（面板复选框）或改变 chunks，再用 rebuild 回调验证；
5. 查看日志中 `[Terrain]` / `[Perf] BuildTerrainCollision` 行；最后确认角色没有被抬高/陷入。

## 还没做的开放世界部分

`docs/backlog.md`（2026-12-01 的状态）把当前阶段标为 P2 地形，已完成/进行中的是：

- [x] P2.1 高度图 → 网格（单块，固定可调分辨率）——66k+ 顶点地形已可导入；
- [~] P2.2 高度场碰撞（Jolt，分块三角网）——代码已接入导入路径，但旧 backlog 中的“日志尚未出现”验证项需要用当前构建重新确认；
- [ ] P2.3 分块 LOD；
- [~] P2.4 分层材质混合（草/岩/沙 splat）——目前只用**顶点色版**，未改着色器；
- [ ] P2.5 地形参数外置（尺寸/高度/材质权重）——部分参数已在面板，但完整外置未完成。

后续阶段（全部仍是计划或早期实验）：

| 阶段 | 内容 | 状态 |
|---|---|---|
| P3 | 分块流式加载（先假分块） | 未做 |
| P4 | 导航（先 grid A*，后 NavMesh） | 未做 |
| P5 | 物理标定 + 动画 ↔ 布娃娃状态机 | 部分（布娃娃已可用，标定待做） |
| P6 | 载具 | 未做 |
| P7 | 手感配置层 | 部分（Game Studio 参数） |
| P8 | HUD / 小地图 / 菜单 | 未做 |
| P9 | Demo 内容（主线/支线） | 未做 |
| P10 | LOD / HZB / HLOD / 60 FPS | 未做 |

引擎中还存在一个**地形曲面细分管线**（`Renderer::CreateTerrainTessellationPipeline()`，T1/T2 路线）：仅在设备支持 `tessellationShader` 时创建 PATCH_LIST + TCS/TES 的五阶段管线，但当前它**没有接入实际地形绘制**（renderer.h 注释明确写了这一点）。地形碰撞永远走 CPU/Jolt 高度场，不会依赖细分后的 GPU 顶点。这是一个“能力已就绪、接线未完成”的扩展点。

## 其它可选与实验模块

> [!OPTIONAL] 默认主线之外
> 这一节列出的模块都**不属于默认主线**：3DGS 有实现但没有调用入口，地形细分管线没有接入绘制，OpenXR 默认编译关闭，RenderGraph / 旧 `sw_*` Pass 也不驱动主帧。请按扩展项目对待。

除了地形，仓库里还有几类必须区分“在主线”与“可选用/实验”的技术：

### 3D Gaussian Splatting（3DGS）

- 代码：`src/renderer/passes/gs_splat.*` + `src/renderer/passes/ply_loader.*` + `shaders/mesh/gs_splat.mesh.slang`；
- 由 `ENABLE_GS_SPLAT` 宏控制，默认 1（它作用于编译，不是运行时入口）；
- **当前主流程没有调用 `LoadGaussianSplat()`**：主循环、命令行和 ImGui 都没有入口。要使用它，需要自己加一个加载按钮/命令行参数/脚本调用；
- 依赖 `VK_EXT_mesh_shader`，不支持的设备上 `LoadGaussianSplat` 会拒绝并打印原因；
- 从 PLY 文件加载高斯点（仓库里有 `Assets/gs/sphere.ply` 示例），采用 0 阶球谐、mesh shader 做 EWA 投影与排序/绘制；
- 它**不是**把高斯点变成三角形进 TLAS；与 Ray Query 的交互需要单独验证，不是“光追会自动支持”。
- GPU-driven culling 的视锥平面提取函数被 3DGS 路径复用，但通用 GPU-driven/MDI 渲染主循环并未因此启用。

### OpenXR

- 目录 `src/xr/` 提供 `xr_context / xr_frame_loop / xr_multiview / xr_spatial_anchor / xr_swapchain` 等源；
- 默认宏 `ENABLE_OPENXR = 0`；它不是当前桌面主线的一部分，需要单独开启 XR 模式并配置运行时；
- 如果要使用，请按 `xr_*` 的入口与 CMake 开关核对版本兼容性，不要指望普通桌面渲染路径里的渲染特性在 XR 中自动等价。

### 其它历史/实验模块

- `src/compute/cloth_simulation.*`、`src/compute/particle_system.*` 是早期 compute 演示模块；
- `src/renderer/render_graph/*` 与 `sw_*` 独立 Pass 保留但未驱动主帧（见第 4 篇）；
- `src/physics/physics_system.cpp` 的 GPU-only 物理与 `src/physics/jolt_world.cpp` 的 Jolt 世界并存（见第 14 篇；GPU 物理是强制的，不是可选项）；
- `simple_engine_config.h` 里仍保留着一批旧阶段的可选宏默认值，它们不代表功能已在主线启用。

> [!DANGER] “有源文件”不等于“在主线的可见功能”
> 对开放世界这类长期演进项目，最危险的是把计划文档当成功能列表。判断顺序仍然是：主循环是否调用 → 数据是否到达 GPU → 两条渲染路径是否验证 → 是否能在编辑器里被用户触发。本教程每一章都尽量标出这条边界，希望你在扩展时也保持同样的诚实。

## 下一步

下一篇转向工程实践：当画面不对、帧率下降或 GPU 崩溃时，如何用验证层、RenderDoc、Aftermath、GPU 计时与截图自动化快速定位问题。

