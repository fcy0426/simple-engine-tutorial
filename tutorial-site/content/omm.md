---
title: 附录：Opacity Micromaps 课程模块
slug: omm
order: 18
part: 附录
summary: Alpha 遮罩植被与栅栏为什么让光追阴影变慢？Opacity Micromaps 用硬件 2-bit 状态替代逐候选 alpha 测试。本附录拆开 Courses/ 里的三阶段构建器、集成接缝与当前接线状态。
level: 深入
tags: [OMM, RayQuery, 课程模块, Vulkan扩展]
sources:
  - Courses/README.adoc:1-154
  - Courses/opacity_micromap_builder.h:1-285
  - Courses/opacity_micromap_builder.cpp:242-265, 347-450, 471-912
  - Courses/omm_integration.h:1-114
  - Courses/omm_integration.cpp:1-234
  - Courses/omm_imgui_panel.cpp:1-237
  - src/render/renderer_ray_query.cpp:395-421
  - shaders/raytracing/ray_query.slang:19-19, 1005-1008, 1952-2431
  - CMakeLists.txt:1-1186
---

官方 SIGGRAPH 2026 课程覆盖了 Vulkan 的新扩展与最佳实践，其中就包括 **Opacity Micromaps（OMM）**。SimpleEngine 在 `Courses/` 目录下放了一个对应的课程模块，目标是把 OMM 接到已有的 Ray Query 阴影路径里。这个附录解释它要解决什么问题、三阶段构建怎么做、引擎接口如何预留，以及**一个必须诚实说明的接线现状**。

> [!OPTIONAL] 当前状态：可选扩展，主线未接通
> 当前主线只把 `Courses/` 下的 OMM C++ 源码编进构建：没有实例化 `OmmIntegration`、没有注册 micromap provider、没有填 `useOpacityMicromapShadows`，工程里也没有给 `ray_query.slang` 声明 `SPV_KHR_opacity_micromap` 执行模式。默认运行不会获得 OMM 加速，阴影仍走候选 alpha 测试。

## 问题：alpha-masked 几何让“任何命中”变贵

Ray Query 没有 any-hit shader。对于带 alpha 遮罩的植被、铁栅栏、布幔，ray query 的候选三角形循环必须在 shader 里逐候选采样 base colour 贴图的 alpha，判断它是否真正挡住射线（见第 9 篇）；只有不接受候选时，才能继续 `Proceed()`。

现实资产里，一片树叶纹理的绝大多数纹素是非透明的，少量纹素在叶子边缘是透明的（例如 Bistro 的植被、Sponza 的布幔）。如果每个候选都要进 shader 做一次纹理采样，阴影射线的大部分时间花在重复回答“这个三角形的这个位置到底透明吗”。

**Opacity Micromap** 把这个回答前置到加速结构中：

- 每个三角形被细分为若干微三角形（micro-triangle）；
- 每个微三角形用 2 bit 状态表示：
  - `TRANSPARENT`：完全透明，射线直接穿过，不调用任何 shader；
  - `OPAQUE`：完全不透明，射线被阻挡，不调用任何 shader；
  - `UNKNOWN_OPAQUE`：边界不确定，仍回退到 any-hit / 候选 shader；
  - 状态以 2 bit 存储；本模块使用的是 `VK_OPACITY_MICROMAP_FORMAT_4_STATE_KHR` 编码，并实际写入 TRANSPARENT / OPAQUE / UNKNOWN_OPAQUE 三种值
- 硬件遍历时按 micromap 状态决定是否继续；只有 UNKNOWN 的微三角形才进入慢路径。

> [!NOTE] 为什么它特别适合本引擎
> 本引擎的光栅阴影与 Ray Query 阴影都走 TLAS 查询，且阴影是 Bistro/Sponza 这类多植被场景的大头开销。OMM 不改变材质外观，也不要求 shader 重写光影算法；它只优化“求交结果”，理论上与 Raster/Ray Query 的共享阴影算法天然兼容。

## 三阶段构建器

`Courses/opacity_micromap_builder.*` 的注释把实现拆成三个阶段：

### 1. 变异性分析（`analyseVariation`）

不是每个 alpha-masked 网格都值得建 micromap。如果整张网格的 alpha 要么全不透明、要么全透明，直接建 OMM 只是浪费显存与构建时间。第一阶段检查哪些网格真的在“混合区域”，跳过不需要的网格。`omm_integration` 日志里 `N/M alpha-masked meshes have micromaps` 的 M 大致对应被考虑的网格集合。

