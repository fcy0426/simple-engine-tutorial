---
title: 第一层：Material 里的资产数据
slug: 第一层material-里的资产数据
chapter: materials
order: 2
summary: ProcessMaterials() 在 src/scene/model_loader.cpp 中把每个 tinygltf::Material 转换成一个 Material。解析遵循一个重要原则：扩展不存在时，字段初值就是规范默认值；读取函数只在文件真的写了该字段时覆盖它。下面这些扩展有专门的读取：
sources:
  - src/scene/model_loader.cpp:578-1449
---
`ProcessMaterials()` 在 `src/scene/model_loader.cpp` 中把每个 `tinygltf::Material` 转换成一个 `Material`。解析遵循一个重要原则：**扩展不存在时，字段初值就是规范默认值；读取函数只在文件真的写了该字段时覆盖它**。下面这些扩展有专门的读取：

| glTF / KHR 扩展 | 进入 `Material` 的内容 | 备注 |
|---|---|---|
| 核心 metallic-roughness | baseColorFactor、metallicFactor、roughnessFactor、emissiveFactor、alphaMode、alphaCutoff、doubleSided | tinygltf 解析核心，引擎读取 |
| `KHR_materials_emissive_strength` | `emissiveStrength` | 没有该扩展时引擎会用一个小系数（历史兼容），不是 1 |
| `KHR_materials_transmission` | `transmissionFactor` | > 0.2 的物体在光栅侧进入透明/折射处理 |
| `KHR_materials_clearcoat` | `clearcoat`、`clearcoatRoughness` | 独立的清漆 GGX lobe |
| `KHR_materials_sheen` | `sheenColor`、`sheenRoughness` | Charlie NDF 的织物边缘光 |
| `KHR_materials_specular` | `specularStrength`、`specularColor` | 电介质的 F0 强度与色偏 |
| `KHR_materials_ior` | `ior` | 折射率 |
| `KHR_materials_anisotropy` | `anisotropyStrength`、`anisotropyRotation` | GGX 各向异性 |
| `KHR_materials_iridescence` | factor / IOR / 厚度上下限 | 薄膜干涉，作用在 F0 上 |
| `KHR_materials_volume` | `thicknessFactor`、`attenuationColor`、`attenuationDistance` | 光追厚玻璃用 |
| `KHR_materials_dispersion` | `dispersion` | 光追色散，按波长取不同 IOR |
| `KHR_materials_unlit` | `unlit` | 只凭存在与否生效 |
| `KHR_materials_pbrSpecularGlossiness` | spec-gloss 纹理、glossiness | 与 metallic-roughness 互斥的工作流 |

每个材质还有一个 **稳定 UUID**：优先读 `extras.materialUuid`，没有就退回材质名哈希。编辑器覆写与贴图替换都按 UUID 存在 JSON 里，所以只要美术给资产盖了 id，重命名材质不会丢外观。

> [!NOTE] 为什么不用“解析后的数值”反推扩展是否写了
> `metallicFactor = 1` 既是默认值，也可能是美术真的写的 1；引擎不能从数值区分“说了”和“没说”。所以材质覆写是否覆盖该参数，取决于 `PbrMaterialOverrides.enabled` 这一位，而不是值是否等于默认。扩展解析则按 `extensions.find(...)` 是否存在。

## 纹理槽与工作流

一个 PBR 材质有 5 个来自 glTF 的纹理槽：

| 槽 | 用途 | 绑定 / 机制 |
|---|---|---|
| base colour | RGB 基色 / A 透明度 | 光栅 descriptor set 的 binding 1；光追纹理表 |
| normal | 切线空间法线 | 绑定 3 |
| metallic-roughness 或 spec-gloss | MR：G 粗糙度、B 金属度；SpecGloss：RGB 镜面色、A 光泽度 | 绑定 2 |
| occlusion | 环境光遮蔽（AO） | 绑定 4 |
| emissive | 自发光 | 绑定 5 |
| **height**（引擎扩展） | 视差遮蔽的高度场 | 绑定 15；glTF 没有这个槽，由编辑器/贴图存档赋值 |

height 槽是 PBR 管线自带的引擎扩展，而不是 `KHR_texture_transform` 或其他 glTF 材质扩展。`SetMaterialTexture(name, 5, ...)` 可以给材质换高度图。

双面材质（`doubleSided = true`）是 **管线状态** 而不是着色器参数：

- 光栅侧为它准备单独的“不剔除”PBR 管线变体；
- 片元用 `SV_IsFrontFace` 判断当前看到的是否背面，背面时翻转几何法线与切线基；
- 双面物体不参与深度预通道，否则共面的背面卡片在预通道就输掉等深测试，出现“只显示一半”。

## 从官方教程走到这一页

官方 [Texture mapping: Images](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/00_Images.html)、[Combined image sampler](https://docs.vulkan.org/tutorial/latest/06_Texture_mapping/02_Combined_image_sampler.html) 与 [GLTF/KTX2](https://docs.vulkan.org/tutorial/latest/15_GLTF_KTX2_Migration.html) 教你把图像和采样器交给 shader；本页处理的是更多“非纹理字段”：glTF 的 `Material` 默认值、KHR`_material` 扩展与槽位缺省。先修是 glTF 的 JSON 结构和图像加载的基本流程。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面讨论的是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库的实测结果。**
>
> - **导入时把所有字段一次性展平到引擎内部结构**：本仓库 `ProcessMaterials()` 的做法，读取快、运行时简单；但遇到新扩展要改解析器与结构。
> - **运行时保留 glTF 原始 JSON，按需查字段**：扩展容易支持，但 shader 上传前仍要解析，热路径难、错误容易延迟。
> - **独立中间材质格式（如 MDL/USD）**：跨 DCC 工具，但需要转换器与工具链，不适合作为这个课程引擎的第一步。
>
> **为什么本引擎没有采用、会遇到什么**：本仓库把扩展字段的缺省语义写在字段初值里：只有文件真的写了字段才覆盖默认值。这样不需要全局材质模板，却要求解析器逐个扩展准确实现缺省规则；材质资产字段（例如 KHR_materials_transmission 的颜色/系数）在某些路径仍可能只被部分消费，不能用“存在字段”推断“效果已完全一致”。


> [!FUTURE] 如果继续扩展这个引擎
> 可以把 glTF 的材质 schema 变成表驱动验证器，列出每个字段的默认值、两条路径是否消费、支持范围。当前是手工实现解析与文档；自动生成 schema 报告还没有。

## 读完自检

- 如果一个 KHR 扩展不在文件里，它的语义应该来自哪里？
- “字段被读进 Material”与“最终 shader 使用它”之间还缺哪几步？

## 回到代码：按这个顺序

1. 在 `src/scene/model_loader.cpp` 找 `ProcessMaterials()` 对 glTF core、MR 纹理和 KHR 扩展的读取，列出每个字段的默认值来自哪里。
2. 在 `src/scene/material*.h` 或 `Material` 结构定义中找这些字段；确认缺省字段是用初值兜底，不存在全局材质模板。
3. 挑一个 KHR 扩展（如 transmission）从 JSON 读取追到 `Material` 的对应成员，再看 `pbr.slang`/`ray_query.slang` 是否消费；没有消费的字段先记为“未打通”，不要把它加到通用 UI 上。
