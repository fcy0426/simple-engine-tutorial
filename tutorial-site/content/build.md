---
title: 构建、依赖与第一次运行
slug: build
order: 2
part: 开始
summary: 从一台干净的机器开始：需要哪些工具与库，CMake 如何找到它们，着色器在哪一步变成 SPIR-V，以及第一次启动时该看什么日志。
level: 入门
tags: [构建, CMake, 依赖]
sources:
  - CMakeLists.txt:1-1186
  - CMakePresets.json:1-67
  - main.cpp:519-818
  - src/core/engine.cpp:1396-1543, 3788-4678
  - src/editor/asset_registry.cpp:1-289
---

如果你只是想把引擎跑起来看效果，这一篇足够；如果要改渲染代码，请先读完再动手。SimpleEngine 的构建系统本身没有魔法，难点在于**依赖多、资产大、运行时还要找到正确的目录**。

## 先看结论

当前开发机上的标准流程是：

```bash title="在仓库根目录执行"
cmake --preset x64-debug
cmake --build --preset x64-debug --parallel
```

产物默认在 `out/build/x64-Debug/SimpleEngine.exe`。Release 预设：

```bash
cmake --preset x64-release
cmake --build --preset x64-release --parallel
```

> [!IMPORTANT] 两个容易忽略的前提
> 1. 构建前先关掉正在运行的 `SimpleEngine.exe`，否则 MSVC 链接器会报 **LNK1168**（无法覆盖正在执行的 exe）。
> 2. 构建完成后要确认 `slangc` 真的找到并编译了着色器。CMake 在找不到 `slangc` 时只打印一条状态信息并**跳过**着色器编译，构建仍然成功，但运行时会在加载 `.spv` 时失败。具体标志是配置日志里出现 `slangc not found. Skipping shader compilation step.`。

## 你需要装什么

### 工具链

| 依赖 | 用途 | 备注 |
|---|---|---|
| **Vulkan SDK 1.3+** | Vulkan 头文件、loader、校验层；官方推荐较新的 SDK | 本教程涉及 Ray Query、同步 2、动态渲染；OMM 课程模块还要求带上 micromap 类型的新头文件（过旧时 CMake 会拉取匹配的 Vulkan-Headers） |
| **CMake 3.29+** | 配置与构建 | `CMakePresets.json` 声明的最低版本就是 3.29 |
| **Ninja** | 预设使用的生成器 | 当前预设只提供 Ninja；Visual Studio 生成器可用，但命令不同 |
| **MSVC 2022**（Windows） | C++20 编译 | 本仓库主要在 Windows 上开发；Linux 构建脚本也存在，但请以 CMake 的 find 模块为准 |
| **slangc**（随 Vulkan SDK） | 把 Slang 编译为 SPIR-V | CMake 在 `$VULKAN_SDK/bin` 下寻找它 |
| **spirv-opt**（可选） | 进一步优化 SPIR-V | 存在时 CMake 会对编译出的 `.spv` 运行 `--strip-debug --strip-nonsemantic -Os` |

> [!NOTE] 为什么引擎用 Slang 而不是 GLSL
> 着色器源码全部是 `shaders/**/*.slang`。CMake 用 `slangc -target spirv -profile spirv_1_3` 编译，把结果写回源码树的 `shaders/` 目录（与源文件相邻）。同一个 `.slang` 文件可以通过 `[shader("vertex")]` 等属性提供多个入口，PBR、Ray Query、粒子、HRTF compute 都共用这一套编译链。

### 运行时库

引擎的依赖分成两类：CMake 自动拉取的，以及随仓库附带的。

