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
