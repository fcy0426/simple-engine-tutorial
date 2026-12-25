---
title: GI：余弦收集与自发光三角形 NEE
slug: gi余弦收集与自发光三角形-nee
chapter: ray-query
order: 6
summary: GI 在 traceRay() 之外执行，只有主命中且 giEnabled 时才进入：
sources:
  - src/render/renderer_rendering.cpp:1830-1994
  - shaders/raytracing/ray_query.slang:19-19, 171-182, 557-704, 729-914, 1068-1756, 1952-2431
---
GI 在 `traceRay()` 之外执行，只有主命中且 `giEnabled` 时才进入：

## 1. 余弦加权半球收集

- 默认每像素 8 条（可滑杆 1–32），分层 Hammersley 序列 + 逐帧旋转；
- 每个样本从主命中点法线半球按余弦分布发一条射线；`giBounces` 可再追加一次从第一命中点出发的余弦弹射，用来表现“绕过拐角的光”；
- 命中表面的基础色作为间接光反弹；逃逸射线看到与背景相同的天空（但读取模糊的 mip 级，避免噪点）；
- 用 NEE 时，第一步的 BSDF 收集不再累加自发光，防止和 NEE 重复计算。

## 2. 自发光三角形 NEE

余弦弹射打中灯的几何概率很低。引擎在构建 AS 的同一轮 CPU 遍历中，把自发光三角形连同面积累积分布（CDF）写进 `EmissiveTriangle[]` 表（每项 80 字节，GPU 绑定 10）。shader：

- 按面积概率选一个三角形；
- 在三角形上均匀取一点；
- 从着色点朝该点发一条阴影射线；
- 按立体角 PDF 转换权重。

这正好把“灯”从碰运气变成可估计量。NEE 样本使用更宽松的萤火虫钳制（小远灯的单样本本来就可能比均值大几十倍），避免把真实亮光系统性压暗。

## 3. 间接光遮蔽

GI 收集的射线同时可以统计“有多少条打中了遮挡”，形成一个廉价的 AO 因子来压暗间接项（强度小于 1）。没有它，GI 会像均匀的雾把角落和接触点填平，看起来“发灰发亮”。

## 4. 时间累积与降噪

- shader 内用 `giHistoryImage` 做重投影累积：新结果 10%、历史 90%；对亮度差异大的像素自适应降到 70% 新/30% 历史；NaN 会丢弃历史；历史图由上一帧的 à-trous 输出提供（乒乓两张图）。
- 紧接着一个 compute 降噪：两轮 5×5 à-trous 核，步长 1 和 2（不是 1/2/4，注释明确说三轮大核会让 GI 像雾），按线性深度差做边缘停止；结果再乘 `giStrength` 并写进 GI 合成图。
- 每帧的降噪结果会成为下一帧的历史输入，`giHistoryValid` 在首帧/重建后清零，避免拿未初始化图像做混合。
- 这些 pass 在 `Renderer::Render()` 的 Ray Query 分支中紧接主 dispatch 执行，屏障用 `SHADER_WRITE → SHADER_READ`（compute 到 compute），不是普通颜色附件 barrier。

> [!NOTE] TAA 与 GI 累积是不同的路径
> `ray_query.slang` 里还有 `taaEnabled / taaBlend / taaHistoryValid` 的 TAA resolve 代码，但**当前主渲染器把这些字段置 0**（见 `renderer_rendering.cpp` 的 GI 块），所以生效的是 GI 自己的时间累积 + à-trous，而不是 TAA。不要因为看到 TAA 代码就认为画面启用了时域抗锯齿；实际抗锯齿是共享后处理的 FXAA。

## 从官方教程走到这一页

官方主教程的 [Ray tracing](https://docs.vulkan.org/tutorial/latest/18_Ray_tracing.html) 只到基础射线；GI 的采样与降噪是高级主题。[Ray Query Rendering](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Advanced_Topics/Ray_Query_Rendering.html) 展示了在 compute 中组织追踪的参考。这里的 GI 是一次漫反射弹射的余弦半球收集 + 自发光三角形 NEE，不是完整路径追踪。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用图形学背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **屏幕空间 GI/AO**：便宜，但看不到屏幕外；
> - **单次 bounce GI（本引擎的可选路径）**：每像素少量余弦采样，逐步累积与降噪；有噪声、默认关闭。
> - **ReSTIR/SVGF/VXGI/辐照度探针**：更现代/高效的采样与空间复用；需要额外历史、重投影、空间数据或探针，当前均未接入。
>
> **为什么本引擎没有采用、会遇到什么**：GI 默认关闭是因为噪声与成本；单次 bounce 遗漏多次反弹和部分间接光，时间累积需要稳定历史。当前没有完整降噪/时空重投影，或 ReSTIR。gI 的样本由 `giSamples` 等控制；高值更贵但不保证物理正确。


> [!FUTURE] 如果继续扩展这个引擎
> 可加入 ReSTIR DI/ GI 或 SVGF 降噪，或把辐照度探针用于低频间接光；必须面对历史、动态物体、材质变化与闪烁。当前只作为方向。

## 读完自检

- 为什么余弦加权采样方向会集中在法线附近？NEE 与它互补在哪？
- 为什么 GI 没开时，画面仍可能看起来“有漫反射”？

## 回到代码：按这个顺序

1. 在 `ray_query.slang` 找 GI 样本生成（余弦加权）、命中自发光/NEE 的分支、吞吐量与最大 bounce；确认随机数来源。
2. 在 `renderer_ray_query.cpp` 搜 GI 相关 `RenderFeatures` 默认值与 UBO 写入；在 `postprocess` 找是否有降噪消费。
3. 不要只改采样数就期待“质量更好”：分别测 GI only、GI+SSAO、Raster 基线；记录噪声、亮度和成本，以同一相机截图比较。