### 2. 分类（`classify`）

对每个微三角形的中心（barycentric centroid）采样 base colour 贴图的 alpha，把结果分成三种状态。中心采样是近似：微三角形内部可能仍有边界，所以 OMM 采用 `UNKNOWN` 状态兜底，而不是错误地把它标成不透明/透明。

细分等级由 `OmmConfig::subdivisionLevel` 控制（0–4）：

- level 0 = 1 个大三角形；
- level 1 = 4；
- level 2 = 16 个微三角形；
- level 4 = 256。

细分越细，UNKNOWN 越少、硬件加速潜力越大，但显存与构建时间增加。`OmmConfig` 还包含每个微三角形的采样数、是否允许 UNKNOWN、以及 Opaque/Transparent 的 alpha 门限。

微三角形的中心不是随便取的——代码用 **Bird curve** 的递归细分给出一致的重心坐标序列，才能与 Vulkan 规范对 micromap 输入的预期一致。这也是 OMM 实现里比“建个 BVH”更容易出错的地方。

### 3. GPU 构建（`buildOnGpu`）

与普通 BLAS 不同，Opacity Micromaps 是另一种类型的 acceleration structure：

```cpp title="Courses/opacity_micromap_builder.cpp：关键 Vulkan 约束"
// micromap 是 VK_ACCELERATION_STRUCTURE_TYPE_OPACITY_MICROMAP_KHR 类型的 AS
// 创建必须用 vkCreateAccelerationStructure2KHR（来自 VK_KHR_device_address_commands）；
// vkCreateAccelerationStructureKHR 不能用于 micromap。
//
// 构建只能 device-side：
// vkCmdBuildAccelerationStructuresKHR(buildInfo, ...)
//   buildInfo.geometryType = VK_GEOMETRY_TYPE_MICROMAP_KHR
//
// 状态数据缓冲区需有
//   VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_BUILD_INPUT_READ_ONLY_BIT_KHR
// micromap 后背存储缓冲区需有
//   VK_BUFFER_USAGE_ACCELERATION_STRUCTURE_STORAGE_BIT_KHR
```

构建步骤包括：

1. 分配状态数据/微三角形数组的 GPU 缓冲，布局为 `VK_OPACITY_MICROMAP_FORMAT_4_STATE_KHR`（每个状态 2 bit）；
2. 查询构建尺寸、创建 `VkAccelerationStructureKHR`（type = opacity micromap）；
3. 通过设备命令 `vkCmdBuildAccelerationStructuresKHR` 构建（不存在 host build 路径）；
4. 填充一个 `VkAccelerationStructureTrianglesOpacityMicromapEXT` 结构，把 micromap 与索引地址、细分等级、状态编码关联起来；这个结构会被挂到 BLAS 的三角形几何 `pNext` 链上。

### 挂到 BLAS 上

GPU 侧构建完成后，必须让 BLAS 的几何体通过 pNext 引用它：

```text
VkAccelerationStructureGeometryTrianglesDataKHR
   └─ pNext → VkAccelerationStructureTrianglesOpacityMicromapEXT
                  ├─ indexType / indexBuffer (device address)
                  ├─ baseTriangle
                  ├─ usageCounts / usageCountsCount
                  ├─ pUsageCounts
                  ├─ micromap (VkAccelerationStructureKHR)
                  └─ ... 状态格式
```

关键生命周期规则：

- **BLAS 始终持有对 micromap 的引用**；Vulkan 规范中已移除“discardable”性质。销毁时必须先销毁 BLAS，再销毁 micromap；
- 一旦 BLAS 挂了 OMM，几何体就不能再设 `eOpaque` 标志，否则“unknown”的微三角形会被当成不透明，硬件永远不会回退到候选处理；
- Ray Query shader 必须声明 `SPV_KHR_opacity_micromap` 执行模式（通过编译/扩展指令），否则遍历单元会忽略 micromap 数据，即使加速结构挂载正确；
- 需要 `VK_KHR_opacity_micromap` 或较旧的 `VK_EXT_opacity_micromap`。前者构建 micromap 需要 `vkCreateAccelerationStructure2KHR`（`VK_KHR_device_address_commands`），否则只能走任何可用的回退路径。

> [!DANGER] 最容易错的四个地方
> 1. 用 `vkCreateAccelerationStructureKHR` 而非 `...2KHR` 创建 micromap；
> 2. 设置 `eOpaque` 几何标志，导致 UNKNOWN 永远不触发候选；
> 3. 销毁顺序弄反：先释放 micromap 而 BLAS 还引用它；
> 4. shader 没有执行模式声明（或设备能力不足）时以为 OMM 在工作。最好先打印实际使用的构建路由/扩展名与统计信息。

