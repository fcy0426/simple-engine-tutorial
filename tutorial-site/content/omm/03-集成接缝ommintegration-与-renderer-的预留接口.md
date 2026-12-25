---
title: 集成接缝：OmmIntegration 与 Renderer 的预留接口
slug: 集成接缝ommintegration-与-renderer-的预留接口
chapter: omm
order: 3
summary: Courses/omm_integration.* 是课程模块与引擎之间的薄封装，设计职责是：
sources:
  - src/render/renderer_ray_query.cpp:395-421
  - shaders/raytracing/ray_query.slang:19-19, 1020-1023, 1952-2431
---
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

## 当前接线现状：必须说清楚

根据本教程编写时对仓库的检查：

- 课程模块的源文件已被 CMake 编进 `SimpleEngine` 目标（`ENABLE_COURSE_OPACITY_MICROMAPS` 默认 ON）；
- 但**没有在 `main.cpp`、`Engine` 或其他主循环代码中找到 `OmmIntegration` 的实例化与 `buildMicromaps` 调用**；`RegisterMicromapProvider` 也只有在 OmmIntegration 中调用；
- `useOpacityMicromapShadows` 这个 GPU UBO 字段在 renderer 的当前填充代码中也没有被赋值（Ray Query UBO 的 offset 280 仍可能是填充槽）。

shader 侧确实预留着一条 OMM 分支：`useOpacityMicromapShadows` 非 0 时把阴影射线 flags 从 `RAY_FLAG_FORCE_NON_OPAQUE` 换成强制 2-state 的 `0x0400`。但当前 CPU 不填这个字段，且没有给 ray query 声明 `SPV_KHR_opacity_micromap` 执行模式的构建步骤，所以默认运行不会走到这条路径：

```slang title="shaders/raytracing/ray_query.slang（第 1020–1023 行，预留分支）"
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

## 从官方教程走到这一页

官方课程 [Implementation overview](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Courses/Opacity_Micromaps/05_implementation_overview.html) 描述从课程 builder 到引擎的接线；本页对照 OmmIntegration 和 Renderer 的预留 provider 接口，说明“有接缝”和“已接线”的区别。先修是 BLAS 构建回调/实例创建。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **在 BLAS 构建处直接硬编码 OMM**：少一层抽象，但使普通路径和可选 OMM 耦合；
> - **provider 回调 + OmmIntegration（本页设计）**：把 pNext 构造隔离到模块；若 mainline 没注册 provider，则没有效果；
> - **运行时独立插件**：可装/卸载，但生命周期/线程/GPU 资源复杂。
>
> **为什么本引擎没有采用、会遇到什么**：OmmIntegration 的 init/shutdown/buildMicromaps 有明确调用顺序；mainline 没有创建它，也没有注册 provider，所以 pNext 实际为空。接口里仍有旧注释/签名不一致之类的漂移；要把模块接上需要处理初始化时机、纹理上传完毕、场景切换与释放顺序。


> [!FUTURE] 如果继续扩展这个引擎
> 可以按“init→buildMicromaps→shutdown”接入一个真正的生命周期，并在场景变化时重建/取消；还要补失败回退与统计。当前没有。

## 读完自检

- 如果 provider 没注册，Render Query 的 BLAS 几何会带 micromap 的 pNext 吗？
- 为什么 OmmIntegration 的创建时机要早于首次 BLAS？

## 回到代码：按这个顺序

1. 在 `src/render/renderer_ray_query.cpp` 搜 `OmmIntegration`/`omm` 的创建、init/buildMicromaps 调用；确认当前是否只有头文件/实例字段而无调用。
2. 在 `shaders/raytracing/ray_query.slang` 搜预留的 opt-in 分支（alpha 测试前的 probe），确认它与 `RayQueryProceed` 循环的关系。
3. 接缝时按“何时 init → 纹理何时 ready → BLAS 哪次 build → 场景切换如何释放 → 失败如何回退”顺次加；先跑验证层确认 pNext/扩展链没有 struct 链错误。
