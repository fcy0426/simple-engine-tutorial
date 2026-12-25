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
| 修正章导览页 | `content/<章节>.md` | 保存（dev 模式自动重建刷新）；非 dev 模式跑 `node tutorial-site/build.mjs` |
| 修正某一小节页面 | `content/<章节>/<序号-slug>.md` | 同上；每个小节是一个独立页面 |
| 修正某页的源码坐标/依据文件 | 该页 Frontmatter 的 `sources` | 这是纯数据，生成器自动生成该页末尾源码列表 |
| 新增一章的导览页 | 复制 `CHAPTER_TEMPLATE.md` 的章导览部分到 `content/`，填好 Frontmatter | 导航、首页卡片、上一篇/下一篇、搜索索引自动更新，无需改生成器 |
| 新增一个小节页面 | 复制 `CHAPTER_TEMPLATE.md` 的小节部分到 `content/<章节>/NN-<slug>.md` | 侧栏、本章小节索引、上一篇/下一篇、搜索索引自动更新 |
| 新增小节的 frontmatter 不会写 | 打开 `CHAPTER_TEMPLATE.md` / `build.mjs` 注释 | 章节 `slug` 与 `order` 全局唯一；小节 `slug` 与 `order` 在所属章内唯一；小节必须写 `chapter: <章slug>` |
| 引擎源码改动了，想找哪些页面要跟着改 | 不改文档，先跑：`node tutorial-site/sources.mjs <路径> [更多路径]` | 输出“源码坐标引用”和“正文提及”的页面清单 |
| 改站点样式/主题 | `assets/style.css` | 保存即可（dev 模式自动刷新） |
| 改互动实验或加新实验 | `assets/labs.js` + 章节里的 `<!-- raw -->` 块 | 具体示例搜 `data-lab="ssao"` 或 `data-lab="ggx"` |
| 发布前快速自检（无需 Chrome） | 不改内容 | `node tutorial-site/build.mjs; node tutorial-site/check.mjs`（含代码块内容与源码行号的一致性校验） |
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
   # 章导览页 URL 为 my-feature.html；不要把已发布章节的 slug 改名，否则旧链接会断
   ```

4. 自动跑一次：

   ```powershell
   node tutorial-site/build.mjs
   node tutorial-site/check.mjs
   ```

   它会检查 Frontmatter、源码坐标是否存在、所有站内链接和 TOC 锚点。

   如果习惯用 npm 脚本，也可以先 `cd tutorial-site`，再运行 `npm run build` / `npm run check` / `npm run dev`。

> [!TIP] 关于“19 章 / 156 小节”
> 侧栏的章节/小节计数、首页章节卡片与章导览页的小节索引由数据自动生成；但正文里手写的章节号、页数、首页顶部的特性统计等仍由你维护。新增章节或小节后用 `node tutorial-site/check.mjs` 不会发现这种语义问题——需要你自己搜索 `19 章`、`156`、`175` 之类的字样。

## 目录结构

```text
tutorial-site/
  content/               19 个章导览页 + 156 个小节页面（唯一的内容来源）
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

1. 修改 `content/` 下的 Markdown，这是唯一需要手写的地方。
2. 运行：

   ```powershell
   node tutorial-site/build.mjs
   ```

3. 刷新 `http://127.0.0.1:4173/`（或使用 `dev.mjs` 自动刷新）。

### Frontmatter

章导览页（`content/materials.md`）：

```yaml
---
title: 材质系统：从 glTF 到像素
slug: materials           # 章导览页 URL：materials.html；首页使用 index.html
order: 5                  # 全局章顺序（唯一）
part: 渲染                # 左侧导航分组
summary: 一两句话说明本章解决什么问题，用于首页卡片、搜索结果与 meta description
level: 进阶
tags: [PBR, glTF, 材质]
home: true                # 仅项目导览章可用
sources:                  # 本章源码坐标：路径:行号区间（必须带）
  - shaders/geometry/pbr.slang:301-338
  - src/render/renderer_rendering.cpp:1214-1506, 1689-1820
---
```

小节页面（`content/materials/05-shader-侧数值如何变成颜色.md`）：

```yaml
---
title: Shader 侧：数值如何变成颜色
slug: shader-侧数值如何变成颜色     # 章内唯一；小节 URL 为 materials-shader-侧数值如何变成颜色.html
chapter: materials                 # 所属章导览页的 slug
order: 5                           # 章内阅读顺序
summary: 一两句话说明本页解决什么问题，用于本章小节索引与搜索
sources:                           # 本页源码坐标（可为空）
  - shaders/geometry/pbr.slang:266-338, 405-415
---
```

