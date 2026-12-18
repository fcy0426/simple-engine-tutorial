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
