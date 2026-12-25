---
title: 为什么没有 G-Buffer 也能做
slug: 为什么没有-g-buffer-也能做
chapter: ssao
order: 2
summary: SSAO 通常从 G-Buffer 读视空间位置和法线。SimpleEngine 的主线仍是前向渲染，没有 G-Buffer，因此这两个量必须从深度重建：
---
SSAO 通常从 G-Buffer 读视空间位置和法线。SimpleEngine 的主线仍是前向渲染，没有 G-Buffer，因此这两个量必须从深度重建：

| 需要 | Raster 来源 | Ray Query 来源 |
|---|---|---|
| 视空间位置 `P` | 采样深度附件 → 反投影 | 采样线性深度 → 沿该像素视线方向乘距离 |
| 法线 `N` | 重建出的 `P` 的屏幕空间导数（`ddx`/`ddy`） | 同样 |
| 深度 | 0..1 透视深度，需要线性化 | 已是线性距离，不需要线性化 |

`PostProcessManager::render()` 先选深度来源，再把对应描述符集与参数传给 pass：

```cpp title="PostProcessManager::render()：选择深度来源"
const bool rasterMode    = (m_renderer->GetRenderMode() == RenderMode::Rasterization);
const bool rasterDepthOk = rasterMode && (*m_renderer->GetDepthImageViewRef() != VK_NULL_HANDLE);
const bool rtDepthOk     = !rasterMode && (*m_renderer->GetRayQueryDepthView() != VK_NULL_HANDLE);
const bool depthAvailable = rasterDepthOk || rtDepthOk;

// 光栅：深度附件转 ShaderReadOnly，交给 SSAO/DOF 采样
// 光追：线性深度 storage image 已在 GENERAL
const float depthLinearize = rasterDepthOk ? 1.0f : 0.0f;
```

光栅深度附件在用完后必须转回 `DEPTH_STENCIL_ATTACHMENT_OPTIMAL`，因为下一帧还要作为深度附件使用。Ray Query 的深度图则是 `R32` storage image，始终在 `GENERAL`，不能当光栅深度附件——这是“为什么 Ray Query 下粒子无深度测试”的硬件原因。

> [!DANGER] 在光栅模式下采样 Ray Query 深度图曾经导致 DeviceLost
> 旧代码没有区分模式，总是绑定 Ray Query 的线性深度图给 SSAO/DOF；在光栅模式下那张图从未被写入，读到未初始化内存，最终在 Sponza 上设备丢失。现在强制按模式选来源。任何从后处理采样深度的代码，都必须先问“这一帧是谁写的深度”。

## 从官方教程走到这一页

主教程 [Depth buffering](https://docs.vulkan.org/tutorial/latest/07_Depth_buffering.html) 只要求深度；[Multisampling](https://docs.vulkan.org/tutorial/latest/10_Multisampling.html) 又会增加对采样深度/覆盖的理解。SimpleEngine 的 SSAO 没有完整的 G-Buffer，只有深度附件（Ray Query 路径是线性深度图）；它从深度反投影位置，再用屏幕导数求法线。这是“少存数据但更敏感”的取舍。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库的实测结果。**
>
> - **延迟 G-Buffer**：写入位置、法线、albedo、roughness；AO/反射读取方便，但带宽、存储和材质分支成本上升。
> - **深度重建法线**：本引擎做法，省带宽；在轮廓/掠射面/深度不连续处导数会乱，需要带可靠性判断。
> - **虚拟几何/体素 AO**：从世界空间体素估计遮蔽，不依赖屏幕；需要体素化/更新，当前没有。
>
> **为什么本引擎没有采用、会遇到什么**：深度重建让 SSAO 能在前向渲染上接入，也让深度约定（GL 投影的 NDC vs Vulkan 0..1 存储）成为关键：错了整项几乎不起作用。没有法线缓冲可读时，屏幕导数只在邻域平面内可靠；本引擎用去噪和法线检查缓解，而不是完整存储世界法线。


> [!FUTURE] 如果继续扩展这个引擎
> 如需更稳定的高光/AO，可选存一张法线或速度缓冲，或为 Ray Query 输出更多 G-Buffer；先估算带宽并验证是否确实减少副作用。当前没有存储这些额外数据。

## 读完自检

- 为什么“没有 G-Buffer”会影响 SSAO 的输入而不只是性能？
- 屏幕空间导数在什么面上最不可靠？

## 回到代码：按这个顺序

1. 在 `shaders/sw_modules/ssao/ssao.slang` 找深度采样、位置反投影与法线重建（dFdx/dFdy 或对应函数），确认用了哪一个深度源。
2. 对照 `src/render/renderer_rendering.cpp` 传来的 depth set / `depthLinearize` 与 Ray Query 的线性深度输出；保证 Raster 与 RQ 不混用公式。
3. 要加法线缓冲时，先改 Renderer 的目标/描述符与两个路径写入，再改 SSAO 输入；先在无 G-Buffer 的基线上测，别把“颜色变好”当作法线正确。