章导览页的 `order` 全局唯一；小节页面的 `order` 只需在所属章内唯一。小节页面在左侧导航和“本章小节”索引中的编号由 `章order.小节order` 自动生成。

### 源码坐标与行号

- `sources` 的每一项使用 `仓库相对路径:起-止`；多个不相邻区间用逗号分隔，例如 `src/render/renderer_rendering.cpp:1214-1506, 1689-1820`。
- 行号对应当前工作区的源码快照；`check.mjs` 会检查每项都带行号、区间不越界。标题带行号的代码块还会被核对正文：未标“节选/示意”的块要求与那些源行一致，标“节选”的块允许删行但顺序不能乱。
- 章节正文引用的源码片段如果做了节选或简化，应明确标注（如“节选”/“示意”）；不要把未实现/未接线的功能写成实际代码，改用 `> [!OPTIONAL]` 说明它是可选扩展。
- 新增源文件引用时，先确保文件确实存在，再填入相关行号。

### 支持的 Markdown 约定

- 标题 `## / ###` 只在**当前页面内**生成锚点和右侧 TOC；左侧导航由“章导览页 + 小节页面文件”自动生成，不再从 `##` 抽取可展开小节；
- 行内代码直接使用 Markdown 反引号即可；
- 代码块使用三个反引号，`` ```cpp title="optional" `` 中的 title 会显示为代码块标题；
- 提示框：

  ```markdown
  > [!WHY] 标题
  > 正文，支持 Markdown 和列表。
  ```

  类型：`NOTE / INFO / TIP / IMPORTANT / WARNING / DANGER / WHY / SOURCE / OFFICIAL / LAB / OPTIONAL / COMPARE / FUTURE`；
  `OPTIONAL` 用于“代码/接口存在但主线未启用或未接线”；`COMPARE` 专门放“同一效果的其它路线”，正文必须明确写着**这些方案未在本引擎实现，属于通用技术背景而不是本仓库实测**；`FUTURE` 放可执行的未来扩展方向。不要把备选路线写成当前引擎的代码路径。
- 表格、有序/无序列表、引用、分隔线、代码块 ```language title="optional"``` 均支持；
- 需要原样输出的 HTML（互动实验、SVG 装饰、首页英雄区）放在：

  ```markdown
  <!-- raw -->
  <div>…</div>
  <!-- /raw -->
  ```

- 章导览页的“本章小节”索引由生成器自动生成并追加；也可以在 `<!-- raw -->` 块里放 `<!-- chapter-sections -->` 指定插入位置。
- 首页的章节卡片由生成器注入：在 `<!-- raw -->` 块里放 `<!-- chapter-cards -->`（原来的 `raw` 标记不会自动保护其中的注释，必须写在 raw 块内）；
- 站内链接可以直接写 `.md` 源文件路径（例如 `[材质](materials.md)`；小节页按 `content/` 根路径写，如 `[Shader 层](materials/05-shader-侧数值如何变成颜色.md)`），构建时会映射到正确 URL；指向项目导览的链接会映射到 `index.html`；
- 源码路径请用行内代码（生成器会给 `src/`、`shaders/` 等路径加样式），最佳实践是只引用**确实存在**的文件；
- 着色器代码块使用 `slang` 语言标记（`cpp` 用于 C++），不要让 Slang 片段继续标成 `cpp`；
- 代码块标题可带来源和行号：`` ```slang title="shaders/geometry/pbr.slang（第 301–338 行）" ``，方便读者直接核对。

## 构建产物与搜索

- 当前共 **175 个教程页面**：`site/index.html`、其余 18 个章导览页，以及 156 个小节页面；章导览页可展开本章小节，侧栏直接链接到每个小节页面；
- 章导览页的路径为 `<章slug>.html`，小节页面的路径为 `<章slug>-<小节slug>.html`；旧版本留下的 `materials.html#从-cpu-到-gpu128-字节的艺术` 这类锚点，在章导览页会自动重定向到对应小节页；
- `site/assets/search-index.js`：全部页面的标题、摘要、正文与 H2/H3 纯文本索引；搜索框默认列出章，输入关键词可命中任意小节页面；
- 当前首页的章节卡片、TOC、上下篇导航、阅读进度、搜索、主题切换、复制代码按钮、移动端侧栏都在生成时/客户端完成。

