---
title: Ray Query 深入：TLAS、二次射线与 GI
slug: ray-query
order: 9
part: 渲染
summary: 不写 ray generation shader，只用一个 compute shader 也能做路径追踪式着色。这一篇拆开 BLAS/TLAS、实例到材质的映射、候选三角形循环、反射/折射/色散、自发光三角形 NEE 与 à-trous GI 降噪。
level: 深入
tags: [RayQuery, BLAS, TLAS, GI, 光追]
sources:
  - src/render/renderer_ray_query.cpp:49-2060
  - src/render/renderer_rendering.cpp:1830-1994
  - src/render/renderer.h:293-439, 548-560
  - shaders/raytracing/ray_query.slang:19-19, 171-182, 557-704, 729-914, 1068-1756, 1952-2431
  - shaders/compute/gi_composite.comp.slang:1-120
  - shaders/common/shadow_utils.slang:1-257
  - shaders/common/common_types.slang:1-343
---

Ray Query（`VK_KHR_ray_query`）是 Vulkan 光线追踪里最“轻”的一种形式：不使用 ray tracing pipeline，不需要 shader binding table，而是在任意 shader（这里是 compute）里内联创建 `RayQuery` 对象，自己决定何时 `Proceed()`、何时提交命中。它把“求交”交给硬件加速结构，把“命中后去哪、怎么着色、要不要继续追”的控制权留在普通 shader 里，因此特别适合把已有的前向渲染器逐步改造成路径追踪器。

SimpleEngine 的 Ray Query 路径正是这样：**一个 8×8 线程组的 compute shader，输出线性 HDR 颜色与深度，之后接入与光栅完全相同的后处理链。**

> [!NOTE] 本章状态
> Ray Query 主路径已接入主线：BLAS/TLAS、二次射线、阴影、GI、TAA 代码等都在源码中。但 **TAA resolve 被 CPU 侧显式关闭**，**OMM 只是 `Courses/` 里的可选扩展且当前未初始化**；不要把这两项算作默认画面能力。

## 数据准备：BLAS、TLAS 与两张表

### BLAS：每个唯一网格一份

`Renderer::buildAccelerationStructures()` 遍历当前实体，按 `MeshComponent*` 去重后为每个唯一网格建一个 BLAS：

```cpp title="renderer_ray_query.cpp：BLAS 输入"
geometry.geometryType = vk::GeometryTypeKHR::eTriangles;
geometry.flags = ommPNext ? vk::GeometryFlagBitsKHR{} : vk::GeometryFlagBitsKHR::eOpaque;
geometry.geometry.triangles.vertexFormat  = vk::Format::eR32G32B32Sfloat;
geometry.geometry.triangles.vertexData    = vertexAddress;      // bufferDeviceAddress
geometry.geometry.triangles.vertexStride  = sizeof(Vertex);
geometry.geometry.triangles.maxVertex     = vertexCount;
geometry.geometry.triangles.indexData     = indexAddress;
```

- 顶点和索引不是通过 buffer 描述符，而是通过 **buffer device address** 给求交单元；shader 侧也直接用地址解引用顶点/索引来在命中后读取属性。
- 普通不透明网格标记为 `eOpaque`，允许求交单元对最近命中直接提交；代码为 OMM 预留了条件分支（`ommPNext ? ... : eOpaque`），但当前主线没有注册 provider，`ommPNext` 实际为 `nullptr`。
- 可变形网格（蒙皮、morph）额外带 `eAllowUpdate`，以支持每帧 refit；静态网格只带 `ePreferFastTrace`。
- 初始 BLAS 必须从**静置姿态缓冲**构建。若从一个尚未被 compute skinning 写入的输出缓冲建 BVH，后续 refit 会一直与无效几何不匹配；这是“Ray Query 下角色静止”的历史根因。

### TLAS：每个实例一条记录

TLAS 实例从每个可渲染实体生成；对带 `InstanceData` 的网格，每个实例各一条：

```cpp title="renderer_ray_query.cpp：实例字段"
AS_Instance.transform = vkTransform;                  // 3×4 行主序
AS_Instance.instanceCustomIndex = runningInstanceIndex;
AS_Instance.mask = isEnvironment ? 0x02 : 0x01;
AS_Instance.instanceShaderBindingTableRecordOffset = runningInstanceIndex;
instFlags = VK_GEOMETRY_INSTANCE_TRIANGLE_FACING_CULL_DISABLE_BIT_KHR;
// 材质是 MASK/BLEND/玻璃/透射 → FORCE_NO_OPAQUE；确定不透明 → FORCE_OPAQUE
```

这里有几个和后续消费直接相关的约定：

