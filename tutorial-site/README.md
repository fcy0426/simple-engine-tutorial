# SimpleEngine 工程教程（网站）

> **在线阅读（公网，GitHub Pages 托管）**：<https://fcy0426.github.io/simple-engine-tutorial/>
> 仓库：<https://github.com/fcy0426/simple-engine-tutorial>。网页不需要本机开机；本文件的本地预览命令只用于写作。

面向 [Vulkan SIGGRAPH 2026 课程](https://docs.vulkan.org/tutorial/latest/courses/siggraph2026_vk_tutorial/00_Overview.html) 的工程化补充教程。它不讲 Hello Triangle，而是以仓库当前源码为准，解释 SimpleEngine 的真实实现：双渲染路径、PBR 材质扩展、SSAO、后处理、Ray Query / GI、粒子、角色与物理、UI 输入、编辑器、地形与诊断。

> 站点本身是纯静态 HTML/CSS/JS，无构建时依赖、无外部 CDN/字体请求；可以直接本地打开，也可以部署到任意静态托管。
>
> **要对外提供网址，不需要你的电脑一直开机**：`dev.mjs` / `server.mjs` 只是写作期的本地预览。把 `site/` 上传/发布到静态托管（Cloudflare Pages、GitHub Pages、Netlify、自有服务器等）即可全天候访问，详见 [DEPLOY.md](DEPLOY.md)。

## 日常开发：一条命令

在仓库根目录运行：

```powershell
node tutorial-site/dev.mjs
# 打开 http://127.0.0.1:4173/
```

`dev.mjs` 会先构建一次，然后监听 `content/ assets/ lib/ build.mjs`：**保存 → 自动重新生成 → 浏览器自动刷新**。它只是一个本地静态服务器 + SSE live reload，没有额外依赖；按 Ctrl+C 停止。

不想要自动重建时，仍可用普通静态预览：

```powershell
node tutorial-site/server.mjs
```

也可以用任意静态服务器直接托管 `tutorial-site/site/`（构建产物）。如果直接双击 HTML，所有页面、搜索与交互实验同样可以工作（搜索索引已编译为 `assets/search-index.js`）。

## 30 秒更新速查

> 先记住一条：**永远改 `content/`、`assets/` 等源文件，不要直接改 `site/`**。`site/` 是构建产物，下一次构建会覆盖它。

| 你想做的事 | 改哪里 | 怎么完成 |
|---|---|---|
| 修正一句话、一个参数、一个代码片段 | `content/<章节>.md` | 保存（dev 模式自动重建刷新）；非 dev 模式跑 `node tutorial-site/build.mjs` |
| 修正“本章源码坐标”/依据的文件 | 该章节 Frontmatter 的 `sources` | 这是纯数据，生成器自动生成末尾源码列表 |
| 新增一篇功能章节 | 复制 `CHAPTER_TEMPLATE.md` 到 `content/`，填好 Frontmatter | 导航、首页卡片、TOC、上一篇/下一篇、搜索索引自动更新，无需改生成器 |
| 新增一篇的 frontmatter 不会写 | 打开 `CHAPTER_TEMPLATE.md` / `build.mjs` 注释 | `slug` 必须唯一，`order` 必须唯一，`part` 可复用或新建分组 |
| 引擎源码改动了，想找哪些章节要跟着改 | 不改文档，先跑：`node tutorial-site/sources.mjs <路径> [更多路径]` | 输出“源码坐标引用”和“正文提及”的章节清单 |
| 改站点样式/主题 | `assets/style.css` | 保存即可（dev 模式自动刷新） |
| 改互动实验或加新实验 | `assets/labs.js` + 章节里的 `<!-- raw -->` 块 | 具体示例搜 `data-lab="ssao"` 或 `data-lab="ggx"` |
| 发布前快速自检（无需 Chrome） | 不改内容 | `node tutorial-site/build.mjs; node tutorial-site/check.mjs` |
| 要做完整浏览器冒烟检查 | 不改内容 | `node tutorial-site/verify.mjs`（需本机 Chrome，可改脚本顶部路径） |

### 最常见的两个操作

**1）发现一处写错了**

1. 用编辑器全局搜索（VSCode：`Ctrl+Shift+F`）在 `tutorial-site/content/` 里找那句话或字段名；
2. 直接改 Markdown；
3. dev 模式下保存即自动重建，浏览器自动刷新；发布前跑一次 `node tutorial-site/build.mjs; node tutorial-site/check.mjs`。

**2）引擎增加了一个新功能，要补教程**

1. 先跑 `node tutorial-site/sources.mjs <改动的源文件>`，看现有哪些章节需要同步；
2. 在对应章节补一段“现象/原理/实现/踩坑”，或在 Frontmatter 的 `sources` 中追加新文件；
3. 如果是全新的功能，复制 `CHAPTER_TEMPLATE.md` 新建章节：

   ```powershell
   Copy-Item tutorial-site\CHAPTER_TEMPLATE.md tutorial-site\content\my-feature.md
   # 编辑新文件：改 title、slug（唯一短名）、order（唯一序号）、part、summary、sources 和正文
   # slug 决定 URL（my-feature.html）；不要把已发布章节的 slug 改名，否则旧链接会断
   ```

4. 自动跑一次：

   ```powershell
   node tutorial-site/build.mjs
   node tutorial-site/check.mjs
   ```

   它会检查 Frontmatter、源码坐标是否存在、所有站内链接和 TOC 锚点。

   如果习惯用 npm 脚本，也可以先 `cd tutorial-site`，再运行 `npm run build` / `npm run check` / `npm run dev`。

> [!TIP] 关于“18 篇”
> 侧栏的章节计数与首页章节卡片由数据自动生成；但正文里手写的“第 18 篇”、首页顶部的特性统计等不依赖篇数的文案仍由你维护。新增章节后用 `node tutorial-site/check.mjs` 不会发现这种语义问题——需要你自己搜索 `第 18 篇`、`18 篇` 之类的字样。

## 目录结构

```text
tutorial-site/
  content/               18 篇 Markdown 源文件（唯一的内容来源）
  assets/
    style.css            全站样式（暗色 / 亮色主题、响应式）
    site.js              主题、搜索、目录滚动高亮、复制代码、移动端侧栏
    labs.js              三个互动实验（GGX、SSAO、输入路由）
    favicon.svg
  lib/
    markdown.mjs         零依赖 Markdown → HTML（标题锚点、表格、提示框、原始 HTML 块等）
    highlight.mjs        轻量代码高亮
  build.mjs              生成器：Markdown → site/*.html + search-index.js
  dev.mjs                监听 + 自动重建 + SSE 浏览器自动刷新（日常开发推荐）
  server.mjs             纯静态服务器（127.0.0.1:4173）
  check.mjs              快速一致性检查：Frontmatter / 源码坐标 / 断链 / 锚点
  sources.mjs            输入引擎文件路径 → 查出哪些章节引用了它
  CHAPTER_TEMPLATE.md    新章节模板
  DEPLOY.md              公开上线指南（静态托管 / GitHub Pages）
  deploy/pages.yml       GitHub Pages Actions 工作流模板
  verify.mjs             用本机 Chrome + CDP 做页面/lab 的自动化冒烟检查（可选）
  site/                  构建产物（可部署目录）
  _shots/                视觉检查截图（可选，不参与构建）
```

## 编辑内容（原理）

1. 修改 `content/*.md`，这是唯一需要手写的地方。
2. 运行：

   ```powershell
   node tutorial-site/build.mjs
   ```

3. 刷新 `http://127.0.0.1:4173/`（或使用 `dev.mjs` 自动刷新）。

### Frontmatter

```yaml
---
title: 章节标题
slug: materials           # 输出文件 materials.html；首页使用 index.html
order: 5                  # 侧栏、上下篇顺序
part: 渲染                # 导航分组
summary: 一句话摘要，用于首页卡片、搜索结果与 meta description
level: 进阶
tags: [PBR, glTF, 材质]
home: true                # 仅项目导览可用
sources:                  # 章节末尾的“本章源码坐标”：路径:行号区间（必须带）
  - shaders/geometry/pbr.slang:301-338
  - src/render/renderer_rendering.cpp:1214-1506, 1689-1820
---
```

### 源码坐标与行号

- `sources` 的每一项使用 `仓库相对路径:起-止`；多个不相邻区间用逗号分隔，例如 `src/render/renderer_rendering.cpp:1214-1506, 1689-1820`。
- 行号对应当前工作区的源码快照；`check.mjs` 会检查每项都带行号、区间不越界。
- 章节正文引用的源码片段如果做了节选或简化，应明确标注（如“节选”/“示意”）；不要把未实现/未接线的功能写成实际代码，改用 `> [!OPTIONAL]` 说明它是可选扩展。
- 新增源文件引用时，先确保文件确实存在，再填入相关行号。

### 支持的 Markdown 约定

- 标题 `## / ###` 自动生成锚点和右侧 TOC；左侧导航会读取每章的 `##` 标题，生成可折叠的二级“小节”（带 `05.1` 这样的子编号），无需手写导航；
- 行内代码直接使用 Markdown 反引号即可；
- 代码块使用三个反引号，`` ```cpp title="optional" `` 中的 title 会显示为代码块标题；
- 提示框：

  ```markdown
  > [!WHY] 标题
  > 正文，支持 Markdown 和列表。
  ```

  类型：`NOTE / INFO / TIP / IMPORTANT / WARNING / DANGER / WHY / SOURCE / OFFICIAL / LAB / OPTIONAL`；
  `OPTIONAL` 用于标注“代码/接口存在但主线未启用或未接线”的可选扩展。
- 表格、有序/无序列表、引用、分隔线、代码块 ```language title="optional"``` 均支持；
- 需要原样输出的 HTML（互动实验、SVG 装饰、首页英雄区）放在：

  ```markdown
  <!-- raw -->
  <div>…</div>
  <!-- /raw -->
  ```

- 首页的章节卡片由生成器注入：在导览页放 `<!-- chapter-cards -->` 并使用 `raw` 包裹；
- 站内链接直接写 `.md`（例如 `[材质](materials.md)`），构建时会重写成正确 URL；指向项目导览的链接会映射到 `index.html`；
- 源码路径请用行内代码（生成器会给 `src/`、`shaders/` 等路径加样式），最佳实践是只引用**确实存在**的文件；
- 着色器代码块使用 `slang` 语言标记（`cpp` 用于 C++），不要让 Slang 片段继续标成 `cpp`；
- 代码块标题可带来源和行号：`` ```slang title="shaders/geometry/pbr.slang（第 301–338 行）" ``，方便读者直接核对。

## 构建产物与搜索

- `site/index.html` 及 17 篇章节 HTML；`##` 小节会生成左侧可折叠子导航与右侧目录；
- `site/assets/search-index.js`：全部章节标题、摘要、正文与 H2/H3 的纯文本索引，浏览器端直接加载，无需服务端；
- 当前首页的章节卡片、TOC、上下篇导航、阅读进度、搜索、主题切换、复制代码按钮、移动端侧栏都在生成时/客户端完成。

## 章节结构与维护

- 左侧导航的一级条目是「篇」（每篇一个 Markdown），展开后是篇内 `##` 小节；小节都有稳定锚点（例如 `materials.html#从-cpu-到-gpu128-字节的艺术`），因此可以单独引用、单独调整而不影响其他小节。
- 每篇末尾的源码坐标现在都带 `路径:起-止` 行号；引擎源码更新后，用 `check.mjs` 校验区间是否越界。
- 某个功能未实现或未接线时，正文用 `> [!OPTIONAL]` 标出，并在相关章节写清“有什么、缺什么、怎样才能接上”。
- 如果某个小节的内容长到值得独立成页，再把它拆成一个新的章节文件即可；当前先保持“篇 + 可折叠小节”的结构，避免 URL 大面积变化。

## 视觉与交互实验

- `assets/labs.js` 提供三个实验：
  - **GGX**（材质页）：滑杆改变 roughness，实时绘制 GGX NDF 的归一化波瓣、峰值与半高全宽；
  - **SSAO**（SSAO 页）：简化场景的屏幕空间深度重建 + 4×4 旋转 + 20 样本半球 + bias/range check + 5×5 高斯模糊；
  - **输入路由**（UI 输入页）：按 Engine 的门控顺序推演一次事件最终归谁。
- 实验是**概念演示**，不是引擎截图，也不应替代对真实实现的阅读。页面上均有标注。

## 自动验证（可选）

需要本机安装 Chrome，运行：

```powershell
node tutorial-site/build.mjs
node tutorial-site/verify.mjs
```

它会：

- 用无头 Chrome 打开首页、全部章节页与三个实验；
- 检查页面标题/H1/无横向溢出/搜索可用/移动端侧栏/亮暗主题；
- 将截图写到 `_shots/verify-*.png`；
- 收集 JS 异常与 console error；结束时杀掉浏览器进程。

如果 Chrome 不在 `C:/Program Files/Google/Chrome/Application/chrome.exe`，请修改 `verify.mjs` 顶部的路径。验证脚本不属于站点运行时。

## 内容原则与准确性

- 描述以**仓库源码**为准；旧的 README、设计文档与本教程有冲突时，以代码为准，并在章节中写明差异（例如 VMA 并未使用、TAA resolve 代码保留但当前 UBO 关闭、OMM 模块当前未实例化、RenderGraph 与一组 `sw_*` pass 未驱动主帧等）。
- 每篇末尾列出了“本章源码坐标”（Frontmatter `sources`）。
- 站内不会伪造引擎截图；视觉图都是 SVG/CSS/Canvas 概念示意。
- 更新引擎实现时，请同步修改对应章节，尤其是“已实现/未接线”的描述。

## 部署（公开上线）

把 `site/` 目录作为静态站点根目录即可（Cloudflare Pages、GitHub Pages、Netlify、Nginx、对象存储等均可）。所有链接都是相对链接，不依赖特定域名；若部署在子路径下也能工作。

- **最快**：Cloudflare Pages Direct Upload / Netlify Drop 上传 `site/` 文件夹；
- **长期自动**：使用 `deploy/pages.yml` 模板接入 GitHub Pages + Actions，push 后自动发布；
- 完整步骤、子目录路径改法、缓存建议与常见问题见 **[DEPLOY.md](DEPLOY.md)**。
