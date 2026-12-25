---
title: GPU：计算蒙皮与共享顶点缓冲
slug: gpu计算蒙皮与共享顶点缓冲
chapter: characters
order: 5
summary: CharacterRenderer 为每个可变形网格维护一组 GPU 资源：
sources:
  - shaders/character/skinning.comp.slang:1-158
---
## 资源注册

`CharacterRenderer` 为每个可变形网格维护一组 GPU 资源：

- 原始（静置）顶点缓冲；
- 蒙皮/形变输出顶点缓冲；
- 关节矩阵（调色板）、关节索引、关节权重缓冲；
- morph delta 缓冲；
- 描述符集（每帧一个，避免写入在飞帧）与 push constant。

顶点结构是 48 字节：位置 12 + 法线 12 + UV 8 + 切线 16。Slang 的 `float3` 有 16 字节对齐，所以 shader 里把顶点成员声明为裸 `float[3]`/`float[4]` 数组，按标量对齐精确复现主机侧布局。这类 ABI 细节一旦错误，表现是顶点像被“打散”，而不是编译失败。

## 每帧的派发

`record_skinning(cmd, frame)` 在**所有绘制之前**运行：

- 只有当 `palette_revision` 变化时才上传调色板（按骨架实际容量）；闲置角色因此没有总线流量；
- 每个可变形网格 dispatch 一次，`numthreads(64,1,1)`，组数 `(vertexCount + 63) / 64`；
- 合成一条全局 `MemoryBarrier2`：`COMPUTE_SHADER / SHADER_WRITE → VERTEX_INPUT | VERTEX_SHADER | DRAW_INDIRECT`；
- 如果没有调色板（第一帧动画尚未运行），绘制回退到静置顶点缓冲，**不能**画输出缓冲——那会画出未初始化顶点导致“网格炸开”。

```cpp title="record_skinning 的核心"
cmd.bindDescriptorSets(vk::PipelineBindPoint::eCompute, *pipeline_layout_, 0, {set}, {});
cmd.pushConstants<SkinPushConstants>(*pipeline_layout_, vk::ShaderStageFlagBits::eCompute, 0, push);
cmd.dispatch(groups, 1, 1);
// ... 所有 mesh 派发后，一条屏障
```

## 计算着色器做什么

`skinning.comp.slang` 是“先形变、后蒙皮”：

1. **Morph 累积**：`p = base + Σ weight_i * delta_i`。目标是扁平缓冲里连续的 `target * vertexCount + vertexId`；push constant 固定 `float4 morph_weights[6]`，即当前上限 **24 个形态目标**。
2. **线性混合蒙皮**：每个顶点 4 个关节，`skin = Σ w_i * jointMatrices[idx_i]`；位置走 4×4，法线与切线只走 3×3 旋转-缩放部分（平移不能转方向）。
3. **手性保留**：切线的 `w` 位照抄输入。
4. **纯形变网格**：没有关节数据时 `apply_skinning = 0`，跳过蒙皮分支，防止零调色板把顶点压到原点。

## shader：morph 与线性混合蒙皮

下面是 `skinning.comp.slang` 的 `main` 函数节选（第 75–138 行）。它逐顶点执行两次计算：先从 morph target 累积位置，再做 4 关节线性混合蒙皮；纯 morph 网格会跳过蒙皮分支。

```slang title="shaders/character/skinning.comp.slang（第 75–138 行）"
[shader("compute")]
[numthreads(64, 1, 1)]
void main(uint3 dispatch_thread_id : SV_DispatchThreadID)
{
    const uint vertex_id = dispatch_thread_id.x;
    if (vertex_id >= pc.vertex_count)
    {
        return;
    }

    InputVertex base = input_vertices[vertex_id];
    float3 base_position = float3(base.p[0], base.p[1], base.p[2]);
    float3 base_normal   = float3(base.n[0], base.n[1], base.n[2]);
    float4 base_tangent  = float4(base.t[0], base.t[1], base.t[2], base.t[3]);

    // ── Pass 1: weighted morph accumulation ───────────────────────────────
    // Weights are applied additively on top of the rest position, exactly as the
    // glTF spec defines: p = base + sum_i (weight_i * delta_i).
    // 形变累积：权重叠加在静置位置之上，与 glTF 规范一致。
    float3 morphed_position = base_position;
    for (uint target = 0; target < pc.morph_active_count; ++target)
    {
        const float weight = pc.morph_weights[target >> 2u][target & 3u];
        if (abs(weight) < 1e-5f)
        {
            continue;
        }
        const uint slot = target * pc.morph_target_count + vertex_id;
        MorphDelta delta = morph_deltas[slot];
        morphed_position += weight * float3(delta.d[0], delta.d[1], delta.d[2]);
    }

    // ── Pass 2: linear blend skinning ─────────────────────────────────────
    // Only applied when the mesh actually carries joint data. Morph-only meshes
    // (AnimatedMorphCube and friends) have no joints; multiplying them by the
    // zeroed joint buffers would collapse them onto the origin.
    // 仅在网格确实带关节数据时应用。纯形变网格（如 AnimatedMorphCube）没有关节，
    // 用全零关节缓冲相乘会把它们压到原点。
    float3 final_position = morphed_position;
    float3 final_normal   = base_normal;
    float3 final_tangent  = base_tangent.xyz;

    if (pc.apply_skinning != 0u)
    {
        const uint4  indices = joint_indices[vertex_id];
        const float4 weights = joint_weights[vertex_id];

        const float4x4 skin_matrix =
            weights.x * joint_matrices[indices.x] +
            weights.y * joint_matrices[indices.y] +
            weights.z * joint_matrices[indices.z] +
            weights.w * joint_matrices[indices.w];

        final_position = mul(skin_matrix, float4(morphed_position, 1.0)).xyz;

        // Directions use the rotation-scale part only; translation must not
        // rotate a normal. Character rigs rarely carry non-uniform joint scale,
        // so the 3x3 block stands in for the full normal matrix.
        // 方向量只取旋转-缩放部分：平移不能让法线转动。角色骨架极少有非均匀关节缩放，
        // 因此直接用 3x3 块代替完整法线矩阵。
        const float3x3 skin_rotation = float3x3(skin_matrix[0].xyz, skin_matrix[1].xyz, skin_matrix[2].xyz);
        final_normal  = normalize(mul(skin_rotation, base_normal));
        final_tangent = normalize(mul(skin_rotation, base_tangent.xyz));
    }
```
这个“共享输出顶点缓冲”是两条渲染路径一致的支点：

