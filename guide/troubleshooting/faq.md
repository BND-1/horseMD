---
title: 常见问题
description: HorseMD 价格、隐私、平台、格式兼容和功能范围常见问答。
---

# 常见问题

<span class="version-badge">适用于 HorseMD v0.15.0</span>

## HorseMD 收费吗

不收费。HorseMD 使用 MIT 协议开源，不需要账号。项目可能接受赞助，但不会影响本地编辑功能。

## 文档会上传到服务器吗

不会自动上传。文件直接保存在你选择的磁盘位置，HorseMD 不要求登录。只有你自己打开云同步、AI、图床，或者文档里有网络图片、检查更新时，才会访问网络。用 AI 时，只有你要求发送的内容会发给你选的那家服务，见[会发送什么](/ai/#会发送什么)。

## HorseMD 的 AI 要钱吗

HorseMD 不收钱。联网的 AI 服务要用你自己的 API key，费用由那家服务收；用 Ollama 或 LM Studio 在自己电脑上运行模型不用付费。AI 默认是关闭的，不打开就完全看不到。见 [AI 与终端](/ai/)。

## 支持哪些平台

电脑版支持 Windows x64、macOS 13 及以上（Apple 芯片和 Intel）、Linux（Ubuntu / Debian 的 `.deb` 和 Arch 的安装包）。手机版支持 Android（APK 或 Google Play 内测）和 iPhone、iPad（App Store，中国大陆区暂未上架）。

## 能直接替代 Typora 吗

HorseMD 支持所见即所得、表格、代码、公式、Mermaid、自定义主题和 PDF 导出，并增加标签页、多个文件夹的工作区、分屏、审阅、云同步、AI 和终端。但不同 Markdown 引擎对 HTML、主题 CSS 和扩展语法的处理可能不同，迁移重要文档前应保留备份。

## 支持云同步吗

可以为你明确选择的文件夹连接 WebDAV 或 S3 兼容存储，默认会自动同步（保存后、打开软件和切回窗口时），也可以随时手动同步；少数服务商要求时也可填写可选 User-Agent。它不需要 HorseMD 账号，也不会扫描电脑上的其他目录。手机版也能同步，电脑和手机都支持端到端加密。完整步骤见[云同步文件夹](/basics/cloud-sync)。

## 可以编辑普通文本吗

可以。`.txt` 等文件使用快速文本编辑器，不经过 Markdown 富文本解析。

## 为什么模式切换没有产生“已修改”

这是正确行为。视图切换和内部内容恢复不属于用户编辑；只有实际输入、删除、替换或格式修改才会标记未保存。

## 在哪里反馈问题

前往 [GitHub Issues](https://github.com/BND-1/horseMD/issues)。请注明版本、平台、复现步骤和预期结果；UI 问题附截图，文件问题尽量提供脱敏示例。
