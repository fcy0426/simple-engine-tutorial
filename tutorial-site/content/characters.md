---
title: 角色：蒙皮、动画状态与物理
slug: characters
order: 11
part: 系统
summary: 一个角色不只是“会动的网格”。从 glTF 骨架、姿态图、蒙皮调色板到计算着色器、Jolt CharacterVirtual、布娃娃和第三人称相机，这一篇串起完整的角色帧顺序。
level: 深入
tags: [角色, 蒙皮, 动画, Jolt, 布娃娃]
sources:
  - src/character/character_system.h:76-1159
  - src/character/character_system.cpp:3104-3216, 4085-4160, 4948-6642, 6799-7360, 7500-7525, 7677-8636
  - src/character/character_document.h:1-176
  - src/character/character_view.h:1-390
  - src/scene/animation_component.h:1-366
  - src/scene/animation_component.cpp:90-136
  - src/render/character_render.cpp:464-611, 695-709
  - shaders/character/skinning.comp.slang:1-158
  - src/scene/skeleton.cpp:1-384
  - src/scene/gltf_extras.cpp:187-263, 280-393
---

> [!NOTE] 本篇的实现边界
> 当前主线已接入骨架、姿态图、动画混合、morph、计算蒙皮、Jolt `CharacterVirtual`、布娃娃与相机接管；**程序化 IK / 落脚 / 注视只有扩展回调挂点，没有实现，也没有被主线注册**。

角色管线是 SimpleEngine 里耦合最多的子系统之一：它同时读 glTF、驱动动画、向物理提交由自身顶点构成的碰撞凸包、在 GPU 上做形变、给光栅提供顶点缓冲、给 Ray Query 提供可 refit 的 BLAS，还要让第一/第三人称相机和编辑器面板保持一致。理解它的最好方式不是逐个文件读，而是记住**所有权分层**与**每帧的固定顺序**。

## 谁拥有角色

代码注释把职责拆成三层，且只允许上层调用下层：

```text
CharacterRegistry     记录：id / 模型 / 实体指针 / 存活状态，不接触引擎
        ↑
CharacterSystem       spawn / despawn / focus / 物理 / 相机，在帧边界执行
        ↑
draw_editor_tab()     ImGui：只发 CharacterRequests，绝不直接改世界
```

- `character_document.h` 定义记录（`CharacterDocument`）与注册表（`CharacterRegistry`），它们不依赖 Vulkan、Jolt 或 ImGui；
- `character_system.cpp` 是唯一改动角色背后实体的代码；
- 编辑器面板写 `CharacterRequests`（`spawn_model / despawn_id / focus_id / clear_all`），`CharacterSystem::update()` 开头统一执行。

与第 3 篇讲的帧边界一致：**删除角色、切场景、销毁实体都会使本帧 UI 持有的指针悬空**，因此必须通过请求排到下一帧。历史上这条规则被违反时，出现过“点 Delete 卡死窗口”“切场景崩溃在光追实例表”等问题。

## 从 glTF 到骨架、蒙皮和形变数据

加载一个角色资产时，`LoadGLTFModel()` 与 `build_skeleton_asset()` 会产出：

| 数据 | 内容 | 后续消费者 |
|---|---|---|
| `SceneGraph` / `SkeletonAsset` | glTF 节点树、局部/世界变换、脏标记、逆绑定矩阵 | AnimationComponent |
| 骨骼权重（`JOINTS_0 / WEIGHTS_0`） | 每个顶点的 4 个关节索引与权重 | 计算蒙皮 |
| Morph targets | 每个目标的顶点位移 delta、权重通道 | 计算蒙皮（先 morph 再 skin） |
| Animations | clip 的关键帧（节点 TRS 通道） | AnimationComponent |
| `extras` | 碰撞代理、关节限位、布娃娃参数；旧工具链还可能写出 `footPlacement` / `lookAt` / `ikChains` 字段 | `gltf_extras.cpp` 会解析这些字段；碰撞与约束由 Jolt 布娃娃消费，程序化字段当前没有消费者 |

