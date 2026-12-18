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