- `instanceCustomIndex` 是**顺序实例号**，不是材质号、也不是 BLAS 号；shader 通过 `CommittedInstanceID()` 取回它，再查 `geometryInfoBuffer`。注意 Slang 里 `RayQuery::CommittedInstanceID()` 对 inline ray query 返回的是 custom index（见 shader 注释）。
- `mask` 的 `0x01` 是场景几何，`0x02` 是环境/天空。阴影射线用 `0x01` 避免被天空盒遮挡；主射线用 `0xFF` 看到两者。
- 环境识别目前依靠实体名的启发式（包含 `sky`、`dome`、`env` 等）或巨大缩放（>400），对资产命名有一定依赖；这是工程上的 pragmatism，文档与代码都在这里留了痕迹。
- 材质为 MASK/BLEND 时强制走“非不透明候选”，因为 inline ray query 没有 any-hit shader，只能自己检查 alpha。透明物体因此不会投出实心阴影，也不会错误阻挡主射线。

### geometryInfoBuffer：实例级属性

`geometryInfoBuffer` 与实例一一对应：

```slang
struct GeometryInfo {
    uint64_t vertexBufferAddress;
    uint64_t indexBufferAddress;
    uint vertexCount;
    uint   indexCount;
    uint   materialIndex;
    // 每个实例的 normalMatrix0/1/2，用 finalModel 的逆转置
};
```

因为同一 BLAS 可被多个实例引用，所以“顶点地址”可以共享，但“材质”和“法线矩阵”必须逐实例存。shader 命中后：

1. 用 `instIndex` 查 `GeometryInfo`；
2. 用 `materialIndex` 查 `MaterialData`；
3. 用索引地址和姿态顶点地址读出三角形三个顶点；
4. 用重心坐标插值位置、法线、切线、UV；
5. 用实例法线矩阵把法线变到世界空间。

`GeometryInfo` 的顶点地址指向原始网格顶点缓冲；对于蒙皮角色，TLAS 的 BLAS 可能已经被 refit 到蒙皮输出，但 shader 这里读的仍可能是原始顶点缓冲——这是一个需要留意的实现边界：如果 ray query 的命中属性（尤其是姿态后的法线与位置）与 BLAS 数据不一致，需要核对是否应为可变形网格提供当前姿态的顶点地址。当前反射/阴影中更直接的可见结果依赖 TLAS refit，而二次命中的法线样本可能来自静置缓冲。

> [!DANGER] 这里有一个真实的一致性风险
> 命中点的“几何位置”来自加速结构/当前 refit 后的 BVH，而“属性读取”来自 buffer device address 指定的缓冲。两者若是同一网格的静置版本，命中会出现在正确位置但法线/UV 属于静置姿态。读这段代码时请以实际构建路径为准，不要仅因“角色能投出影子”就认为二次射线属性一定正确。

## 材质表与统一纹理表

Ray Query 不按实体绑定 descriptor set，而是使用：

- `MaterialData[] materialBuffer`：CPU 在构建 AS 时把 `ModelLoader` 中材质按用于该场景的索引打包；
- `Sampler2D baseColorTex[RQ_MAX_TEX]`：虽然名字叫 baseColorTex，实际上是一张**汇总所有槽位的纹理表**，base colour、normal、MR、occlusion、emissive 都存进去，材质里的 `*TexIndex` 字段指向各自槽。

材质数据同样有字节级契约：

```cpp
static_assert(sizeof(MaterialData) == 368, "MaterialData must match ray_query.slang (368 bytes)");
static_assert(offsetof(MaterialData, clearcoatFactor) == 176);
static_assert(offsetof(MaterialData, matExt0) == 224);
static_assert(offsetof(MaterialData, matExt1) == 240);
```

Ray Query 侧的 UBO 也使用同样方法：`RayQueryUniformBufferObject` 为 480 字节，shader 用 `[[vk::offset(...)]]` 与之一一对应；CPU 端的 `static_assert` 防止结构体漂移。你会发现 shadow、GI、体积、环境、TAA 的字段都挤在尾部 padding 里，这种做法虽然在逐渐增加维护成本，但每一个偏移都由编译期断言固定，比隐式填充可靠得多。

> [!WHY] 为什么把源材质索引转成名字再解析
> 代码注释明确说明：引擎的 `materialIndex` 并不总是 glTF 材质数组下标（尤其实例化网格）。构建时用 `materialIndexToName` 映射回名字，再用 `GetMaterial(name)` 取材质，可以规避“索引对不上”的历史问题。代价是多一次字符串查找，且新增材质时要注意名字唯一性。

## 主流程：一个线程一个像素

