---
title: Raster 路径：深度、分块光照与绘制
slug: raster-路径深度分块光照与绘制
chapter: rendering-paths
order: 3
summary: 在 shaders/compute/forward_plus_cull.slang 里，一个 16×16 的 workgroup 负责屏幕上的一个 tile（瓦片）。每个 invocation 以步长 256 遍历灯列表，测试光源影响范围是否与该 tile 的矩形相交；
---
Raster 的命令序列（简化）如下：

<!-- raw -->
<div class="flow">
  <div class="flow-step"><b>天空盒</b><small>关闭深度写入的全屏/立方体视图</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>深度预通道</b><small>Forward+ 时先写深度，减少后序 overdraw</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step cyan"><b>Forward+ 分块</b><small>compute：每 16×16 像素瓦片筛光源</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step hot"><b>不透明 PBR</b><small>Frame UBO + 材质 push constant + 纹理数组</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>透明/玻璃</b><small>从远到近排序再混合</small></div>
  <div class="flow-arrow">›</div>
  <div class="flow-step"><b>粒子 / 覆盖层</b><small>billboard、选中描边、Gizmo</small></div>
</div>
<!-- /raw -->

## Forward+：为什么不是简单地把所有灯都循环一遍

在 `shaders/compute/forward_plus_cull.slang` 里，一个 16×16 的 workgroup 负责屏幕上的一个 tile（瓦片）。每个 invocation 以步长 256 遍历灯列表，测试光源影响范围是否与该 tile 的矩形相交；随后用 `groupshared` 里的独占前缀和把“本 invocation 命中的灯索引”紧凑地写入全局 `tileLightIndices`。

- 平行光直接算作对所有 tile 可见；
- 点光/聚光先通过 `params.view` 变到视图空间，再用屏幕投影估算圆盘覆盖范围；
- 每个 tile 通过 `TileHeader{ offset, count }` 查到自己的光源列表。

PBR fragment shader 在 Forward+ 开启时只遍历当前 tile 的灯，而不是全场景灯。否则 Bistro 这种多灯街景中，每个像素都要遍历 20 多盏灯，开销会随灯数线性增长。

> [!NOTE] 当前实现是 2D tile 保守测试
> `forward_plus_cull.slang` 的注释明确说明：本实现按屏幕空间圆盘/瓦片做测试，深度分片 `slicesZ` 仍是配置中保留的概念。读/改这段代码时不要假设它已经是完整的 3D clustered shading。优化方向（更精确的球-瓦片测试、深度切片、子组归约）都写在了着色器注释里。

## 绘制任务与剔除

渲染器会先把实体整理成 `RenderJob` / opaque / transparent 等列表。开启视锥剔除时，CPU 用视锥平面与实例的世界 AABB 做测试；还支持按投影大小跳过过小的物体（Distance LOD）。透明物体会按相机距离从远到近排序，并处理液体与普通玻璃的相对顺序。

PBR 的管线有两个变体：

- 普通单面管线：背面剔除；
- `doubleSided` 变体：不剔除，并在片元里用 `SV_IsFrontFace` 翻转法线。双面物体不参加深度预通道，避免背面在等深比较中被丢弃导致“只显示半张”。

天空盒的开关同样只有一个来源：`ApplyEnvironment()` 决定是 HDR 立方图还是程序化天空；光栅天空盒与 Ray Query 的 `SampleEnvironment` 共用同一套环境状态，避免“相机看到的天空”和“逃逸射线采样到的天空”不是同一片。