## 章节结构与维护

- 每个章导览页是一个页面，章内每个小节也是独立页面；侧栏展开某章即可直接进入该小节，页内底部有上一篇/下一篇。
- 小节页面由原章节导览页中的二级小节拆分而来；小节内部的 `###/####` 标题在拆分时上移一级，成为页面的 `##/###` 并出现在右侧 TOC。
- 章导览页汇总本章：标题、摘要、导语、“本章小节”索引、本章源码坐标。小节页包含面包屑、章/节编号、正文、本页源码坐标和上下篇。
- 章导览页上旧版本的小节锚点（`materials.html#slug`）会自动重定向到新小节页；已公开的小节页 slug 不要改名，否则旧链接会断。
- 某个功能未实现或未接线时，正文用 `> [!OPTIONAL]` 标出，并在相关章节写清“有什么、缺什么、怎样才能接上”。
- 如果要新增一个教学单元，请新建一个小节页面文件，而不是把内容塞回章导览页。只有章导览、章节分组或跨章引言才放在章导览页。

## 视觉与交互实验

- `assets/labs.js` 提供三个实验：
  - **GGX**（材质页）：滑杆改变 roughness，实时绘制 GGX NDF 的归一化波瓣、峰值与半高全宽；
  - **SSAO**（SSAO 页）：简化场景的屏幕空间深度重建 + 4×4 旋转 + 20 样本半球 + bias/range check + 5×5 高斯模糊；
  - **输入路由**（UI 输入页）：按事件优先级推演一次输入最终归谁；页面会补充鼠标、键盘、滚轮三个 handler 的实际差别。
- 实验是**概念演示**，不是引擎截图，也不应替代对真实实现的阅读。页面上均有标注。

## 自动验证（可选）

需要本机安装 Chrome，运行：

```powershell
node tutorial-site/build.mjs
node tutorial-site/verify.mjs
```

它会：

- 用无头 Chrome 打开首页、全部 175 个教程页面与三个实验（实验在小节页上，例如 SSAO 实验室在 `ssao-动手做调参观察清单.html`）；
- 检查页面标题/H1/无横向溢出/搜索可用/移动端侧栏/亮暗主题；
- 将截图写到 `_shots/verify-*.png`；
- 收集 JS 异常与 console error；结束时杀掉浏览器进程。

如果 Chrome 不在 `C:/Program Files/Google/Chrome/Application/chrome.exe`，请修改 `verify.mjs` 顶部的路径。验证脚本不属于站点运行时。

## 内容原则与准确性

每个章导览页现在有完整的章导读（官方定位、先修、全章知识地图、取舍、其它路线、未来与自检）；每个小节在本引擎的源码解释之外，还包含**官方教程衔接、同一目标其它路线（`COMPARE`）、本引擎为何没有采用、可执行的未来方向（`FUTURE`）和自检**。这些扩展部分同样遵守：只有能回到当前源码/官方资料的才是事实；其它路线一律标明是通用技术背景，不是本仓库已实现的功能。


- 描述以**仓库源码**为准；旧的 README、设计文档与本教程有冲突时，以代码为准，并在章节中写明差异（例如 VMA 并未使用、TAA resolve 代码保留但当前 UBO 关闭、OMM 模块当前未实例化、RenderGraph 与一组 `sw_*` pass 未驱动主帧等）。
- 章导览页列出“本章源码坐标”（Frontmatter `sources`）；小节页列出本页相关的“本页源码坐标”（拆分时从章级列表筛选，之后人工维护）；两者都必须是真实存在的文件与行号区间。
- 站内不会伪造引擎截图；视觉图都是 SVG/CSS/Canvas 概念示意。
- 更新引擎实现时，请同步修改对应章节，尤其是“已实现/未接线”的描述。

## 部署（公开上线）

把 `site/` 目录作为静态站点根目录即可（Cloudflare Pages、GitHub Pages、Netlify、Nginx、对象存储等均可）。所有链接都是相对链接，不依赖特定域名；若部署在子路径下也能工作。

- **最快**：Cloudflare Pages Direct Upload / Netlify Drop 上传 `site/` 文件夹；
- **长期自动**：使用 `deploy/pages.yml` 模板接入 GitHub Pages + Actions，push 后自动发布；
- 完整步骤、子目录路径改法、缓存建议与常见问题见 **[DEPLOY.md](DEPLOY.md)**。