Ray Query shader 的入口（`shaders/raytracing/ray_query.slang`）：

```slang
void main(uint3 dispatchThreadID : SV_DispatchThreadID)
{
    uint2 pixelCoord = dispatchThreadID.xy;
    uint2 imageDim = uint2(ubo.screenDimensions);
    if (pixelCoord.x >= imageDim.x || pixelCoord.y >= imageDim.y) return;

    // 始终把 GI 目标写成明确值，防止历史图里的 NaN 扩散
    giAccumImage[pixelCoord] = float4(0.0, 0.0, 0.0, 1.0);

    // 把整幅 swapchain 像素映射到编辑器 3D 矩形（sceneRect）
    float2 uv = (float2(pixelCoord) - rectOrigin + 0.5) / rectSize;
    ...
}
```

几个必须注意的细节：

1. **像素坐标要先经过 `sceneRect` 映射**。主射线 dispatch 覆盖整个 swapchain，包括被编辑器面板覆盖的区域；只有 `sceneRect` 才是 3D 视口。光栅路径用 `vkCmdSetViewport` 完成同样的事。
2. **GI 目标始终先清零**。否则从未写过 GI 的像素（天空、玻璃、GI 关闭）会保留上一帧/未初始化内容；à-trous 降噪会读 5×5 邻域，NaN 或极大值会扩散到有效像素并进入历史。
3. **主射线方向由 `inverse(proj) / inverse(view)` 反投影 near/far 点得到**，与光栅相机的裁剪约定一致。若相机矩阵换约定，这里和 SSAO 会一起坏。
4. 输出写入 `outputImage[pixelCoord]`（线性 HDR）与 `linearDepthImage[pixelCoord]`。未命中时天空颜色来自与光栅天空盒一致的环境采样。

## traceRay：候选循环与 alpha 测试

`traceRay()` 是 shader 的“求交器”：

```slang title="ray_query.slang：inline ray query"
RayQuery<RAY_FLAG_NONE> q;
q.TraceRayInline(tlas, RAY_FLAG_NONE, primaryMask, ray);

while (q.Proceed() && iteration < 1000) {
    if (q.CandidateType() == CANDIDATE_NON_OPAQUE_TRIANGLE) {
        // 取 candidate 的 instance / material / alpha
        if (mask 且 alpha >= alphaCutoff) q.CommitNonOpaqueTriangleHit();
        else if (blend 且 alpha > 0.01) q.CommitNonOpaqueTriangleHit();
    }
}

if (q.CommittedStatus() == COMMITTED_TRIANGLE_HIT) { ... }
```

- **没有 any-hit shader**，因此 MASK/BLEND 的接受逻辑全部在候选循环里手动模拟；循环上限 1000 防止异常循环。
- **没有 ray flags 强制 OPAQUE**（除实例层的 FORCE_OPAQUE 外），因为希望看到 MASK 的候选；对不透明几何，求交单元仍可直接提交最近命中。
- 命中后读取 `worldPos = origin + direction * t`、三角形重心、UV、法线、切线；法线经过实例法线矩阵变换，并用双面标志（front/back face）翻转。
- 如果顶点地址为 0（几何还未上传），返回一个基于材质的稳定调试色，避免整片平面灰；这是流式资产加载期间的权宜。

> [!NOTE] 为什么不用传统光追管线的 any-hit
> 使用 `RayQuery` 是引擎从“光栅为主、光追为辅”的架构演化来的：它可以直接复用已有的 Raster 后处理、descriptor、物理和编辑器，代价是不能使用硬件 any-hit shader 与 SBT 管线的专用优化。OMM 课程模块（第 18 篇）尝试在这个限制下接入 `VK_KHR_opacity_micromap`，把微三角形的透明度状态前置到加速结构；但当前主线只编译了模块，尚未实例化、注册 provider 或填充 `useOpacityMicromapShadows`。

## 直接光、阴影与二次射线

主命中并非终点。`shadeWithSecondaryRays()` 大致做这些：

### 1. 直接光与阴影

- 对 `lightBuffer` 中每盏灯执行与该路径共享的 `evaluateLight` / shadow kernel；阴影射线使用 `IShadowTracer` 的 Ray Query 适配器。
- 透明/玻璃材质不把低贡献的光当作遮挡。
- 与环境光一起构成 `hit.color` 的初始值。

### 2. 反射