- 光栅：顶点输入绑定 `draw_vertex_buffer(mesh, fallback)`；
- Ray Query：每帧用 `refitSkinnedBLAS()` 从同一个输出缓冲 refit BLAS；
- 调试叠加层：直接以 `SV_VertexID` 读同一缓冲画骨点/热力图，不需要第二份数据。


<!-- raw -->
<figure class="diagram">
  <div class="diagram-head"><span class="diagram-kicker">流程图 · SKINNING</span><strong class="diagram-title">从骨架姿态到 Raster 与 Ray Query 共用的一份顶点</strong></div>
  <div class="flow">
    <div class="flow-step hot"><b>glTF 骨架/权重</b><small>骨骼、逆绑定矩阵、蒙皮权重、morph</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>姿态图求值</b><small>AnimationComponent 把 clip 采样、混合成局部/全局姿态</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>蒙皮矩阵</b><small>由骨骼全局矩阵与 inverse bind 组合</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step cyan"><b>compute 蒙皮</b><small>顶点位置/法线等写回共享顶点缓冲</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step"><b>Raster 绘制</b><small>同一顶点缓冲直接进入图形管线</small></div><span class="flow-arrow" aria-hidden="true">→</span>
    <div class="flow-step green"><b>BLAS refit</b><small>同一变形结果更新 Ray Query 的几何</small></div>
  </div>
  <figcaption><b>怎么读：</b>右半部分分为两条消费路：光栅绘制和 BLAS refit 都读同一份蒙皮结果，所以“Ray Query 还能看到旧姿态”通常是 refit/更新链问题，不是蒙皮 shader 又算错一次。图中的姿态求值在 CPU，蒙皮在 GPU，两者之间要经过上传与 dispatch 同步；第 03、06 节分别展开。</figcaption>
</figure>
<!-- /raw -->

## 从官方教程走到这一页

官方 [Compute skinning](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Skeletal_Compute_Skinning/03_compute_skinning.html) 与 [Shared vertex buffer](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Skeletal_Compute_Skinning/04_shared_vertex_buffer.html) 直接对应本页：dispatch 混合骨骼，再让图形与加速结构使用同一顶点结果。先修是 storage buffer、shader binding、compute 同步。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **CPU/顶点 shader 里线性蒙皮**：不额外占 compute；每帧大量顶点/多实例时昂贵，Ray Query 侧还要单独读。
> - **GPU compute 写共享顶点缓冲（本引擎）**：一次蒙皮后 Raster 与 BLAS refit 共用；要处理 barrier、顶点格式与变形 BVH。
> - **仅加速结构前在 CPU 重新计算，或每路径单独蒙皮**：可行但会重复或不同步；这不是当前主线。
>
> **为什么本引擎没有采用、会遇到什么**：共享缓冲减少重复但增加同步与阶段依赖：蒙皮 dispatch 必须在绘制/TLAS refit 前；morph、权重与 GPU buffer 内容必须一致。当前没有异步/并行蒙皮；变形后 BLAS 更新方式受 BVH 类型影响。把同一缓冲同时读写的 hazard 需要重点检查。


> [!FUTURE] 如果继续扩展这个引擎
> 可将蒙皮 dispatch 与其他 work 并行（需要不同队列/信号），或做 meshlet/skinning cache；异步/多队列与显式依赖不在当前简单帧里实现。

## 读完自检

- 为什么 Ray Query 使用 GPU 蒙皮后，必须更新加速结构引用？
- 蒙皮 compute 的 dispatch 与光栅 draw 之间需要哪种同步？

## 回到代码：按这个顺序

1. 在 `src/render/character_render.cpp` 搜 skinning compute 的 pipeline/dispatch，确认输入骨矩阵、输出/共享顶点缓冲与同步。
2. 在 `src/render/renderer_ray_query.cpp` 搜 BLAS refit/重建的调用，确认它使用的顶点源与 Raster 相同。
3. 出现“Ray Query 角色姿势慢一帧”时，先查 refit 时机和帧槽等待；改蒙皮后检查 Raster 与 RQ 的同帧截图，以及 `RenderFeatures` 的 skinning 开关。
