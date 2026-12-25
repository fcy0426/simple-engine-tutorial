---
title: 六个 HDR 目标
slug: 六个-hdr-目标
chapter: postprocess
order: 3
summary: PostProcessManager::init() 创建 6 个 R16G16B16A16_SFLOAT 目标（代码中的 m_hdr[0..5]）：
---
`PostProcessManager::init()` 创建 6 个 **R16G16B16A16_SFLOAT** 目标（代码中的 `m_hdr[0..5]`）：

| 索引 | 用途 |
|---|---|
| 0 / 1 | Bloom 的 ping-pong（亮部提取后轮流做水平/竖直模糊） |
| 2 | SSAO 的遮蔽项（20 样本核的输出） |
| 3 | DOF 的输出 |
| 4 | 运动模糊的输出 |
| 5 | SSAO 去噪后的图像（AO × 场景色） |

**每个特效独占目标**是后处理链能叠加的前提。早期 SSAO 与 DOF 共用一个中间目标，只要 DOF 开着，SSAO 的结果就被覆盖；代码注释把它称为“为什么打开 DOF 后 SSAO 像没生效”的根因。把数组扩到 6 个并把 sharp 引用在每一步重新指向不同目标后，SSAO → DOF → 运动模糊可以同帧叠加。

> [!WHY] 为什么不用一个通用的“全屏后处理链”抽象（比如后处理图）
> 这些 pass 的顺序与共享数据是有依赖的：SSAO 的结果要先于 DOF，运动模糊必须作用在用户最终看到的锐利图像上，Bloom 要在它们之后、色调映射之前。把它们显式写成一个线性序列，比引入一个只服务五个固定 pass 的图系统更容易调试；每次只换一个 sharpView 与目标，状态都在眼前。未来需要更复杂的分支（如 TAA 插入位置）再抽象也不迟。

## 从官方教程走到这一页

官方 [Descriptor layout](https://docs.vulkan.org/tutorial/latest/05_Uniform_buffers/00_Descriptor_set_layout_and_buffer.html)、[Depth buffering](https://docs.vulkan.org/tutorial/latest/07_Depth_buffering.html) 说明图像/深度资源；这张六个 HDR 目标表是本引擎自己选择的中间图像布局。读它前先理解 `R16G16B16A16_SFLOAT` 与 linear sampling、颜色附件布局。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **每 pass 临时建目标**：简单不会误复用，但每帧分配/销毁昂贵；本引擎预先创建并复用。
> - **固定多目标 + 指针切换 sharpView**：当前做法；内存可计划，但要靠人正确维护目标和视图。
> - **动态资源池/别名**：按生命周期复用内存，高级但复杂；本引擎有固定 6 个目标，不实施 alias。
>
> **为什么本引擎没有采用、会遇到什么**：固定数量目标意味着新增加一个 pass 可能要调整 `m_hdr[]` 的用法与索引；若忘记在 pass 后切 sharpView，后续仍读旧图。当前没有完整的目标依赖/生命周期自动检查；部分目标有历史遗留，读源码时要看谁写谁读。


> [!FUTURE] 如果继续扩展这个引擎
> 可以记录 pass 图并在调试模式下显示每个目标的最近写入/读取；也可以尝试 RenderGraph 生命周期分析。当前未做。

## 读完自检

- 为什么 SSAO/DOF 不能用同一个 HDR 目标交替写读？
- 如果新增一个后处理 pass，你要改哪些目标数量和视图状态？

## 回到代码：按这个顺序

1. 在 `post_process_manager.h`/`.cpp` 找 `m_hdr[` 数组的创建，登记每个目标的格式、尺寸、image view 和用途。
2. 在 `render()` 的每一步追踪谁写、谁读、何时把 sharpView 切换到新的目标；尤其注意 SSAO 的 blur 目标与 DOF 的输入/输出。
3. 新效果需要目标时，先确认现有 array 是否够用、格式是否一致、生命周期是否跨帧；修改后跑验证层检查 layout/usage，并重新验证所有启用组合。
