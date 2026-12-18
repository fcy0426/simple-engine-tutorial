---
title: 拾取：Ctrl + 左键，优先问 GPU
slug: 拾取ctrl-左键优先问-gpu
chapter: ui-input
order: 4
summary: 当前的选择规则（handleMouseInput）：
sources:
  - shaders/raytracing/pick_ray.slang:1-52
---
## 选择事件

当前的选择规则（`handleMouseInput`）：

- **Ctrl + 左键** 是选择手势；普通左键拖拽归相机；
- 若鼠标位于 Gizmo 手柄上（`gizmoHoveredThisFrame` 或 `ImGuizmo::IsUsing()`），不触发选择；
- 对已经选中的物体再次 Ctrl 点击，会把它从选择集合移除；否则选中它（当前 Gizmo 只驱动**一个**主实体）；
- 在空白处 Ctrl 拖拽启动橡皮筋框选（`SelectEntitiesInRect`），松开左键结束；
- 选中后，渲染器高亮描边，并在 Inspector 显示属性和 Gizmo。

## GPU 射线拾取

首选路径分两步：

1. 用相机 `projection * view` 的逆矩阵，把鼠标的屏幕坐标反投影成近、远点，得到世界空间射线；
2. 调用 `Renderer::PickRayGPU(origin, dir, customIndex)`：一个 1×1×1 的 compute dispatch，对 **TLAS** 做 inline ray query，结果写入 host-visible buffer，返回 `instanceCustomIndex`。

GPU 拾取的价值在于：它返回的是 **TLAS 实例序号**，因此可以区分“同一个实体的不同实例”。Sponza/Bistro 会把许多同材质的副本打包成一个实体，如果只做实体级检测，选中一块布就会把整组都选上，Gizmo 一拖整组一起动。

`PickRayGPU()` 的实现细节也值得知道：

- 它使用一个 1 线程的 `pick_ray.slang` compute shader 与专用 descriptor set，需要 TLAS 有效；
- 为了等结果，它创建临时 command pool / command buffer，提交后 `waitIdle` 并检查 host 映射缓冲。这是**点击时的一次性停顿**，不应在每帧按鼠标位置调用；
- 日志写到 `out/dev/pick.log`，因为在 GUI 进程中 stdout 可能丢失/交错；
- 若 TLAS 不可用或初始化失败，返回 false，进入 CPU 回退。

```slang title="shaders/raytracing/pick_ray.slang（第 30–52 行：1 线程 compute）"
[shader("compute")]
[numthreads(1, 1, 1)]
void main(uint3 dispatchThreadId : SV_DispatchThreadID)
{
    RayDesc ray;
    ray.Origin    = pickPush.origin;
    ray.TMin      = 0.001f;
    ray.Direction = pickPush.dir;
    ray.TMax      = 1.0e30f;

    RayQuery<RAY_FLAG_NONE> q;
    q.TraceRayInline(pickTlas, RAY_FLAG_NONE, 0xFF, ray);
    while (q.Proceed()) {}

    uint4 outValue = uint4(0u, 0u, 0u, 0u);
    if (q.CommittedStatus() == COMMITTED_TRIANGLE_HIT)
    {
        outValue.x = q.CommittedInstanceID();      // TLAS custom index
        outValue.y = q.CommittedPrimitiveIndex();  // triangle index
        outValue.z = 1u;                           // hit flag
    }
    pickResult[0] = outValue;
}
```


## CPU 回退

`Engine::PickEntityAt()` 是一个纯 CPU 的实体/实例级求交：

- 对每个活动实体读取 `MeshComponent` 的局部 AABB 与 `TransformComponent` 的模型矩阵，变换 8 个角点得到世界 AABB，用 `RayAabb` 做粗筛；
- 候选按进入距离排序；
- 对每个实例做精确三角形求交，维护最近命中（有三角形数预算 `6000000`，避免极端场景点击卡死）；
- 返回命中的实体、实例与命中点。

它在 GPU 拾取失败的场景有用，但复杂度显然高于 TLAS 查询。设计上 GPU 是首选，CPU 是兜底。

> [!NOTE] 拾取为什么要带实例
> 因为编辑器的变换单位是“实体 × 实例矩阵”。Bistro 里一把椅子可能只是某个大 mesh 的一个实例。如果选择不感知实例，Gizmo 就只能挂在实体原点——而实例化网格的实体原点和几何体常常相隔很远，表现为“手柄卡在世界原点/无法移动”。现在 Gizmo 锚点优先用命中实例的世界矩阵；命中点只在非实例网格上作为回退。
