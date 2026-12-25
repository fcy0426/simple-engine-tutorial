---
title: 环境光遮蔽：SSAO 的实现
slug: ssao
order: 7
part: 渲染
summary: 没有 G-Buffer 的前向渲染里，SSAO 怎么拿到位置与法线？深度约定错一步为什么整项效果就“几乎不起作用”？这一章逐行拆开 20 样本半球核、4×4 旋转、5×5 模糊与两条路径的深度来源。
level: 深入
tags: [SSAO, 环境光遮蔽, 后处理]
sources:
  - shaders/sw_modules/ssao/ssao.slang:1-261
  - shaders/sw_modules/ssao/ssao_blur.slang:1-74
  - src/renderer/postprocess/post_process_manager.cpp:135-182, 329-437, 575-1042
  - src/renderer/postprocess/post_process_manager.h:1-259
  - src/render/render_features.h:1-216
  - src/render/renderer_core.cpp:487-543
---
环境光遮蔽（Ambient Occlusion，AO）描述的是“一个点能从半球里接收到多少环境光”。最朴素的近似是：在该点法线朝向的半球内撒一组方向，向场景发射线，看有多少条在很短的距离内被挡住。Screen-Space AO（SSAO）把“向场景发射线”换成“采样屏幕上的深度缓冲”：**只用当前帧的深度和法线来近似周围 geometries 对一点的遮挡**。它不是全局光照，但很便宜，能立刻让墙角、砖缝和物体接触面“落地”。

SimpleEngine 的 SSAO 是一个很有意思的案例：它经历了“没有法线 → 误判掠射面 → 深度约定用了 Vulkan 的 [0,1] 而不是引擎实际的 GL 投影 → 光栅模式下整项几乎不起作用”这条完整的踩坑链。最后留下的实现是一个教科书式的屏幕空间半球核，但它对深度约定的处理非常值得细看。

## 章导读：从深度开始的“接触阴影”

