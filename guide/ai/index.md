---
title: AI 与终端
description: HorseMD 里 AI 对话、AI 改写和终端三种用法怎么选，怎么打开，会发送哪些内容。
---

# AI 与终端

<span class="version-badge">适用于 HorseMD v0.15.0（电脑版）</span>

从 v0.15.0 起，HorseMD 可以在文档旁边用 AI。有三种用法，互不依赖，用哪种就开哪种：

| 我想…… | 用这个 | 要准备什么 |
| --- | --- | --- |
| 问一问这篇文档，让 AI 总结、找问题、起标题 | [AI 对话](/ai/chat) | 一个 API key，或者电脑上的本地模型 |
| 选中一段，让 AI 换个说法，看清改了哪几个字再决定要不要 | [AI 改写](/ai/rewrite) | 同上 |
| 一边看稿子，一边和 Claude Code、Codex 这样的 Agent 一起改 | [终端与 Agent](/ai/terminal) | 不用 key，用你电脑上已经装好、登录好的 Agent |

HorseMD 本身免费，也不卖 AI 额度。用联网的 AI 服务时，费用由那家服务按它的规则收；用 Ollama 或 LM Studio 在自己电脑上运行模型，不需要 key，也不联网。

## 打开

三种用法默认都是关闭的。没打开时，菜单、顶栏和快捷键里都看不到它们。

1. 打开“设置 › AI 与 Agent”。
2. 要用对话和改写，打开“AI 对话和改写”；要用终端，打开“终端面板”。
3. 打开后，顶栏右侧会多出对应的按钮：四角星是 AI 对话，`>_` 是终端。

## 连接一个 AI 服务

![设置里的 AI 服务列表，每家一行，点进去只需要填 key](/images/v0.15.0/ai-services.png)
<span class="image-caption">地址已经填好，联网的服务只需要填 API key。</span>

1. 在“AI 服务”里点你用的那一家。国内有 DeepSeek、通义千问、Kimi、智谱 GLM、豆包、腾讯混元、MiniMax、百度千帆、阶跃星辰、硅基流动；海外有 OpenAI、Claude、Gemini、Grok、Mistral、OpenRouter、AI API (aiapi.network)；在自己电脑上运行的有 Ollama 和 LM Studio。
2. 点页面上的链接，到那家的网站申请 API key，粘贴回来。
3. 选一个模型。填好 key 后，模型列表会自动读出来；画图、语音这类不写字的模型先收起来，点“全部显示”可以看到。
4. 点“测试并保存”。测试只发一句固定的话，不会发你的文档。

列表里没有的服务，选最下面的“其他服务”：只要兼容 OpenAI 格式，填上地址和 key 就能用。没有加密的 `http://` 地址，只允许用在本机、局域网和 Tailscale 里。

::: tip 会员和 API key 是两回事
ChatGPT Plus、Claude Pro 这类网页会员不能直接用在这里，需要另外申请 API key。如果你已经在用 Claude Code、Codex，不想再申请 key，可以直接用[终端](/ai/terminal)。
:::

## 会发送什么

- **只发你要求发的内容。** 对话发送输入框上方那几个标签对应的内容，每个标签都能点 × 去掉；改写只发选中的文字和你的要求。HorseMD 不会在后台读你的文档。
- **内容直接发给你选的那家服务**，不经过 HorseMD 的服务器。
- **key 用系统的加密存储保存**在这台电脑上，不会写进文档，也不会参与云同步。
- **不点头，不改字。** 对话不会自己改文档；改写要点“接受”才替换，撤销一次就能还原。
- 对话记录存在这台电脑上，不同步到别的设备。

AI 的回答可能有错。涉及数字、日期、引文时，请自己核对。

## 目前的范围

- 只在 Windows、macOS 和 Linux 电脑版提供，手机版没有。
- AI 只处理文字和你给的图片，不会生成图片。
- 终端里的 Agent 直接写文件。HorseMD 会马上显示新内容，但还不能逐处接受或退回；需要找回旧版本时，见[找回旧版本和删除的文件](/troubleshooting/files-and-save#找回旧版本和删除的文件)。
