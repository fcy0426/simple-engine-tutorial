---
title: 碰撞：按 chunk 的 Jolt 静态网格
slug: 碰撞按-chunk-的-jolt-静态网格
chapter: terrain-world
order: 4
summary: WriteTerrainCollision(field, world_size, chunks, path) 把高度场写出为一个二进制高度网格描述（默认 chunks = 8，即 8×8 = 64 块）。
sources:
  - src/world/terrain_collision.cpp:1-127
---
`WriteTerrainCollision(field, world_size, chunks, path)` 把高度场写出为一个二进制高度网格描述（默认 `chunks = 8`，即 8×8 = 64 块）。`src/world/terrain_collision.cpp` 的 `BuildTerrainCollision(physics, path, chunks)`：

- 读取二进制；
- 对每个 chunk 生成三角网格数据，调用 `JoltPhysicsWorld` 添加静态 `MeshShape`；
- 返回成功加入的 chunk 数，或文件缺失/不可读时返回 -1。

分块的意义有两层：

1. 每块碰撞体的大小适中，未来可以做基于区域/视线的加载与剔除；
2. 与渲染的 chunk 划分对齐，未来才能把视觉网格与碰撞块一起流式加载。

> [!IMPORTANT] 视觉网格与碰撞“由同一份高度网格生成”
> 这是地形系统唯一不能妥协的不变量。只要碰撞是另一次任意采样（更低分辨率、不同世界尺寸、不同高度比例），角色就会悬浮或陷入地面，且很难从日志发现。当前代码在同一个导入回调里生成两者，并共享 `world_size`、height；修改地形导入时，请保持这两个输出由同一个 `HeightField` 派生，并对比统计信息。

## 导入时到底发生什么

`Engine::Update` 的 Terrain 回调（由面板触发的 `terrain_import_callback`）中：

- `kind == "heightmap"`：解码 → 用面板值写出 glTF 与碰撞二进制 → 若勾选碰撞且 Jolt 世界已存在，立即 `BuildTerrainCollision` → 写面板统计信息 → 把 glTF 路径交给 `pending_terrain_gltf_`，由帧循环重试提交给 AssetImportService；
- `terrain_rebuild_callback`：根据当前碰撞文件重新构建 Jolt 碰撞（修改 chunk/参数时用）；
- `SE_TERRAIN_IMPORT=<file>`：无头触发同一导入路径；
- `SE_TERRAIN_AUTO`：自动导入/构建的自动化辅助（见上文）。

“重试”是必要的：`AssetImportService` 在当前场景仍加载时会拒绝请求，一次性提交会在那个时机被静默丢弃。现在由 `Engine::Update` 每帧检查 `pending_terrain_gltf_`，直到服务接受为止；同样，碰撞构建也重试直到 Jolt 世界就绪。

## 碰撞与可见性验收

1. 在 Terrain 面板导入 `Assets/terrain/terrain_heightmap_r16.ktx`（或使用已有 `_imported_terrain.gltf` 重新生成）；
2. 确认统计信息（verts / tris / 米 / 高度 / collider chunks）；
3. 生成角色并走到地形上：`SE_GROUND_CHECK=1` 查看 feet 与 ground 数值，应接近一致；
4. 开关碰撞（面板复选框）或改变 chunks，再用 rebuild 回调验证；
5. 查看日志中 `[Terrain]` / `[Perf] BuildTerrainCollision` 行；最后确认角色没有被抬高/陷入。
