---
title: 调试、性能与诊断
slug: debugging
order: 16
part: 工程
summary: 画面不对时先看验证层、RenderDoc / Nsight Graphics、截图与日志；帧率不对时用 GPU 时间戳与特性开关定位；设备丢失时用 Aftermath 和同步检查追根因。这一篇是一份面向 SimpleEngine 的排障手册。
level: 实用
tags: [调试, 性能, RenderDoc, Nsight Graphics, Aftermath, Validation]
sources:
  - main.cpp:519-818
  - src/render/renderer_core.cpp:618-671
  - src/render/renderer_rendering.cpp:1523-1688, 1830-1994
  - src/render/renderer.h:975-977, 1414-1445, 2262-2271, 3152-3278, 4549-4555, 4728-4732
  - src/render/renderdoc_debug_system.cpp:1-168
  - src/ui/performance_stats_panel.h:1-41
  - src/core/crash_reporter.h:1-497
  - src/core/tee_log.h:1-232
---

渲染问题最耗时间的部分往往不是修 bug，而是判断它属于哪一层：数据错了、同步错了、状态错了、资源没加载，还是代码根本没执行。SimpleEngine 提供了几层诊断能力，正确组合能把大多数问题从“玄学”变成可验证的假设。

## 第一层：日志与启动探针

引擎日志按子系统打前缀，第一次运行时应先看启动阶段：

| 前缀 | 内容 |
|---|---|
| `[Engine]` | 工作目录、命令行、场景切换、项目 |
| `[Vulkan] / [Device]` | 物理设备、所需特性（dynamic rendering / sync2 / ray query / mesh shader） |
| `[shaders] / [Pipeline]` | SPIR-V 加载、管线创建失败原因 |
| `[Sun]` | 阳光列表：`lights=... directional=... lightCountSent=... shadows=...` |
| `[AS] / [IBL]` | BLAS/TLAS 构建进度、预过滤立方图构建 |
| `[Material]` | 材质资产扩展、覆盖与贴图还原 |
| `[Character] / [Skin] / [Ragdoll]` | 角色生成、蒙皮调色板、布娃娃 |
| `[Terrain]` | 高度图解码、glTF/碰撞生成与失败原因 |
| `[OMM]` | 只有显式初始化 OMM 课程模块后才会出现；当前主线不实例化它 |
| `[GI]` | GI 降噪门控、历史是否有效、显示路径 |
| `[Capture]` | 自动截图帧号与输出路径 |
| `[Save] / [Session]` | 存档读写、会话脏标记、退出审批 |

`TeeLog` 把输出同时写控制台与日志文件，避免 GUI 进程丢失 stdout。崩溃报告写到 `crashes/`；可选 Aftermath 转储写到 `aftermath/`。

> [!NOTE] 启动时一次看全，问题少一半
> 很多“功能完全没出现”的问题在启动日志里已有答案：GPU 不支持 ray query、mesh shader 不可用、某个着色器没编译、场景没有灯光、TLAS 被跳过；只有在你显式接入 OMM 模块后，才可能看到 OMM 的设备地址/构建路由日志。先读日志再改代码。

## 第二层：Vulkan 验证层与同步

Debug 构建通过 `ENABLE_VALIDATION_LAYERS` 开启 `VK_LAYER_KHRONOS_validation`。同步校验（sync validation）只有在传 `debugSync = true` 时启用；当前桌面入口明确说明 `--debug-sync` 不再是开关（旧版本有），所以不要依赖它，除非你在入口里显式打开。若环境存在 `SE_GPUAV` 且启用了验证层，会启用 GPU-Assisted Validation（可能显著降低速度）。

验证层最有价值的消息类型：

- **布局转换**：图像当前布局与 descriptor/附件期望不符；常见于后处理目标、深度附件、Ray Query 深度图。
- **同步冒险**：compute/vertex/fragment 之间的读写在错误阶段可见；检查 `MemoryBarrier2` / timeline。
- **descriptor 未更新/类型错误**：例如 TLAS 缓冲缺少 `eStorageBuffer` 用途、命令录制中途更新 set。
- **动态渲染 attachment 使用**：深度/颜色附件索引、loadOp/storeOp 与当前管线不匹配。

