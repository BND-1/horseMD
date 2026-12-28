# 用户图文教程维护规范

HorseMD 官网负责产品介绍和下载，`guide/` 是面向普通用户的独立 VitePress 教程站。
教程与 `docs/` 的开发者文档职责不同：前者回答“怎么使用”，后者记录“怎么实现、为什么这样实现”。

## 内容结构

- `getting-started/`：下载、平台安装和第一次启动。
- `basics/`：界面、文件、工作区、标签和编辑模式。
- `editing/`：Markdown 内容块、图片、链接和附件。
- `productivity/`：查找、大纲、命令面板、审阅和快捷键。
- `ai/`：AI 对话、AI 改写、终端与 Agent、提示词。
- `output/`：富文本复制、PDF、HTML、Pandoc 文档转换和移动分享。
- `customization/`：主题、字体和设置。
- `mobile/`：iOS 与 Android 的平台差异。
- `troubleshooting/`：安装、文件、性能和 FAQ。

每页必须有 `title`、`description`、当前适用版本、明确步骤和必要的边界说明。界面文案以中文正式版本为准，不使用开发变量名替代用户可见名称。

本地测试包和已发布教程要明确分开：开发中的功能可以先补充教程正文、使用边界和人工验收项，但不能把未发布测试包的版本号或截图伪装成正式下载版本。`guide/package.json` 与既有截图目录代表当前公开教程基线；只有准备正式发布时，才统一更新受影响页面的版本徽标、截图和下载说明。每次核对都记录在 [user-guide-feature-coverage.md](./user-guide-feature-coverage.md)。

## 截图标准

- 从准备发布的安装包采集，不用开发热更新窗口。
- 窗口 1440×900、2 倍精度，成品是 2880×1800 的 PNG（`guide/scripts/check-content.mjs` 会检查），默认暖光主题。
- 截图里不能出现用户名、私人文件、真实路径、真实的 AI key 或别人的电脑名。
- 菜单和弹层用真实的点击和键盘打开。
- 每张截图都要在教程正文里用到；换版本时整个目录一起换，不混用不同版本的界面。

### 重新采集

```bash
HM_TEST_APP_EXE=<HorseMD.app>/Contents/MacOS/HorseMD node scripts/capture-guide-screenshots.mjs
```

脚本自己准备一切：独立的用户目录、教程工作区的副本（`/tmp/HorseMD/我的文档`）、一个假的 AI 服务、假的 `ssh` / `herdr` 和一个「改稿助手」Agent，拍完自动删除。教程的图放进 `guide/public/images/vX.Y.Z/`，官网和 README 的图放进 `website/assets/` 和 `docs/screenshots/`。

- 只重拍几张：`ONLY=ai-chat,terminal`。
- 想看拍摄现场：`KEEP=1` 保留临时目录。
- 图里的回答是脚本里写好的，页面上要注明「示例」。
- 拍完逐张看一遍：有没有切边、弹层位置、有没有露出不该露的路径。

## 版本发布清单

用户可见功能变更时：

1. 在覆盖矩阵中确认受影响功能、对应教程页和截图需求。
2. 更新对应教程正文和功能边界；测试阶段只标注“测试功能”，不改公开下载基线。
3. 准备正式发布时，再把受影响页面的适用版本统一更新为该发布版本，并用当前安装包重拍受影响截图。
4. 同步 `website/index.html`、`index.md`、`llms.txt`、`llms-full.txt` 的静态回退版本和平台信息。
5. 运行 `npm run guide:check`、`npm run test:core`、`npm run build`；共享渲染器变化还要运行 `npm run build:mobile`。
6. 桌面和手机宽度检查教程导航、搜索、图片灯箱和长代码块。

## 部署

教程作为独立 Vercel 项目部署，Project Root 设置为 `guide`，域名绑定
正式生产入口是 `https://guide.horsemd.yangsir.net/`。域名通过阿里云 DNS 的 CNAME 指向 Vercel，HTTPS 证书由 Vercel 自动签发和续期；HTTP 必须 308 跳转到 HTTPS。`guide/vercel.json` 使用 `npm run check` 作为构建命令，输出目录为 `.vitepress/dist`。部署后应同时验证首页、至少一个无扩展名内页、`robots.txt` 和 `sitemap.xml`。
