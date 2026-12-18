---
title: 菜谱 6：新增一个 Ray Query 可见的动态几何/效果
slug: 菜谱-6新增一个-ray-query-可见的动态几何效果
chapter: extension-guide
order: 7
summary: 动态几何进入 Ray Query 需要“两条链 + 一个请求”：
---
动态几何进入 Ray Query 需要“两条链 + 一个请求”：

1. **CPU/GPU 数据链**：本帧把新顶点/实例数据写入 GPU（或 compute 输出）；
2. **加速结构链**：调用 `RequestAccelerationStructureBuild` 或 `refitTopLevelAS` / `refitSkinnedBLAS`；等待 TLAS 有效；选择 build 还是 update 取决于结构是否可以 refit；
3. **共享入口**：把与本功能相关的 compute dispatch 放在两条路径分岔之前，并带上加载门控（见第 4 章）；
4. **材质**：若新几何使用现有材质，通过 `materialIndexToName` 解析并更新材质表；若新增材质属性，走菜谱 3；
5. **纯光栅叠加**：若效果本身无法进 TLAS（billboard、UI、粒子），在 Ray Query 输出作为颜色附件时或无深度合成里叠加，且不要绑定不兼容的深度图；
6. **验收**：Raster 与 Ray Query 均可见；移动/缩放/重建后实例序号与材质映射正确；阴影与反射不出现幽灵。
