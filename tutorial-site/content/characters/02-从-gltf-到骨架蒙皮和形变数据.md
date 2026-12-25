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

## 从官方教程走到这一页

官方 [Loading models](https://docs.vulkan.org/tutorial/latest/08_Loading_models.html) 是 glTF 基础，[Skinning math](https://docs.vulkan.org/tutorial/latest/Advanced_glTF/Skeletal_Compute_Skinning/02_skinning_math.html) 继续讲骨骼/矩阵/顶点权重。本页是这些数据在 SimpleEngine 中实际存储的字段：骨架、蒙皮调色板、morph 与顶点缓冲。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **CPU 蒙皮：每个顶点在 CPU 混合后上传**：易调试，兼容性最好；相同网格/多实例时 CPU 成本高。
> - **GPU compute 蒙皮（本引擎）**：把调色板/权重放 GPU 并写顶点缓冲，便于和 Ray Query BLAS refit 复用；需要额外 dispatch、同步和 stage buffer。
> - **双四元数蒙皮（DQS）**：减少关节扭转的体积损失；需要额外数学/权重融合，且与线性蒙皮输出不同；本引擎未启用。
>
> **为什么本引擎没有采用、会遇到什么**：当前主线是线性混合蒙皮（LBS）+ morph，不是 DQS；拓扑/蒙皮绑定是按 glTF 数据来的。gpu skinning 的顶点缓冲同时给光栅与 TLAS 使用，需保证两者看到同一帧姿态。细节如权重归一化、关节矩阵、双面/实例是否正确仍需按实现和素材验证。


> [!FUTURE] 如果继续扩展这个引擎
> 可以在特定关节上实验 DQS 或 dual-quat/linear 混合；还需要保留兼容路径。要处理顶点权重、关节矩阵格式与 GPU 布局。当前没有。

## 读完自检

- 为什么蒙皮后的顶点缓冲可以成为 Raster 与 Ray Query 的共同来源？
- Linear blend 与 DQS 在关节弯曲时各会出现哪种视觉故障？

## 回到代码：按这个顺序

1. 在 `src/scene/model_loader.cpp` 找 skeleton/skin/morph 加载，进入 `src/scene/skeleton.h` 和 `animation_component` 了解绑定数据。
2. 检查 `src/scene/mesh_skin_data.h` 与 `render/character_render.cpp` 的蒙皮输入（骨索引/权重/morph），以及 BLAS 构建使用的顶点来源。
3. 导入一个新 glTF 时先用最小模型验证骨数/权重和缺切线；不要直接改 shader。若缺某个扩展，先判断是加载器还是蒙皮/光追路径没有消费。
