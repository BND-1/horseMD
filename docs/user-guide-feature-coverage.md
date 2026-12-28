# 用户教程功能覆盖矩阵

> 用途：把用户实际看得到的能力、代码所有者、教程入口和发布前检查放在同一处。更新时间：2026-08-09。
>
> 状态说明：**已复核**表示教程步骤和当前实现边界已核对；**待发布截图**表示正文可用，但下次正式发布需用新安装包确认并重拍受影响界面；**待专项复核**表示已有教程，尚未按本轮变更逐项对照。

## 2026-12-28 / v0.15.0 全面更新

- 新增「AI 与终端」一章五页（总览、AI 对话、AI 改写、终端与 Agent、提示词），界面文字和快捷键逐条对照源码。
- 全部截图用正式签名的安装包重拍（2880×1800，20 张），由 `scripts/capture-guide-screenshots.mjs` 一次完成；旧目录 v0.6.0 – v0.12.48 已删除。
- 改正说错的地方：手机版有云同步、PDF 和 HTML 导出；单击就能打开链接；更新可以在应用里下载安装；界面缩放不影响正文；安装包文件名不再写死版本号。
- 没有核对到的：手机页没有在真机上逐条再走一遍，内容按 v0.14.3 – v0.14.5 的真机测试记录写。

## 2026-09-19 / 0.13.224 正式发布复核

- `guide/editing/tables.md` 新增清空与重新填写说明，明确“否→空→是”、立即切源码、保存和冷重开范围；实际故障副本两种时序及独立样本已通过。
- 按用户明确要求将同一版本提升为正式版并设为Latest；表格页适用版本与发布文案已同步为0.13.224。未改界面布局，表格页没有截图；其他页面既有截图保留原版本记录，不伪装为本版新截图。
- 0.13.223的等价源码恢复、0.13.221–222的逐键性能改善保留；全局P0/P7c与Redis约1.9秒整篇同步长任务明确未关闭。

## 维护规则

- 教程站的公开版本和截图基线由 `guide/package.json`、`guide/public/images/vX.Y.Z/` 管理；本地测试包升级不能直接冒充正式发布。
- 新功能或行为变化先更新对应教程正文、FAQ 和必要的边界说明，再登记本表。
- 准备发布时，按“待发布截图”和“待专项复核”逐项验收，更新页面版本徽标、截图、网站下载信息和 `CHANGELOG.md`。
- 代码实现说明留在 `docs/`；用户教程只保留操作路径、结果、限制与安全提醒。

## 基础与编辑

| 功能 | 主要代码所有者 | 用户教程 | 状态 / 下次动作 |
| --- | --- | --- | --- |
| 新建、打开、保存、外部拖入、外部修改提醒 | `useFileOps.js`、`useDropOpen.js`、`useAppLifecycle.js` | `guide/basics/create-open-save.md` | 已复核桌面文件拖入和编辑器图片边界；下次发布检查外部保存冲突提示截图与文案。 |
| 多根工作区、文件树、文件操作 | `useWorkspace.js`、`useDropOpen.js`、`useSidebarTree.js`、`Sidebar.jsx` | `guide/basics/workspace.md` | 已复核：文件夹可选择或拖入，工作区只管理本地文件并与同步区分。 |
| 富文本 / 源码切换、源码 + 预览、原文保真、源码查找 | `useSourceModeSwitch.js`、`useSplitSourceRichSync.js`、`useSplitScrollSync.js`、`scrollAnchor.js`、`markdown-source-preservation.js` | `guide/basics/rich-and-source.md`、`guide/troubleshooting/files-and-save.md` | 已复核：双栏入口与桌面边界、只读预览、滚动联动、保存安全提示，以及段落/列表/引用/反引号/空块/400KB+ 长文档的完整家族矩阵均已对齐。 |
| 斜杠命令 | `editor-slash-menu.js` | `guide/editing/slash-command.md` | 待专项复核：确认所有可见别名与命令清单一致。 |
| 格式、图片、链接、附件 | `Editor.jsx`、`editor-dom-content.js`、`useAttachments.js` | `guide/editing/formatting.md`、`images.md`、`links-and-attachments.md` | 待专项复核：链接协议与附件路径应在发布前用真实文件再验。 |
| 表格、HTML 表格、单元格换行、列宽 | `editor-tablebreak.js`、`editor-table-click.js`、`editor-dom-layout.js`、`editor-html.js` | `guide/editing/tables.md` | 已复核：单击单元格编辑、自然宽度、内部横向滚动、HTML 表格窄布局、自适应列宽、长按实时调宽、不回跳，以及 PDF 保留列比例和紧凑行距均已写入。 |
| 代码块、Mermaid、LaTeX | `editor-codeblock-eager.js`、`editor-dom-content.js`、`editor-pdf-content.js`、`editor-mermaid.js`、`editor-math.js` | `guide/editing/code-blocks.md`、`math-and-mermaid.md` | 已复核编辑器/PDF 代码行号及 122 行虚拟化代码全文复制；下次发布仍需确认公式预览、灯箱和 PDF 长公式截图。 |

