---
title: 一张 LightData 包含什么
slug: 一张-lightdata-包含什么
chapter: lighting
order: 2
summary: LightData 在 src/render/renderer.h 中定义，布局与 shaders/common/common_types.slang 对齐：
sources:
  - src/render/renderer.h:120-287
  - shaders/common/common_types.slang:1-343
---
`LightData` 在 `src/render/renderer.h` 中定义，布局与 `shaders/common/common_types.slang` 对齐：

| 字段 | 含义 |
|---|---|
| position.xyz | 点光/聚光的世界位置 |
| color.rgb / color.w | 颜色与强度 |
| direction.xyz | 平行光/聚光方向 |
| lightType | 0 = Point、1 = Directional、2 = Spot、3 = Emissive |
| range | 影响半径 |
| innerConeAngle / outerConeAngle | 聚光内外锥 |
| lightSpaceMatrix | 为早期阴影贴图路径保留的字段，CPU 仍会填；当前主线的阴影不使用它（太阳阴影经 TLAS 查询） |

同一块 `lightStorageBuffers` 会被：

- 光栅 PBR 片元着色器（通过 Forward+ 的 `tileLightIndices` 间接访问）；
- Ray Query shader（在直接光循环中访问）；
- GI 的 NEE / 场景灯查询等路径

共同使用。这就是为什么改了灯的颜色，两条路径会同时响应。

## 从官方教程走到这一页

官方 [Push constants](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Lighting_Materials/03_push_constants.html) 与 [Descriptor layout and buffer](https://docs.vulkan.org/tutorial/latest/05_Uniform_buffers/00_Descriptor_set_layout_and_buffer.html) 先讲单个光源常量的传递。本页的 LightData 是整张光源数组的 GPU 格式；它必须在光栅 PBR、Ray Query、GI 等多处被读懂，因此字段布局是一份双方 ABI。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用图形学背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **逐对象 UBO + 少数灯**：不需要全局灯表，量少时简单；灯数一多会反复传同一份数据。
> - **每帧一个 SSBO/StorageBuffer 灯表**：本引擎采用按场景 tag 的灯表再上传；方便共享，但需要同步各消费者。
> - **绑定到材质/每实例的 struct**：容易让两条路径差异扩大，也让动态灯更新更频繁。
>
> **为什么本引擎没有采用、会遇到什么**：LightData 中仍保留为早期阴影贴图准备的 lightSpaceMatrix 字段；当前主线阴影改走 TLAS，因此该字段不代表现在的阴影路。数组布局若加字段，CPU 和 Slang 两侧的结构要同步；当前用 same fields 来给 Raster/ Ray Query 共享，但某些路径（GI）还可能再查一份。


> [!FUTURE] 如果继续扩展这个引擎
> 可把灯表版本号/更新范围记录到 debug HUD，或压缩较小光源（半精度）以降低带宽；还可以把 GI 的 NEE 使用改为明确的 light index 引用。尚无这些优化，应先用小场景验证与现有亮度一致。

## 读完自检

- 为什么要给 LightData 的字段同时看 CPU 与 Slang 的结构对齐？
- 哪个字段是历史遗留，不能说明当前阴影技术？

## 回到代码：按这个顺序

1. 在 `src/render/renderer.h` 找 `LightData`，逐字段与 `shaders/common/common_types.slang` 的同名结构对照，特别看类型、alignment 和 padding。
2. 在 `renderer_rendering.cpp` 搜 `lightStorageBuffers` 的写入、`lightCount`/UBO 上传，确认数组顺序与 ray query 的访问索引一致。
3. 增删字段时同时改两份结构并加 constexpr/static_assert 检查，跑一次 Raster 与 Ray Query 的同场景比较；保留的 legacy 字段新写路径不要误用。
