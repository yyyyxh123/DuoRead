# 按需发布 DuoRead

统一仓库为 [yyyyxh123/DuoRead](https://github.com/yyyyxh123/DuoRead)。在收到新的功能需求或修复请求后开发。每次发布都创建新的版本标签与 Release，保留历史版本。仓库没有定时发布或远程安装任务。

## 准备

1. 从最新的 `main` 开始开发。在 `tests/` 中补充对应的回归测试。
2. 在 `src/manifest.json` 递增三段式版本号，保留插件标识 `duoread@local.reader`。通常修复改动递增末位，新增功能递增中间一位。
3. 在 `CHANGELOG.md` 顶部增加同名的二级标题，例如 `## 0.2.1`。写明变化、安装包链接、兼容要求与已知限制。更新使用说明，仅提交源码与自拟示例，排除个人文献、账户信息和本地缓存。
4. 将改动提交到 Git。使用 Apple 芯片 Mac、macOS 26 或更高版本的 SDK、Python 3 和 Node.js 22 或更高版本，在仓库根目录执行本地构建。

```sh
python3 release.py
```

默认只在本机运行测试、编译、检查插件清单并生成文件。`build/DuoRead-版本号/` 下有 XPI、对应提交的源码 ZIP 和 `SHA256SUMS.txt`。本地构建不会替换 GitHub 上的旧文件，即使版本号相同也不会上传。

## 验证和发布

先在独立的 Zotero 配置里使用示例 PDF 测试双栏同步、选段、页码定位、问答、收藏、笔记导出与批量翻译。确认旧数据可用、原文不外传。将通过测试的提交合入远端 `main`。

正式发布时使用已登录的 GitHub CLI，以下命令中的示例版本号应与清单一致。

```sh
python3 release.py --publish 0.2.1
```

脚本会核对仓库、远端主分支和版本号，拒绝复用或降低已有版本。成功后再检查 [最新发布](https://github.com/yyyyxh123/DuoRead/releases/latest) 的附件和更新记录。如果发布中断，先检查同名标签、草稿及附件，不要删除或覆盖已有版本。

## 获取历史版本

从 [全部发布](https://github.com/yyyyxh123/DuoRead/releases) 选择对应的 XPI。要核对文件，可下载同一 Release 的安装包、源码 ZIP 和校验文件，放进同一目录后运行 `shasum -a 256 -c SHA256SUMS.txt`。切换旧版本前先备份本机收藏。升级或回退需要在 Zotero 的插件管理器中单独操作。
