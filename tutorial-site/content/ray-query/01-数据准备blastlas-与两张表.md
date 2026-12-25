---
title: 数据准备：BLAS、TLAS 与两张表
slug: 数据准备blastlas-与两张表
chapter: ray-query
order: 1
summary: Renderer::buildAccelerationStructures() 遍历当前实体，按 MeshComponent* 去重后为每个唯一网格建一个 BLAS：
sources:
  - src/render/renderer_ray_query.cpp:49-2060
---
## BLAS：每个唯一网格一份

`Renderer::buildAccelerationStructures()` 遍历当前实体，按 `MeshComponent*` 去重后为每个唯一网格建一个 BLAS：

```cpp title="renderer_ray_query.cpp：BLAS 输入（节选）"
geometry.geometryType = vk::GeometryTypeKHR::eTriangles;
geometry.flags = ommPNext ? vk::GeometryFlagBitsKHR{} : vk::GeometryFlagBitsKHR::eOpaque;
geometry.geometry.triangles.vertexFormat  = vk::Format::eR32G32B32Sfloat;
geometry.geometry.triangles.vertexData    = vertexAddress;      // bufferDeviceAddress
geometry.geometry.triangles.vertexStride  = sizeof(Vertex);
geometry.geometry.triangles.maxVertex     = vertexCount;
geometry.geometry.triangles.indexData     = indexAddress;
```

- 顶点和索引不是通过 buffer 描述符，而是通过 **buffer device address** 给求交单元；shader 侧也直接用地址解引用顶点/索引来在命中后读取属性。
- 普通不透明网格标记为 `eOpaque`，允许求交单元对最近命中直接提交；代码为 OMM 预留了条件分支（`ommPNext ? ... : eOpaque`），但当前主线没有注册 provider，`ommPNext` 实际为 `nullptr`。
- 可变形网格（蒙皮、morph）额外带 `eAllowUpdate`，以支持每帧 refit；静态网格只带 `ePreferFastTrace`。
- 初始 BLAS 必须从**静置姿态缓冲**构建。若从一个尚未被 compute skinning 写入的输出缓冲建 BVH，后续 refit 会一直与无效几何不匹配；这是“Ray Query 下角色静止”的历史根因。

## TLAS：每个实例一条记录

TLAS 实例从每个可渲染实体生成；对带 `InstanceData` 的网格，每个实例各一条：

```cpp title="renderer_ray_query.cpp：实例字段（节选）"
AS_Instance.transform = vkTransform;                  // 3×4 行主序
AS_Instance.instanceCustomIndex = runningInstanceIndex;
AS_Instance.mask = isEnvironment ? 0x02 : 0x01;
AS_Instance.instanceShaderBindingTableRecordOffset = runningInstanceIndex;
instFlags = VK_GEOMETRY_INSTANCE_TRIANGLE_FACING_CULL_DISABLE_BIT_KHR;
// 材质是 MASK/BLEND/玻璃/透射 → FORCE_NO_OPAQUE；确定不透明 → FORCE_OPAQUE
```

这里有几个和后续消费直接相关的约定：

- `instanceCustomIndex` 是**顺序实例号**，不是材质号、也不是 BLAS 号；shader 通过 `CommittedInstanceID()` 取回它，再查 `geometryInfoBuffer`。注意 Slang 里 `RayQuery::CommittedInstanceID()` 对 inline ray query 返回的是 custom index（见 shader 注释）。
- `mask` 的 `0x01` 是场景几何，`0x02` 是环境/天空。阴影射线用 `0x01` 避免被天空盒遮挡；主射线用 `0xFF` 看到两者。
- 环境识别目前依靠实体名的启发式（包含 `sky`、`dome`、`env` 等）或巨大缩放（>400），对资产命名有一定依赖；这是工程上的 pragmatism，文档与代码都在这里留了痕迹。
- 材质为 MASK/BLEND 时强制走“非不透明候选”，因为 inline ray query 没有 any-hit shader，只能自己检查 alpha。透明物体因此不会投出实心阴影，也不会错误阻挡主射线。

## geometryInfoBuffer：实例级属性

`geometryInfoBuffer` 与实例一一对应：

```slang
struct GeometryInfo {
    uint64_t vertexBufferAddress;
    uint64_t indexBufferAddress;
    uint vertexCount;
    uint   indexCount;
    uint   materialIndex;
    // 每个实例的 normalMatrix0/1/2，用 finalModel 的逆转置
};
```

因为同一 BLAS 可被多个实例引用，所以“顶点地址”可以共享，但“材质”和“法线矩阵”必须逐实例存。shader 命中后：

