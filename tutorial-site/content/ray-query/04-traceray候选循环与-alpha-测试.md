---
title: traceRay：候选循环与 alpha 测试
slug: traceray候选循环与-alpha-测试
chapter: ray-query
order: 4
summary: traceRay() 是 shader 的“求交器”：
sources:
  - shaders/raytracing/ray_query.slang:19-19, 171-182, 557-704, 729-914, 1068-1756, 1952-2431
---
`traceRay()` 是 shader 的“求交器”：

```slang title="ray_query.slang：inline ray query（节选）"
RayQuery<RAY_FLAG_NONE> q;
q.TraceRayInline(tlas, RAY_FLAG_NONE, primaryMask, ray);

while (q.Proceed() && iteration < 1000) {
    if (q.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE) {
        // 取 candidate 的 instance / material / alpha
        if (mask 且 alpha >= alphaCutoff) q.CommitNonOpaqueTriangleHit();
        else if (blend 且 alpha > 0.01) q.CommitNonOpaqueTriangleHit();
    }
}

if (q.CommittedStatus() == COMMITTED_TRIANGLE_HIT) { ... }
```

- **没有 any-hit shader**，因此 MASK/BLEND 的接受逻辑全部在候选循环里手动模拟；循环上限 1000 防止异常循环。
- **没有 ray flags 强制 OPAQUE**（除实例层的 FORCE_OPAQUE 外），因为希望看到 MASK 的候选；对不透明几何，求交单元仍可直接提交最近命中。
- 命中后读取 `worldPos = origin + direction * t`、三角形重心、UV、法线、切线；法线经过实例法线矩阵变换，并用双面标志（front/back face）翻转。
- 如果顶点地址为 0（几何还未上传），返回一个基于材质的稳定调试色，避免整片平面灰；这是流式资产加载期间的权宜。

> [!NOTE] 为什么不用传统光追管线的 any-hit
> 使用 `RayQuery` 是引擎从“光栅为主、光追为辅”的架构演化来的：它可以直接复用已有的 Raster 后处理、descriptor、物理和编辑器，代价是不能使用硬件 any-hit shader 与 SBT 管线的专用优化。OMM 课程模块（第 18 章）尝试在这个限制下接入 `VK_KHR_opacity_micromap`，把微三角形的透明度状态前置到加速结构；但当前主线只编译了模块，尚未实例化、注册 provider 或填充 `useOpacityMicromapShadows`。

<!-- depth-expansion-v2 -->

## 从官方教程走到这一页

官方 [Ray Query Reflections and Transparency](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Reflections_and_Transparency.html) 与 [Ray Tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 展示候选命中/any-hit 的概念；本引擎没有 any-hit shader，所有 alpha 判定都在 traceRay() 的候选循环里。先修是 `Proceed()` / `CommitNonOpaqueTriangleHit()` 与 alpha 纹理采样。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用图形学背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **ray tracing pipeline 的 any-hit shader**：硬件管线在候选命中时回调，可在 shader 里接受/忽略；灵活，但要 SBT/管线/动态调度。
> - **Ray Query 候选循环（本引擎）**：每个候选自行采纹理和比较 alpha，拒绝则 Proceed；更直接，但 alpha 纹理采样随候选数量增加。
> - **随机 alpha/alpha-to-coverage**：用随机或覆盖率近似，可减少候选；有噪声/依赖分辨率，当前未走。
>
> **为什么本引擎没有采用、会遇到什么**：Ray Query 没有 any-hit，透明几何的每个候选都可能需要纹理采样；这只是采样成本，不是 GPU 硬件自动加速。当前 alpha 阈值、glTF alpha mode 的处理要按 shader 实现看。一次射线候选多时会变慢，OMM 课程模块就是为此准备的，但主线未实例化。


> [!FUTURE] 如果继续扩展这个引擎
> 可接 OMM 或 alpha-tested BVH；也可减少候选候选/用低 mip 透明度。要先处理设备特性、baseline 回退、精确度量与课程模块的初始化，参照 OMM 附录。当前都没有启用。

## 读完自检

- 为什么 Ray Query 的 alpha 测试会增加“候选”成本，而不仅是采样成本？
- 什么情况下可以用 any-hit pipeline，而本引擎为什么没有用它？
