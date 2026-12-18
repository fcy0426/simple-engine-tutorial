# 章导览页模板

复制到 `content/<章slug>.md`（首页放在 `content/overview.md`，并保留 `home: true`）。

```yaml
---
title: 章标题，直接写成给读者看的名字
slug: my-chapter            # 全局唯一；输出 my-chapter.html；已发布后不要改名
order: 19                  # 全局唯一章顺序
part: 工程                 # 左侧分组：开始 / 渲染 / 系统 / 工程 / 附录
summary: 一两句话说明本章解决什么问题；会出现在首页卡片、章标题下与搜索结果。
level: 进阶                # 入门 / 基础 / 进阶 / 深入 / 实用
tags: [关键词, 关键词]
sources:                   # 本章源码坐标：路径:起-止（必须带行号）
  - src/render/renderer_rendering.cpp:1214-1506, 1689-1820
  - shaders/geometry/pbr.slang:301-338
---
```

章导语：告诉读者这一章要解决什么问题，以及读完之后应该能做什么。不要把教学小节正文放进章导览页；它们应该各自成为一个页面。

章导览页可以放一张总览图或一个流程块（放在 raw 块里）：

```markdown
<!-- raw -->
<div class="flow">…</div>
<!-- /raw -->
```

生成器会自动把本章的小节索引用作导航；如果想把索引放在导语中的指定位置，使用：

```markdown
<!-- raw -->
<!-- chapter-sections -->
<!-- /raw -->
```

首页（项目导览）还可以放章卡片网格：

```markdown
<!-- raw -->
<!-- chapter-cards -->
<!-- /raw -->
```

小节索引的每一项由小节页面的 `title` 和 `summary` 生成，编号为 `章order.小节order`。

# 小节页面模板

复制到 `content/<章slug>/NN-<slug>.md`。一个小节一个文件，一个小节一个页面。

```yaml
---
title: 这一节的标题
slug: unique-in-chapter    # 章内唯一；输出 URL：<章slug>-<slug>.html
chapter: my-chapter        # 必填；所属章导览页的 slug
order: 1                   # 章内阅读顺序（从 1 开始）
summary: 这一页让读者学会/看懂什么；会出现在章小节索引和搜索里。
sources:                   # 本页源码坐标：路径:起-止；没有也可省略
  - scripts/file.cpp:10-38
---
```

用一段话告诉读者这一页要做什么、和上一页的关系；不要重复章导览页的整段介绍。

## 第一步：先看现象或数据

正文。可以用 `行内代码` 标出文件名、函数、字段。

```slang title="shaders/geometry/pbr.slang（第 301–338 行：小节标题）"
// 只贴最能说明问题的片段；标题里的行号必须真实存在，check.mjs 还会核对代码正文与这些源行一致
```

## 第二步：在本仓库里实现

逐步说明改哪里、为什么这样改，以及改完后运行什么命令、观察什么结果。

> [!WHY] 设计原因
> 解释为什么这样设计，以及一个会浪费读者几小时的具体陷阱。

> [!OPTIONAL] 可选扩展
> 代码或接口存在但主线未接线时，明确说明缺哪一步，不要伪造可运行代码。

## 检查点

- 能用一句话说明这一页的关键概念；
- 在源码中找到对应的入口；
- 知道如何验证自己的修改。

## 继续阅读

下一步链接由生成器自动放在页底（上一篇/下一篇）；正文里如需交叉引用，可写：

```markdown
[下一节](my-chapter/02-next.md)
```

（路径以 `content/` 为根；构建时会映射到页面 URL。）

# 写作约定速查

- 小节页面的 `##` 和 `###` 只生成本页 TOC，不生成侧栏条目；页面边界由文件决定。
- 章导览页的 `sources` 列全章；小节页的 `sources` 列本页相关的源码，二者都必须带 `路径:起-止`。
- 着色器代码块用 `slang`，C++ 用 `cpp`；示意代码要在标题里注明“示意/节选”。
- 不要为未实现或未接线的能力编造 API/着色器代码；用 `[!OPTIONAL]` 标清现状。
- 已有线下链接请参考 `README.md`“编辑内容”；发布前运行 `node tutorial-site/build.mjs; node tutorial-site/check.mjs`。
