---
title: 扩展指南：加场景、参数、面板与 Pass
slug: extension-guide
order: 17
part: 工程
summary: 把前 16 篇的知识落成可执行的“加功能”流程。按场景、开关、材质参数、桌面面板、后处理 Pass 与 Ray Query 功能分别给出改动顺序、安全点与验收方式。
level: 实用
tags: [扩展, 架构, 流程, 验收]
sources:
  - src/core/scene_descriptor.h:1-165
  - src/core/simple_engine_config.h:1-179
  - src/render/render_features.h:1-216
  - src/render/renderer_core.cpp:487-543
  - src/scene/pbr_overrides.h:1-398
  - src/scene/model_loader.h:51-359
  - src/scene/model_loader.cpp:578-1449
  - src/ui/editor_area_system.h:1-298
  - src/core/engine.cpp:3788-4585, 4942-5317, 5863-6046
  - src/renderer/postprocess/post_process_manager.cpp:36-182, 329-362, 575-1042
---

前面的章节解释“现在是怎么工作的”；这一篇回答“如果我要加东西，应该按什么顺序改”。SimpleEngine 的代码量大，但多数扩展都遵循同一组契约：**数据放在数据层，状态在帧边界改，GPU 数据经安全点上传，两条路径都验收。**

## 动手前先做的四件事

1. **确定唯一消费者**：你要改的数据最终被谁读取？UI 读取的字段与渲染器读取的字段是不是同一个？如果不是，先统一，否则会做出“拨了没反应”的开关。
2. **确定生效时间**：ImGui 绘制在 `Update` 的中段；物理/角色在它之前，渲染在它之后。对应消费者决定你的修改是本帧、下一帧还是下一个安全点生效。
3. **确定是两条路径还是独占能力**：Raster 与 Ray Query 都看得见的功能，必须满足第 4 篇的共享边界；只对一个路径有意义的能力，要在 UI 与文档里明确标注。
4. **先写验收**：哪张截图、哪条日志、哪种模式切换可以证明它工作？如果没有可验证的产物，不要开始改。

> [!DANGER] 别从旧文档抄清单
> `docs/` 里有不少“已实现/计划”与现状不一致的章节。判断一个扩展点是否可用，以编译通过、主循环调用、运行时日志与画面为准。

## 菜谱 1：新增一个场景

场景是数据，不是 `SwitchToScene` 里的一段分支。

1. **准备资产**：glTF + 贴图（推荐 KTX2）。如果资产带相机、灯光、扩展材质，加载器会按现有机制处理；
2. **加场景枚举与注册行**：同时更新 `src/core/engine.h` 的 `SceneMode` 与 `src/core/scene_descriptor.h` 的 `SceneId`（它们靠整数值对应，`SceneId` 的值必须与新 `SceneMode` 一致，并位于 `Count` 之前），在 `kScenes` 中加一行：
   - `name`、`gltf_path`；
   - `entity_tag`（场景切换时按 tag 卸载）；
   - `ray_query`（默认渲染路径）；
   - `use_asset_lights`、`use_asset_camera`、`hrtf_audio`；
   - 没有资产相机时的 `has_camera_seed` + 位置/欧拉角；
   - 内置 `environment` 默认值（程序化天空或 HDR 文件、ibl、光照强度）。
3. **启动页入口**：当前 `Engine::DrawDemoSelectionScreen()` 的卡片仍是手写数组（Sponza / Bistro / IBL Spheres），所以还需要在 `cards[]` 中加一项，否则只能通过命令行 `--scene` 启动。不要以为“注册表加了就自动出现在 UI”——这里就是文档与代码尚未完全统一的例子。
4. **自动化别名**：`--scene` 的解析函数（`ParseSceneArgument`）与 `SE_SCENE` 的环境处理都有各自的字符串映射；加上新名字，或至少记录它应被如何解析。
5. **验收**：
   - 直接启动/点击卡片都能加载；切换到这个场景再切走 2–3 次，实体不累积、旧碰撞体不残留；
   - Raster 与 Ray Query（若支持）各出一张截图；
   - 场景没有自带相机时，内置 seed 与视口宽高比正确；
   - 光照/environment 默认值生效，日志中没有缺失材质/纹理的警告。

> [!NOTE] 为什么要写 `entity_tag`
> 场景卸载用 tag 统一清理实体与它们的 GPU/物理/AS 资源。新增场景如果忘记 tag 或复用错误的 tag，切换时会清错对象或留下孤儿实体；表现为“物体越切越多”或“旧场景还在”。

## 菜谱 2：新增一个渲染开关/参数

以 `RenderFeatures` 为例：

