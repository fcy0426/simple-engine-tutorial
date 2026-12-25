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
如果你只是想把引擎跑起来看效果，这一章足够；如果要改渲染代码，请先读完再动手。SimpleEngine 的构建系统本身没有魔法，难点在于**依赖多、资产大、运行时还要找到正确的目录**。

## 本章导读：先让每一步都可重复

这一章表面上在讲“怎么编译”，实际是在回答一个更长期的问题：**当画面、日志或性能出问题时，你怎么知道程序用的是哪一份代码、哪一个 shader 文件、哪一个资产根目录？** 官方教程的 [Build and development environment](https://docs.vulkan.org/tutorial/latest/02_Build_and_development_environment.html) 把你送到“第一次跑起来”；本仓库把它扩展成多依赖的 CMake 工程、Slang → SPIR-V 的构建产物链、若干编译开关、以及开始运行时如何定位资产。你不需要先会这些工具的全部细节，但要能逐项说明“这一步的输入和输出是什么”。

### 先修与本章的位置

读这一章前，你至少应从官方教程记得：Vulkan SDK、验证层、编译器和 CMake 的基本用法；以及一个 `.spv` 要通过 `VkShaderModule` 交给管线（见 [Shader modules](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/02_Graphics_pipeline_basics/01_Shader_modules.html)）。如果这些概念还陌生，先读官方基础知识再回来。读完后，你应能：从干净目录复现构建、找出 shader 产物、知道怎样确认工作目录、用日志和验证层区分“没构建成功/没找对目录/API 用错”。

### 全章知识地图（按 9 个小节串起来）

- [先看结论](build/01-先看结论.md)：最短成功路径与两个普通失败点。
- [你需要装什么](build/02-你需要装什么.md)：工具链、SDK、运行时库分别负责什么。
- [依赖是怎么被找到的](build/03-依赖是怎么被找到的.md)：CMake 的查找、本地缓存与首次联网。
- [着色器编译链](build/04-着色器编译链.md)：`.slang` → `.spv` 的映射、公共头依赖与改动触发。
- [可选的构建开关](build/05-可选的构建开关.md)：编译期选项和运行时功能的区别。
- [第一次运行](build/06-第一次运行.md)：工作目录、资产根与相对路径。
- [启动后应该看到什么](build/07-启动后应该看到什么.md)：日志是分层检查单，不是装饰。
- [常见故障对照](build/08-常见故障对照.md)：从最早错误出发的排查表。
- [下一步](build/09-下一步.md)：进入帧循环前的最低自检。

建议第一次按顺序读；排错时从“先看结论 / 常见故障对照”进入，再回跳到对应小节。不要跳过这里的依赖与产物关系，后面每个渲染特性都会遇到“你改的到底是运行时开关还是编译期产物”的问题。

### 本引擎的取舍与边界

构建系统没有用一整套包管理器绑定版本，而是依赖 CMake 的查找、回退下载和本地依赖目录：这让教学过程能看见每一步，但代价是第一次配置可能依赖网络，换机器/删构建目录会重新获取。`ENABLE_COURSE_OPACITY_MICROMAPS` 等编译开关只决定代码是否被编进来，并不等于运行时功能已接通；这一点在 OMM 附录会反复出现。当前没有统一的“环境体检”或全自动 bootstrap，日志也还没有机器可读的固定 schema；所以本页教的是查证方法，而不是“永远正确的一键脚本”。

> [!COMPARE] 同一目标的其它做法（本引擎未采用）
> 许多项目会用 vcpkg/Conan 管理依赖、用子系统（submodule）固定源码、用运行时 shader 编译或热重载，或把资产打包进安装目录。它们各有优点，也会带来版本矩阵、编译器随包分发、安装路径与资源定位等新问题。这里是一般工程比较，不是对本仓库未实现功能的承诺。对每个做法的取舍，请在各小节末尾的 COMPARE callout 中按具体问题阅读。

### 未来展望与自检

一个合适的方向是把关键环境检查、shader 产物校验和启动截图做成可选的验收入口；另一个是给依赖加版本清单和离线检查。但这些还没实现，先在本章学会自己确认每一步。请合上页面回答：你怎样证明运行读取的是最新 `.spv`？首次配置联网后，再次配置为什么可能离线？如果启动成功却没画面，你先查路径、验证层还是 shader 构建，依据是什么？

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“先看结论”到“下一步”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="build-先看结论.html"><b><span class="num">01</span>先看结论</b><small>先跑通：从配置、构建到确认着色器真的编译，最快需要哪几步；本页给出最短成功路径、命令和两个最常见失败点。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="build-你需要装什么.html"><b><span class="num">02</span>你需要装什么</b><small>着色器源码全部是 shaders/*/.slang。CMake 用 slangc -target spirv -profile spirv_1_3 编译，把结果写回源码树的 shaders/ 目录…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="build-依赖是怎么被找到的.html"><b><span class="num">03</span>依赖是怎么被找到的</b><small>CMakeLists.txt 顶部把 CMake/ 加入 CMAKE_MODULE_PATH，每个 Find*.cmake 在系统里找不到包时，会退回从网络获取对应依赖。第一次配置通常需要网络；之…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="build-着色器编译链.html"><b><span class="num">04</span>着色器编译链</b><small>每个 shaders/*/.slang 被映射为构建目录中同相对路径的 .spv，然后复制回源码树。以 PBR 为例，源码路径与产物关系如下：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="build-可选的构建开关.html"><b><span class="num">05</span>可选的构建开关</b><small>例：关闭 OMM 模块：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="build-第一次运行.html"><b><span class="num">06</span>第一次运行</b><small>从仓库根目录、构建目录甚至直接双击 exe 都可以，因为 main.cpp 会自动寻找同时拥有 shaders/ 与 Assets/ 的祖先目录，并切换工作目录。但如果它找不到，所有相对路径都会失…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="build-启动后应该看到什么.html"><b><span class="num">07</span>启动后应该看到什么</b><small>启动日志不只是装饰。它们按子系统加前缀，例如 [Engine]、[Renderer]、[Scene]、[Material]、[AS]（加速结构）、[Script]、[Audio]；[OMM] 只有…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="build-常见故障对照.html"><b><span class="num">08</span>常见故障对照</b><small>Debug 构建开启 VK_LAYER_KHRONOS_validation。同步、布局、描述符相关的错误往往对应真实的竞态或状态错乱，不应简单忽略；但驱动/验证层版本差异也可能带来关于图像初始布…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="build-下一步.html"><b><span class="num">09</span>下一步</b><small>进入帧生命周期之前，先用这张检查表确认构建、依赖、着色器和第一次运行都已稳定。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。从最短成功路径与依赖开始，依次认识 shader 产物、运行目录与启动日志，最后用故障表和验收检查收束。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
