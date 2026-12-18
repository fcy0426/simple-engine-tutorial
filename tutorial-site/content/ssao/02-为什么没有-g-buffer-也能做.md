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