1. 在 `src/render/render_features.h` 增加字段并给出合理默认值；在注释里说明语义、单位和与另一条路径的对应关系；
2. 在 `Renderer::ApplyRenderFeatures()` 中把它交给所有消费者——通常包括：
   - 光栅 UBO 的 `frameUboTemplate` / 每帧 UBO；
   - Ray Query UBO（如果光追也消费）；
   - `PostProcessManager::settings`（如果是后处理参数）；
   - 管线状态（如果影响 blend/depth/cull 等，只靠 uniform 不够）；
3. 如果它进入 UBO/材质表，更新对应的 C++ 结构体与 Slang 结构体，并加 `static_assert` 或显式 `[[vk::offset]]`；
4. 在面板（通常是 Renderer / Post-processing / SW Modules）加控件。控件只写 `RenderFeatures`；
5. 确认环境解析的先后顺序：如果字段由 `SceneEnvironment` 派生，必须由 `ApplyEnvironment()` 设置，UI 不应直接写；
6. 两条路径都验证，并检查关闭时画面是否与之前像素级一致（特性不应在关闭时改变结果）。

### 常见陷阱

- 开关只在光栅分支里被读取：切到 Ray Query 后失效；把读取移到共享入口或同时写 Ray Query 数据；
- `ApplyRenderFeatures()` 在帧开始调用，但 Panel 在 Update 中修改——通常本帧 Render 已能看到；但**角色/物理**在 Panel 之前执行，它们的请求会晚一帧；
- 只有 UI 与 lighting 读字段，而某处旧的局部副本还在用；以 `RenderFeatures` 为唯一来源，删除其它副本；
- 变更影响管线状态却没有重建/切换 pipeline variant；只更新 uniform 是无效的。

## 菜谱 3：新增一个可覆写材质参数

材质的参数表在 `src/scene/pbr_overrides.h`，渲染结构与 shader 布局是严格 ABI。完整步骤：

1. **登记参数**：`PbrParam` 枚举增加一项（放 `Count` 之前），`kPbrParams` 表增加一行：JSON 键、显示名、类型（Scalar/Colour/Toggle）、范围；表顺序必须与枚举一致（有 `static_assert` 检查）；
2. **给资产默认值**：`Material::AssetValue` 里为枚举返回对应字段；若是 glTF 扩展，在 `ProcessMaterials` 解析该扩展，并在 `Material` 中保存原始值（保持规范默认值）；
3. **选择打包位置**：
   - 若能在 128 字节 push constant 中放下，更新 `MaterialProperties`（C++）与 `PushConstants`（`common_types.slang`），加显式偏移与总长断言；
   - 否则放进逐实体 UBO 的 `matExt`/`matUv` 保留槽，或扩大 `MaterialData` 并同步 `static_assert`；
4. **两条路径都要打包**：光栅的 `ensureEntityMaterialCache()`、Ray Query 的 AS 构建/材质刷新函数；
5. **着色器消费**：`pbr.slang` 与 `ray_query.slang` 都实现同族公式；如果一条路径无法等价，UI 要说明或在参数表中排除（参考 volume 的处理）；
6. **编辑器**：材质面板由 `kPbrParams` 自动生成滑杆/颜色/开关；确认 Reset 与保存比较逻辑；
7. **持久化**：场景覆写 JSON 的读写由 `PbrMaterialOverrides` 的序列化负责；如果新增文件格式字段，更新读写两端并测试往返；
8. **验收**：资产未写该扩展时默认画面不变；覆写后两条路径都朝同一方向变化；保存→重开工程→恢复；属性面板 Reset 回到资产值。

> [!DANGER] 不要改 `common_types.slang` 而不改 `static_assert`
> 偏移错位不会导致编译失败，只会让颜色/高光悄悄错误。显式 `vk::offset` 与 `static_assert` 是这条 ABI 唯一的护栏。加字段后若发现 `static_assert` 失败，不要删断言“让它编过”，而要修正布局。

## 菜谱 4：新增一个编辑器面板

1. 在 `EditorAreaSystem` 注册 `AreaDesc`：选择六区之一（Center/Left/LeftBottom/Right/Bottom/BottomRight），设置 id、标题、顺序、默认可见、是否可关闭、菜单显示名；
2. 在面板绘制处（`ImGuiSystem` 或 Engine 的 UI 函数）调用 `prepareWindow(id)`，然后 `ImGui::Begin(title, openFlag)`；把打开状态绑定到外部 bool（`attachOpenFlag`）可让菜单/F10/关闭按钮共享同一状态；
3. 面板内只读副本，发出请求：
   - 修改材质 → 写 `Material::overrides` 并标脏；
   - 生成/删除角色或道具 → `CharacterRequests` / 专用请求；
   - 加载资产 → `AssetImportService::request()`；
   - 修改环境 → `SceneEnvironment` + `MarkEnvironmentDirty()`；
4. 不要绘制 3D 到面板外，不要直接写 GPU 资源，不要使用在帧中可能被删的 `Entity*`；
5. 验收：布局重启后恢复；关闭再打开状态一致；在加载中/场景切换中打开不会崩溃；请求在下一帧生效且只执行一次。

