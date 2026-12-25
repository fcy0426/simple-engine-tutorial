---
title: 如果我要新增一个 PBR 参数
slug: 如果我要新增一个-pbr-参数
chapter: materials
order: 10
summary: 在 PbrParam 枚举与 kPbrParams 表中登记（JSON 键、显示名、类型、范围）； 在 Material::AssetValue 中为它返回基准值； 决定它放 MaterialProperties 还是逐实体 UBO 的扩展槽； 同步 C++ 与 Slang 两侧结构，并加上 static_assert 检查大小与偏移；
sources:
  - shaders/geometry/pbr.slang:36-44, 266-338, 405-415, 562-626
---
路径是固定的，第 17 章会作为练习再过一遍：

1. 在 `PbrParam` 枚举与 `kPbrParams` 表中登记（JSON 键、显示名、类型、范围）；
2. 在 `Material::AssetValue` 中为它返回基准值；
3. 决定它放 `MaterialProperties` 还是逐实体 UBO 的扩展槽；
4. 同步 C++ 与 Slang 两侧结构，并加上 `static_assert` 检查大小与偏移；
5. 光栅打包（`ensureEntityMaterialCache`）与 Ray Query 打包（`RefreshRayQueryMaterials`/AS 构建）两边都写；
6. 在 `pbr.slang` 与 `ray_query.slang` 中消费；
7. 编辑器直接由参数表生成控件，保存/读取交给 JSON 序列化；
8. 用一张“资产不写该扩展”的场景验证默认值不改变像素，再验证覆写后两条路径都变化。

下一章从单个表面转向整个场景：灯光提取、Forward+、IBL 和统一阴影。

## 从官方教程走到这一页

官方 [Descriptor layout and buffer](https://docs.vulkan.org/tutorial/latest/05_Uniform_buffers/00_Descriptor_set_layout_and_buffer.html) 讲从 UBO/描述符上传常量的基本做法；本页是把同一原则扩展成贯穿 PbrParam、Material、CPU/GPU 结构、两条 shader 与 UI 的“加字段”流程。先修是结构体对齐、`static_assert` 和材质表。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面讨论的是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库的实测结果。**
>
> - **把新参数放进固定 push constant**：最快，但容易超过预算/破坏已有布局；扩展参数通常需要 UBO。
> - **用材质表/索引访问**：可容纳更多材质，但需要构建 / 刷新 Ray Query 的表与 Raster 的 descriptor/bindless 资源。
> - **只加在一条 shader**：能先验证视觉效果，但会导致两边不一致；除非是单路径能力，否则不能算完成。
>
> **为什么本引擎没有采用、会遇到什么**：新增 PBR 参数牵涉枚举、参数表、AssetValue 默认、C++ 与 Slang 对齐、两条 GPU 上传路径和 UI。现有系统没有代码生成器保证这些结构同步；错误通常表现为数值错位或编译后某一边没反应。任何漏项都要借助静态断言与截图回归发现。


> [!FUTURE] 如果继续扩展这个引擎
> 可以从一张 schema 表生成 C++/Slang 的字段定义和参数描述，减少手工对齐；同时加自动化回归，用默认材质和覆写材质生成两边结果。当前主要是照步骤手工改。

## 读完自检

- 为什么只改 shader 结构体、不改 C++ 结构体会导致数值全错？
- 写出你会用来验证“新增参数在两边都生效”的最小场景与两个画面。

## 回到代码：按这个顺序

1. 先在 `src/scene/pbr_overrides.h` 的 `PbrParam` 枚举与 `kPbrParams` 表登记字段（JSON 名、类型、范围），再到材质结构和 `AssetValue` 给默认值。
2. 决定它放 `MaterialProperties` 还是逐实体 UBO 扩展槽；同步改 C++ 与 `shaders/geometry/pbr.slang` 的常量结构，加 `static_assert` 检查大小/偏移。
3. 按顺序接上传：`ensureEntityMaterialCache`（Raster）→ `RefreshRayQueryMaterials`（Ray Query）→ Shader 消费 → UI/序列化；最后用默认值、小覆写、两条路径截图各验一次。
