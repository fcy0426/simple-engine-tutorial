---
title: GPU 粒子系统
slug: particles
order: 10
part: 渲染
summary: 一份 shader 管所有效果：粒子池如何用 compute 积分、用 6 顶点 billboard 绘制、用质心回读驱动点光源；以及“数据驱动 emitter”与两条渲染路径的合成方式。
level: 进阶
tags: [粒子, Compute, SSBO, Billboard]
sources:
  - src/render/renderer_particles.cpp:75-92, 174-666, 1110-1597
  - src/particles/emitter_desc.h:1-243
  - src/particles/emitter_loader.cpp:1-643
  - shaders/particles/particle_update.comp.slang:16-22, 73-78
  - shaders/particles/particle_billboard.vert.slang:1-172
  - shaders/particles/particle_billboard.frag.slang:1-213
  - Assets/particles/snow.json:1-93
---

粒子看起来像是“渲染里的小问题”，但要让雪、雨、火星、烟、爆炸在同一个引擎里同时工作，还要对帧率、光照和光追模式友好，就需要一套清晰的数据流。SimpleEngine 的粒子系统采用一个很干净的设计：**CPU 只负责发射器配置与提交，GPU 负责每个粒子的生命周期、积分、billboard 展开与绘制；唯一从 GPU 回到 CPU 的数据是每个发射器的质心，用来驱动点光源。**

## 一句话架构

```text
Assets/particles/*.json
        │ emitter_loader
        ▼
ParticleEmitterDesc[]（CPU，全局参数）
        │ 每帧：上传 UBO + push + dispatch
        ▼
particle_update.comp.slang
        │ 读/写 SSBO 粒子池（64 B/粒子）
        │ 子组归约 → emitterCentroid
        ▼
particle_billboard.vert/frag.slang
        │ 6 顶点/粒子，实例化绘制
        ▼
合成到 Raster 场景 / Ray Query 输出
```

**没有逐效果分支，也没有逐效果 shader。** 雪、雨、火、烟、爆炸之间的区别全在 `ParticleEmitterDesc` 的数值、纹理槽和混合状态里。新增效果 = 新增 JSON + 纹理，必要时给枚举加一个值。

## 数据驱动：一个 emitter 由什么组成

以 `Assets/particles/snow.json` 为例（节选）：

```json title="Assets/particles/snow.json"
{
  "name": "snow",
  "enabled": false,
  "emission": {
    "origin": [0, 18.05, 0],
    "extents": [14.58, 5.26, 14.84],
    "rate": 2000
  },
  "motion": {
    "velocityMin": [-0.15, 0, -0.15],
    "velocityMax": [0.15, 0, 0.15],
    "gravity": 14.126,
    "drag": 1.223,
    "wind": -0.074,
    "turbulence": 0.964,
    "simulate": true
  },
  "appearance": {
    "sizeMin": 0.06, "sizeMax": 0.118,
    "colorStart": [0.97, 0.98, 1, 0.85],
    "colorEnd": [0.9, 0.94, 1, 0.85],
    "blendMode": 0, "cameraSpace": false
  },
  "lighting": { "emissive": false, "lightIntensity": 6, "lightRange": 8 },
  "lifeMin": 15.948, "lifeMax": 22,
  "billboardMode": 0,
  "cullDistance": 60,
  "mode": "analytic",
  "colliders": [{ "type": "plane", "origin": [0, 0, 0], "normal": [0, 1, 0] }]
}
```

`emitter_loader.cpp` 把 JSON 解析成 `ParticleEmitterDesc`（`src/particles/emitter_desc.h`）：

| 字段组 | 作用 |
|---|---|
| `emission` | 发射盒原点、尺寸、每秒速率 |
| `motion` | 初速度范围、重力、阻力、风、湍流、是否连续模拟 |
| `appearance` | 尺寸、起止颜色、alpha/加法混合、是否相机空间、纹理 / 动画图集 |
| `lighting` | 是否发光、点光强度与范围 |
| `lifeMin / lifeMax` | 生命期范围，与 rate 共同决定稳定存活数 |
| `billboardMode` | 0 = 相机朝向，1 = 速度对齐长条（雨/水花） |
| `cullDistance` | 超过该距离跳过；超过一半距离粒子预算减半（距离 LOD） |
| `mode / colliders` | `none`、`analytic`（JSON 平面/球）、`ssdepth`（场景深度）或 `jolt` |
| forces | 数据驱动的力场：径向、方向、涡旋，可跟随鼠标 |

