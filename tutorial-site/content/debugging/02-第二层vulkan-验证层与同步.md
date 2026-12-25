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

## 从官方教程走到这一页

官方 [Validation layers](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/00_Setup/02_Validation_layers.html) 讲如何打开验证层；[Synchronization](https://docs.vulkan.org/tutorial/latest/Synchronization/introduction.html) 把现代同步（timeline、barrier、queue ownership）系统化。本页是把同步校验当作诊断层，而不是只求“能运行”。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **只在 Debug 开验证层**：调试信息丰富、开销可接受；发行版不开，则隐藏问题可能延后；
> - **同步校验/ GPU-AV**：能发现 hazard/越界，但可能改变时序/性能，且不同驱动/验证层版本误报不同；
> - **只读源码推理同步**：可理解意图，但漏掉很多 driver/layout 细节。
>
> **为什么本引擎没有采用、会遇到什么**：当前不是所有路径都能在同步校验下干净；某些 debug-sync 的开关/入口可能由构建或环境决定，页面若写错需要以源码为准。验证层抓不到“逻辑错误/画面审美”，也不能替代 RenderDoc；太多警告时要先修第一个真实错误。


> [!FUTURE] 如果继续扩展这个引擎
> 可固定一组带/不带同步校验的运行场景和清理清单，用 CI 抓新警告；当前没有统一逐预设验证矩阵。

## 读完自检

- 验证层说某图像布局不对时，为什么要先找第一个错误而不是最后一条？
- 哪两种错误不能靠验证层发现，即使它没报错？

## 回到代码：按这个顺序

1. 在 `main.cpp` 搜 validation layer / debug utils 的启用条件，在 `engine.cpp` 找 debug messenger 注册。
2. 在设置/构建里确认 validation layers 与同步验证开启，并读第一条 VUID 所需对象名/队列/地址；不要只搜最后一条 error。
3. 若要修一个同步问题，先改变一个 barrier/layout 并复跑同场景；用 RenderDoc 或 sync validation 确认修复，不要通过禁用层来“修复”。
