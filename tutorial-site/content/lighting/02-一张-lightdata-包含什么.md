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
