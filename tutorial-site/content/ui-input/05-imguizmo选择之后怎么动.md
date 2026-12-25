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

## 从官方教程走到这一页

官方 [UI elements](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/GUI/04_ui_elements.html) 和对实体变换的理解可以对照；本页是 ImGuizmo 的变换矩阵/相机投影约定、拖拽与世界编辑。先修是 local/world matrix 与投影布局，以及 ImGui 的 overlay draw。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **自定义拖拽轴/屏幕空间手柄**：可控，与引擎直接集成；但要自己处理投影、命中、吸附与 Undo 等，工作量大。
> - **ImGuizmo（本引擎）**：成熟的变换交互，但将矩阵、旋转/缩放模式、世界/屏幕空间转换为约定；要处理 GL 约定投影与 shader 翻转后的不一致。
> - **移动面板数字输入**：简单无可视化，但沉浸感与速度不如 Gizmo；当前两者共存。
>
> **为什么本引擎没有采用、会遇到什么**：Gizmo 使用当前相机原始（GL 约定）投影矩阵，而渲染 shader 中可能存在 Y 翻转；如果混用投影矩阵，手柄会偏。Gizmo 拖动会修改矩阵/选中实体，但撤销/持久化/物理同步并非自动；编辑器中的变换改动可能在下一帧才被物理/子实体读取。


> [!FUTURE] 如果继续扩展这个引擎
> 可做数值校验更强的 Undo/Redo、吸附与多选方式、与物理/动画 controller 的冲突解决；这些依赖编辑器基础，当前不是完整 DCC 级。

## 读完自检

- 为什么 Gizmo 用的投影矩阵不能直接抄 shader 里的翻转矩阵？
- Gizmo 修改实体矩阵后，为什么还要考虑物理/蒙皮/序列化的同步？

## 回到代码：按这个顺序

1. 在 `src/core/engine.cpp` 搜 Gizmo 的 begin/use 与 matrix 操作；在编辑器/UI 面板代码里找操纵的实体选择与 transform 更新点。
2. 找到把 ImGuizmo 的 result matrix 写回 `TransformComponent`（或对象）的语句；确认应用顺序在相机控制之前且当 `IsUsing` 时跳过。
3. 改动后测试拖动、撤销/取消（如果已有）与切回自由相机；验证 Gizmo 命中优先于拾取，且不影响无选中对象时的普通点击。