- 用 `FresnelSchlick` 或玻璃的介质 Fresnel 计算反射权重；`enableRayQueryReflections` 控制是否追。
- 反射射线沿法线反射，追踪最多 `rayQueryMaxBounces` 次；每次命中取表面颜色，未命中则采样天空；结果乘 `reflectionIntensity`。
- 各向异性材质会把反射方向“弯”一下，与光栅的探针方向近似保持一致。
- 循环在 shader 内展开——SPIR-V 禁止递归，所以 `traceRay()` 本身不能再调用自身；GI 也被特意放在 `traceRay()` 外，以避免自我递归。

### 3. 透射、厚玻璃与色散

- 若材质是透明/玻璃，`traceTransmissionPath()` 以栈式循环穿越多个表面，直到不透明命中或达到最大弹射次数。
- 用 `refract()` 计算折射方向；发生全内反射时反射；每次穿入/穿出乘以介质 Fresnel，并累计颜色。
- **厚玻璃**（`enableThickGlass` 且非 `thinWalled`）：从入射点向出射点测得的路径长度，受 `thicknessClamp` 或资产 `KHR_materials_volume.thicknessFactor` 限制；按 `Beer-Lambert` 定律用 `attenuationColor` / `attenuationDistance` 计算吸收：`exp(-sigma_a * thickness)`。资产写了厚度时优先使用资产值，只有没写时才用全局钳制，两者不能混用。
- **色散**：将 IOR 映射为 Cauchy 形状的波长曲线 `n(λ) = n(587.6) + dispersion * 0.02 * ((587.6/λ)² - 1)`，分别对红（650nm）、绿（550nm）、蓝（450nm）走一次透射路径，取各自通道。`dispersion = 0` 时关闭，不影响普通玻璃。
- `thinWalled` 的薄玻璃跳过体积吸收，避免把它当实心块压暗。

> [!WARNING] 透射路径不便宜的
> 每次玻璃弹射都可能再穿越多个玻璃面，并可能按色散走三次。UI 的 `max bounces` 与 `thicknessClamp` 是用来控制画面与成本的旋钮；在高密度玻璃场景（Bistro 酒杯成群）里，这些参数比“加一个光源”更能左右帧率。

### 4. 覆盖混合（BLEND）与 alpha

alphaMode = BLEND 的贴花/树叶不靠“采样到就结束”：shader 会沿同一视线继续迭代（最多 8 层），按 front-to-back 合成各层，直到达到不透明背景或累计不透明度足够高。这样可以正确处理共面 decal 与带孔洞的植被、旗帜；同时结合 primitive/instance 去重，避免在同一共面表面反复命中。

## GI：余弦收集与自发光三角形 NEE

GI 在 `traceRay()` 之外执行，只有主命中且 `giEnabled` 时才进入：

### 1. 余弦加权半球收集

- 默认每像素 8 条（可滑杆 1–32），分层 Hammersley 序列 + 逐帧旋转；
- 每个样本从主命中点法线半球按余弦分布发一条射线；`giBounces` 可再追加一次从第一命中点出发的余弦弹射，用来表现“绕过拐角的光”；
- 命中表面的基础色作为间接光反弹；逃逸射线看到与背景相同的天空（但读取模糊的 mip 级，避免噪点）；
- 用 NEE 时，第一步的 BSDF 收集不再累加自发光，防止和 NEE 重复计算。

### 2. 自发光三角形 NEE

余弦弹射打中灯的几何概率很低。引擎在构建 AS 的同一轮 CPU 遍历中，把自发光三角形连同面积累积分布（CDF）写进 `EmissiveTriangle[]` 表（每项 80 字节，GPU 绑定 10）。shader：

- 按面积概率选一个三角形；
- 在三角形上均匀取一点；
- 从着色点朝该点发一条阴影射线；
- 按立体角 PDF 转换权重。

这正好把“灯”从碰运气变成可估计量。NEE 样本使用更宽松的萤火虫钳制（小远灯的单样本本来就可能比均值大几十倍），避免把真实亮光系统性压暗。

### 3. 间接光遮蔽

GI 收集的射线同时可以统计“有多少条打中了遮挡”，形成一个廉价的 AO 因子来压暗间接项（强度小于 1）。没有它，GI 会像均匀的雾把角落和接触点填平，看起来“发灰发亮”。

### 4. 时间累积与降噪

- shader 内用 `giHistoryImage` 做重投影累积：新结果 10%、历史 90%；对亮度差异大的像素自适应降到 70% 新/30% 历史；NaN 会丢弃历史；历史图由上一帧的 à-trous 输出提供（乒乓两张图）。
- 紧接着一个 compute 降噪：两轮 5×5 à-trous 核，步长 1 和 2（不是 1/2/4，注释明确说三轮大核会让 GI 像雾），按线性深度差做边缘停止；结果再乘 `giStrength` 并写进 GI 合成图。
- 每帧的降噪结果会成为下一帧的历史输入，`giHistoryValid` 在首帧/重建后清零，避免拿未初始化图像做混合。
- 这些 pass 在 `Renderer::Render()` 的 Ray Query 分支中紧接主 dispatch 执行，屏障用 `SHADER_WRITE → SHADER_READ`（compute 到 compute），不是普通颜色附件 barrier。