| 库 | 谁在用 | 获取方式 |
|---|---|---|
| **Vulkan-Hpp**（`vulkan_raii.hpp`） | 几乎全部渲染器代码，RAII 管理设备对象 | CMake `find_package(VulkanHpp)`；头文件版本与 SDK 对齐 |
| **GLM** | 矩阵、向量、相机、物理数据 | `find_package(glm)` |
| **tinygltf** | 解析 `.gltf/.glb`、材质、动画、相机、灯光、extras | `find_package(tinygltf)` |
| **libktx** | 解码 `.ktx/.ktx2` 纹理与立方图 | `find_package(KTX)` |
| **stb_image / stb_image_write** | PNG/JPEG/BMP、Radiance HDR、截图 PNG | 源码通过依赖目录包含；唯一实现单元是 `src/scene/image_decode.cpp` |
| **nlohmann/json** | 材质覆盖、场景存档、脚本 JSON、工程配置 | 依赖包含目录 + 项目内部使用 |
| **GLFW** | 窗口、键鼠、光标捕获 | 桌面端 `find_package(glfw3)` |
| **OpenAL Soft** | 音频输出与流式播放 | 桌面端 `find_package(OpenAL)` |
| **Dear ImGui** | 编辑器、面板、视口内覆盖层 | **随仓库附带** `vendor/imgui`，docking 分支 |
| **ImGuizmo** | 选中物体的移动/旋转/缩放 Gizmo | **随仓库附带** `vendor/ImGuizmo` |
| **Jolt Physics** | 角色控制器、刚体、布娃娃 | **随仓库附带** `vendor/JoltPhysics`，由 `SE_WITH_JOLT` 控制（默认 ON） |
| **MikkTSpace** | glTF 缺切线时生成切线 | 源码内嵌 `src/scene/mikktspace.c/.h` |
| **NVIDIA Nsight Aftermath**（可选） | GPU 崩溃转储 | 通过 `SE_AFTERMATH_SDK` 缓存变量指向本机 SDK；没装则不启用 |

> [!WARNING] VMA 不在依赖列表里
> README 和部分设计文档会说 “VMA 内存分配”，但 CMake 并没有查找或链接 VulkanMemoryAllocator。实际使用的是引擎自己的 `MemoryPool`（见 `src/core/memory_pool.*`），按顶点、索引、UBO、staging、图像分池，使用 `vk::raii::DeviceMemory` 大块子分配。读代码时不要去找 `vmaCreateAllocator`。

## 依赖是怎么被找到的

`CMakeLists.txt` 顶部把 `CMake/` 加入 `CMAKE_MODULE_PATH`，每个 `Find*.cmake` 在系统里找不到包时，会退回从网络获取对应依赖。第一次配置通常需要网络；之后：

- 所有源码都在构建目录的 `_deps/<name>-src` 下；
- CMake 定义 `SE_DEPS_DIR` 指向 `<build>/_deps`，后续重新配置会复用这些本地副本；
- 若 `SE_DEPS_DIR` 下已有目录，会把对应变量直接指向它，避免重复 clone，也避免缓存里残留的 `...-NOTFOUND` 再次触发下载。

所以：**第一次配置之后，重配和增量构建可以离线进行**。若你删除了整个构建目录，依赖需要重新获取（除非你重新把 `SE_DEPS_DIR` 指到别处已下载的树）。

在配置日志里可以确认：

```text
[SimpleEngine] Reusing local glm_INCLUDE_DIR = ...
[SimpleEngine] Reusing local VulkanHpp_INCLUDE_DIR = ...
...
```

CMake 还会在构建后把 Windows 运行时 DLL 复制到 exe 旁边：

```text
glfw3.dll
OpenAL32.dll
ktx.dll（通常已与 exe 位于同一输出目录）
```

旧版本曾因这些 DLL 没被复制而“配置成功但一启动就找不到 DLL”，现在这一步是 `POST_BUILD` 命令的一部分。如果你的构建输出里完全没有这些复制动作，检查对应的依赖是否真的被构建出来。

## 着色器编译链

每个 `shaders/**/*.slang` 被映射为构建目录中同相对路径的 `.spv`，然后复制回源码树。以 PBR 为例，源码路径与产物关系如下：

```text
shaders/geometry/pbr.slang      ──slangc──▶  <build>/shaders/geometry/pbr.spv
                                              │
                                              └─ POST_BUILD 复制回
                                                 shaders/geometry/pbr.spv
```

PBR 光栅管线实际读取的是 `shaders/geometry/pbr.spv`，而不是根目录下某个同名旧文件；具体路径以 `renderer_pipelines.cpp` 里的 `readFile(...)` 为准。这就是为什么修改着色器后，必须让 `shaders` 目标重新构建，而不是只重新编译 C++。

