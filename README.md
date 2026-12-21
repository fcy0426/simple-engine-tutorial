# SimpleEngine 工程教程

**在线阅读：[https://fcy0426.github.io/simple-engine-tutorial/](https://fcy0426.github.io/simple-engine-tutorial/)**

面向 [Vulkan SIGGRAPH 2026 课程](https://docs.vulkan.org/tutorial/latest/courses/siggraph2026_vk_tutorial/00_Overview.html) 的工程化补充教程。以 SimpleEngine 当前源码为准，讲解官方课程较少覆盖的工程问题：双渲染路径、PBR 材质扩展、SSAO、后处理、Ray Query / GI、粒子、角色与物理、UI 输入、编辑器、地形与诊断。

- 全站 **18 章、149 个独立小节页面（共 167 个教程页）**，含 SSAO、GGX 与输入路由三个浏览器内互动实验；
- 章导览页与小节页面末尾的源码坐标全部带真实行号区间（路径:起-止）；未实现或未接线的能力会明确标为“可选扩展”；
- 每章有完整导读与知识地图；每节包含官方教程衔接、COMPARE 对照其它路线（明确标注本引擎未采用）、本引擎取舍、FUTURE 展望和读完自检；
- 纯静态站点：搜索索引、主题切换和实验都在浏览器里运行；
- 由 GitHub Pages 托管，**不需要个人电脑保持开机**；每次推送 `main` 都会自动重建并发布。

## 仓库结构

```text
tutorial-site/          教程源文件、生成器与示例
  content/              18 个章导览页 + 149 个小节页面（Markdown 源文件）
  assets/               CSS、前端脚本、互动实验
  build.mjs             零依赖静态站点生成器
  check.mjs             一致性检查（Frontmatter / 行号区间 / 代码块内容 / 断链 / 锚点）
  dev.mjs               本地自动重建 + 浏览器自动刷新
  README.md             编辑、扩展与部署说明
.github/workflows/pages.yml   GitHub Pages 自动发布工作流
```

## 本地预览

```powershell
node tutorial-site/dev.mjs
# http://127.0.0.1:4173/
```

## 修改与更新

改 `tutorial-site/content/` 里的 Markdown 并保存；本地开发模式下页面会自动重建刷新。提交并推送到 `main` 后，GitHub Actions 会自动运行构建和检查并更新线上站点。

- 更新速查：[tutorial-site/README.md](tutorial-site/README.md)
- 公开上线/部署说明：[tutorial-site/DEPLOY.md](tutorial-site/DEPLOY.md)

> 该站点为 Vulkan 官方教程的社区补充项目，不是 Khronos 官方文档。教程中若有与源码不一致之处，以 SimpleEngine 项目当前源码为准。
