---
title: 项目导览：SimpleEngine 到底是什么
slug: overview
order: 1
part: 开始
summary: 一个从 Khronos SimpleEngine 生长出来的 Vulkan 1.3 工程型渲染引擎。先弄清它是什么、有什么、能表现什么，再决定从哪一章下手。
level: 入门
tags: [项目导览, 架构, Vulkan]
home: true
sources:
  - main.cpp:519-818
  - CMakeLists.txt:1-1186
  - src/render/render_features.h:1-216
  - src/render/renderer_rendering.cpp:1830-1994
  - src/core/engine.cpp:1396-1543, 3788-4678
---

<!-- raw -->
<section class="hero">
  <div class="hero-copy">
    <div class="hero-eyebrow"><span class="pulse-dot"></span> VULKAN 2026 · 工程化补篇</div>
    <h1>把 Vulkan 原理，<br><span class="grad-text">放进一个能跑的引擎</span></h1>
    <p class="hero-lead">官方课程告诉你 2026 年该怎么写 Vulkan；这个仓库则展示了，当渲染、材质、角色、物理、音频、编辑器和玩法数据全部长在一起之后，一个引擎到底要处理哪些真实问题。本教程只补充源码里实际发生的部分。</p>
    <div class="hero-actions">
      <a class="btn btn-primary" href="build.html">拿到仓库，先跑起来 <svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></a>
      <a class="btn btn-ghost" href="ssao.html">直接看 SSAO 实现</a>
    </div>
    <div class="hero-stats">
      <div class="hero-stat"><strong>2</strong><span>双渲染路径</span></div>
      <div class="hero-stat"><strong>24</strong><span>PBR 可调参数</span></div>
      <div class="hero-stat"><strong>3</strong><span>内置场景 + 地形</span></div>
      <div class="hero-stat"><strong>12+</strong><span>KHR 材质扩展</span></div>
    </div>
  </div>
  <div class="hero-visual" aria-hidden="true">
    <div class="frame-card">
      <div class="frame-bar">
        <div class="frame-dots"><i></i><i></i><i></i></div>
        <span class="frame-bar-title">SIMPLEENGINE / FRAME 042</span>
        <span class="frame-bar-status">GPU 16.6 ms</span>
      </div>
      <div class="frame-body">
        <div class="frame-lane">
          <div class="frame-lane-head"><span>RASTER</span><span>forward / pbr</span></div>
          <div class="frame-rail">
            <span class="frame-node">Sky</span><span class="frame-arrow">›</span>
            <span class="frame-node">Depth</span><span class="frame-arrow">›</span>
            <span class="frame-node hot">Forward+</span><span class="frame-arrow">›</span>
            <span class="frame-node">PBR</span><span class="frame-arrow">›</span>
            <span class="frame-node">Particles</span>
          </div>
        </div>
        <div class="frame-lane">
          <div class="frame-lane-head"><span>RAY QUERY</span><span>compute · tlas</span></div>
          <div class="frame-rail">
            <span class="frame-node cyan">TLAS</span><span class="frame-arrow">›</span>
            <span class="frame-node">Primary</span><span class="frame-arrow">›</span>
            <span class="frame-node hot">Shadow</span><span class="frame-arrow">›</span>
            <span class="frame-node">GI</span><span class="frame-arrow">›</span>
            <span class="frame-node cyan">Post</span>
          </div>
        </div>
        <div class="frame-lane">
          <div class="frame-lane-head"><span>SHARED</span><span>hdr16f · imgui</span></div>
          <div class="frame-rail">
            <span class="frame-node">SSAO</span><span class="frame-arrow">›</span>
            <span class="frame-node">DOF</span><span class="frame-arrow">›</span>
            <span class="frame-node">Bloom</span><span class="frame-arrow">›</span>
            <span class="frame-node">Composite</span><span class="frame-arrow">›</span>
            <span class="frame-node hot">ImGui</span>
          </div>
        </div>
      </div>
      <div class="frame-foot">
        <span><b>Sync2</b> · Dynamic Rendering · Descriptor Sets · Ray Query</span>
        <span class="frame-bars"><i></i><i></i><i></i><i></i><i></i></span>
      </div>
    </div>
    <div class="frame-legend">
      <span><i></i> 光栅通道</span>
      <span><i class="cyan"></i> 光线查询</span>
      <span><i class="green"></i> 共享后处理与 UI</span>
    </div>
  </div>