> [!DANGER] 不要用“关验证层”掩盖问题
> 同步/布局/描述符错误在开发卡上可能“恰好能跑”，在别的驱动上表现为花屏、黑屏或 DeviceLost。验证层报错应被当成必须解释的异常；只有确认是驱动/层版本差异的已知无害提示才可忽略，并应在代码注释或日志里写清楚。

## 第三层：帧调试工具（RenderDoc / Nsight Graphics）

### RenderDoc

从 [RenderDoc 官网](https://renderdoc.org/) 下载对应平台的版本，安装后使用 **Launch Application** 启动引擎（Working Directory 建议指向包含 `shaders/` 与 `Assets/` 的目录，命令行参数按需填写，例如 `--scene=sponza`）；也可以在引擎启动后附加/注入。使用说明见 [RenderDoc 文档](https://renderdoc.org/docs/)。

`RenderDocDebugSystem` 在运行时动态加载 RenderDoc API（不链接 `renderdoc_app.h`，所以没有硬依赖）。只有在进程里已经挂载 RenderDoc（例如从 RenderDoc 启动或在启动前注入）时 `LoadRenderDocAPI()` 才成功；之后可以在面板/调试系统里触发捕获或调用 `TriggerCapture` / `StartFrameCapture` / `EndFrameCapture`。

用 RenderDoc 检查问题的顺序建议：

1. 先看 **Event Browser** 的 Pass 分组，确认你想看的 code path 真的执行了（比如 Ray Query 的 compute dispatch 是否发生，还是回退到了光栅）；
2. 看 **Pipeline State**：绑定的 pipeline、descriptor、viewport/scissor 与期望是否一致；
3. 看 **Texture/Image Viewer** 的布局与内容：SSAO 目标是否被写、AO 是否合理、颜色是否已经是线性 HDR；
4. 用 **Mesh/Vertex** 检查输入缓冲与 pipeline vertex layout 是否匹配（例如 48 字节顶点）；
5. 对比两张捕获：一帧 Raster、一帧 Ray Query，看看哪些资源不同。

引擎自代的 RenderDoc 钩子是“可选增强”，不是启动依赖；没有 RenderDoc 时相关调用应安全地 no-op。若面板按钮无反应，先确认调试系统在启动时是否成功加载 API。

### Nsight Graphics

作者日常更常用 [NVIDIA Nsight Graphics](https://docs.nvidia.com/nsight-graphics/index.html)，下载与系统要求见 [NVIDIA 官方页面](https://developer.nvidia.com/nsight-graphics)。它同样通过 **Launch Application** 启动引擎或附加到目标进程，不需要为了调试修改引擎代码。常用入口：

- **Frame Debugger**：逐个检查 draw/dispatch 的管线状态、资源绑定与输出；
- **GPU Trace**：查看各 pass 在 GPU 时间线上的占用、带宽与性能瓶颈；
- **Crash Dump Inspector**：打开发动机 Aftermath 生成的 GPU 崩溃转储（见下文 DeviceLost 部分）。

## 第四层：确定性的截图对比

手工点击截屏不稳定，可用环境变量：

```powershell
$env:SE_SCENE="sponza"
$env:SE_CAPTURE_FRAME="120"
$env:SE_CAPTURE_EXIT="1"
.\out\build\x64-Debug\SimpleEngine.exe
# 输出 captures/frame_120.png
```

- `SE_CAPTURE_FRAME=N` 在**第 N 次 `Renderer::Render` 调用**时请求一次帧拷贝（1 起）。它把交换链图像复制到 host-visible buffer，等 GPU 完成后写成 PNG；布局会恢复为 present 状态，因此不会破坏其它 barrier 记账。
- `SE_CAPTURE_EXIT=1` 在截图写完后退出，保证自动化不会留下窗口；无需人工关闭。
- 其它自动化：`SE_RENDER_MODE=rt` 进入 Ray Query，`SE_GI=1` 固定 GI 参数；命令行还支持 `--rayquery`、`--gi`、`--sky=day|dusk|night`、`--volumetric[=N]`、`--shadow-softness=0.6` 等用于复现（以 `main.cpp` 实际解析为准）。
- 帧号不是时间：加载中的空转帧也计入，必须选择稳定态之后的帧。

建议保存两组基线截图：Raster 与 Ray Query，对每个改动比较。像素差异大不一定是 bug（例如只改了光追），但“功能 A 改了之后 Raster 也变”通常能立刻暴露回归。

## GPU 时间戳与性能面板

FPS 受垂直同步影响，不能代表 GPU 成本。引擎用 Vulkan timestamp query 围绕后处理链做计时：

```cpp title="renderer_rendering.cpp：测量纯 GPU 时间"
PollPostChainTimer();        // 回收即将复用帧槽的计时
...
BeginPostChainTimer(commandBuffers[currentFrame]); // 写 timestamp
// post process manager render ...
```

计时结果写入性能统计面板（`PerformanceStatsPanel`），包括 frameTimeMs、fps、实例/剔除计数、drawCalls、显存估算以及 `gpuCullTimeMs / bloomTimeMs / ssaoTimeMs`。不同版本里这些字段是否全部有真实更新会不同，读面板时以代码为准。

### 性能排查的顺序

1. **先固定场景与相机**（截图帧、自动化模式），避免移动导致差异；
2. **读 GPU 时间戳 / 面板**，判断瓶颈是后处理、几何、阴影还是 Ray Query 弹射；
3. **一次关一个特性**：Bloom、SSAO、DOF、运动模糊、shadows、GI、Ray Query 的反射/透射；不要同时改五个；
4. **检查场景数据**：灯数、材质数、TLAS 实例、纹理上传是否还在后台进行（加载中/流式上传会污染测量）；
5. **注意“默认值不等于真实”**：`RenderFeatures` 是同步来源；面板或场景可能改字段，而某些宏只是历史残留。先确认要测的功能真的在当前路径启用；
6. **分析 GPU 读取**：高分辨率、大纹理（KTX2）、Ray Query 反射/透射和 GI 都是带宽/遍历密集；把分辨率与特性一起变化。

常见疑似性能问题：

| 现象 | 先查 |
|---|---|
| 切 Ray Query 帧率骤降 | RQ 的 shadow budget、GI 样本、反射/透射弹射、材质/纹理数量；是否同时启用了体积雾 |
| 拖动窗口/面板时卡顿 | ImGui 是否仍在全量绘制、换链重建、设备等待（pick、实例上传、后处理） |
| 角色/粒子出现前不断卡 | 加载阶段的预分配/纹理上传预算；是否每帧等 GPU 完成 |
| GPU 时间与 FPS 矛盾 | 垂直同步、CPU 侧加载/ImGui、timestamp 只覆盖后处理链而非整个帧 |

> [!WARNING] 只测后处理链的时间戳
> 当前 timestamp 包裹范围是后处理链（`BeginPostChainTimer`），它不等价于整帧 GPU 时间。Ray Query 主 dispatch、阴影/几何 pass 的成本不在这个数值里。不要用它直接得出“渲染很便宜”的结论。

## DeviceLost 与 Aftermath

当 GPU 端异常（TDR、越界访存、同步死锁等）发生时，驱动可能返回 `VK_ERROR_DEVICE_LOST`。此时：

- Debug 构建 + 验证层 + Aftermath（Windows，CMake 找到 `SE_AFTERMATH_SDK` 时启用）能收集 `.nv-gpudmp`；
- main 注册的崩溃回调把 dump 写到 `aftermath/SimpleEngine_gpu_<时间>_<计数>.nv-gpudmp`；
- dump 可以用 Nsight Graphics 的 Crash Dump Inspector 打开；引擎还可以写入用于定位 GPU 阶段的 checkpoint（`SE_AFTERMATH_CHECKPOINTS`）；
- 环境变量 `SE_NO_AFTERMATH=1` 可禁用收集，便于排查“驱动/工具层导致崩溃”的假象。

### 排查 DeviceLost 的经验顺序

1. **读 dump 与最后的日志**：是哪个队列/command buffer/阶段；末尾是否有验证消息；
2. **重现性**：固定场景、固定相机、SE_EXIT_AFTER；确认是否与加载/切换场景/流式上传竞态相关；
3. **隔离特性**：关闭 skinning BLAS refit（`SE_NO_SKINNED_REFIT`）、Ray Query、粒子、后处理，逐步恢复；
4. **查同步**：是否有 compute/transfer 写完缓冲后没加 barrier 就被 shader 读取；descriptor 是否在飞帧被更新（无 `UPDATE_AFTER_BIND` / 不带 update-after-bind 的 set）；
5. **查生命周期**：缓冲/图像是否在 GPU 仍使用时被销毁；TLAS/BLAS 是否在旧引用仍存在时释放（timeline 延迟释放是否生效）；
6. **查越界**：shader 中 material index / geometryInfo / texture index 是否有边界检查；元素数组是否在场景规模下越界（如 `RQ_MAX_TEX=2048`）。

这一项目记录过多次 DeviceLost：SSAO/DOF 在光栅模式采样了未初始化的 Ray Query 深度图；角色、道具激增时 descriptor 池/AS 竞态；粒子中的 descriptor 在录制中更新等。它们的共同点是“状态表与 GPU 生命周期不一致”，不是某个算法公式写错。

> [!DANGER] 先分清 DeviceLost 与普通崩溃
> CPU 空指针/栈溢出会直接终止进程且没有 `VK_ERROR_DEVICE_LOST`；DeviceLost 往往有延迟（提交后几帧才报），因此“最后一行日志”不一定是原因。用 Aftermath checkpoint、RenderDoc 的队列标记和 timeline 信号量值交叉定位。

## 崩溃报告与日志基础设施

- **CrashReporter** 在 main 中初始化，把崩溃转储/调用栈信息写到 `crashes/`；Windows 使用 `Dbghelp`，Linux 走信号处理路径；
- **TeeLog** 同时输出控制台与 `logs/`，但注意多线程日志可能交错（backlog 里列过这个问题）；最可靠的顺序分析仍以帧内同步点日志为准；
- **Windows 控制台 QuickEdit** 必须在启动时关闭，否则用户点选控制台文字会让下一次 `std::cout` 阻塞在 WriteFile，表现为整个程序挂起——main 里对此有专门处理；
- **Ctrl+C / 关闭控制台** 被处理为优雅退出，避免在 Vulkan 对象仍存活时被系统拆掉导致析构崩溃。

## 目录与产物的 git 关系

`logs/`、`crashes/`、`aftermath/`、`captures/`、`saves/` 通常属于运行时产物，工程配置也应避免把本机绝对路径提交。教程站里提到的 `out/build/...` 是示例路径，实际以你的 CMake 预设/构建目录为准。

## 一份可复用的排障清单

- [ ] 启动日志：设备特性、着色器、场景、灯光、AS、材质是否都符合预期；
- [ ] 验证层：是否有布局/同步/描述符错误；错误是否首次出现于本次改动之后；
- [ ] 固定场景与帧号的截图，对比改动前后；
- [ ] RenderDoc：目标 Pass 是否执行，绑定与资源内容是否正确；
- [ ] 性能：GPU 时间戳与逐特性开关，确认瓶颈而非猜测；
- [ ] DeviceLost / 崩溃：Aftermath dump、最后日志、收窄特性与场景；
- [ ] 两条渲染路径都测（Raster / Ray Query），切换场景多次；
- [ ] 退出/存档后重新启动能恢复，未保存数据会正确询问。

下一篇把这些诊断手段变成“扩展引擎的流程”：如何加场景、加材质参数、加一个面板或 Pass，并让两条路径、存档和自动化测试都保持一致。

