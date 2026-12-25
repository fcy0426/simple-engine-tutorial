---
title: 从 CPU 到 GPU：128 字节的艺术
slug: 从-cpu-到-gpu128-字节的艺术
chapter: materials
order: 4
summary: Vulkan 规范只保证 128 字节 push constant。MaterialProperties（C++）与 PushConstants（Slang）把这一块用满：
sources:
  - shaders/common/common_types.slang:1-343
---
PBR 的每实体材质常量分成两块：

## Push constant：标准 PBR 字段

Vulkan 规范只保证 **128 字节** push constant。`MaterialProperties`（C++）与 `PushConstants`（Slang）把这一块用满：

```cpp title="src/render/renderer.h（节选）"
struct MaterialProperties
{
    glm::vec4 baseColorFactor;   //   0
    glm::vec3 emissiveFactor;    //  16
    float     emissiveStrength;  //  28
    glm::vec3 specularFactor;    //  32
    float     ior;               //  44
    ...
    int       baseColorTextureSet;   // 92，-1 = 没有纹理
    ...
    int       materialFlags;     // 120
    float     metalSpecular;     // 124
};                               // 128
static_assert(sizeof(MaterialProperties) == 128);
```

这里的 `int textureSet` 是一个“有没有纹理”的开关，而不是纹理表索引——光栅侧纹理已绑定在当前实体的 descriptor set 上；光追侧 MaterialData 另有真正的纹理索引。对 `MaterialProperties` 的每个关键字段都有 `offsetof` `static_assert`，与 `common_types.slang` 对齐。没有这些断言，一个字段错位只会让颜色悄悄不对，很难定位。

## Per-entity UBO：装不下的扩展

各向异性、薄膜厚度、体积厚度、色散等放进逐实体 UBO 的 `matExt0` / `matExt1` 两个 `vec4`；光栅与 Ray Query 都使用同样的字段含义、同样的偏移断言。光追侧对应的 `MaterialData` 固定 368 字节，也有一组 `static_assert` 与 `ray_query.slang` 对齐。

> [!WHY] 为什么不全塞进 push constant
> 设备规范保证的上限是 128 字节。引擎在桌面 GPU 上当然可以申请更多，但一旦依赖“本机支持 256 字节”，换到另一块卡就会时好时坏。SimpleEngine 把核心字段放进 128 字节，把扩展搬到已有的逐实体 UBO，是为了让 ABI 可移植、可静态断言；代价是打包代码稍多。

## 两条打包路径

- **Raster**：每个实体一个 descriptor set，绑定 base、MR、normal、occlusion、emissive、光照存储缓冲、反射贴图、TLAS、IBL 立方图、POM 高度图等。`ensureEntityMaterialCache()` 根据 `Material::EffectiveValue` 填充 `MaterialProperties`、`matExt` 与 `matUvRot2`。
- **Ray Query**：场景加载/TLAS 构建时，把所有用到的材质复制为 `MaterialData[]`，贴图写入合并的 `Sampler2D baseColorTex[2048]` 纹理表；`RefreshRayQueryMaterials` 在编辑材质后刷新。纹理表有上限 `RQ_MAX_TEX = 2048`，越界会跳过需要谨慎处理。

两条路径都调用同一个 `Material::EffectiveValue` / `PackUvTransforms`，所以“在编辑器里改清漆值，光栅与光追同时变”是数据结构保证的，不是两处各写一遍的对齐。

## 从官方教程走到这一页

官方 [Push constants](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Lighting_Materials/03_push_constants.html) 与 [Descriptor set layout and buffer](https://docs.vulkan.org/tutorial/latest/05_Uniform_buffers/00_Descriptor_set_layout_and_buffer.html) 说明了“常量如何从 CPU 到 GPU”；Vulkan 规范只保证 128 字节 push constant。本页是在这个约束下做布局工程：标准 PBR 字段用满 push constant，装不下的扩展放逐实体 UBO。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面讨论的是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库的实测结果。**
>
> - **全部使用 UBO/SSBO**：容量大、可动态数组；要绑定描述符缓冲，更新粒度较大，访问属性成本也高。
> - **全部使用 push constant**：最快、无需描述符，但空间小（通常 128 B）；本引擎的材质字段超过这个预算后必须切 UBO。
> - **bindless / 全局材质表**：一个索引查全部实体，减少绑定；需要大量的描述符索引/表设计，Ray Query 侧已经使用 material 表，但 Raster 不共享同一路径。
>
> **为什么本引擎没有采用、会遇到什么**：本引擎的 `MaterialProperties` 与 shader 的 `PushConstants` 依赖严格字节对齐；跨 C++/Slang 的 `static_assert` 是必要的。不同 GPU 的 push constant 最大尺寸并非都刚好 128（规范保证最小），所以超预算要靠 UBO。目前没有统一的动态材质数组，扩展槽是固定预算。


> [!FUTURE] 如果继续扩展这个引擎
> 可以在保留标准 push block 的同时把扩展参数变成变长 UBO 或 bindless table；先要建立布局校验与两条路径的一致上传。还可以自动产生 C++/Slang 的字段表。尚未实现。

## 读完自检

- 为什么标准 PBR 字段和扩展字段的路径不同？
- 如果新增一个 float，需要同时改哪两边结构才能不出现错位？

## 回到代码：按这个顺序

1. 在 `src/render/renderer.h`（或相关头）找 `MaterialProperties`、`PushConstants` 的字段布局，以及配套的 `static_assert`。
2. 在 `renderer_rendering.cpp` 搜这两个结构的上传、（可选）逐实体 UBO 的写入和描述符绑定；对照 `shaders/geometry/pbr.slang` 的 `PushConstants`。
3. 要加一个字段：先算字节偏移与 128B 预算，再同时改 C++/Slang 并编译验证对齐；超过预算时按 `ensureEntityMaterialCache` 的扩展槽路径走，而不是硬塞。