> [!NOTE] "粒子光照"不是逐粒子灯
> 每个启用的自发光发射器只贡献**一盏点光**。其位置来自 GPU 回读的活跃粒子质心，强度随存活数量缩放。16 个发射器最多多出 16 盏灯，而不是 10 万盏。详细回读路径见后文。

## 粒子池与数据布局

GPU 粒子池按 64 字节的 `GpuParticle` 紧凑存储（binding 0）：

```slang title="particle_update.comp.slang"
struct GpuParticle
{
    float4 positionLife;      // xyz = 世界位置，w = 剩余寿命
    float4 velocityMaxLife;   // xyz = 速度，w = 总寿命
    float4 color;             // rgba
    float4 sizeFlags;         // x 尺寸, y 图集帧号, z billboard 模式, w 图集层
};
```

每个 emitter 在池中拥有固定的一段 `[base, base + count)`；`count` 是分配容量，不等于实际使用的数量。**更新 shader 原地读写**这段区间，所以同一帧的更新不能与绘制并发读同一段——需要 compute → vertex 的同步。代码里的顺序是：

1. `updateParticles(cmd, dt)`：对每个启用的 emitter dispatch 一个 256 线程的 compute；
2. 用 `vk::MemoryBarrier2` 做 `COMPUTE_SHADER → VERTEX_SHADER / DRAW_INDIRECT` 的可见性；
3. `drawParticles(...)`：每个 emitter 用 6 顶点 × 实例数绘制。

```cpp title="compute 与绘制的同步（示意）"
vk::MemoryBarrier2 b{
    .srcStageMask  = vk::PipelineStageFlagBits2::eComputeShader,
    .srcAccessMask = vk::AccessFlagBits2::eShaderWrite,
    .dstStageMask  = vk::PipelineStageFlagBits2::eVertexShader |
                     vk::PipelineStageFlagBits2::eDrawIndirect,
    .dstAccessMask = vk::AccessFlagBits2::eShaderRead |
                     vk::AccessFlagBits2::eIndirectCommandRead};
```

这与 Vulkan 的最佳实践一致：粒子更新属于 compute，**不要**每帧把整池位置上传一遍顶点缓冲，也不要用 transform feedback。

> [!IMPORTANT] 存活数用的是 CPU 预算，不是间接参数
> `particle_update.comp.slang` 里会往 `drawArgs` 写 `(vertexCount=6, instanceCount=count, ...)`，文件开头也写着“CPU never sees a count”。但当前 `renderer_particles.cpp` 的实际绘制调用是 `cmd.draw(6, activeBudget(emitter, camDistance), 0, 0)`：实例数来自 CPU 的 `activeBudget`（`rate × 平均寿命`，按距离 LOD 减半，并钳到 `count`），由即时参数给出，**没有使用 `drawArgs` 的 indirect 路径**。`count` 是分配容量，直接拿它当实例数会把未发射的槽也画出来。读注释与读调用点，结论可能不一样——这里就是典型例子。

## 生命周期、力与碰撞

### 出生/重生

每个粒子槽位有稳定的 per-slot 哈希（`hash11(index ... + seed)`）。当寿命 `<= 0` 时，它在发射盒内重生：位置、初速度、寿命、尺寸都由哈希选一个稳定随机值；同一个槽位即使反复重生，也保留自己的“个性”。

一个 emitter 的稳定存活数约为 `rate × 平均寿命`。代码把绘制预算钳到这个积，而不是老老实实画满 `count`，否则 `rate` 配置会形同虚设，也会浪费大量透明片元。

### 积分