1. 用 `instIndex` 查 `GeometryInfo`；
2. 用 `materialIndex` 查 `MaterialData`；
3. 用索引地址和姿态顶点地址读出三角形三个顶点；
4. 用重心坐标插值位置、法线、切线、UV；
5. 用实例法线矩阵把法线变到世界空间。

`GeometryInfo` 的顶点地址指向原始网格顶点缓冲；对于蒙皮角色，TLAS 的 BLAS 可能已经被 refit 到蒙皮输出，但 shader 这里读的仍可能是原始顶点缓冲——这是一个需要留意的实现边界：如果 ray query 的命中属性（尤其是姿态后的法线与位置）与 BLAS 数据不一致，需要核对是否应为可变形网格提供当前姿态的顶点地址。当前反射/阴影中更直接的可见结果依赖 TLAS refit，而二次命中的法线样本可能来自静置缓冲。

> [!DANGER] 这里有一个真实的一致性风险
> 命中点的“几何位置”来自加速结构/当前 refit 后的 BVH，而“属性读取”来自 buffer device address 指定的缓冲。两者若是同一网格的静置版本，命中会出现在正确位置但法线/UV 属于静置姿态。读这段代码时请以实际构建路径为准，不要仅因“角色能投出影子”就认为二次射线属性一定正确。


<!-- raw -->
<figure class="diagram">
  <div class="diagram-head"><span class="diagram-kicker">结构图 · RAY QUERY DATA</span><strong class="diagram-title">BLAS/TLAS 与实例属性如何相互指认</strong></div>
  <div class="flow">
    <div class="flow-step hot"><b>唯一网格</b><small>按 MeshComponent 去重 → 一个 BLAS</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>TLAS 实例</b><small>每个实例一份 transform + customIndex</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>geometryInfoBuffer</b><small>实例级材质/标志等属性</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>材质表 / 纹理表</b><small>按材质索引取得参数和 sampler2D</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step green"><b>Ray Query shader</b><small>命中后按 instance→material→texture 读属性</small></div>
  </div>
  <figcaption><b>怎么读：</b>这是一张<b>结构关系图</b>，不是调用顺序。BLAS 可以共享，但实例的 transform/customIndex 必须独立；命中三角形后，shader 先拿到实例索引，再查实例属性、材质表、纹理表。只要其中一张表的索引/顺序变了，材质就可能串到别的网格；改实例布局或材质上传时要同时核对 C++ 与 Slang 的结构。</figcaption>
</figure>
<!-- /raw -->

## 从官方教程走到这一页

主教程 [Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 的 TLAS/BLAS 是这里的基础；[Ray Query Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Rendering.html) 展示在引擎里怎么给实例写 geometry。本页把每次重建时的 BLAS/TLAS 与两张实例属性表对齐起来，先修是加速结构的 instance/geometry 字段。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用图形学背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **每个实体独立 BLAS**：简单（改一个网格只重建它），但共享网格的大量实例会浪费显存与构建时间。
> - **按网格共享 BLAS + 实例 TLAS（本引擎）**：MeshComponent 去重，实例各写 transform/customIndex；需要 instance ID→实体/材质的映射。
> - **GPU-driven/动态几何（compaction、morph 等）**：更复杂，需要同步与多阶段构建；本引擎没有采用完整 GPU-driven BLAS 构建。
>
> **为什么本引擎没有采用、会遇到什么**：本引擎的 BLAS 按唯一网格去重，但动态变形（GPU 蒙皮）需要 refit 或重建，实例表也依赖 CPU 上传时的索引一致。当前没有并行加速结构构建/压缩或全 GPU 驱动；每帧 TLAS refit 只能维护每个实例，不代表能自动修复网格拓扑变化。


> [!FUTURE] 如果继续扩展这个引擎
> 可以把 BLAS/TLAS 重建性能与内存列成表，逐步考虑 build compaction、动态几何并行更新；需要确保 Raster 的实例索引和 Ray Query 两张表一致。尚未实现。

## 读完自检

- 为什么 BLAS 可以共享，而实例的 transform/customIndex 必须独立？
- 蒙皮网格改变了顶点，应该更新 BLAS 还是 TLAS？

## 回到代码：按这个顺序

1. 在 `src/render/renderer_ray_query.cpp` 搜 BLAS/TLAS 的构建与 refit，找出 `geometryInfoBuffer`、实例数组和 `VkAccelerationStructureInstanceKHR` 的填写位置。
2. 在 `renderer_ray_query.cpp` 搜 `RefreshRayQueryMaterials`，确认材质表/纹理表大小、索引和 `customIndex` 的顺序。
3. 增加网格/材质时，先验证“实例条目数 × geometryInfo 长度 × 材质索引范围”三者同步；用一个小场景看 ray query 输出的颜色/法线是否匹配同一实例的 Raster。
