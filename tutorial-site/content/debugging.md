---
title: 调试、性能与诊断
slug: debugging
order: 16
part: 工程
summary: 画面不对时先看验证层、RenderDoc / Nsight Graphics、截图与日志；帧率不对时用 GPU 时间戳与特性开关定位；设备丢失时用 Aftermath 和同步检查追根因。这一章是一份面向 SimpleEngine 的排障手册。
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

<!-- depth-expansion-v2 -->

## 章导读：先拿到证据，再改一行代码

官方 [Validation layers](https://docs.vulkan.org/tutorial/latest/03_Drawing_a_triangle/00_Setup/02_Validation_layers.html) 与 [Debugging and RenderDoc](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Tooling/03_debugging_and_renderdoc.html)、[Crash minidump](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Tooling/04_crash_minidump.html)、[Synchronization](https://docs.vulkan.org/tutorial/latest/Synchronization/introduction.html) 提供的是通用诊断工具箱；本仓库还增加了分前缀日志、SE_ 环境探针、固定帧截图、Aftermath 等本地入口。诊断的难点通常不是工具不够，而是没有按顺序固定输入和假设。本章按层读：[日志/启动探针](debugging/01-第一层日志与启动探针.md) → [验证层与同步](debugging/02-第二层vulkan-验证层与同步.md) → [RenderDoc/Nsight](debugging/03-第三层帧调试工具renderdoc-nsight-graphics.md) → [固定截图](debugging/04-第四层确定性的截图对比.md) → [GPU 时间戳](debugging/05-gpu-时间戳与性能面板.md) → [DeviceLost/Aftermath](debugging/06-devicelost-与-aftermath.md) → [崩溃报告/日志](debugging/07-崩溃报告与日志基础设施.md) → [目录与 git](debugging/08-目录与产物的-git-关系.md) → [排障清单](debugging/09-一份可复用的排障清单.md)。

先修是 Vulkan 验证层、帧槽/同步、图像布局和文件路径。当前工具的限制：没有完整 CPU/GPU 分段计时、自动截图基线比较、日志 schema、输入 trace、自动恢复 DeviceLost 或归档平台；GPU timestamp 只包后处理链。很多诊断是“人工 + 重跑”，不能把一次成功截图推广成所有场景。未来可以加 pass 级计时、固定场景基准、崩溃符号匹配和离线包。COMPARE 框中的其它工具/方法只是背景，不能当作已接的功能。

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
