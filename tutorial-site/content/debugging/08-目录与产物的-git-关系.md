---
title: 目录与产物的 git 关系
slug: 目录与产物的-git-关系
chapter: debugging
order: 8
summary: logs、crashes、captures 等目录是运行时证据，不应当进入版本库；本页给出识别、忽略和保留必要样本的做法。
---
`logs/`、`crashes/`、`aftermath/`、`captures/`、`saves/` 通常属于运行时产物，工程配置也应避免把本机绝对路径提交。教程站里提到的 `out/build/...` 是示例路径，实际以你的 CMake 预设/构建目录为准。

## 哪些东西不要提交

- `logs/`、`crashes/`、`aftermath/`：运行时日志与崩溃证据，通常每次运行都会变；
- `captures/`、`saves/`：截图与存档，属于本机测试状态；
- `out/` 或你自己的构建目录：可由预设重新生成，不应提交；
- 个人 IDE 配置（如 `.vs/`）以及包含本机绝对路径的工程文件。

## 用 Git 确认

1. 先跑一次程序，让日志与崩溃目录出现；
2. 执行 `git status --short --untracked-files=all`，查看哪些运行时文件被当成未跟踪文件；
3. 如果这些目录出现，检查当前忽略规则：`git check-ignore -v logs/`；必要时在项目根添加类似下面的规则：

```gitignore
logs/
crashes/
aftermath/
captures/
saves/
out/
.vs/
```

4. 如果确实需要保留某个崩溃样本或截图作为证据，把它复制到 `docs/evidence/` 等可提交位置，起一个能说明日期/场景/问题的名字，并在旁边的文字里注明怎么复现；不要把整个 `aftermath/` 或 `captures/` 目录塞进仓库。
5. 本教程中出现的 `out/build/...` 只是示例路径，实际以你的 CMake 预设和构建目录为准。

> [!TIP] 环境相关文件
> 不要把带本机盘符、用户名或绝对路径的配置文件提交；它们会让其他机器上的构建直接失败，也会在 diff 里泄漏本机环境信息。

## 从官方教程走到这一页

官方 [CI/CD](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Tooling/02_cicd.html) 与 [Extensions](https://docs.vulkan.org/tutorial/latest/Building_a_Simple_Engine/Tooling/05_extensions.html) 强调构建产物/环境可重复；本页处理 logs/crashes/captures 等运行证据不能入库的实践。先修是 Git 忽略规则和“源资产 vs 生成物”。

> [!COMPARE] 同一目标的其它路线（本引擎未采用）
> **下面是通用技术背景和其它项目的做法，不属于 SimpleEngine 当前实现，也不是本仓库实测结果。**
>
> - **把运行日志/截图都提交**：证据齐全易查，但数据大、带路径/隐私、很快过时；
> - **全部忽略并只留口头结论**：仓库干净但无法复核历史；
> - **分层管理（建议）**：忽略可再生的日志/截图，保留小体积的失败样例与文字摘要/复现脚本；本页倾向这种折中。
>
> **为什么本引擎没有采用、会遇到什么**：运行时日志、崩溃 dump、截图与 Aftermath 通常是本机环境证据，不应进 git；但某个最小 bug 的日志片段可能值得作为 issue 附件而不是源码。当前没有统一 `.gitignore` 与存档策略；不同平台/工具路径可能漏。


> [!FUTURE] 如果继续扩展这个引擎
> 可在 `docs/evidence/` 放小型脱敏摘要 + 校验和，原始大文件存对象存储；或提供采集脚本。当前主要靠手动。

## 读完自检

- 如何区分“构建需要”的文件和“调试产生”的文件？
- 为什么把整个 captures 文件夹提交会伤害后续维护？

## 回到代码：按这个顺序

1. 在仓库根 `.gitignore`、`tutorial-site/.gitignore` 与构建配置中找产物目录（build/_deps/spv/截图等）。
2. 用 `git status --short` 验证一次构建/截图后哪些文件出现；将生成物和手写源的边界写清楚。
3. 要提交的新文件只包含源/文档/需要分发的资产；如果改生成器/教程，分别跑 `cmake`/构建/`node tutorial-site/check.mjs`，不要用 git clean 回收还没备份的改动。
