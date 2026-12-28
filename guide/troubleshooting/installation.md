---
title: 安装问题
description: 处理 HorseMD 在 Windows、macOS 和 Android 上的常见安装与更新问题。
---

# 安装问题

<span class="version-badge">适用于 HorseMD v0.15.0</span>

## Windows 显示未知发布者

确认文件来自官网或 GitHub Release，文件名为 `HorseMD-Setup-版本号.exe`。在 SmartScreen 页面点击“更多信息”，再选择“仍要运行”。如果杀毒软件直接隔离文件，先核对下载来源和 Release，再向项目提交具体软件名称和检测结果。

## macOS 提示无法验证或已损坏

v0.14.8 起的 macOS 安装包已签名并经过 Apple 公证，正常双击即可打开。出现这个提示，通常是装的还是 v0.14.7 及更早的未签名版本，或者下载不完整：从官网或 GitHub Release 重新下载最新版。

要打开旧版本时，先在“应用程序”中 Control 点击 HorseMD，选择“打开”。仍失败时执行：

```bash
xattr -cr /Applications/HorseMD.app
```

Apple 芯片必须使用 `arm64.dmg`；Intel Mac 使用不带 `arm64` 的文件。

## Android 不允许安装 APK

进入系统设置，临时允许当前浏览器或文件管理器“安装未知应用”。安装完成后可以关闭权限。若提示解析失败，确认 APK 下载完整，并且没有误下载 `.blockmap` 或桌面安装包。

## 检查更新仍显示最新版

默认情况下，HorseMD 启动时检查一次，有新版本就提示，可以直接下载安装；状态栏的 GitHub 图标也会变成带红点的更新图标。也可以在“设置 › 关于 › 更新方式”里改成自动安装或手动检查。它读取 GitHub 最新正式版本，预发布和草稿不会推送。

macOS 11 和 12 停留在 v0.14.22：之后的版本需要 macOS 13，在旧系统上会提示不能更新，不会装上打不开的版本。

网络无法访问 GitHub API 时也可能检查失败。可以直接打开 [Releases](https://github.com/BND-1/horseMD/releases/latest) 查看。
