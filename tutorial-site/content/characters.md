---
title: 角色：蒙皮、动画状态与物理
slug: characters
order: 11
part: 系统
summary: 一个角色不只是“会动的网格”。从 glTF 骨架、姿态图、蒙皮调色板到计算着色器、Jolt CharacterVirtual、布娃娃和第三人称相机，这一章串起完整的角色帧顺序。
level: 深入
tags: [角色, 蒙皮, 动画, Jolt, 布娃娃]
sources:
  - src/character/character_system.h:76-1159
  - src/character/character_system.cpp:3104-3216, 4085-4160, 4948-6642, 6799-7360, 7500-7563, 7677-8636
  - src/character/character_document.h:1-176
  - src/character/character_view.h:1-390
  - src/scene/animation_component.h:1-366
  - src/scene/animation_component.cpp:90-136
  - src/render/character_render.cpp:464-611, 695-709
  - shaders/character/skinning.comp.slang:1-158
  - src/scene/skeleton.cpp:1-384
  - src/scene/gltf_extras.cpp:187-263, 280-393
---
> [!NOTE] 本章的实现边界
> 当前主线已接入骨架、姿态图、动画混合、morph、计算蒙皮、Jolt `CharacterVirtual`、布娃娃与相机接管；**程序化 IK / 落脚 / 注视只有扩展回调挂点，没有实现，也没有被主线注册**。

角色管线是 SimpleEngine 里耦合最多的子系统之一：它同时读 glTF、驱动动画、向物理提交由自身顶点构成的碰撞凸包、在 GPU 上做形变、给光栅提供顶点缓冲、给 Ray Query 提供可 refit 的 BLAS，还要让第一/第三人称相机和编辑器面板保持一致。理解它的最好方式不是逐个文件读，而是记住**所有权分层**与**每帧的固定顺序**。

## 章导读：角色是“数据 + 两台机器”的合作

官方 [Advanced glTF](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/introduction.html) 课程把骨骼蒙皮、物理、程序化动画分开讲；[Animations](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Loading_Models/08_animations.html) 从加载模型的角度接入动画。SimpleEngine 的角色是这些内容的工程组合：glTF 骨架与蒙皮权重、CPU 姿态图求值、GPU compute 蒙皮、Jolt CharacterVirtual/布娃娃、第三人称相机，以及编辑器请求/持久化。任何一个环节只懂局部，都会在“角色不动”“悬空”“T-pose”“对象被销毁”之间迷路。先修是 glTF、骨骼层级、矩阵、GPU compute、Jolt 碰撞以及帧边界。

读法：[谁拥有角色](characters/01-谁拥有角色.md) 先确定所有权与资源生命周期；[从 glTF 到骨架蒙皮](characters/02-从-gltf-到骨架蒙皮和形变数据.md) 读数据；[姿态图](characters/03-姿态图一帧内的动画求值.md) 读 CPU 求值；[动画状态由谁决定](characters/04-动画状态由谁决定.md) 读 states.json/脚本；[GPU 蒙皮](characters/05-gpu计算蒙皮与共享顶点缓冲.md) 读 dispatch 与共享顶点；[物理](characters/06-物理charactervirtual-与布娃娃.md) 读 CharacterVirtual/布娃娃；[设计文档差异](characters/07-设计文档与当前代码的差异.md) 区分计划与实现；[最小验证流程](characters/08-最小验证流程.md) 把观察串成闭环。建议按顺序，尤其不要在 02/03 之前直接跳去调物理。

需要特别记住的边界：**程序化 IK/落脚/注视只有接口或被文档提到，当前主线没有注册实现**；物理用 Jolt 的 CharacterVirtual，布娃娃需状态切换，和自研 GPU PhysicsSystem 是两个世界；当前是线性蒙皮，不是 DQS；GPU 蒙皮的顶点缓冲要同时供光栅与 Ray Query 的 BLAS refit。未来可做程序化 IK、DQS、动画事件、播放图或资产热重载，但都要先处理姿态图/世界矩阵/碰撞和双路径同步。以上为展望；其它方法仅在 COMPARE 中作为通用背景。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“谁拥有角色”到“最小验证流程”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="characters-谁拥有角色.html"><b><span class="num">01</span>谁拥有角色</b><small>角色数据分成记录、系统与编辑器三层；本页说明谁拥有记录、谁能在帧边界改世界，以及一次 spawn/despawn 请求如何从面板走到实体生命周期。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="characters-从-gltf-到骨架蒙皮和形变数据.html"><b><span class="num">02</span>从 glTF 到骨架、蒙皮和形变数据</b><small>加载一个角色资产时，LoadGLTFModel() 与 build_skeleton_asset() 会产出：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="characters-姿态图一帧内的动画求值.html"><b><span class="num">03</span>姿态图：一帧内的动画求值</b><small>AnimationComponent 是角色实体上的组件。它维护一份由节点组成的姿态图，并按以下顺序求值：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="characters-动画状态由谁决定.html"><b><span class="num">04</span>动画状态由谁决定</b><small>引擎本身不再写死“蹲、趴、走”等玩法词。CharacterSystem::update() 把状态交给项目数据：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="characters-gpu计算蒙皮与共享顶点缓冲.html"><b><span class="num">05</span>GPU：计算蒙皮与共享顶点缓冲</b><small>CharacterRenderer 为每个可变形网格维护一组 GPU 资源：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="characters-物理charactervirtual-与布娃娃.html"><b><span class="num">06</span>物理：CharacterVirtual 与布娃娃</b><small>当前角色控制器基于 Jolt 的 CharacterVirtual：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="characters-设计文档与当前代码的差异.html"><b><span class="num">07</span>设计文档与当前代码的差异</b><small>docs/character_pipeline.md 参考官方 Advanced glTF 系列，写了 CCD / FABRIK / 足部贴合 / look-at / 物理倾斜等程序化层，并引用了…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="characters-最小验证流程.html"><b><span class="num">08</span>最小验证流程</b><small>启动 --scene=sponza，在 Character 面板加载 Assets/characters/Fox.glb 并 spawn； 观察角色是否出现、是否有动画；看日志中的 [Charac…</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。先定所有权，再读 glTF 骨架与动画数据、姿态图、状态决策、GPU 蒙皮、Jolt 物理、文档差异和最小验证。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