官方主教程并没有 SSAO 专章；它的 [Depth buffering](https://docs.vulkan.org/tutorial/latest/07_Depth_buffering.html) 给出深度缓冲，[Lighting implementation](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Lighting_Materials/04_lighting_implementation.html) 给出发光与 BRDF，[Multisampling](https://docs.vulkan.org/tutorial/latest/10_Multisampling.html) 解释覆盖采样。SSAO 就是把这些基础拼成一个屏幕空间近似：**用当前帧深度重建位置/法线，在半球里取方向，把样本投回屏幕比较遮挡，再模糊并乘到颜色上**。LearnOpenGL 的 [SSAO 章节](https://learnopengl.com/Advanced-Lighting/SSAO) 可作为另一门教程的对照，但它的实现/约定不应当作本仓库的源码。

本章先理论再实操：01 讲它在帧里的位置；02 解释没有 G-Buffer 时依靠深度重建；03 给参数/输入；04–07 是四个核心步骤；08 用一个具体帧串起来；09–11 是局限、调参和 Ray Query 关系；12 汇总。推荐逐节读，因为 04 的坐标约定、05 的半球核、06 的投影和 07 的去噪组成一个因果链，跳去哪一步都会让后面看起来“神秘”。

本引擎当前是 **20 样本半球 + 4×4 旋转表 + 5×5 高斯去噪 + 整幅 HDR 颜色乘子**，没有 temporal、双边滤波、HBAO/GTAO 或 RTAO。它便宜、可读、被主动调过深度约定；但会压暗直接光，屏幕边缘/遮挡外会缺信息，法线也由导数重建。未来若更物理，要把 AO 送到材质环境项、加上历史缓冲或改用真实遮蔽。其它路线（GTAO、RTAO、体素 AO 等）只在 COMPARE 框中作为背景；未在本引擎实装。

<!-- raw -->
<figure class="diagram diagram-roadmap">
  <div class="diagram-head"><span class="diagram-kicker">CHAPTER FLOW · 章导读</span><strong class="diagram-title">本章阅读流程：从“它在帧里的位置”到“总结”</strong></div>
  <div class="flow">
  <a class="flow-step hot" href="ssao-它在帧里的位置.html"><b><span class="num">01</span>它在帧里的位置</b><small>SSAO 是共享后处理链的 0a 步，在 3D 输出与可用深度存在后执行；它拥有独立 HDR 目标，去噪后再被 DOF/Bloom 读取。本页给出一张位置图和源码定位顺序。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-为什么没有-g-buffer-也能做.html"><b><span class="num">02</span>为什么没有 G-Buffer 也能做</b><small>SSAO 通常从 G-Buffer 读视空间位置和法线。SimpleEngine 的主线仍是前向渲染，没有 G-Buffer，因此这两个量必须从深度重建：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-ssao-的参数和输入.html"><b><span class="num">03</span>SSAO 的参数和输入</b><small>把 SSAO 的每个 push constant 对应回 RenderFeatures、PostProcessSettings 与 shader 里的用途；本页同时给出 112 字节布局和一次调参…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-第一步把深度变成位置.html"><b><span class="num">04</span>第一步：把深度变成位置</b><small>这是整段代码里最容易弄错的地方。引擎用 glm::perspective 构造投影且没有定义 GLM_FORCE_DEPTH_ZERO_TO_ONE，所以其裁剪空间 z 在 [-1, 1]（GL …</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-第二步构造半球核.html"><b><span class="num">05</span>第二步：构造半球核</b><small>ssao.slang 不依赖噪声纹理，而是直接循环 20 个样本：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-第三步把样本投回屏幕.html"><b><span class="num">06</span>第三步：把样本投回屏幕</b><small>光栅 GPU 上没有任意视角的投影矩阵，但这里只对当前相机投影投影，因此只需 invProj 的对角元素：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-第四步去噪并乘回颜色.html"><b><span class="num">07</span>第四步：去噪并乘回颜色</b><small>ssao_blur.slang 是一个 5×5 高斯：</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-一个具体的帧两条路径下的-ssao-参数.html"><b><span class="num">08</span>一个具体的帧：两条路径下的 SSAO 参数</b><small>把一帧里 SSAO 的输入、push constant、输出目标与后续读取关系按顺序串起来，并对照两条渲染路径的深度差异。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-局限与可改进方向.html"><b><span class="num">09</span>局限与可改进方向</b><small>SSAO 只采样当前帧的深度缓冲。屏幕外的遮挡物、背面或被其他物体挡住的环境遮蔽当然看不见；屏幕边缘的样本也可能因为投影越界被直接跳过。这是 SSAO 的固有性质，不是 bug。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-动手做调参观察清单.html"><b><span class="num">10</span>动手做：调参观察清单</b><small>打开 SSAO，把半径从 0.22 拉到 0.8：观察大尺度压暗是否让画面“脏”。半径扩大并不一定更好，AO 不是阴影。 把强度调到 2.0：平面本身会被 rangeCheck 和 bias 保护…</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-与-ray-query-的微妙关系.html"><b><span class="num">11</span>与 Ray Query 的微妙关系</b><small>Ray Query 已经有真实射线，SSAO 仍有用：它提供便宜的接触遮蔽；但当 GI/NEE 打开时，整幅 HDR 乘子会与真实遮蔽叠加；本页给出三种配置和验证方法。</small></a><span class="flow-arrow" aria-hidden="true">→</span>
  <a class="flow-step" href="ssao-总结.html"><b><span class="num">12</span>总结</b><small>用一页收束 SSAO：20 样本半球、深度重建、4×4 旋转与 5×5 去噪各解决什么问题，并给出可以直接用来检验自己理解的复习题。</small></a>
  </div>
  <figcaption><b>怎么读这张图：</b>每个圆角框都是可点击的小节页面，编号与本章目录一致；箭头是建议的先后阅读关系，不是运行时调用链，也不是说每一节都必须严格串行。先定位 SSAO 在帧里的位置，再沿“深度→位置→半球核→屏幕投影→去噪”读四个核心步骤；后四节做局限、调参与 Ray Query 对照。先读框里的摘要再决定是否跳读；如果某个概念还不熟，回到官方教程的对应章节补先修，不要只记名词。</figcaption>
</figure>
<!-- /raw -->

<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
