---
title: ImGuizmo：选择之后怎么动
slug: imguizmo选择之后怎么动
chapter: ui-input
order: 5
summary: Gizmo 在同一 ImGui 帧内由 Engine 安装的 editor overlay 回调绘制，使用相机原始（GL 约定）的投影矩阵，而非渲染 shader 里翻转 Y 之后的投影：
sources:
  - src/core/engine.cpp:974-1394, 2016-2534, 2585-2855, 3788-4678, 6635-6815
---
Gizmo 在同一 ImGui 帧内由 Engine 安装的 editor overlay 回调绘制，使用相机原始（GL 约定）的投影矩阵，而非渲染 shader 里翻转 Y 之后的投影：

```cpp title="src/core/engine.cpp（节选）"
ImGuizmo::BeginFrame();
ImGuizmo::SetOrthographic(false);
ImGuizmo::SetDrawlist(ImGui::GetBackgroundDrawList());
ImGuizmo::SetRect(0.0f, 0.0f, io.DisplaySize.x, io.DisplaySize.y);

const glm::mat4 view = activeCamera->GetViewMatrix();
const glm::mat4 proj = activeCamera->GetProjectionMatrix(); // GL 约定

ImGuizmo::Manipulate(..., op, ImGuizmo::LOCAL, glm::value_ptr(gizmoMatrix), ...);
```

若返回 `IsUsing()`：

- 计算 `delta = gizmoMatrix * inverse(gizmoBefore)`；
- 若目标是角色，把变换施加到它的**根实体**而不是实例矩阵：否则角色会绕远处的实例原点旋转（像旋转木马），相机读的实体位置和画面对不上；
- 否则根据是否为实例，写入实例矩阵或实体变换；
- 实例数据是 host-visible 直接供 GPU 读取的，拖动期间修改会撕裂在飞帧，因此会 `waitIdle` 后上传（`UpdateDirtyInstanceBuffers`）；这只发生在用户按住 Gizmo 手柄时，可以接受。

Gizmo 显示期间，鼠标属于 Gizmo：`ImGuizmo::IsUsing()` 为真时相机拖动会被抑制，否则拖动物体会同时转动相机。Gizmo 的 hover 也会阻断 Ctrl 选择。

> [!WARNING] ImGuizmo 的 SetRect 与停靠视口
> 当前 overlay 把 Gizmo 的矩形设为整个窗口 `(0,0,DisplaySize)`，而 3D 场景通过 `SetSceneRect` 被 scissor 到停靠视口矩形。两者并不相同；实践中这可能导致鼠标在面板上方时 Gizmo 的命中区域与画面不一致。修改编辑器布局时，应把 `ImGuizmo::SetRect` 也改为视口矩形（或经过坐标转换），并测试拖动手柄的命中位置。这是当前实现留给扩展者的一个明确注意点，而不是已经完成的自动适配。