## 导航、效率与外观

| 功能 | 主要代码所有者 | 用户教程 | 状态 / 下次动作 |
| --- | --- | --- | --- |
| 查找替换 | `useFindReplace.js` | `guide/productivity/find-and-replace.md` | 待专项复核：覆盖富文本、源码与模式切换后继续查找。 |
| 大纲、折叠、重排、悬浮章节导航 | `useOutline.js`、`Outline.jsx`、`FloatingOutline.jsx` | `guide/productivity/outline.md` | 待发布截图：正文已覆盖桌面悬浮导航及移动端差异。 |
| 命令面板、Review | `CommandPalette.jsx`、`editor-review*.js` | `guide/productivity/command-palette.md`、`review.md` | 待专项复核。 |
| 自定义快捷键 | `components/commands/`、`useKeybindings.js` | `guide/productivity/shortcuts.md` | 待发布截图：保持“编辑器原生命令暂不开放”的范围说明。 |
| 主题、字体、排版、自定义 CSS | `settings.js`、`settings/`、`customThemes.js` | `guide/customization/themes.md`、`fonts.md`、`settings.md` | 已复核：CSS 片段、真实选择器预览与返回设置时的片段停留已写入。 |

## 输出、同步与移动端

| 功能 | 主要代码所有者 | 用户教程 | 状态 / 下次动作 |
| --- | --- | --- | --- |
| PDF 导出中心 | `hooks/usePdfExport.js`、`components/pdf-export/`、`main/pdf-export.js` | `guide/output/export-pdf.md` | 教程已对齐真实 Buffer、8–24pt 正文字号、整体缩放、表格列宽/行距、尺寸、目录页、书签、页码范围、图片、Mermaid 和长公式；下次正式发布仍需用最新安装包复核截图。 |
| HTML 导出中心 | `hooks/useHtmlExport.js`、`hooks/useHtmlPreview.js`、`components/html-export/`、`main/html-export.js` | `guide/output/export-html.md` | 已用 0.12.48 新安装包和隔离测试文档复核正文、第一版边界及 1440×900 Studio 截图。 |
| Pandoc 文档转换 | `hooks/usePandocExport.js`、`main/pandoc-export.js`、`main/subprocess.js` | `guide/output/export-pandoc.md`、`guide/customization/settings.md` | 自动检测、手动选择、格式与安全边界已复核；Pandoc 3.10.1 已实际生成并检查 docx、tex、epub，教程说明了 SVG 等资源可能需要额外转换工具。 |
| AI 对话、AI 改写、终端、提示词 | `components/assistant/`、`main/ai/`、`main/terminal/`、`components/settings/PromptSettings.jsx` | `guide/ai/` 五页 | v0.15.0 新增，截图用示例服务和示例 Agent。 |
| 富文本复制、移动分享 | `editor-copy.js`、`editor-dom-content.js`、`capacitor-api.js` | `guide/output/rich-copy.md`、`mobile-share.md` | 桌面三通道复制与长代码块系统剪贴板已专项复核；移动分享仍待真机复核。 |
| 桌面 WebDAV / S3 云同步 | `useSyncWorkspaces.js`、`SyncSettings.jsx`、`main/sync/` | `guide/basics/cloud-sync.md`、`guide/troubleshooting/faq.md` | 已复核：明确工作区不会自动同步、根目录唯一 `.horsemd/workspace.json`、WebDAV/S3、可选 User-Agent、上传/下载/双向同步、远端清空保护、冲突回收和仅桌面端。 |
| iOS / Android 只读与平台边界 | `capacitor-api.js`、`mobileReadOnly`、移动壳 | `guide/mobile/ios.md`、`android.md` | v0.15.0 重写：打开手机里的文件和文件夹、云同步、导出、只读锁；真机发布前仍需手测。 |

## 不进入用户教程的项目

| 项目 | 原因 | 文档位置 |
| --- | --- | --- |
| 插件生态、逐处看 Agent 的改动 | 还没有用户入口。 | `docs/ai-and-agent-prd.md`、`ROADMAP.md` |
| 云同步 v2 决策与实现细节 | 用户教程只说明安全行为；manifest、策略和恢复状态机属于开发实现。 | `docs/cloud-sync-v2-prd.md`、`docs/cloud-sync-v2-architecture.md` |
| 编辑器保真、模式切换和表格根因报告 | 用户需要知道结果与限制，不需要内部算法和故障历史。 | `docs/markdown-source-preservation.md`、`docs/issue-86-table-save-report.md` |