> [!NOTE] glTF 的无索引图元
> Fox.glb 的 primitive 没有 `indices`（三角形汤）。加载器旧版只在 `primitive.indices >= 0` 时才生成索引缓冲，导致索引为空、整个实体拿不到 GPU 资源，表现为“计算蒙皮没跑”。现在加载器会为无索引图元合成 `0..N-1` 的索引序列。诊断角色问题时，先确认网格真的有 GPU 索引/顶点缓冲。

## 姿态图：一帧内的动画求值

`AnimationComponent` 是角色实体上的组件。它维护一份由节点组成的姿态图，并按以下顺序求值：

1. **采样当前 clip**：对每个节点通道按时间插值 TRS，写入局部变换；
2. **叠加可选 blend clip**：用于 walk ↔ run。两个 clip 使用**相同归一化相位**，所以脚落地相位保持对齐；这不同于 cross-fade（交叉淡化会改变相位关系）；
3. **更新世界变换**：按 glTF 节点顺序做一次线性拓扑遍历，利用脏标记跳过未变化子树；如果未来接入的程序化回调从链中间修改姿态，需要用 `update_world_matrices_subtree()` 重新计算后代；
4. **发布结果**：
   - 节点世界矩阵 → 实体 `TransformComponent`（或场景节点）；
   - morph 权重 → `MeshSkinData`；
   - 关节调色板 → `MeshSkinData`，在**网格局部空间**；
5. 若组件被标记为 `physics-owned`（布娃娃接管），暂停 clip 写入，避免求解器与动画互相打架。

调色板的构造是：

```text
palette[i] = inverse(meshWorld) * jointWorld[i] * inverseBindMatrix[i]
```

为什么是 `inverse(meshWorld)`？因为计算着色器输出的是**网格空间**顶点，渲染时还要再乘实体模型矩阵；若把 mesh 世界变换烘进调色板，它会被应用两次。这是与朴素教程移植最容易产生差异的地方。

> [!WHY] 为什么不让每个系统自己采样动画
> 姿态图、蒙皮、布娃娃和相机（第一人称取头骨位置）都需要同一份最终姿态；未来的程序化 IK 扩展也必须走同一份姿态图。如果各自按时间重算，布娃娃交接和相机头部跟随会出现一帧延迟或来源不一致。现在由 AnimationComponent 发布一次，其余人只读；第一人称相机需要本帧的头部位置（来自骨骼或几何锚点），必须排在动画之后而不是读上一帧。

## 动画状态由谁决定

引擎本身不再写死“蹲、趴、走”等玩法词。`CharacterSystem::update()` 把状态交给项目数据：

1. **项目状态表优先**：`Assets/game/states.json`（以及 `states` 目录）描述状态条件与 clip；脚本运行时返回 `ActiveState()` 与 `StateClip()`，引擎把 clip 名映射到资产的动画列表并按需 `Play`；
2. **内置兜底**：没有状态表时，只处理移动的角色：`idle / walk / run` 和取角色名（role）的映射表；
3. **兜底降级链**：资产只有两个 clip 时，角色解析会退化，例如趴→蹲→站；找不到时回退到索引；
4. **播放速率跟速度**：以参考步行/跑步速度为基准，`rate = actualSpeed / referenceSpeed`，钳制到 0.2–3.0。这样滑步减少，动作随移动滑块缩放；
5. **walk ↔ run 混合**：速度处于参考步行速度与跑步速度之间时，把两者的归一化相位姿态按互补权重混合。过渡中不需要重新 `Play` 主剪辑，因此不会在切换点“弹一下”。

`CharacterDocument` 还保存脚底高度、占地尺寸、高度等运动参数，使不同尺寸资产共用同一套控制器和相机 rig。

## GPU：计算蒙皮与共享顶点缓冲

### 资源注册

`CharacterRenderer` 为每个可变形网格维护一组 GPU 资源：

- 原始（静置）顶点缓冲；
- 蒙皮/形变输出顶点缓冲；
- 关节矩阵（调色板）、关节索引、关节权重缓冲；
- morph delta 缓冲；
- 描述符集（每帧一个，避免写入在飞帧）与 push constant。