- 下落型（雪、雨等 `simulate == true`）会做阻力、重力、风、终端速度与湍流；阻力还按尺寸缩放，让大雪片比小雪片落得快，符合“质量增长快于迎风面积”的直觉。
- 其他效果（火焰、烟、魔法）继续使用原来的“出生即上升”的积分器，只按寿命演化颜色/大小。
- 湍流用粒子自身年龄驱动正弦摆动，而不是全局时钟；因此它不依赖帧率，也不会因为重置时间而跳变。
- 出生前 6%、死亡前 12% 有 alpha 包络（仅下落型），避免一根雪柱突然出现/消失。

### 碰撞模式

| 模式 | 实现 | 当前状态 |
|---|---|---|
| `none` | 无碰撞 | 视觉粒子 |
| `analytic` | UBO 中的平面/球碰撞体，compute 里解析求解 | 已接入；每个 emitter 最多 8 个 collider，超出会被丢弃并打印警告 |
| `ssdepth` | 用场景深度图做屏幕空间碰撞 | 已接入；只在给定距离预算内做，避免远场深度精度误判 |
| `jolt` | 计划对 Jolt 刚体做 CPU 球扫 | **当前主线没有消费者**：loader 能解析，但 renderer_particles.cpp 只分支了 Analytic 与 SSDepth |

碰撞后按 `collisionBounce` / `collisionFriction` 改变速度，并用 `groundY` 作为解析模式的地面高度。这三个模式按设计互斥，避免同一粒子被两个碰撞体推两次。

## 渲染：一个顶点着色器，六顶点片元

`particle_billboard.vert.slang` 用 `SV_VertexID` 生成四边形的两个三角形（6 个顶点），用 `SV_InstanceID` 索引粒子池：

```slang title="billboard 展开"
float2 corners[6] = {
    float2(-1,-1), float2(1,-1), float2(-1,1),
    float2(1,-1),  float2(1,1),  float2(-1,1)
};
float2 corner = corners[vertexId];
GpuParticle p = particleRead[draw.base + instanceId];
float size = p.sizeFlags.x;
// billboardMode != 0：长轴沿速度，短轴沿 cross(velocity, cameraRight)
```

- `sizeFlags.z` 选择相机朝向或速度长条（雨滴画成圆点会像雪，必须拉成长条）。
- `sizeFlags.w` 是图集层：最多 16 个普通粒子纹理层，另有 3 个固定 flipbook 槽（fire / smoke / explosion）。图集帧号来自归一化年龄 `floor(t * 31)`；雨雪这类静态图则按 `staticFrame`。
- 可选的自发光/加法混合使用普通 alpha 或 additive pipeline 变体，管线在初始化时建好，绘制时按 emitter 的 `blendMode` 选。
- 片元着色器可选采样场景深度做软粒子（`sceneDistance`）——近相机淡出、与几何交点柔化边缘；在 Ray Query 路径下因为使用无深度变体，这一项不可用。

所有 billboard 顶点生成都在 shader 内完成，**没有顶点缓冲、没有索引缓冲**：`cmd.draw(6, activeInstances, 0, 0)`。这也是为什么一次 draw 能同时画几万片雪花。

### 两条渲染路径

- **Raster**：粒子在有深度的通道中绘制；fragment 可读取场景深度做软遮挡；混合按 emitter 设置。
- **Ray Query**：compute 着色后没有 raster 深度通道，所以使用带 `withDepth=false` 的无深度管线，把粒子直接混合到 `rayQueryOutputImage`（切回颜色附件后），再进入共享后处理。它不能做深度测试与软粒子，但 compute 更新照常执行，粒子会动、会亮、会受重力/碰撞影响。

> [!NOTE] 为什么粒子不进 TLAS
> 粒子是每帧大量重生的透明 billboard，放进 BVH 既昂贵又没有意义（阴影/反射通常不需要每一片雪）。它们作为纯光栅叠加层存在。这也意味着 Ray Query 下的“粒子遮挡”是近似；若需要真实遮挡，必须单独做深度预通道或把粒子分类进加速结构，成本与复杂度都会上一个台阶。