> [!NOTE] TAA 与 GI 累积是不同的路径
> `ray_query.slang` 里还有 `taaEnabled / taaBlend / taaHistoryValid` 的 TAA resolve 代码，但**当前主渲染器把这些字段置 0**（见 `renderer_rendering.cpp` 的 GI 块），所以生效的是 GI 自己的时间累积 + à-trous，而不是 TAA。不要因为看到 TAA 代码就认为画面启用了时域抗锯齿；实际抗锯齿是共享后处理的 FXAA。

## 性能旋钮与降级策略

`RenderFeatures` 里为 Ray Query 提供了一组运行时开关：

| 参数 | 作用 |
|---|---|
| `rayQueryMaxBounces` | 反射/折射最大二次弹射数 |
| `giEnabled / giSamples / giBounces / giEmissiveSampling / giDenoise` | GI 收集、弹射、NEE 与降噪 |
| `giStrength` | GI 输出能量系数，默认 0.5 |
| `shadowSamples / shadowSoftness / shadowRayBudget` | 阴影质量与成本 |
| `enableThickGlass / thicknessClamp / absorptionScale` | 厚玻璃吸收 |
| `enableRayQueryReflections / enableRayQueryTransparency` | 是否追反射/透射的开关（注意：它们是独立于 UI Shadows 的路径级开关） |
| `volumetricEnabled / fog*` | 单次散射体积光 |
| `sssEnabled / sssStrength / causticEnabled / causticStrength` | 次表面/焦散近似开关（部分仍属实验性质） |

另外有一段工具代码会在“纹理/材质数据未变”时避免重建 BLAS/TLAS；场景加载过程中，AS 构建被拆成 BLAS 阶段（一个线程一个唯一网格的 BVH）和 TLAS 阶段，并以进度信息驱动加载浮层。

## 与 Raster 的一致性检查

任何改动后，请按以下清单验证：

- [ ] 修改材质颜色/粗糙度，Raster 与 Ray Query 都变；
- [ ] 改变灯光颜色/强度，两边直接光都变；
- [ ] 阴影开关、softness、samples 滑杆在两边含义一致；
- [ ] 角色移动后，两边都能看到形变（compute skinning + BLAS refit）；
- [ ] 动态生成/销毁的实体，两边都不留幽灵、TLAS 重建后可见性正确；
- [ ] 反射/折射/透明在 Ray Query 工作；光栅侧的屏幕空间近似是已知差异；
- [ ] 加一个只画在光栅分支的效果时，明确决定它是否需要在 Ray Query 合成后以光栅方式叠加；
- [ ] 新 UBO 字段同时更新 C++ `static_assert`、Slang `offset`、安全点写入与重建逻辑。

## 尚未完成或不稳定的部分

- **TAA resolve**：代码存在，但当前被 UBO 字段关闭。
- **体积/次表面/焦散**：有 shader 分支与面板，但属于相对新的近似，视觉与性能都需针对场景调；不要当成已验证的物理正确效果。
- **屏幕空间透明排序**：Ray Query 不依赖绘制顺序，但玻璃属性的法线在 refit 后使用静置顶点缓冲的问题，仍可能导致次级射线属性偏差（见前文警告）。
- **OMM 硬件可用性**：当前只编译了课程模块；主线未实例化 `OmmIntegration`、未注册 provider、未填充 `useOpacityMicromapShadows`，所以默认仍走候选 alpha 测试。真正接入后还要检查扩展与 `vkCreateAccelerationStructure2KHR` 支持；详见第 18 篇。
- **对 TLAS 命中的顶点属性读取**：需要随几何动态更新路径一起检查，不能只看阴影是否出现。

> [!WHY] 为什么用“compute + Ray Query”而不是直接上完整 ray tracing pipeline
> 这个引擎的强项是两条路径共享编辑器、后处理、物理和脚本；Ray Query 可以直接嵌进现有 compute + render 管线，不必引入 SBT、shader 绑定表与一套单独的光追场景管理。它牺牲了一部分硬件调度与 any-hit 专用能力，换来架构复杂度可控。OMM 目前是“代码已准备、主线未接电”的课程扩展方向。

下一篇从“光线”回到“粒子”：一个贯穿两条路径的 compute 更新 + billboard 叠加案例。