顶点结构是 48 字节：位置 12 + 法线 12 + UV 8 + 切线 16。Slang 的 `float3` 有 16 字节对齐，所以 shader 里把顶点成员声明为裸 `float[3]`/`float[4]` 数组，按标量对齐精确复现主机侧布局。这类 ABI 细节一旦错误，表现是顶点像被“打散”，而不是编译失败。

### 每帧的派发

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

### 计算着色器做什么

`skinning.comp.slang` 是“先形变、后蒙皮”：

1. **Morph 累积**：`p = base + Σ weight_i * delta_i`。目标是扁平缓冲里连续的 `target * vertexCount + vertexId`；push constant 固定 `float4 morph_weights[6]`，即当前上限 **24 个形态目标**。
2. **线性混合蒙皮**：每个顶点 4 个关节，`skin = Σ w_i * jointMatrices[idx_i]`；位置走 4×4，法线与切线只走 3×3 旋转-缩放部分（平移不能转方向）。
3. **手性保留**：切线的 `w` 位照抄输入。
4. **纯形变网格**：没有关节数据时 `apply_skinning = 0`，跳过蒙皮分支，防止零调色板把顶点压到原点。

### shader：morph 与线性混合蒙皮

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

## 物理：CharacterVirtual 与布娃娃

### CharacterVirtual 与凸包碰撞体

当前角色控制器基于 Jolt 的 `CharacterVirtual`：

- 碰撞形状**不是胶囊**，而是由角色自身网格顶点生成的 `JPH::ConvexHullShape`（在角色局部空间、脚底对齐 y=0；凸包创建失败时回退为包围盒）。纯胶囊无法包住四足角色伸出的四肢与尾巴，会出现“求解器说没碰到、画面里已经重叠”；凸包贴着渲染轮廓走，代价是顶点数太多时构建更贵、形状也更复杂。
- `CharacterVirtual` 是**运动学**控制器：Jolt 负责地面检测、斜坡、台阶、滑动，引擎每帧提交期望的水平速度与跳跃；它不会自己积分重力，所以代码显式处理 `grounded` 与垂直速度（当前使用 Jolt 求解器给出的接地状态，并把角色重力缩放暴露为运动模式参数）。
- 跳跃请求在地面时给约 3.9 m/s 的初速度；
- `CharacterVirtual` 不与另一个 `CharacterVirtual` 碰撞，所以多个角色重叠时需要引擎单独做分离逻辑，不能指望物理求解器；
- 角色推箱子/道具时，需要显式施加接触冲量；仅靠位置移动会让角色穿过箱子，或者只让它极轻微反应。
- 凸包的最低点/脚底关系需要按资产处理：代码会把顶点集对齐到最低点 y=0，使“控制器位置”对所有模型都表示脚底，而不是某个资产的网格原点。

### 布娃娃

布娃娃数据来自 glTF `extras`：

- 每个声明了 `collider` 的骨骼建一个刚体（胶囊/盒/球）；
- 每个声明了 `constraint` 的关节建约束（swing-twist、hinge 等），并带角度限位；
- 所有布娃娃刚体共享一个 `JPH::GroupFilterTable`，`selfCollision: false` 时关闭内部碰撞对，防止手臂折进胸腔；
- 没有 extras 的资产不使用布娃娃，不会从渲染网格自动推导碰撞体——这是有意的：自动生成代理既慢又不可控。

进入布娃娃后，动画组件被标记为 physics-owned，求解器写局部变换。恢复时不是瞬移：

1. `ragdoll_blend` 在 `blendToPhysics` 秒内从 0 到 1，逐骨骼在“动画姿态”和“模拟姿态”之间插值；
2. 起身时查找 GetUp 剪辑并播放，起身混合放在 `CharacterSystem::late_update()`（动画写入姿态之后）而不是 `update`，否则交叉淡化会被同帧的 clip 覆盖，表现为从布娃娃“啪”地弹回第一帧；
3. 若资产没有命名规范的起身剪辑，会走查找/降级并告警，而不是硬编码名字。

