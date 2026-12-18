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
