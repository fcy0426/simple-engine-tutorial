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