## 集成接缝：OmmIntegration 与 Renderer 的预留接口

`Courses/omm_integration.*` 是课程模块与引擎之间的薄封装，设计职责是：

- 在纹理就绪后对当前 alpha-masked 网格执行 `buildMicromaps(config)`；
- 提供 `getPNextForMesh(mesh)`，在构建 BLAS 时返回对应的 micromap 几何 pNext；
- 通过 `Renderer::RegisterMicromapProvider(provider)` 注册这个查询；
- 通过 `Renderer::RegisterImGuiPanel(drawFn)` 注册 OMM 面板；
- 场景切换或关闭时调用 `shutdown` 释放 GPU 资源。

Renderer 侧已经预埋了对应的缝：

- `Renderer::RegisterMicromapProvider` / `GetMicromapPNext(mesh)`；
- `renderer_ray_query.cpp` 在 BLAS 构建时查询该 provider，如果存在 micromap，则去掉 `eOpaque`；
- `ray_query.slang` 的 UBO 中预留了 `useOpacityMicromapShadows`；当它为 1 时，阴影 Ray Query 使用 `RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH | 0x0400`（force 2-state opacity micromap）来减少候选（见 shader 注释与常量 `kForceOpacityMicromap2State`）；
- `Courses/omm_imgui_panel.*` 绘制统计（已建数量、显存、Opaque/Transparent/Unknown 比例）、细分等级、阈值与“Rebuild”按钮。

### 当前接线现状：必须说清楚

根据本教程编写时对仓库的检查：

- 课程模块的源文件已被 CMake 编进 `SimpleEngine` 目标（`ENABLE_COURSE_OPACITY_MICROMAPS` 默认 ON）；
- 但**没有在 `main.cpp`、`Engine` 或其他主循环代码中找到 `OmmIntegration` 的实例化与 `buildMicromaps` 调用**；`RegisterMicromapProvider` 也只有在 OmmIntegration 中调用；
- `useOpacityMicromapShadows` 这个 GPU UBO 字段在 renderer 的当前填充代码中也没有被赋值（Ray Query UBO 的 offset 280 仍可能是填充槽）。

shader 侧确实预留着一条 OMM 分支：`useOpacityMicromapShadows` 非 0 时把阴影射线 flags 从 `RAY_FLAG_FORCE_NON_OPAQUE` 换成强制 2-state 的 `0x0400`。但当前 CPU 不填这个字段，且没有给 ray query 声明 `SPV_KHR_opacity_micromap` 执行模式的构建步骤，所以默认运行不会走到这条路径：

```slang title="shaders/raytracing/ray_query.slang（第 1005–1008 行，预留分支）"
    const uint kForceOpacityMicromap2State = 0x0400u;
    const uint shadowFlags = (ubo.useOpacityMicromapShadows != 0)
        ? (RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH | kForceOpacityMicromap2State)
        : (RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH | RAY_FLAG_FORCE_NON_OPAQUE);
```

因此按当前源码直接运行，OMM 处于**“已编译、有接口、但默认未接电”**的状态：阴影仍然走候选循环里的 alpha 测试，不会自动获得 OMM 加速。模块 README 里“启动时默认启用、面板出现统计学”等描述描述的是模块自己的集成方案，不等于主线已经完成接线。除非你读到这行时仓库已更新，动手前请用以下命令核实：

```powershell
# 1. 源码里是否有实例化/调用
Get-ChildItem src -Recurse -File | Select-String -Pattern "OmmIntegration|buildMicromaps|RegisterMicromapProvider"
Select-String -Path main.cpp -Pattern "OmmIntegration|buildMicromaps"
# 2. 运行时是否有 OMM 日志/面板
# 3. 检查是否填充了 useOpacityMicromapShadows
Get-ChildItem src -Recurse -File | Select-String -Pattern "useOpacityMicromapShadows"
```

