# 部署上线：不依赖你的电脑

> **当前线上地址**：<https://fcy0426.github.io/simple-engine-tutorial/>（仓库：<https://github.com/fcy0426/simple-engine-tutorial>）。该站点通过 GitHub Actions 自动部署，后续更新只需推送到该仓库的 `main` 分支。

## 先分清两个东西

| 用途 | 命令 / 文件 | 是否需要你的电脑一直开机 |
|---|---|---|
| **开发预览**：写文档时自动重建、浏览器自动刷新 | `node tutorial-site/dev.mjs` → `http://127.0.0.1:4173/` | 需要，仅用于你自己改稿 |
| **公开网站**：任何人、任何时间可访问 | 上传 `tutorial-site/site/` 到静态托管 | **不需要** |

`site/` 是纯静态站点：

- 没有后端、数据库或需要常驻的进程；
- 全文搜索的索引是 `site/assets/search-index.js`，在浏览器本地加载；
- GGX / SSAO / 输入路由实验全部在浏览器里运行；
- 所有链接都是相对路径，所以放在域名根目录或子路径（如 `https://example.com/engine-tutorial/`）都可以。

**只有 `dev.mjs` 里的自动刷新依赖本机服务。部署后的站点不需要运行 Node，也不需要你的电脑在线。**

---

## 方案 A：最快上线（拖拽 `site/` 文件夹）

适合马上拿到一个公网网址：

1. 在仓库根目录构建：

   ```powershell
   node tutorial-site/build.mjs
   node tutorial-site/check.mjs
   ```

2. 打开 Cloudflare Dashboard → **Workers & Pages → Pages → Create → Direct Upload**（或 Netlify Drop 等支持拖拽的静态托管），把 `tutorial-site/site/` **文件夹**（或同内容的压缩包）拖进去；
3. 部署完成会得到一个 HTTPS 公网地址（例如 `https://<project>.pages.dev`），关闭电脑后仍可访问；
4. 以后更新内容：重新构建，再重新上传 `site/` 即可。

可选：仓库里已经生成了 `tutorial-site/simpleengine-tutorial-site.zip`（根的 `index.html` 位于压缩包第一层）。如果托管平台要求“文件夹而不是 zip”，直接上传 `site/` 目录即可。

> 说明：控制台页面和菜单名称会随平台改版而变化，以你登录时看到的界面为准。任何支持“上传静态目录 / 连接 Git 仓库并执行构建命令”的平台都可以。

---

## 方案 B：长期维护（GitHub Pages + GitHub Actions）

一次配置，之后每次 `git push` 自动构建并发布。适合把这个网站和 SimpleEngine 仓库一起维护。

### 1. 准备一个你名下的 GitHub 仓库

本站可以作为独立仓库（例如 `simpleengine-tutorial`），也可以作为 SimpleEngine 仓库里的一个目录。

**情况一：独立仓库，`tutorial-site/` 在仓库根目录**

1. 把 `tutorial-site/` 放进仓库；
2. 将模板复制为工作流：

   ```powershell
   New-Item -ItemType Directory -Force .github\workflows | Out-Null
   Copy-Item tutorial-site\deploy\pages.yml .github\workflows\pages.yml
   ```

3. 在 GitHub 仓库的 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**；
4. commit 并 push 到 `main`；
5. 等待 Actions 里的 “Deploy tutorial to GitHub Pages” 完成，站点地址为：

   ```text
   https://<你的用户名>.github.io/<仓库名>/
   ```

**情况二：`tutorial-site/` 在子目录**（当前检出位于 `attachments/simple_engine/tutorial-site/`）

复制模板后，把工作流中的路径改成你的实际位置。示例（假设站点在 `attachments/simple_engine/tutorial-site/`）：

```yaml
on:
  push:
    paths:
      - 'attachments/simple_engine/tutorial-site/**'
      - '.github/workflows/pages.yml'
jobs:
  build:
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: node attachments/simple_engine/tutorial-site/build.mjs
      - run: node attachments/simple_engine/tutorial-site/check.mjs
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: attachments/simple_engine/tutorial-site/site
```

> 如果你的工作副本来自 KhronosGroup 的 Vulkan-Tutorial 上游仓库，不要直接向上游推送文档站点；请把这些文件放进**你自己的**仓库 / fork，并使用你有权限的 Actions。模板 `pages.yml` 假定 `tutorial-site/` 在仓库根目录。

### 2. 之后的更新流程

编辑 → 运行本地检查 → commit → push：

```powershell
node tutorial-site/build.mjs
node tutorial-site/check.mjs
git add tutorial-site content...   # 按你的仓库布局添加
git commit -m "docs: update SSAO chapter"
git push
```

GitHub Actions 会自动重新生成并发布。公开站点不需要你的电脑开机。

---

## 方案 C：自己的服务器 / 对象存储

适用于有服务器或已有域名的情况：

1. 在任意机器上执行 `node tutorial-site/build.mjs`（只构建时需要 Node）；
2. 把 `site/` 下的**全部内容**上传到 Web 根目录或对象存储静态网站目录：

   ```text
   index.html
   build.html
   ssao.html
   ...
   assets/
   404.html
   ```

3. 配置静态网站时把 `index.html` 设为默认文档，`404.html` 设为 404 页面（可选）；
4. 文件更新后重新上传。由于本站文件名固定（没有带 hash 的构建文件名），建议 HTML 使用 `Cache-Control: no-cache`，CSS/JS 使用较短缓存或同样 `no-cache`，避免用户拿到旧内容。

Nginx 最小示例：

```nginx
server {
    listen 80;
    server_name tutorial.example.com;
    root /var/www/simpleengine-tutorial;
    index index.html;

    location / {
        try_files $uri $uri/ =404;
    }

    location = /404.html {
        internal;
    }
}
```

---

## 部署前检查

```powershell
# 1. 重新构建并做无浏览器一致性检查
node tutorial-site/build.mjs
node tutorial-site/check.mjs

# 2. 可选：有 Chrome 时做完整页面/实验冒烟测试
node tutorial-site/verify.mjs
```

检查通过后，`site/` 就是完整可部署的站点。当前版本构建结果是 **19 章 + 156 个独立小节页面 = 175 个教程页（另有 404.html），全部站内链接有效**。

---

## 常见问题

**Q：部署后还需要运行 `dev.mjs` 或 `server.mjs` 吗？**  
不需要。它们只用于本地开发预览；公开托管只读取 `site/` 里的静态文件。

**Q：部署后修改文档，直接改服务器上的 HTML 可以吗？**  
可以临时改，但下次重新上传/自动构建会覆盖。长期应当改 `content/`，再构建发布。

**Q：自动施工（GitHub Actions）需要安装 npm 依赖吗？**  
不需要。本站零依赖，只需要 Node 运行 `build.mjs`；工作流使用 `actions/setup-node` 安装指定 Node 版本即可。

**Q：可以放在子路径下吗，比如 `https://example.com/se/tutorial/`？**  
可以。本站所有内部链接与资源路径都是相对路径，`/__dev_events` 只存在于本地 `dev.mjs`，构建产物中没有它。
