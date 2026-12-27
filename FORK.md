# 个人 Fork 与上游同步说明

本仓库是 [Ficorcc/utterlog](https://github.com/Ficorcc/utterlog) 的个人 fork，作为长期博客使用并做二次开发。本文记录远端与分支约定，避免同步上游时弄乱工作分支。

## 远端约定

| 远端 | 地址 | 用途 |
|---|---|---|
| `origin` | `https://github.com/Hi-Yincan/utterlog.git` | 个人 fork，推送自己的提交 |
| `upstream` | `https://github.com/Ficorcc/utterlog.git` | 上游，只读拉取更新 |

若换机器后没有 `upstream`：

```bash
git remote add upstream https://github.com/Ficorcc/utterlog.git
```

## 分支约定

- **`main`**：只作为上游镜像，保持与 `upstream/main` 一致，不直接提交二开代码。
- **`personal`**：日常开发与二开分支，跟踪 `origin/personal`。

## 日常二开

在 `personal` 分支提交并推送：

```bash
git switch personal
git add -A
git commit -m "feat: ..."
git push
```

## 同步上游更新

```bash
git fetch upstream

# 1. 更新 main 镜像（仅允许快进）
git switch main
git merge --ff-only upstream/main
git push origin main

# 2. 把 personal 变基到最新 main
git switch personal
git rebase main
git push --force-with-lease origin personal
```

如果 `personal` 上有未提交改动，先 `git stash` 或提交后再切换分支。

## 冲突预期

以下路径已被 `.gitignore` 隔离，不随上游同步产生 Git 冲突：

- `.env`、`.env.local` 等本地配置
- `uploads/`
- `content/themes/*`、`content/plugins/*`（自定义主题与插件）
- `backups/`、`data/`、`pgdata/` 等运行数据

直接修改被 Git 跟踪的源码（如 `app/start/src/**`、内置主题 `ShanYing`/`Azure`、`CHANGELOG.md`、`bun.lock` 等）时，如果上游也改动了同一区域，`git rebase main` 可能产生冲突。

解决冲突：

```bash
git status                  # 查看冲突文件
# 手动编辑，去掉冲突标记后：
git add <冲突文件>
git rebase --continue
```

如果某个提交不再需要，可以用 `git rebase --skip`；想放弃本次 rebase 回到之前状态，用 `git rebase --abort`。同步解决一次后，开启 `git config --global rerere.enabled true` 可让 Git 记住解法。