</section>
<!-- /raw -->

## 它是什么

**SimpleEngine** 是这份仓库里那个 CMake 目标的名字，也是一套以 **Vulkan 1.3** 为基座的实时渲染引擎。它从 Khronos 的 SimpleEngine 示例演化而来——仓库标题里还保留着早期的 `simple-vulkan-xr-renderer`——但今天的代码已经远超一个渲染示例：它有双着色路径、完整的 PBR 材质扩展、GPU 粒子、蒙皮角色、Jolt 物理、OpenAL 空间音频、工程化的 ImGui 编辑器，以及一套以 JSON 驱动的玩法脚本运行时。

你可以把它理解成三层：

1. **一个学习样本**：所有核心系统都暴露在 `src/` 与 `shaders/` 里，注释详细解释了为什么这样写，而不是只展示调用了哪些 API。
2. **一个可运行的场景查看器**：启动后可以直接打开 Sponza、Bistro 和 IBL Spheres，在光栅与 Ray Query 之间切换，在编辑器里改材质、环境、灯光、粒子和角色。
3. **一个仍在扩展的引擎原型**：地形、脚本、布娃娃、课程模块等部分还在持续推进；有些目录是可选实验，不参与默认主循环。

> [!NOTE] 关于名字
> 设计文档里会混用 “SimpleEngine”、“simple_engine” 和 “simple-vulkan-xr-renderer”，它们指的是同一套源码。教程统一使用 **SimpleEngine**。

## 与官方 SIGGRAPH 2026 课程的关系