公共模块（`common_types.slang`、`pbr_utils.slang`、`shadow_utils.slang` 等）不会单独编译，但被列为每个着色器的依赖：修改它们会触发所有导入它们的着色器重新编译。这解决过一个非常隐蔽的问题——只改工具函数时 `.spv` 没更新，看起来像“改动没生效”。

> [!TIP] 纯改着色器的工作流
> 如果只改 `.slang`，运行 `cmake --build --preset x64-debug --target shaders` 即可，不必重编整个引擎。改完后确认 `shaders/` 下对应的 `.spv` 时间戳变新。

## 可选的构建开关

| 选项 | 默认 | 作用 |
|---|---|---|
| `SE_WITH_JOLT` | ON | 构建并链接 Jolt。关闭时角色物理编译成桩，布娃娃/角色控制器不可用 |
| `ENABLE_COURSE_OPACITY_MICROMAPS` | ON（Debug 预设中显式开启） | 仅把 `Courses/` 下的 OMM C++ 模块编进引擎；当前 `main.cpp` 没有实例化它，所以“编译开关打开”不等于运行时启用。关闭时模块源文件不参与编译 |
| `ENABLE_CPP20_MODULE` | OFF | 使用 Vulkan C++20 module 头文件；预设在桌面构建里关闭 |
| `SE_BUILD_EXAMPLE_PLUGINS` | OFF | 构建脚本示例插件 `magnet_plugin`，证明 DLL 扩展路径 |
| `SE_AFTERMATH_SDK` | 本机路径 | 开启 Aftermath 崩溃转储；不在则自动跳过 |

例：关闭 OMM 模块：

```bash
cmake --preset x64-debug -DENABLE_COURSE_OPACITY_MICROMAPS=OFF
cmake --build --preset x64-debug --parallel
```

## 第一次运行

从仓库根目录、构建目录甚至直接双击 exe 都可以，因为 `main.cpp` 会自动寻找同时拥有 `shaders/` 与 `Assets/` 的祖先目录，并切换工作目录。但如果它找不到，所有相对路径都会失效，因此建议第一次仍从仓库根目录启动。

```powershell title="从仓库根目录启动"
.\out\build\x64-Debug\SimpleEngine.exe
```

无参数启动会停在场景选择界面。想直接进场景：

```powershell
# 直接进入 Sponza
.\out\build\x64-Debug\SimpleEngine.exe --scene=sponza

# 直接进入 Bistro
.\out\build\x64-Debug\SimpleEngine.exe --scene=bistro

# IBL 球阵（由 HDR 探针照明的程序化场景）
.\out\build\x64-Debug\SimpleEngine.exe --scene=spheres

# 每 30 秒自动切一次场景，验证加载/卸载路径
.\out\build\x64-Debug\SimpleEngine.exe --cycle=30

# 直接进入 Ray Query 模式（没有它就需要在 UI 里点）
$env:SE_RENDER_MODE="rt"
.\out\build\x64-Debug\SimpleEngine.exe --scene=bistro
```

场景和渲染模式也可以完全由环境变量控制：

| 开关 | 作用 |
|---|---|
| `SE_SCENE=bistro|sponza|ibl` | 启动后直接加载指定场景 |
| `SE_SCENE_CYCLE=<秒>` | 自动切场景 |
| `SE_RENDER_MODE=rt|raster` | 启动时选 Ray Query 或光栅 |
| `SE_EXIT_AFTER=<秒>` | 到时退出；即使有未保存编辑也会走完退出流程 |
| `SE_CAPTURE_FRAME=<帧号>` | 从 1 开始计数，在该帧把交换链截图写入 `captures/frame_<n>.png` |
| `SE_CAPTURE_EXIT=1` | 截图写完后退出，适合自动化出图 |
| `SE_ASSET_ROOT=<路径>` | 覆盖资产根目录搜索 |
| `SE_SCRIPT_TEST=1` | 无窗口地加载 `Assets/game` 并跑一遍脚本定义后退出 |
| `SE_SPAWN_MODELS=0,2` | 启动后按序号生成角色/模型，便于无人值守验证 |
| `SE_NO_SAVE=1` / `SE_SAVE_SLOT=n` / `SE_SAVE_PATH=...` | 关闭存档或指定存档位 |

