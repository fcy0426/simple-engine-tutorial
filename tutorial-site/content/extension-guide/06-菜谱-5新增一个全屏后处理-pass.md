---
title: 菜谱 5：新增一个全屏后处理 Pass
slug: 菜谱-5新增一个全屏后处理-pass
chapter: extension-guide
order: 6
summary: 以 PostProcessManager 的结构为例：
sources:
  - src/renderer/postprocess/post_process_manager.cpp:36-182, 329-362, 575-1042
---
以 `PostProcessManager` 的结构为例：

1. **资源**：决定输出目标格式与尺寸（通常 RGBA16F 全分辨率；与 `m_hdr` 现有六个目标错开分配）。若需要深度输入，明确它来自光栅深度附件还是 Ray Query 线性深度，并让 shader 支持 `linearize` / `depthIsLinear` 标志；
2. **着色器**：用全屏三角形生成顶点，避免顶点缓冲；在 `PostProcessManager::createPipelines()` 中用 `FullscreenPass::create(...)` 构建 pipeline layout 与 descriptor set layout；
3. **描述符**：按输入数量分配单输入/双输入/颜色+深度 set；每帧输入图像变化时，在 `render()` 里安全更新 descriptor（不要用 in-flight 帧共享的 set 做未同步写入）；
4. **插入位置**：明确它在 SSAO/DOF/运动模糊/Bloom/sharpView 链中的位置，并把 `sharpView` 指向新目标，避免与已有目标的 read/write 冲突；
5. **布局与同步**：渲染前确保目标为 `COLOR_ATTACHMENT_OPTIMAL`，读完转 `SHADER_READ_ONLY_OPTIMAL`；源与目标不得是同一张图；用 `vk::ImageMemoryBarrier2`；
6. **参数**：放入 `PostProcessSettings`，由 `RenderFeatures` 同步；参数用 push constant 或专用 UBO；
7. **UI**：开关与参数滑杆写 `RenderFeatures`；确保两条路径共享这个 Pass；
8. **验收**：
   - 单独启用/关闭，画面变化符合预期；关闭时不影响其它效果；
   - 与 SSAO/DOF/Bloom 同帧叠加时目标不互相覆盖（参考 SSAO 与 DOF 共目标的历史 bug）；
   - 验证层无布局/同步错误；交换链 resize 后资源重建不崩；
   - 切 Ray Query 时用正确的深度来源。


下面的片段来自当前后处理链，新增 Pass 时可以照它的接口形状写：

```cpp title="src/renderer/postprocess/post_process_manager.cpp（第 329–362 行：现有全屏 Pass 的创建）"
void PostProcessManager::createPipelines()
{
    m_brightPass.create(
        *m_device, "shaders/sw_modules/hdr_bloom/bright.spv", {*m_singleInputLayout},
        vk::Format::eR16G16B16A16Sfloat, sizeof(float) * 4);
    m_blurPass.create(
        *m_device, "shaders/sw_modules/hdr_bloom/blur.spv", {*m_singleInputLayout},
        vk::Format::eR16G16B16A16Sfloat, sizeof(float) * 5);
    m_compositePass.create(
        *m_device, "shaders/sw_modules/hdr_bloom/bloom_composite.spv", {*m_doubleInputLayout},
        m_renderer->GetSwapChainImageFormat(), sizeof(float) * 6);
    // SSAO uses the same colour+depth layout as DOF. Its push block is the eight
    // scalars that describe the kernel plus the inverse (flipped) projection used
    // to rebuild view-space positions (see shaders/sw_modules/ssao/ssao.slang).
    // SSAO 复用与 DOF 相同的"颜色+深度"布局；push 块由 8 个标量加一张逆投影矩阵组成。
    struct SsaoPush
    {
        float texelSizeX, texelSizeY, radiusWorld, bias;
        float nearZ, farZ, linearize, intensity;
        float _pad0, _pad1, _pad2, _pad3;
        glm::mat4 invProj;
    };
    m_ssaoPass.create(
        *m_device, "shaders/sw_modules/ssao/ssao.spv", {*m_colorDepthLayout},
        vk::Format::eR16G16B16A16Sfloat, sizeof(SsaoPush));
    // Denoise: (AO term, scene colour) -> HDR F. Four floats of push constants.
    // 去噪：输入（遮蔽项, 场景颜色），push 常量四个 float。
    m_ssaoBlurPass.create(
        *m_device, "shaders/sw_modules/ssao/ssao_blur.spv", {*m_doubleInputLayout},
        vk::Format::eR16G16B16A16Sfloat, sizeof(float) * 4);
    m_dofPass.create(
        *m_device, "shaders/sw_modules/dof/dof.spv", {*m_colorDepthLayout},
        vk::Format::eR16G16B16A16Sfloat, sizeof(float) * 8);
}
```

```slang title="shaders/sw_modules/hdr_bloom/bright.slang（第 47–61 行：一个最小的全屏 PSMain）"
[shader("fragment")] float4 PSMain(VSOut i) : SV_TARGET
{
    float3 c = sceneColor.Sample(i.UV).rgb;
    float  l = luminance(c);

    // Soft knee around the threshold, canonical Unreal bloom approach.
    // 阈值附近的软膝过渡（Unreal Bloom 的标准做法）。
    float knee = pushConsts.threshold * pushConsts.softThreshold + 1e-5;
    float soft = l - pushConsts.threshold + knee;
    soft = clamp(soft, 0.0, 2.0 * knee);
    soft = soft * soft / (4.0 * knee + 1e-5);
    float contribution = max(soft, l - pushConsts.threshold) / max(l, 1e-5);

    return float4(c * contribution, 1.0);
}
```