## 从粒子到点光源：质心的回读

GPU 无法直接把浮点位置原子加到 CPU 光源，所以代码做了一次很克制的回读：

1. compute shader 中，每个存活且已“升空”的粒子把位置 × 1000 转成整数，在子组内 `WaveActiveSum`，每个 wave 只做一次 `InterlockedAdd` 写入 `emitterCentroid[eid]`（x/y/z 与计数）；
2. CPU 在下一帧读取上一帧完成的 staging 缓冲（映射内存），除以 1000 × 存活数得到质心；
3. 每个 `emissive` emitter 在灯光表中按名字 `"Particle:" + name` 查找/创建一盏点光，更新位置、范围、强度；存活数为 0 时关闭，质心退回 emitter 原点，避免灯跳到世界原点；
4. 强度随活跃粒子数平滑淡入淡出，位置用上一帧结果（一帧延迟对灯源不可见）。

> [!WHY] 为什么只统计“已升空”的粒子
> 刚重生的粒子还堆在发射器原点。若把它们也算入，火焰质心会被拉回出生点，光源看起来和火焰脱节。代码用 `lifeFrac < 0.90` 过滤掉最年轻的 10%，分子分母口径一致。这个细节很好地说明：并行归约不仅是算法，还是数据语义问题。

此外，CPU 通过 UBO 上传最多 4 个作者力场与鼠标排斥/爆炸等瞬态力场（径向、方向、涡旋）。鼠标只在视口 hover 且左键按下时产生 3 米前的径向排斥，避免拖 ImGui 滑杆时吹飞粒子。由于力场是数据驱动枚举 + shader 分支，新增“龙卷风”之类效果只需一个类型与一个分支，不需要改调用点。

## 性能预算与已知边界

- **预算是固定的**：每个 emitter 的 `count` 在加载时确定，池没有帧内动态分配；最大存活数由 `rate × avgLife` 推导并钳到容量。
- **距离 LOD**：超过一半的 `cullDistance` 时预算减半，超过则完全不画。距离在 CPU 更新阶段计算。
- **图集**：普通粒子最多 16 层，flipbook 固定 3 层。新增纹理层需要调整描述符布局和 `particleTextureIds` 数组。
- **CPU/GPU 同步**：质心回读使用 staging + 上一帧数据，避免 `queue.waitIdle`；descriptor 写入发生在开始录制前，避免程序里出现过的“录制中途 update descriptor 导致命令缓冲失效”问题。
- **未实现的 Jolt 模式**：见上面的碰撞表。如果你启用了 `mode=jolt`，当前不会得到刚体碰撞，而是没有碰撞——应以代码消费路径为准。
- **Ray Query 下无深度测试**：牺牲遮挡精度，换取两条路径同时显示粒子。

## 如何添加一个新粒子效果

1. 在 `Assets/particles/` 增加 JSON（或通过面板保存现有 emitter）；
2. 若沿用雪/火/烟的行为，不需要写新 shader；按需提供 PNG/KTX 图集；
3. 若需要新的力场类型，在 `ParticleEmitterDesc::Force::Type` 增加枚举值，并在 compute shader 的力场循环里实现；
4. 若需要新的混合状态/图集层，先确认现有 16 + 3 的预算；扩展纹理数组需要同步描述符布局与 shader 绑定；
5. 两条路径都验证：Raster 看深度/软粒子/透明度，Ray Query 看合成顺序与是否被后处理正确地处理。

> [!DANGER] 透明粒子仍然需要排序吗？
> 当前粒子使用加法混合或简单按 emitter 顺序叠加，并没有逐粒子深度排序。对雪、火星这种小尺寸、低覆盖的效果足够；对于大尺寸烟雾，如果出现明显的层序错误，需要在绘制前按粒子深度排序，或采用 OIT。这不是 API 限制，而是当前设计为了性能做的取舍。

下一篇我们换一条完全不同的线：角色。看一个 glTF 骨架如何从 CPU 的动画采样走到 GPU compute skinning，再同时被 Raster 与 Ray Query 消费。

