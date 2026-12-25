---
title: DeviceLost 与 Aftermath
slug: devicelost-与-aftermath
chapter: debugging
order: 6
summary: 当 GPU 端异常（TDR、越界访存、同步死锁等）发生时，驱动可能返回 VK_ERROR_DEVICE_LOST。此时：
---
当 GPU 端异常（TDR、越界访存、同步死锁等）发生时，驱动可能返回 `VK_ERROR_DEVICE_LOST`。此时：

- Debug 构建 + 验证层 + Aftermath（Windows，CMake 找到 `SE_AFTERMATH_SDK` 时启用）能收集 `.nv-gpudmp`；
- main 注册的崩溃回调把 dump 写到 `aftermath/SimpleEngine_gpu_<时间>_<计数>.nv-gpudmp`；
- dump 可以用 Nsight Graphics 的 Crash Dump Inspector 打开；引擎还可以写入用于定位 GPU 阶段的 checkpoint（`SE_AFTERMATH_CHECKPOINTS`）；
- 环境变量 `SE_NO_AFTERMATH=1` 可禁用收集，便于排查“驱动/工具层导致崩溃”的假象。

## 排查 DeviceLost 的经验顺序

1. **读 dump 与最后的日志**：是哪个队列/command buffer/阶段；末尾是否有验证消息；
2. **重现性**：固定场景、固定相机、SE_EXIT_AFTER；确认是否与加载/切换场景/流式上传竞态相关；
3. **隔离特性**：关闭 skinning BLAS refit（`SE_NO_SKINNED_REFIT`）、Ray Query、粒子、后处理，逐步恢复；
4. **查同步**：是否有 compute/transfer 写完缓冲后没加 barrier 就被 shader 读取；descriptor 是否在飞帧被更新（无 `UPDATE_AFTER_BIND` / 不带 update-after-bind 的 set）；
5. **查生命周期**：缓冲/图像是否在 GPU 仍使用时被销毁；TLAS/BLAS 是否在旧引用仍存在时释放（timeline 延迟释放是否生效）；
6. **查越界**：shader 中 material index / geometryInfo / texture index 是否有边界检查；元素数组是否在场景规模下越界（如 `RQ_MAX_TEX=2048`）。

这一项目记录过多次 DeviceLost：SSAO/DOF 在光栅模式采样了未初始化的 Ray Query 深度图；角色、道具激增时 descriptor 池/AS 竞态；粒子中的 descriptor 在录制中更新等。它们的共同点是“状态表与 GPU 生命周期不一致”，不是某个算法公式写错。

> [!DANGER] 先分清 DeviceLost 与普通崩溃
> CPU 空指针/栈溢出会直接终止进程且没有 `VK_ERROR_DEVICE_LOST`；DeviceLost 往往有延迟（提交后几帧才报），因此“最后一行日志”不一定是原因。用 Aftermath checkpoint、RenderDoc 的队列标记和 timeline 信号量值交叉定位。

## 从官方教程走到这一页

官方 [Crash minidump](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Tooling/04_crash_minidump.html) 与 [Synchronization](https://docs.vulkan.org/tutorial/latest/Synchronization/introduction.html) 有崩溃/同步基础；本页的 Aftermath 是 NVIDIA 设备丢失的额外 GPU 诊断。先修是 device lost 的常见原因（越界、超时、同步死锁等）。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **只查日志/验证层**：快速，但 device lost 常无直接 Vk 错误点；
> - **Aftermath GPU dump（本页）**：可看到异常 GPU 状态/位置（支持时），需要 NVIDIA 工具/SDK 且非万能；
> - **RenderDoc/重放**：能看 draw，但一些越界/挂起可能抓不到或不支持。
>
> **为什么本引擎没有采用、会遇到什么**：Aftermath 是否启用取决于 SDK/平台；转储可能不完整/不适用于所有错误，符号也可缺失。Device lost 还可能由驱动 bug/其它程序导致；不要仅凭 dump 就断言根因。当前没有在设备丢失时自动重建 device 的完整恢复路径。


> [!FUTURE] 如果继续扩展这个引擎
> 可以在受影响环境收集 dump、同步告警和最小复现；建立“哪些 device lost 可恢复/重建设备”的流程，需要资源与状态重建。当前没有自动恢复。

## 读完自检

- 为什么 device lost 后通常不能继续用旧的 device 资源？
- Aftermath 能提供什么，而不能提供什么？

## 回到代码：按这个顺序

1. 在 `main.cpp`/`engine.cpp` 搜 `VK_ERROR_DEVICE_LOST` 与错误处理，确认目前有没有 Device Lost 回调、aftermath 或 crash reporter 入口。
2. 在 `src/core/crash_reporter.h` 与日志找能保存的崩溃证据；在 `renderer_*` 查 GPU 侧高风险超时/资源越界的可疑路径。
3. 复现时固定场景、相机与帧；先验证层 → 最小资源变更 → RenderDoc；不能复现就记录驱动、硬件与复现步骤。不要用“重启就好”代替定位原因。
