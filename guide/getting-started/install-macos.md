---
title: macOS 安装
description: 在 Apple 芯片或 Intel Mac 上安装 HorseMD。
---

# macOS 安装

<span class="version-badge">适用于 HorseMD v0.15.0</span>

先根据[下载正确的版本](/getting-started/download)选择 Apple 芯片或 Intel 安装包。需要 macOS 13 或更新的系统。

## 安装应用

1. 双击下载好的 `.dmg` 文件。
2. 将 HorseMD 图标拖入“应用程序”文件夹。
3. 打开访达，进入“应用程序”，双击 HorseMD。
4. 第一次打开时，系统会提示“HorseMD 是从互联网下载的 App，你确定要打开它吗？”，点“打开”。

从 v0.14.8 起，macOS 安装包使用 Apple Developer ID 签名，并经过 Apple 公证，双击就能打开，不需要按住 Control 点击，也不需要在终端里执行命令。

## 仍提示“已损坏”或“无法验证开发者”

v0.14.7 及更早的安装包没有签名，会出现这个提示。请从官网或 [GitHub Release](https://github.com/BND-1/horseMD/releases/latest) 下载最新版，替换“应用程序”里的旧版本。

如果暂时要打开旧版本：在“应用程序”中按住 Control 点击 HorseMD，选择“打开”；仍然失败时，打开“终端”执行：

```bash
xattr -cr /Applications/HorseMD.app
```

命令只清除这个应用的下载隔离属性，不会修改你的 Markdown 文档。

::: danger 确认应用来源
只对从 HorseMD 官网或 GitHub Release 下载的应用执行该命令。不要对来源不明的软件批量清除安全属性。
:::

## 更新版本

有新版本时，HorseMD 右下角会弹出“发现新版本”。点 **直接下载**，HorseMD 会在后台下载并校验安装包，下载完成后点 **重启并安装**，HorseMD 会退出、替换“应用程序”里的旧版并自动重新打开。下载前会自动比较 GitHub 和国内加速镜像的速度，选最快的线路；无论从哪里下载，都用 GitHub 公布的校验值核对。有未保存的文档时会先询问。也可以在“设置 › 关于 › 检查更新”里手动检查。

如果 HorseMD 不在“应用程序”文件夹里运行（例如直接从 `.dmg` 打开），点“直接下载”会下载并打开新版 `.dmg`，按下面的方法手动替换即可。

手动更新：退出正在运行的 HorseMD，打开新版 `.dmg`，再次将应用拖入“应用程序”并选择替换。若 macOS 仍复用旧进程，请彻底退出后再打开。

安装完成后继续阅读[第一次启动](/getting-started/first-launch)。
