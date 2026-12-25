---
title: 附录：Opacity Micromaps 课程模块
slug: omm
order: 18
part: 附录
summary: Alpha 遮罩植被与栅栏为什么让光追阴影变慢？Opacity Micromaps 用硬件 2-bit 状态替代逐候选 alpha 测试。本附录拆开 Courses/ 里的三阶段构建器、集成接缝与当前接线状态。
level: 深入
tags: [OMM, RayQuery, 课程模块, Vulkan扩展]
sources:
  - Courses/README.adoc:1-154
  - Courses/opacity_micromap_builder.h:1-285
  - Courses/opacity_micromap_builder.cpp:242-265, 347-450, 471-912
  - Courses/omm_integration.h:1-114
  - Courses/omm_integration.cpp:1-234
  - Courses/omm_imgui_panel.cpp:1-237
  - src/render/renderer_ray_query.cpp:395-421
  - shaders/raytracing/ray_query.slang:19-19, 1020-1023, 1952-2431
  - CMakeLists.txt:1-1186
---
官方 SIGGRAPH 2026 课程覆盖了 Vulkan 的新扩展与最佳实践，其中就包括 **Opacity Micromaps（OMM）**。SimpleEngine 在 `Courses/` 目录下放了一个对应的课程模块，目标是把 OMM 接到已有的 Ray Query 阴影路径里。这个附录解释它要解决什么问题、三阶段构建怎么做、引擎接口如何预留，以及**一个必须诚实说明的接线现状**。

> [!OPTIONAL] 当前状态：可选扩展，主线未接通
> 当前主线只把 `Courses/` 下的 OMM C++ 源码编进构建：没有实例化 `OmmIntegration`、没有注册 micromap provider、没有填 `useOpacityMicromapShadows`，工程里也没有给 `ray_query.slang` 声明 `SPV_KHR_opacity_micromap` 执行模式。默认运行不会获得 OMM 加速，阴影仍走候选 alpha 测试。

## 章导读：一个“已编译但未启用”的课程模块

官方 Opacity Micromaps mini course 从 [Introduction](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Courses/Opacity_Micromaps/00_introduction.html)、[Why alpha testing is expensive](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Courses/Opacity_Micromaps/02_why_alpha_testing_is_expensive.html) 到 [Implementation overview](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Courses/Opacity_Micromaps/05_implementation_overview.html) 讲一条完整路线：alpha-masked 几何让候选命中变贵；OMM 用微三角形描述透明度，让硬件遍历少做候选采样。SimpleEngine 的仓库里也有 builder、OmmIntegration 与一些接口，但**主线没有实例化 OmmIntegration、没注册 provider、没写 UBO 开关，也没有 OMM 执行模式的 shader**；当前 Ray Query 仍走候选 alpha 测试。这份附录就是用来区分“有模块/可编译”和“实际接线”的。

读法：[问题](omm/01-问题alpha-masked-几何让任何命中变贵.md) → [三阶段构建器](omm/02-三阶段构建器.md) → [集成接缝](omm/03-集成接缝ommintegration-与-renderer-的预留接口.md) → [设备与构建开关](omm/04-设备与构建开关.md) → [验证与观察](omm/05-验证与观察.md) → [附录小结](omm/06-附录小结.md)。先修是 Ray Query 候选循环、BLAS/TLAS、alpha 纹理与设备扩展；否则会把 builder 的函数名当成实际效果。官方课程是一个讲解 OMM 的好起点，但它的示例实现与本仓库的 OmmIntegration 签名/接线时机并不完全等价，以当前代码为准。

本引擎尚未采用 OMM，也没有 any-hit ray tracing pipeline；它保留的是候选 alpha 测试 fallback。未来要启用需要：设备/扩展检查、显式创建集成对象、provider、贴图后 buildMicromaps、UBO 开关、SPIR-V execution mode、回到候选的降级路径，以及开/关截图与性能对比。COMPARE 框中的其它 alpha 近似（any-hit、alpha-to-coverage、随机测试）是通用背景；不要把它们当本仓库功能。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“问题：alpha-masked 几何让“任何命中”变贵”到“附录小结”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="omm-问题alpha-masked-几何让任何命中变贵.html"><b><span class="num">01</span>问题：alpha-masked 几何让“任何命中”变贵</b><small>Ray Query 没有 any-hit shader。对于带 alpha 遮罩的植被、铁栅栏、布幔，ray query 的候选三角形循环必须在 shader 里逐候选采样 base colour…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="omm-三阶段构建器.html"><b><span class="num">02</span>三阶段构建器</b><small>Courses/opacity_micromap_builder.* 的注释把实现拆成三个阶段：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="omm-集成接缝ommintegration-与-renderer-的预留接口.html"><b><span class="num">03</span>集成接缝：OmmIntegration 与 Renderer 的预留接口</b><small>Courses/omm_integration.* 是课程模块与引擎之间的薄封装，设计职责是：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="omm-设备与构建开关.html"><b><span class="num">04</span>设备与构建开关</b><small>编译：ENABLE_COURSE_OPACITY_MICROMAPS 默认 ON；它只把 Courses/ 下的 C++ 源文件编进 SimpleEngine。仓库目前没有 OMM 课程 shad…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="omm-验证与观察.html"><b><span class="num">05</span>验证与观察</b><small>一致性：关闭/开启 OMM，阴影轮廓在 alpha 遮罩边缘应基本一致；UNKNOWN 的微三角形仍走候选，所以不会出现“镂空消失”或“实心阴影”； 统计：OMM 面板显示建了多少个 microm…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="omm-附录小结.html"><b><span class="num">06</span>附录小结</b><small>OMM 的算法早已存在，但当前主线只编译了模块；本页把真正启用它所需的接线顺序、验收证据和常见误判整理成清单。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。先理解 alpha-masked 候选成本，再读三阶段构建、集成接缝、设备/构建开关和验证；最后确认“有模块但未启用”的边界。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
