---
title: 从 glTF 到骨架、蒙皮和形变数据
slug: 从-gltf-到骨架蒙皮和形变数据
chapter: characters
order: 2
summary: 加载一个角色资产时，LoadGLTFModel() 与 build_skeleton_asset() 会产出：
sources:
  - src/scene/gltf_extras.cpp:187-263, 280-393
---
加载一个角色资产时，`LoadGLTFModel()` 与 `build_skeleton_asset()` 会产出：

| 数据 | 内容 | 后续消费者 |
|---|---|---|
| `SceneGraph` / `SkeletonAsset` | glTF 节点树、局部/世界变换、脏标记、逆绑定矩阵 | AnimationComponent |
| 骨骼权重（`JOINTS_0 / WEIGHTS_0`） | 每个顶点的 4 个关节索引与权重 | 计算蒙皮 |
| Morph targets | 每个目标的顶点位移 delta、权重通道 | 计算蒙皮（先 morph 再 skin） |
| Animations | clip 的关键帧（节点 TRS 通道） | AnimationComponent |
| `extras` | 碰撞代理、关节限位、布娃娃参数；旧工具链还可能写出 `footPlacement` / `lookAt` / `ikChains` 字段 | `gltf_extras.cpp` 会解析这些字段；碰撞与约束由 Jolt 布娃娃消费，程序化字段当前没有消费者 |

> [!NOTE] glTF 的无索引图元
> Fox.glb 的 primitive 没有 `indices`（三角形汤）。加载器旧版只在 `primitive.indices >= 0` 时才生成索引缓冲，导致索引为空、整个实体拿不到 GPU 资源，表现为“计算蒙皮没跑”。现在加载器会为无索引图元合成 `0..N-1` 的索引序列。诊断角色问题时，先确认网格真的有 GPU 索引/顶点缓冲。
