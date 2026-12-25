---
title: GPU 时间戳与性能面板
slug: gpu-时间戳与性能面板
chapter: debugging
order: 5
summary: FPS 受垂直同步影响，不能代表 GPU 成本。引擎用 Vulkan timestamp query 围绕后处理链做计时：
sources:
  - src/render/renderer_rendering.cpp:1523-1688, 1830-1994
---
FPS 受垂直同步影响，不能代表 GPU 成本。引擎用 Vulkan timestamp query 围绕后处理链做计时：

```cpp title="renderer_rendering.cpp：测量纯 GPU 时间（示意）"
PollPostChainTimer();        // 回收即将复用帧槽的计时
...
BeginPostChainTimer(commandBuffers[currentFrame]); // 写 timestamp
// post process manager render ...
```

计时结果写入性能统计面板（`PerformanceStatsPanel`），包括 frameTimeMs、fps、实例/剔除计数、drawCalls、显存估算以及 `gpuCullTimeMs / bloomTimeMs / ssaoTimeMs`。不同版本里这些字段是否全部有真实更新会不同，读面板时以代码为准。

## 性能排查的顺序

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

## 从官方教程走到这一页

官方 [Debugging](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Tooling/03_debugging_and_renderdoc.html) 与 [Synchronization](https://docs.vulkan.org/tutorial/latest/Synchronization/introduction.html) 有 GPU 同步/性能概念；本页用 Vulkan timestamp query 围绕后处理链计时，并用面板显示 GPU 时间。先修是 timestamp/queue 与帧提交关系。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **FPS/CPU 帧时间**：易得，但受垂直同步、加载、UI 等影响，不是 GPU 成本；
> - **GPU timestamp（本页）**：能测某个阶段的 GPU 时间，但只有你包住的范围；不能解释 CPU 等待/别处 GPU 开销；
> - **GPU 性能计数器（Nsight 等）**：详细，但工具依赖、重放/开销；本引擎没有内置硬件计数器。
>
> **为什么本引擎没有采用、会遇到什么**：当前 timestamp 只覆盖后处理链，不是整帧；GPU 时间与 FPS 的差异还会被 vsync/等待/呈现影响。性能面板里某些字段可能没有真实更新/有估算；没有统一的帧级耗时分段、没有 benchmark 脚本。看数字时要先知道它测量了什么。


> [!FUTURE] 如果继续扩展这个引擎
> 可以在主要 pass 加 timestamps 并加记录、导出每帧报告；要先处理可用队列/时基/查询池与读取延迟。当前仅局部后处理计时。

## 读完自检

- 为什么 GPU 时间低而 FPS 仍低，并不矛盾？
- 你看到的 gpuTime 指的是整帧、渲染还是后处理？

## 回到代码：按这个顺序

1. 在 `src/render/renderer_rendering.cpp` 与 `renderer_core.cpp` 搜 timestamp query pool 的 begin/end 和读取；在 UI 中找性能面板。
2. 看它是 CPU 帧时间还是每 pass GPU 时间，确认有没有等待 GPU 造成的偏置；用固定场景和同一模式采集。
3. 若读数异常，先确认加载/纹理上传是否结束、时间单位与帧号；要加新计时，沿现有“写入 timestamp → resolve/readback → UI”链路接，不要阻塞重置全屏计时。
