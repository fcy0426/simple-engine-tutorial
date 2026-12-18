---
title: 参数如何从面板到达 shader
slug: 参数如何从面板到达-shader
chapter: postprocess
order: 11
summary: 后处理参数要穿过 RenderFeatures、ApplyRenderFeatures()、PostProcessSettings、push/UBO 与 shader 五站；本页用 motion blur 的真实源码走完一遍，并给出新增参数的最小改动集。
sources:
  - shaders/sw_modules/hdr_bloom/bright.slang:1-61
  - src/render/render_features.h:1-216
  - src/render/renderer_core.cpp:518-542
  - src/renderer/postprocess/post_process_manager.h:1-259
  - src/renderer/postprocess/post_process_manager.cpp:826-851
---
以 Bloom 为例（下面是数据流示意，不是源码片段）：

```text
ImGui slider → RenderFeatures.bloomThreshold
            → Renderer::ApplyRenderFeatures()
            → PostProcessManager::settings.bloomThreshold
            → render(): BrightPush{ threshold = settings.bloomThreshold, ... }
            → pushConstants → bright.slang
```

SSAO、DOF、exposure、tonemapOp 都遵循同一条路径。`RenderFeatures` 是持久/可序列化的用户意图，`PostProcessSettings` 是“这一帧要传给 manager 的解析结果”，两部分不是同一个结构，但每帧保持同步。

如果你新增一个后处理参数，至少需要改四处：`RenderFeatures`、`Renderer::ApplyRenderFeatures()`、`PostProcessSettings`、manager 的 push/UBO——否则就会得到一个“UI 里存在但不生效”的滑杆。这个检查表会在第 17 章扩展指南中再次出现。

## 用 Motion Blur 核对每一层

1. **UI 意图**：Renderer 面板里的 motion blur 开关、strength 与 samples 写进 `RenderFeatures`，它既没有直接调用 pass，也没有直接写 post manager。
2. **每帧镜像**：`ApplyRenderFeatures()` 把 `renderFeatures` 的字段复制到 `PostProcessManager::settings`（下面的真实代码）。
3. **Pass 输入**：`PostProcessManager::render()` 检查 `motionBlurEnabled`、`m_mbReady`、深度可用与 `HasFrameViewProj()`，然后构造 `MotionBlurUbo`；strength 取 max(,0)，samples clamp 到 2–16。
4. **Shader 消费**：`motion_blur.slang` 读取 UBO，用 prevViewProj/invViewProj 重建并重投影。
5. **数据层分工**：`RenderFeatures` 是持久的用户意图；`PostProcessSettings` 是这一帧给 manager 的解析值；UBO/push 是 GPU 端实际布局；shader 只读最后一层。任一层的字段没接上，就会出现“UI 里在、但画面不变”。

```cpp title="src/render/renderer_core.cpp（第 518–542 行：RenderFeatures → PostProcessSettings）"
	{
		auto &s = ppm->settings;
		s.hdrBloomEnabled = renderFeatures.bloom;
		s.dofEnabled      = renderFeatures.dof;
		s.ssaoEnabled     = renderFeatures.ssao;
		s.exposure        = renderFeatures.exposure;
		s.bloomThreshold  = renderFeatures.bloomThreshold;
		s.bloomIntensity  = renderFeatures.bloomIntensity;
		s.bloomSpread     = renderFeatures.bloomSpread;
		s.bloomIterations = renderFeatures.bloomIterations;
		s.tonemapOp       = renderFeatures.tonemapOp;
		s.ssaoRadius      = renderFeatures.ssaoRadius;
		s.ssaoBias        = renderFeatures.ssaoBias;
		s.ssaoIntensity   = renderFeatures.ssaoIntensity;
		s.focusDistance   = renderFeatures.focusDistance;
		s.focusRange      = renderFeatures.focusRange;
		s.bokehRadius     = renderFeatures.bokehRadius;
		// Motion blur (camera reprojection). The pass itself is mounted in
		// PostProcessManager::render(); the matrices come from SetFrameViewProj().
		// 运动模糊（相机重投影）。Pass 挂在 PostProcessManager::render() 里，
		// 矩阵来自 SetFrameViewProj()。
		s.motionBlurEnabled  = renderFeatures.motionBlur;
		s.motionBlurStrength = renderFeatures.motionBlurStrength;
		s.motionBlurSamples  = renderFeatures.motionBlurSamples;
	}
```

## 新增一个后处理参数的最小改动集

1. 在 `RenderFeatures` 加字段与默认值；
2. 在 UI 面板写这个字段；
3. 在 `ApplyRenderFeatures()` 把它复制到 `PostProcessSettings`；
4. 在 `PostProcessManager::render()` 把它写进对应的 push/UBO；
5. 在 Slang 的 push/UBO 结构增加同类型字段并保持布局/对齐；
6. 在 shader 里消费它；
7. 用固定场景的截图与开关对比验证。

这七步在 [扩展指南的“新增一个渲染开关/参数”](extension-guide/03-菜谱-2新增一个渲染开关参数.md) 中会再次出现；如果只改了前两步，最后得到的通常是一个“能拖但没有效果”的滑杆。