> [!IMPORTANT] 如何把它真正接上（概念步骤）
> 1. 在 `Engine::Initialize` 后的合适时机构造 `OmmIntegration`，传入 `Renderer` 与 `ModelLoader`（需要它们的非 const 引用或指针）；
> 2. 在第一个场景纹理/BLAS 构建前调用 `init`；
> 3. 纹理就绪、AS 构建之前调用 `buildMicromaps(config)`；场景切换后清空/重建；
> 4. 在填充 Ray Query UBO 时，如果设备可用且存在 micromap，则写入 `useOpacityMicromapShadows = 1`（同时确保着色器执行模式存在）；
> 5. 在关闭/换场景时 `shutdown`，并遵守“先 BLAS 后 micromap”的销毁顺序；
> 6. 用截图对比 any-hit 回退与 OMM 路径，阴影边缘不应发生明显变化（UNKNOWN 区域必须仍得到近似正确的 alpha）。

以上是架构层面的建议，不代表仓库已自动完成这些步骤；按你的扩展设计调整线程与加载顺序时，特别注意 AS 构建的安全点与资源生命周期。

## 设备与构建开关

- **编译**：`ENABLE_COURSE_OPACITY_MICROMAPS` 默认 ON；它只把 `Courses/` 下的 C++ 源文件编进 `SimpleEngine`。仓库目前没有 OMM 课程 shader，也没有给 Ray Query shader 添加 `SPV_KHR_opacity_micromap` 执行模式的编译步骤。关闭它：`-DENABLE_COURSE_OPACITY_MICROMAPS=OFF`；
- **头文件**：需要带 micromap 类型的 Vulkan 头（较新的 Vulkan SDK；CMake 注释提到头文件 patch 351 / 1.4.351 或更高，过旧时会自动拉取匹配的 Vulkan-Headers）；
- **运行时设备需求**（按模块 README）：
  - `VK_KHR_opacity_micromap` 或 `VK_EXT_opacity_micromap`；
  - `VK_KHR_device_address_commands`（提供 `vkCreateAccelerationStructure2KHR`）——没有它时即使有 OMM 扩展也无法构建 GPU micromap，模块会退回 any-hit；
  - 着色器侧需要相应的 SPIR-V 执行模式/扩展。
- 任何一项缺失都应该只导致 OMM 不可用，而不是启动失败；日志应明确说明退回到候选方式。当前主线的候选 alpha 测试一直保留，正是这个回退路径。

## 验证与观察

如果完成接线，验证时关注：

1. **一致性**：关闭/开启 OMM，阴影轮廓在 alpha 遮罩边缘应基本一致；UNKNOWN 的微三角形仍走候选，所以不会出现“镂空消失”或“实心阴影”；
2. **统计**：OMM 面板显示建了多少个 micromap、GPU 内存、Opaque/Transparent/Unknown 比例。若 Unknown 比例过高，考虑提高细分等级或调整阈值，但注意成本；
3. **构建耗时**：CPU 分类是逐微三角形采样，细分 2 的默认值通常较快；level 4 × 大量三角会明显变慢；
4. **显存与生命周期**：切场景后旧 micromap 与 BLAS 是否都释放；有没有 validation 报“acceleration structure still in use”；
5. **设备降级**：不支持 OMM 的卡上应完全退回原路径，不能崩溃或黑屏；
6. **Shader 标志**：确认 `useOpacityMicromapShadows` 真正被写入且被读取，而不是只设置了一个永远为 0 的字段。

> [!OFFICIAL] 与官方素材的关系
> `Courses/README.adoc` 把 OMM 归类为课程模块，并指向官方教程的 Opacity Micromaps 章节。本仓库在官方材料基础上做了适合自身架构的集成封装（OmmIntegration / Renderer provider / ImGui panel），但也因此产生了一条需要维护的接缝。阅读官方文档时，应把重点放在“三阶段构建 + BLAS pNext + 状态编码 + 设备要求”，而把本仓库的集成状态以源码核实为准。

## 附录小结

- OMM 把 alpha 遮罩的可见性编码进加速结构，减少 Ray Query 候选/any-hit 的成本；
- 三阶段：分析变异性 → 逐微三角形分类 → GPU 创建设备端构建；
- 本仓库的 `Courses/` 模块与 Renderer 预留接口已到位，但**默认主线尚未把 OmmIntegration 实例化**，也尚未填写 `useOpacityMicromapShadows`，所以现在实际运行的仍是 alpha 候选测试；
- 要启用它，需要补齐初始化、场景生命周期、UBO 标志与设备降级路径，并按 ABI/销毁顺序严格验证；
- 这类“官方特性 — 课程模块 — 引擎主线”的差异，恰好是本教程希望培养的阅读习惯：**读源码、看接线、做两条路径的实测**。

---

*教程到这里结束。愿你下次打开这个仓库时，不再只是“能编译”，而是知道每个像素、每个 descriptor、每一次输入最终是谁在负责。*

