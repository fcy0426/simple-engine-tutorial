---
title: 自定义 ImGui 后端
slug: 自定义-imgui-后端
chapter: ui-input
order: 2
summary: 引擎没有使用 imgui_impl_glfw.cpp 或 imgui_impl_vulkan.cpp：
sources:
  - shaders/ui/imgui.slang:1-66
---
引擎**没有**使用 `imgui_impl_glfw.cpp` 或 `imgui_impl_vulkan.cpp`：

- 输入：Platform 的回调调用 `ImGuiSystem::HandleMouse` / `HandleKeyboard` / `HandleChar` / `HandleScroll`，这些函数内部再调用新版 ImGui 事件 API：`io.AddMousePosEvent`、`io.AddMouseButtonEvent`、`io.AddKeyEvent`、`io.AddInputCharacter`、`io.AddMouseWheelEvent`；
- 帧生命周期：手动 `ImGui::NewFrame()` 与 `ImGui::Render()`；
- 渲染：自己写 `shaders/ui/imgui.slang` 管线，把 ImGui 的 `ImDrawData` 复制到每帧的顶点/索引缓冲，再逐 command list 绑定字体图集、设 scissor、`drawIndexed`。

```slang title="shaders/ui/imgui.slang（第 43–66 行）"
// Vertex shader entry point
[[shader("vertex")]]
VSOutput VSMain(VSInput input)
{
    VSOutput output;

    // Transform position
    output.Position = float4(input.Position * pushConstants.Scale + pushConstants.Translate, 0.0, 1.0);

    // Pass UV and color to fragment shader
    output.UV = input.UV;
    output.Color = input.Color;

    return output;
}

// Fragment shader entry point
[[shader("fragment")]]
float4 PSMain(VSOutput input) : SV_TARGET
{
    // Sample font texture and multiply by color
    float4 color = input.Color * fontTexture.Sample(input.UV);
    return color;
}
```


## 两个映射坑

1. **GLFW key code 不能直接转成 `ImGuiKey`**。GLFW 字母键值就是 ASCII（`GLFW_KEY_A == 65`），而 ImGui 的具名键从 `ImGuiKey_NamedKey_BEGIN` 附近开始（数百），直接 cast 会触发 ImGui 的断言。代码里有显式的 `GlfwKeyToImGuiKey()` 做范围映射。
2. **事件必须每帧都被转发**。键盘处理曾经在“相机守卫”处提前返回，导致 ImGui 收不到 Backspace 等按键，输入框删不了字。现在的顺序是：除 Tab 的特殊情况外，**先 `HandleKeyboard`，再判断其他门控**。

## ImGui 帧跨 Update 与 Render

- `Engine::Update()` 里调用 `imguiSystem->NewFrame()`，随后绘制顶层菜单、Demo 选择页、Editor/Scene Hierarchy/Inspector/材质/环境等面板；
- 面板代码记录 ImGui draw list，并**在此时发出修改请求或直接改 `RenderFeatures`**；
- `Engine::Render()` → `Renderer::Render()` 的最后，`ImGuiSystem::Render(cmd, frame)` 调用 `ImGui::Render()`，把 draw list 变成真正的 Vulkan 命令。

这让“UI 修改何时生效”取决于消费者在 Update 中的位置：

| 修改 | 消费者 | 生效时间 |
|---|---|---|
| 勾选 Bloom / SSAO 等 `RenderFeatures` | `Renderer::ApplyRenderFeatures()`（Render 开始） | 同一帧的 Render |
| 材质滑杆（写 `Material::overrides`） | 下一帧的 UBO 打包 / AS 重建 | 通常同帧 Render，但 Ray Query 材质表要等上传 |
| 角色 spawn/despawn | `CharacterSystem::update()`（面板绘制之前） | 下一帧 |
| 场景切换、界面标题等 | `Engine::Update()` 开头的请求分发 | 下一帧或稍后的安全点 |

> [!WHY] 为什么要自定义后端
> 节省一个依赖不是主要原因。核心是输入路由、字体图集、场景视图的 `ImGui::Image` 以及按帧重建的 VB/IB，都需要与引擎自己的帧同步和 descriptor 管理对齐。自己写之后，可以在 `ImDrawCmd::UserCallback` 里安全地绑定视口的场景 descriptor set，不必让后端猜哪个 tex id 对应哪个 Vulkan 句柄。代价是所有这些逻辑都必须自己维护：事件、字体上传、动态缓冲大小变化、每帧的 draw command 打包。

## 字体与高 DPI

`createFontTexture()` 在 Windows 上尝试 `C:/Windows/Fonts/segoeui.ttf`（再退 tahoma/arial），以 `16px × contentScale` 烘焙，并传递 `GetGlyphRangesChineseSimplifiedCommon()`，让中文面板有可显示的字形。找不到字体时退回 ImGui 默认点阵字体——此时中文很可能显示为方块或缺失，需要安装系统字体或换字体路径。

字体图集上传为单独的 `R8G8B8A8_UNORM` 图像，配采样器和单个 descriptor set，最终由 ImGui shader 采样。面板缩放通过 `content_scale` 调整字体与间距，避免高 DPI 下文字发虚。

## 从官方教程走到这一页

官方 [GUI: Vulkan integration](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/GUI/05_vulkan_integration.html) 和 [ImGui setup](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/GUI/02_imgui_setup.html) 会展示 renderer backend 的常规流程。本引擎没用 imgui_impl_glfw/vulkan，而是自行实现事件注入、字体/顶点/索引上传、绘制命令绑定；先修是 ImGui 绘制数据结构与 Vulkan 描述符/管线。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的常见做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **官方后端**：成熟、少 bug、自动处理平台差异；但引擎需要自己的多窗口/区域布局、自定义视口、额外输入门控时，官方后端也要定制。
> - **自写后端（本引擎）**：能实现 dock/viewport/输入顺序等定制；工作量与维护成本更高，字体/DPI/裁剪等细节要自己做。
> - **用其他 UI 框架**：如 retain mode/系统 UI，集成方式完全不同；当前未采用。
>
> **为什么本引擎没有采用、会遇到什么**：这只后端把 ImGui 的顶点/索引、纹理和描绘调用自己上传；需要手动处理 sRGB、字体图集、DPI、裁剪、输入事件的双重投递和同步。某些行为（屏幕坐标、剪裁、键位映射）在 ImGui 版本升级时容易变；当前测试没有覆盖所有平台。


> [!FUTURE] 如果继续扩展这个引擎
> 可以逐步补齐 DPI/IME/无障碍、提取 UI 的事件和缓冲区调试信息；或把 ImGui 后端部分改成共享库。尚未做。

## 读完自检

- 自定义后端要替代官方后端负责哪三类工作？
- 为什么“能画出 ImGui 窗口”并不能证明输入/裁剪/高 DPI 都对了？

## 回到代码：按这个顺序

1. 打开 `src/ui/imgui_system.cpp` 或 `renderer_ui` 的 ImGui 后端：看顶点/索引/字体纹理上传、descriptor 与 pipeline。
2. 对照 `src/core/engine.cpp` 的 `ImGui_ImplGlfw_NewFrame`/`ImGui::NewFrame` 和渲染器 RenderUI，确认画布与 GLFW 事件双投递。
3. 改 ImGui 版本/DPI/颜色时，先按现有后端最小替换纹理或顶点布局；用同屏文字/截图验证裁剪、缩放和输入焦点，不要同时改世界渲染。
