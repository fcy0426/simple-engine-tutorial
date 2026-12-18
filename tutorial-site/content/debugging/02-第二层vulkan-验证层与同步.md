---
title: 第二层：Vulkan 验证层与同步
slug: 第二层vulkan-验证层与同步
chapter: debugging
order: 2
summary: Debug 构建通过 ENABLE_VALIDATION_LAYERS 开启 VK_LAYER_KHRONOS_validation。同步校验（sync validation）只有在传 debugSync = true 时启用；当前桌面入口明确说明 --debug-sync 不再是开关（旧版本有），所以不要依赖它，除非你在入口里显式打开。
---
Debug 构建通过 `ENABLE_VALIDATION_LAYERS` 开启 `VK_LAYER_KHRONOS_validation`。同步校验（sync validation）只有在传 `debugSync = true` 时启用；当前桌面入口明确说明 `--debug-sync` 不再是开关（旧版本有），所以不要依赖它，除非你在入口里显式打开。若环境存在 `SE_GPUAV` 且启用了验证层，会启用 GPU-Assisted Validation（可能显著降低速度）。

验证层最有价值的消息类型：

- **布局转换**：图像当前布局与 descriptor/附件期望不符；常见于后处理目标、深度附件、Ray Query 深度图。
- **同步冒险**：compute/vertex/fragment 之间的读写在错误阶段可见；检查 `MemoryBarrier2` / timeline。
- **descriptor 未更新/类型错误**：例如 TLAS 缓冲缺少 `eStorageBuffer` 用途、命令录制中途更新 set。
- **动态渲染 attachment 使用**：深度/颜色附件索引、loadOp/storeOp 与当前管线不匹配。

> [!DANGER] 不要用“关验证层”掩盖问题
> 同步/布局/描述符错误在开发卡上可能“恰好能跑”，在别的驱动上表现为花屏、黑屏或 DeviceLost。验证层报错应被当成必须解释的异常；只有确认是驱动/层版本差异的已知无害提示才可忽略，并应在代码注释或日志里写清楚。