> [!TIP] 对话框与浮层放最后
> 新建/打开工程、保存询问放在 `post_ui_callback`，初始保存在项目对话框中；放置更早会被加载浮层/其他面板盖住。模态对话框还需要让输入路径提前返回。

## 菜谱 5：新增一个全屏后处理 Pass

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
## 菜谱 6：新增一个 Ray Query 可见的动态几何/效果

动态几何进入 Ray Query 需要“两条链 + 一个请求”：

1. **CPU/GPU 数据链**：本帧把新顶点/实例数据写入 GPU（或 compute 输出）；
2. **加速结构链**：调用 `RequestAccelerationStructureBuild` 或 `refitTopLevelAS` / `refitSkinnedBLAS`；等待 TLAS 有效；选择 build 还是 update 取决于结构是否可以 refit；
3. **共享入口**：把与本功能相关的 compute dispatch 放在两条路径分岔之前，并带上加载门控（见第 4 篇）；
4. **材质**：若新几何使用现有材质，通过 `materialIndexToName` 解析并更新材质表；若新增材质属性，走菜谱 3；
5. **纯光栅叠加**：若效果本身无法进 TLAS（billboard、UI、粒子），在 Ray Query 输出作为颜色附件时或无深度合成里叠加，且不要绑定不兼容的深度图；
6. **验收**：Raster 与 Ray Query 均可见；移动/缩放/重建后实例序号与材质映射正确；阴影与反射不出现幽灵。

## 架构红线

- **UI 不改世界**：面板只写请求；世界结构变更在帧边界执行。
- **GPU 资源只在安全点创建/销毁**：等待相关帧槽/实例完成；不要在一个还在录制的 command buffer 上改 descriptor。
- **所有开关唯一来源**：`RenderFeatures` 负责渲染；`SceneEnvironment` 负责天空/光照；`SceneDescriptor` 负责场景；不要在下层再造一份副本。
- **GPU ABI 有断言**：UBO/材质/参数块与 shader 对齐；无断言的新字段就可能悄悄错位。
- **共享入口与路径分支要分清**：必须两边生效的调用放在分岔前；只在一边实现时，用注释/UI/文档写明理由。
- **场景/资产/角色的生命周期由所有者管理**：删除走请求与清理路径，不持裸指针跨帧。

## Ray Query 一致性检查表（提交流程）

- [ ] Raster 下工作；
- [ ] Ray Query 下工作（切模式实测，不只看代码）；
- [ ] 共享入口或明确“仅光栅/仅光追”；
- [ ] 动态几何：CPU 数据链 + BLAS/TLAS refit 链；
- [ ] 加载门控（`IsLoading()` / `postLoadFrameCount`）；
- [ ] 无新增验证层错误；无新增 GPU DeviceLost/Aftermath dump；
- [ ] 两份截图（Raster/RQ）与关键日志；
- [ ] 切换场景 2–3 次、退出重启、存档恢复通过；
- [ ] 更新对应文档（包括本教程里“已实现/未接线”的描述）。

## 构建与运行的最低验收命令

```powershell title="Windows 示例"
cmake --build --preset x64-debug --parallel

# 脚本自检
$env:SE_SCRIPT_TEST="1"
.\out\build\x64-Debug\SimpleEngine.exe
Remove-Item Env:\SE_SCRIPT_TEST

# 固定场景截图
$env:SE_SCENE="sponza"; $env:SE_CAPTURE_FRAME="150"; $env:SE_CAPTURE_EXIT="1"
.\out\build\x64-Debug\SimpleEngine.exe
Remove-Item Env:\SE_SCENE, Env:\SE_CAPTURE_FRAME, Env:\SE_CAPTURE_EXIT

# Ray Query 同场景
$env:SE_SCENE="sponza"; $env:SE_RENDER_MODE="rt"; $env:SE_CAPTURE_FRAME="150"; $env:SE_CAPTURE_EXIT="1"
.\out\build\x64-Debug\SimpleEngine.exe
```

> [!NOTE] 环境变量的作用域
> PowerShell 里 `$env:...` 会持续到当前会话；用 `Remove-Item Env:...` 清理，或在新的子进程里设置。忘记清理会导致后续启动都带着旧参数，这不是引擎 bug。

## 最后的建议

这个仓库最有价值的部分不是某个特效，而是每条注释里记录的“为什么这样写、以前错在哪”。当你在扩展时，请保持同样的习惯：

- 在非显然的约束处写清“为什么”，并给出违反后会发生什么；
- 把数据来源、生效时机与生命周期写进代码；
- 在新的设计上先用最小可验证改动跑通一个场景，再扩展到其它场景与两条路径；
- 如果你发现文档与代码不一致，先修代码或修文档中的一方，不要留着第三种解释。

下一篇是附录：官方课程对应的 Opacity Micromaps 模块如何集成进这个引擎。