一张自动化截图可能长这样：

```powershell
$env:SE_SCENE="sponza"
$env:SE_CAPTURE_FRAME="60"
$env:SE_CAPTURE_EXIT="1"
.\out\build\x64-Debug\SimpleEngine.exe
# 结果：captures/frame_60.png
```

> [!DANGER] 截图帧号不是时间
> `SE_CAPTURE_FRAME` 统计的是 **`Renderer::Render()` 被调用的次数**，不是从启动开始经过的时间；加载中的空转帧也会计入。所以要在加载稳定之后选一个足够大的帧号。机器快慢只影响耗时，不影响“第几帧”对应的画面。

## 启动后应该看到什么

启动日志不只是装饰。它们按子系统加前缀，例如 `[Engine]`、`[Renderer]`、`[Scene]`、`[Material]`、`[AS]`（加速结构）、`[Script]`、`[Audio]`；`[OMM]` 只有在你显式初始化 OMM 课程模块后才会出现，当前主线不会打印。第一次跑通时至少确认这些：

1. **资产根已定位**：`[Engine] working directory set to ...` 或当前目录已经正确。
2. **Vulkan 设备与特性**：设备名、是否支持 dynamic rendering、synchronization2、ray query、accelerations structure。若 GPU 不支持 Ray Query，Ray Query 模式不可用，但光栅路径仍应能启动。
3. **着色器已加载**：PBR、天空、后处理管线的 `.spv` 没有报错。
4. **场景加载完成**：实体数量、材质数量、TLAS/BLAS 构建（光追路径或光栅阴影需要 TLAS）结束；加载浮层消失。
5. **没有崩溃或 device lost**：如果出现 `[Aftermath]` 写出 `.nv-gpudmp`，说明 GPU 端出过异常，即使进程被恢复也应先查它。

## 常见故障对照

| 现象 | 最可能的原因 | 处理 |
|---|---|---|
| 启动即退出，提示找不到 `shaders/...spv` | `slangc` 未找到，着色器没编译 | 确认 Vulkan SDK 安装、`$env:VULKAN_SDK` 正确、配置日志里有没有编译 `shaders` 目标 |
| 链接报 LNK1168 | 旧 exe 正在运行 | 关闭进程后重试 |
| 启动报 `ktx.dll / glfw3.dll / OpenAL32.dll` 缺失 | 依赖 DLL 未复制 | 重新构建依赖或检查 `POST_BUILD` 复制路径；把依赖输出目录加入 `PATH` 只能临时救急 |
| 画面全黑但 UI 正常 | 相机不在场景内、天空/环境未加载、TLAS 未就绪或光源列表为空 | 查日志中的 `[Sun]`、`[GI]`、AS 构建与资源加载行；切到另一条渲染路径对比 |
| 切换 Ray Query 后无反应 | 设备不支持 `VK_KHR_ray_query`，或 TLAS 尚未构建 | 看启动日志与面板里 Ray Query 是否可用；等 AS 构建完成 |
| `Scene loading` 一直不结束 | 资产缺失/损坏，或某个上传线程卡住 | 看最后一条加载日志；删除坏资产或用 `SE_CAPTURE_FRAME` 抓加载浮层确认阶段 |
| OMM 没有生效 | 当前主线没有实例化 `OmmIntegration`（可能只是编译开关打开）；即使接入，还要设备和 `vkCreateAccelerationStructure2KHR` 支持 | 先按第 18 篇完成接线；再把 `[OMM]` 启动日志、`useOpacityMicromapShadows` 与 SPIR-V 执行模式一起核对 |

> [!NOTE] 校验层错误要分类型
> Debug 构建开启 `VK_LAYER_KHRONOS_validation`。同步、布局、描述符相关的错误往往对应真实的竞态或状态错乱，不应简单忽略；但驱动/验证层版本差异也可能带来关于图像初始布局的提示。先看它是不是在正确的阶段、针对正确的图像。

## 下一步

设备跑通后，最值得先看的是**一帧是怎样从事件走到 Present 的**。下一篇会按真实调用顺序拆开 `Engine::Run`、`Engine::Update`、`Engine::Render`，并指出每个阶段“谁拥有状态、谁只读快照、哪里不允许改世界”。

