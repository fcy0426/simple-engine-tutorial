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