> [!WARNING] 帧顺序错了会怎样
> 文档里记录了两个经典症状：一帧延迟的姿态会让足部/物理校正对着上一帧的地面；调色板晚于骨架会让蒙皮“慢半拍”。正确的顺序是：`CharacterSystem::update`（物理、速度、碰撞体）→ `Entity::Update` / `AnimationComponent::Update`（采样、混合、可选的程序化回调、发布；程序化回调当前未接入）→ `late_update`（起身淡入等需要覆盖动画的混合）→ 相机跟随。任何把其中一步提前或挪后的修改都要重新审视这个顺序。

### 相机：角色拥有视角时的接管

当 Player control 开启，CharacterSystem 的 view rig 接管相机：

- 鼠标移动直接控制视角（不需要按住左键），指针被捕获（隐藏）；
- 按 Tab 时释放指针，面板重新可见，但角色不接受观察/WASD/跳跃输入；
- 按 Tab 时，轨道相机也能继续使用；相机摆放仍由 view rig 维持，避免视角跳回；
- 第三人称视角围绕角色，滚轮缩放，第一/第三人称切换由 rig 处理；
- 引擎里的自由相机、轨道相机与角色相机之间有明确的“归属”交接：角色接管时会暂停轨道相机，并做约 0.25 秒的朝向过渡，避免瞬间鞭抽。

具体输入路由与指针捕获见第 12 篇；这里只强调：相机不是角色系统的私产，而是引擎与角色系统之间的一个显式所有权状态。

## 设计文档与当前代码的差异

`docs/character_pipeline.md` 参考官方 Advanced glTF 系列，写了 CCD / FABRIK / 足部贴合 / look-at / 物理倾斜等程序化层，并引用了若干文件名（如独立的 `procedural_ik.cpp`）。在当前仓库的 `src/character/` 下：

- 这些独立文件并不存在，程序化层对象只有 `AnimationComponent` 里的一个前向声明和一个从未被调用的 `SetProceduralCallback`；
- 实际活跃的是动画状态/混合、计算蒙皮、morph、Jolt 控制器、布娃娃、相机、编辑器与存档；
- 因此不要按照旧文档去 `#include` 一个不存在的头文件，也不要把“足部 IK 已实现”写进你的功能说明。若你要实现程序化层，`AnimationComponent` 已提供姿态图与回调挂点，这是明确的扩展点。

> [!DANGER] 这是本仓库最重要的“读文档”教训之一
> `docs/character_pipeline.md` 写得很完整，也有真实踩坑记录，但它描述的是一个跨多个模块的实现方案，其中一些文件后来被合并/移除了。判断功能是否存在，顺序永远是：**编译产物里有没有 → 主循环里有没有调用 → 数据有没有到 GPU → 画面是否可验证**。不要只凭文档章节标题下结论。

## 最小验证流程

1. 启动 `--scene=sponza`，在 Character 面板加载 `Assets/characters/Fox.glb` 并 spawn；
2. 观察角色是否出现、是否有动画；看日志中的 `[Character]` 与 `[Skin]` 行；
3. 开启 Player control，WASD、鼠标、空格、滚轮，分别验证凸包碰撞、视角、跳跃、缩放；
4. 切到 Ray Query，确认角色仍然可见且在动（共享蒙皮缓冲 + BLAS refit）；
5. 若资产带布娃娃 extras，触发布娃娃：看混合是否平滑，起身是否播放剪辑而不瞬移；
6. 切场景 2–3 次，确认实体不累加、旧角色记录被清掉（`on_scene_unload`）。

> [!SOURCE] 调试环境变量
> `SE_CHARACTER_DIAG=1` 周期性打印角色/相机位置与距离；`SE_GROUND_CHECK=1` 打印脚底/网格/地面高度；`SE_BLEND_TRACE` 跟踪 clip 混合；`SE_NO_SKINNED_REFIT` 关闭每帧蒙皮 BLAS refit（用于区分崩溃是否来自该路径）；`SE_FIRST_PERSON` 启动即第一人称；`SE_SPAWN_MODELS` 自动生成指定模型。这些开关能把“脚本化验证”变成可重复的测试。

角色篇之后，我们进入玩家与编辑器每天都要打交道的部分：UI 与输入。

