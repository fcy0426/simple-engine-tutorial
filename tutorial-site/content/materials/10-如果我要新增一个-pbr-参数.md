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
