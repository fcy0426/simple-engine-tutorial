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

## 从官方教程走到这一页

官方 [Ray Query Reflections and Transparency](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Reflections_and_Transparency.html) 与主教程 [Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 是 TLAS/BLAS 基础；本页的“两条链 + 一个请求”是引擎内的动态几何接入规则。先修是 BLAS refit、instance 表、GPU 蒙皮/更新。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **每帧重建所有 BLAS**：正确性简单，但大场景贵；
> - **refit 已有 BLAS（本引擎的方法之一）**：适合顶点数量/拓扑不变的变形，但需要每帧更新顶点；
> - **只有 Raster 可见，Ray Query 不更新**：最容易出现一边没有；不能当作“完成两条路径”。
>
> **为什么本引擎没有采用、会遇到什么**：动态几何需要两套路径都看到：GPU 数据/蒙皮或 CPU 顶点更新、BLAS refit、TLAS instance 的同步，以及 Ray Query 的材质/实例表。漏了后 Ray Query 可能 stale/黑；TLAS 重建有延迟，加载门控/多帧累积。当前没有全自动测试验证双路径。


> [!FUTURE] 如果继续扩展这个引擎
> 可把动态几何的帧更新抽象成统一接口（提交→两路径可见），并加几何/引用检查；当前需要人工按步。

## 读完自检

- “请求 rebuild TLAS”和“BLAS refit”做什么不同事情，哪个先？
- 为什么只画一个在光栅中可见的新网格会让 Ray Query 继续看到旧位置？

## 回到代码：按这个顺序

1. 确定几何是静态还是每帧动；在 `src/render/renderer_ray_query.cpp` 找 TLAS instances、BLAS 重建/refit、geometryInfoBuffer 与 `customIndex` 的位置。
2. 若每帧变形，按“CPU 写顶点 → BLAS refit/重建 → 更新 instance transform → 材质表 → 射线 shader”顺序接；在 `ray_query.slang` 的命中分支读对应字段。
3. 用固定相机/帧号验证 Raster 与 Ray Query 的同一物体；检查旧实例残留、desc 表越界、同步与加载门控。不要只改 shader 就认为几何进入 TLAS。
