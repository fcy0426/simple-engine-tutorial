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
