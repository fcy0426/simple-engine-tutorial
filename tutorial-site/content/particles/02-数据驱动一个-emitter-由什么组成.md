---
title: 数据驱动：一个 emitter 由什么组成
slug: 数据驱动一个-emitter-由什么组成
chapter: particles
order: 2
summary: 以 Assets/particles/snow.json 为例（节选）：
sources:
  - src/particles/emitter_desc.h:1-243
  - src/particles/emitter_loader.cpp:1-643
  - Assets/particles/snow.json:1-93
---
以 `Assets/particles/snow.json` 为例（节选）：

```json title="Assets/particles/snow.json（节选）"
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

## 从官方教程走到这一页

官方 [Loading models](https://docs.vulkan.org/tutorial/latest/08_Loading_models.html) 展示了用 JSON/glTF 读数据；本页的 emitter JSON 不是 glTF 标准，而是本引擎的粒子描述格式。先修是 JSON 结构与“数据驱动 vs 代码驱动”的观念。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **每个效果写一个 C++/shader 类**：容易做特殊物理/外观；新增效果就要写代码，美术无法只改数据。
> - **参数表 + 通用 shader（本引擎）**：通过类型/枚举表达发射、力场、图集等；添加数据型效果快；超出字段的需求还得改 shader。
> - **节点式粒子编辑器**：灵活，能组合力/碰撞/渲染；需要图编译器与运行时调度，远超当前规模。
>
> **为什么本引擎没有采用、会遇到什么**：当前 emitter JSON 的字段有限且与粒子更新/绘制强耦合；不是每个 glTF 粒子扩展都能直接读。资源中是否有字段、字段是否在 shader 被消费需要逐项确认；“数据中有这个键”不等于“有此效果”。当前没有资产 schema 验证器或编辑器外的热重载。


> [!FUTURE] 如果继续扩展这个引擎
> 可以先用 JSON Schema 验证 emitter 描述，生成面板/文档；再加可组合的模块化发射器。需要改加载/运行时。现有格式没有版本迁移。

## 读完自检

- 为什么不能把“存在 force 字段”直接当作这个 emitter 已经有某种力？
- 数据驱动设计在什么情况下会到达限度，必须改 shader？

## 回到代码：按这个顺序

1. 打开 `src/particles/emitter_desc.h` 与 `emitter_loader.cpp`，逐个字段找默认值、必填、范围与 JSON 名；找到当前装载的文件前缀。
2. 在 `src/particles/particle_system.cpp` 搜 emitter 创建：确认这些字段如何变成 GPU 结构体、预算和 descriptor，而不是只在 UI 里有值。
3. 新增字段照 `emitter_loader`（解析）→`emitter_desc`（结构）→`particle_system`（上传）→compute/billboard（消费）顺序改；先用最小 emitter 验证再改复杂场景。
