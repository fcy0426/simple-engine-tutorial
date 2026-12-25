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

## 从官方教程走到这一页

官方 [Forward+ Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/ForwardPlus_Rendering.html) 与 [Forward / Forward+ / Deferred](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Forward_ForwardPlus_Deferred.html) 解释了为什么把光源分到屏幕 tile 里；主教程的 [Command buffers](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/03_Drawing/01_Command_buffers.html) 则说明绘制命令如何录制。本页把这些基础拉到本引擎的 Forward+ 剔除与每帧 draw 组织。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面讨论通用图形学背景和其它引擎的常见路线，不属于 SimpleEngine 当前实现，也不是本仓库的实测结果。**
>
> - **朴素前向着色**：每个片元循环全部光源；灯少最简单，灯多时浪费明显。
> - **Clustered / 3D froxel 光照**：按深度/屏幕坐标把光分配到三维格，适合大量点光；构建与索引开销更大，当前引擎不是这条路线。
> - **延迟光照**：G-Buffer 后统一循环光；本引擎主线没有 G-Buffer，所以不能直接照搬。
>
> **为什么本引擎没有采用、会遇到什么**：Forward+ 在本引擎用 16×16 tile 的 compute 先建 light list，再让 PBR 片元读取索引；省掉全光源循环的同时引入了 tile 边界、剔除误差和每帧重建负载。当前没有完整 cluster 结构、也没有逐像素阴影缓存，灯的剔除通常只按影响球与 tile 做保守测试。


> [!FUTURE] 如果继续扩展这个引擎
> 可对大场景做轻量级预算分析，验证 tile 是否过粗；或者增加局部 light grid/cluster。要先能记录每个 tile 的灯光数、剔除率与 GPU 时间，并确保和 Ray Query 的灯数据语义一致。这些都未实现。

## 读完自检

- 为什么 16×16 tile 的保守测试可以用球/包围盒，但不能保证每个片元只拿到真正照到它的光？
- 增加灯数时，你会先测 CPU 剔除、tile list 构建还是材质光照？

## 回到代码：按这个顺序

1. 打开 `shaders/compute/forward_plus_cull.slang` 的 16×16 tile 剔除，找 tile 索引、光源范围测试和 light list 写入；再看 `shaders/geometry/pbr.slang` 如何按 tile 读灯。
2. 在 `src/render/renderer_rendering.cpp` 找 forward+ 的 dispatch、barrier 与绘制入口，确认剔除结果是给哪个缓冲/描述符用。
3. 改 tile 大小或剔除规则时，同步检查 CPU 的尺寸/线程组假设；用同一相机记录每 tile 灯数、可见像素与画面对照。没有数据前不要改 cluster 或其他方案。
