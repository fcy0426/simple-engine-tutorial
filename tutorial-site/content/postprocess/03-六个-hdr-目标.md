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