官方课程 [How to write a Vulkan application in 2026](https://docs.vulkan.org/tutorial/latest/courses/siggraph2026_vk_tutorial/00_Overview.html) 是一份**横向的现代 Vulkan 写法指南**：它围绕 shader objects、dynamic rendering、descriptor heap 等新特性，讲解如何写出更简洁的 2026 年 Vulkan 应用。

本教程则是**纵向切开一个真实引擎**：

- 它一样使用 Vulkan 1.3 的 **dynamic rendering**、**synchronization2**、**descriptor indexing**、**buffer device address** 与 **ray query**；
- 但主线仍采用传统的 graphics pipeline + descriptor set，而**没有**改用 shader objects 或 descriptor heap；
- 因此它不能替代官方课程，也不应该被当成“标准答案”。它回答的是另一个问题：**当渲染、材质、输入、物理和编辑器需要共存时，这些现代特性怎么落到工程里？**

> [!OFFICIAL] 先修与对照
> 如果你还没读官方课程，建议先至少过一遍其 Overview 和 dynamic rendering、shader objects 相关章节，再回到本教程。这里会默认你理解 Vulkan 的 device、queue、command buffer、pipeline 与 descriptor 是什么。官方课程没有涉及的内容——AO、材质扩展、ImGui 输入路由、G-Buffer 缺失时的法线重建等——正是本教程的重点。

## 它能表现什么

下面把**主线能直接触发的实现**和**可选扩展 / 未接线代码**分开。判断标准不是“仓库里有没有这个文件”，而是：默认构建会不会编译到、主循环有没有调用、有没有能触发它的入口。每篇教程末尾的源码坐标会给出对应实现，行号以当前源码快照为准。

<!-- raw -->
<div class="pillar-grid">
  <div class="pillar">
    <div class="pillar-icon">PBR</div>
    <h3>可读可改的材质</h3>
    <p>glTF 2.0 材质、金属度/粗糙度与 Spec-Gloss 两种工作流、法线、视差遮蔽、清漆、绒毛、各向异性、虹彩、透射与体积吸收。</p>
  </div>
  <div class="pillar">
    <div class="pillar-icon">DX</div>
    <h3>两套着色路径</h3>
    <p>传统前向光栅与每像素 Ray Query 共用后处理、场景数据和编辑器；同一套开关在两边看到相同的效果。</p>
  </div>
  <div class="pillar">
    <div class="pillar-icon">UI</div>
    <h3>引擎里的编辑器</h3>
    <p>停靠式六区布局、场景层级、Inspector、材质面板、ImGuizmo Gizmo、GPU/CPU 拾取、资源浏览器与热替换。</p>
  </div>
  <div class="pillar">
    <div class="pillar-icon">SYS</div>
    <h3>可玩的系统</h3>
    <p>计算蒙皮与动画状态机、布娃娃、Jolt 角色控制器、OpenAL 空间音频、GPU 粒子、地形碰撞和 JSON 驱动的玩法规则。</p>
  </div>
</div>
<!-- /raw -->

### 渲染能力

**已接入默认主循环的能力**包括：

- **Raster 前向路径**：天空盒、深度预通道、Forward+ 分块光照、PBR 不透明与透明通道、Ray Query 阴影、粒子绘制。
- **Ray Query 路径**：compute shader 逐像素追踪主射线、阴影射线、反射/折射、厚玻璃吸收、镜面反射与一次漫反射 GI；输出线性深度供后处理使用。
- **共享后处理**：SSAO + 5×5 高斯去噪、DOF、运动模糊、HDR Bloom、可选 ACES / Reinhard / Uncharted2 色调映射、FXAA；Ray Query 还有 GI 的时间累积与降噪；shader 中保留了 TAA resolve 代码，但渲染器目前把它显式关闭。
- **环境与光照**：程序化天空、Radiance HDR / KTX 立方图环境、HDR 探针预过滤 mip 链、解析 IBL 回退、平行光/点光/聚光与发射体。
- **几何与效果**：GPU 粒子与选中描边。平面反射、3DGS、OMM 等属于可选或未接线扩展，见本节末尾。

### 资产与工具

- **glTF 2.0** 由 `tinygltf` 解析；缺少切线时用 **MikkTSpace** 生成；PNG/JPEG 由 **stb_image** 解码；KTX/KTX2 由 **libktx** 解码；`.hdr` 使用 stb 的浮点解码路径。
- **运行时编辑器**：`ImGui` docking 分支 + 自写 Vulkan/GLFW 接线；`ImGuizmo` 负责变换控件；GPU 拾取通过 TLAS 查询，CPU 回退用 AABB/三角形。
- **资源管理**：`MemoryPool` 按用途做子分配（顶点、索引、UBO、staging、图像），设备内存只来自少数大块；**它不是 VMA**，虽然旧版 README 和设计文档里还写着 VMA。
- **工程与存档**：路径解析支持 `%APPDATA%/SimpleEngine/editor.json`、`SE_ASSET_ROOT`、exe 同级与祖先目录；材质覆盖、场景内容、工程元数据都落为可读的 JSON。

### 工程与玩法系统

- **角色**：glTF 骨骼、计算蒙皮、变形目标、动画状态机、Jolt `CharacterVirtual`（由角色网格顶点生成的凸包碰撞体）、布娃娃与视角接管。
- **物理**：两套世界并存：`PhysicsSystem` 用 GPU compute 模拟自研刚体（主线强制 GPU-only，无 CPU 回退）；角色、道具、地形碰撞由 Jolt 的 `JoltPhysicsWorld` 负责。
- **音频**：OpenAL Soft 流式播放；HRTF 正常路径走 GPU compute，`SetHRTFCPUOnly(true)` 会被忽略；代码仍保留 renderer 不可用时的 CPU 回退分支。
- **脚本与玩法**：自研 JSON 解释器，按“事件 → 动作”的规则驱动区域、任务、对话、掉落、输入映射和存档；原生插件通过导出 `SeScriptRegister()` 的 DLL 扩展。
- **地形**：高度图导入为网格和渲染实体，CPU/Jolt 碰撞由同一份高度网格生成；分块 LOD 与 splat 混合仍处在计划阶段。
- **可观测性**：校验层、RenderDoc 标记、时间线信号量 GPU 计时、`SE_CAPTURE_FRAME` 截图自动化、日志分流，以及可选的 NVIDIA Nsight Aftermath GPU 崩溃转储。

### 可选扩展与未接线能力

> [!OPTIONAL] 有代码或接口，不等于主线已经启用
> 下面这些能力在仓库里能找到实现、接口或扩展点，但当前主线不保证会自动执行。学习时把它们当作扩展/实验项目；每项的具体状态见对应章节。
>
> - **程序化 IK / 落脚 / 注视**：`AnimationComponent` 只有 `SetProceduralCallback()` 扩展挂点；没有 IK 实现，主流程也没有注册回调。旧设计文档里的 `ProceduralIK` / FABRIK 文件不存在。
> - **平面反射**：`enablePlanarReflections` 默认关闭；`SetPlanarReflectionsEnabled()` / `TogglePlanarReflections()` 存在，但当前没有 UI 或快捷键调用它们。
> - **3D Gaussian Splatting（3DGS）**：`GaussianSplatRenderer` 与 `LoadGaussianSplat()` 有实现，但当前主循环和编辑器都没有调用入口；需要自己增加加载命令或按钮。
> - **不透明度微图（OMM）**：`Courses/` 构建器与面板可编译；当前主线没有实例化 `OmmIntegration`，也不会设置 shader UBO 的 OMM 开关或注册 micromap provider，因此阴影仍走候选 alpha 测试。
> - **地形曲面细分**：设备支持时可创建 PATCH_LIST + TCS/TES 管线，但没有接入实际的 Terrain draw；地形碰撞仍是 CPU/Jolt。
> - **Ray Query TAA**：`ray_query.slang` 保留 TAA resolve 代码，但 CPU 侧 UBO 写死 `taaEnabled = 0`、`taaBlend = 0`、`taaHistoryValid = 0`。
> - **RenderGraph 与 `sw_*` 独立 Pass**：部分可选 Pass 会在扩展初始化时建立对象，但初始全部 `enabled = false`，当前主线渲染不依赖它们。

## 一次运行里到底有哪些东西

从 `main.cpp` 的 `main()` 进入后，程序先完成三件“与渲染无关但决定后面所有事情”的准备：

1. **定位资产根目录**：找同时包含 `shaders/` 与 `Assets/` 的目录并 `chdir` 过去，所以直接双击 exe 也能找到资源。
2. **初始化崩溃与日志基础设施**：控制台关闭请求转成优雅退出；可选的 Aftermath 注册；日志同时写控制台与文件。
3. **解析 CLI / 环境变量**：`--scene=sponza`、`--cycle=30`、`SE_CAPTURE_FRAME` 等自动化开关决定启动后直接进场景还是停在选择页。

随后 `Engine::Run()` 进入主循环：处理平台事件 → 计算 delta → `Update(deltaTime)` → `Render()` → 提交并 Present。`Update` 里跑物理、角色、音频、脚本、相机与实体组件；`Render` 对实体做快照，然后把这一帧交给 `Renderer::Render()`。从第 3 篇开始，我们会沿着这条路径一路读到真正的 draw call。

## 开始之前：前置条件

> [!IMPORTANT] 先补齐基础，再读 SimpleEngine 的实现
> 你需要先学习下面这些课程与资料，再回头来学习本教程。不要求每一项都精通，但至少要达到“看到光栅化、PBR、描述符、帧调试器时知道它在做什么”的程度。

1. **图形学基础**：必须具备图形学基础知识。推荐在 Bilibili 观看闫令琪教授的 [GAMES101：现代计算机图形学入门](https://www.bilibili.com/video/BV1X7411F744) 与 [GAMES202：高质量实时渲染](https://www.bilibili.com/video/BV1YK4y1T7yY)。对 GAMES 其他系列课程感兴趣，可以看 [GAMES 官网](https://games-cn.org/)。
2. **图形 API**：熟悉任意一款图形 API。推荐 [LearnOpenGL 中文教程](https://learnopengl-cn.readthedocs.io/zh/latest/) 和 [Vulkan Tutorial](https://docs.vulkan.org/tutorial/latest/00_Introduction.html)（本引擎使用 Vulkan）。
3. **图形调试工具**：会使用任意一款图形调试工具。本教程使用 [RenderDoc](https://renderdoc.org/)；作者日常常用 [NVIDIA Nsight Graphics](https://docs.nvidia.com/nsight-graphics/index.html)。下载、配置与使用见 [调试、性能与诊断](debugging.md)。
4. **论文与延伸阅读**：想进一步了解某个算法，可以在 [SIGGRAPH](https://www.siggraph.org/) 和 [ACM SIGGRAPH 论文集](https://dl.acm.org/conference/siggraph) 中查找相关论文。

如果只是想找一个具体功能的实现位置，也建议先确认第 2、3 项；直接跳到材质、SSAO 或 Ray Query 章节时，这两项会频繁用到。

## 这些章节怎么读

不要求从头读到尾。可以按你的问题选路线；左侧导航中每一章都可以展开成带编号的小节（如 05.1），小节都有自己的锚点，方便单独阅读和修改。具体路线：

<!-- raw -->
<div class="route-list">
  <a class="route-item" href="materials.html"><span class="route-index">A</span><div><strong>“我想把画面做好看”</strong><span>04 双路径 → 05 材质 → 06 光照与阴影 → 07 SSAO → 08 后处理 → 09 Ray Query</span></div></a>
  <a class="route-item" href="ui-input.html"><span class="route-index">B</span><div><strong>“我想改编辑器、加面板、处理输入”</strong><span>03 帧生命周期 → 12 UI 与输入 → 13 编辑器与数据驱动 → 17 扩展指南</span></div></a>
  <a class="route-item" href="characters.html"><span class="route-index">C</span><div><strong>“我想做角色、物理、玩法”</strong><span>11 角色 → 13 编辑器与脚本 → 14 物理与音频 → 15 地形与开放世界</span></div></a>
  <a class="route-item" href="debugging.html"><span class="route-index">D</span><div><strong>“我在修 bug / 提性能”</strong><span>03 帧生命周期 → 16 调试与诊断 → 17 扩展指南 → 18 OMM 模块</span></div></a>
</div>
<!-- /raw -->

## 一条重要的诚实说明

这个仓库变化很快，**旧 README、设计文档和当前源码并不总是一致**。比如：

- 旧 README 仍把 VMA、RenderGraph、GPU-Driven Culling、Deferred、OIT 等列为核心特性；实际主线使用的是 `MemoryPool` 与 Renderer 直接录制命令，RenderGraph 和一组 `sw_*` 独立 Pass 虽然能编译，但**没有驱动主帧**。
- `simple_engine_config.h` 里有不少宏来自早期扩展阶段，默认值未必代表当前是否真的启用。真正的开关统一在 `RenderFeatures` 里，并由 `Renderer::ApplyRenderFeatures()` 每帧同步。
- 材质文档里曾写“全局材质模板”，后来被移除；当前只有“资产/Spec 默认 → 场景覆写 → GPU”三层，编辑器里改的是场景覆写层。

> [!NOTE] 代码与状态的阅读约定
> 本教程里**标了文件路径和行号的代码块是从当前源码直接截取的**；只标文件名的短片段用于解释局部逻辑，标有“示意”的是伪代码/简化流程。没有实现或没有接线的功能不会给出伪造的可运行代码，而是用 `[!OPTIONAL]` 标为可选扩展，并说明缺哪一步。章节末尾的源码坐标带 `路径:起-止`，`check.mjs` 会校验区间是否越界。

因此本教程的判断顺序是：

**以 `main.cpp`、`Engine::Run/Update/Render`、`Renderer::Render` 与 `RenderFeatures` 为入口，再看被它们直接调用的实现；`docs/` 只作为设计背景和踩坑记录。** 后面每章都会给出源码坐标，方便你直接核对。

> [!WHY] 为什么教程不直接照抄 README
> 文档描述意图，源码决定行为。对于一份正在被持续修改的引擎，唯一能可靠回答“现在到底怎么工作”的，是主循环里那条真正被执行的调用链。把这套阅读方法教给你，比记住某个特性清单更有长期价值。

## 接下来

<!-- raw -->
<div class="home-section">
  <div class="home-section-head">
    <div>
      <div class="home-kicker">THE FULL MAP</div>
      <h2>全部章节</h2>
    </div>
    <p>从“能跑起来”到“能改得动”，每一篇都尽量回答三个问题：它是什么、源码怎么做、为什么这样做。</p>
  </div>
</div>
<!-- /raw -->

<!-- raw -->
<!-- chapter-cards -->
<!-- /raw -->

> [!TIP] 你正在看的是一份活文档
> 章节里的所有承诺都应对应源码。如果你改了实现，记得同步改这里的解释；否则下一次读它的人，会比现在更困惑。

