# 文档导出架构

## 1. 模块边界

```text
Renderer
  hooks/useHtmlExport.js
  components/html-export/*
  hooks/usePandocExport.js
          │ window.api contract
          ▼
Electron main
  html-export.js ─ html-document.js ─ export resources
  pandoc-export.js ─ child process runner
```

`App.jsx` 只负责装配 hook 和懒加载 Studio；菜单只发起用户命令。格式构建、进程执行和任务生命周期不得写入 `App.jsx`、`Editor.jsx` 或 `documents.js`。

标签页与文件树的右键导出入口共用 `components/ExportContextSubmenu.jsx`，只展示一个“导出”一级项；PDF、HTML 与 Pandoc 格式在 Portal 二级菜单中展开，避免被父菜单的滚动区域裁切，并支持键盘和窗口边缘翻转。按路径准备文件的逻辑统一由 `useFileOps.js` 的 `resolveExportTab`、`exportPathAsRendered` 和 `exportPathWithPandoc` 负责：结构化格式等待目标编辑器挂载后读取共享快照，Pandoc 读取目标 tab 的当前 Markdown。不得在 `Tabs.jsx` 或 `SidebarContextMenu.jsx` 复制格式分支和编辑器等待逻辑。

PDF 导出在以上三链路之外，但在「密度」上与 HTML 共用一份间距约定：

- **排版密度（0.12.50）**：`src/shared/pdf-options.js` 的 `PDF_DENSITY_VALUES`（comfort/standard/compact）是单一事实源；`pdf-print-styles.js` 把 12 条间距规则改成 `var(--hm-pdf-*, 旧字面量)`，并按 `page.densityPreset` 在 `:root` 注入对应数值。`standard` 逐字等于改动前的硬编码值（no-op 基线）。标题行高 1.3、代码 1.6、表格单元格 1.4 与 `th/td > p` 复位保持硬编码，不作为密度杠杆（保护表格测量与标题层级）。`em` 间距不随 `line-height` 变化，因此必须把全部间距规则一起参数化才能均匀紧凑。预览的真实页数通过 `onPageCount` 回调上抛到设置面板实时显示。`pdf-document.js` 无需改动：`densityPreset` 经 `normalizePdfOptions` 自动透传到 `buildPdfPrintStyles`。

保存位置（0.12.50，0.12.51 补齐 PDF 参数链）是三链路共享的能力：

- **`export-prefs.js`** 持久化用户按文件记住的保存目录（`userData/export-prefs.json`）。PDF/HTML/Pandoc 的保存对话框都先调 `getSaveDirFor(sourcePath)`：同一文件记得它上次被改存到的目录；不同文件各自回到源 Markdown 所在目录；未命名文档回退到全局上次目录。保存成功后调 `recordSaveDir(sourcePath, dir)`。首次读取共用一个加载 Promise，写入通过串行队列落盘，避免三个导出入口并发时读到空缓存或互相覆盖。纯决策逻辑拆到 `export-prefs-logic.js`，便于 `scripts/test-export-prefs.mjs` 在无 Electron 环境锁定 per-file 语义。
- **调用链不变量**：菜单导出与文件树右键导出都必须把 `tab.path` 传入 `requestPdfExport`；`usePdfPreview` 再把 `request.sourcePath` 作为 `previewPDF` 的第四个参数传入 preload。任何一层遗漏都会把有路径文件误判为未命名文档，使 PDF 串用全局保存目录。

## 2. 共享快照，不共享格式实现

PDF 与 HTML 使用编辑器 API 的结构化快照：

```js
{ html, title, headings: [{ id, level, text }], images: [{ placeholder, src }], frontmatter }
```

`frontmatter` 是文件头 YAML 的原文（没有就是空串），只给 HTML 模板读 `lang` / `dir`（见下面「HTML 自定义 CSS」）。

快照负责把可交互编辑 DOM 变成静态语义内容，包括渲染 Mermaid、MathML、任务列表和表格列宽。PDF/HTML 再分别负责打印分页或浏览器阅读样式。

当前公共 API `getPdfSource()` 保持不变，避免破坏已有调用；新增实现优先通过兼容别名 `getExportSource()` 使用同一快照。后续重命名必须单独做行为保持型重构。

Pandoc 不使用该 HTML 快照。它只读取当前 tab 的最新原始 Markdown：源码 textarea 存在时读取 DOM 当前值；富文本 editor API 可用时调用 `flushMarkdown()`；仅在编辑器尚未挂载时回退 `tab.content`。

## 3. IPC 安全

- PDF、HTML、Pandoc 的 preview/save/dispose/export IPC 都校验 `event.sender` 是主窗口 renderer。
- 限制字符串大小和对象字段。
- Pandoc 格式使用白名单，输出路径只能来自主进程保存窗口。
- 子进程使用 `spawn/execFile` 且 `shell: false`；用户不能输入额外命令参数。
- 自定义 Pandoc 路径只有经系统文件选择器选中并通过 `pandoc --version` 验证后才持久化。
- 任务超时后 kill 并等待退出；stderr 持续读取但最多保留 64 KiB。
- HTML 文档转义标题，内容来自已经净化的静态快照；CSP 禁止脚本（唯一例外是侧边栏目录自己的那一段，按哈希放行）、对象和 frame，样式和字体只放行内联、`data:` 与 `https:`（给自定义 CSS 的 `@import` 和网络字体）。

### HTML 自定义 CSS（#198，2026-12-09）

照 Typora「偏好设置 › 导出 › HTML」的做法，只做 CSS 一项（不开放任意 `<head>` / `<body>` 片段，导出依旧无脚本）：

- 选项 `customCss`（`html-options.js` 规范化：去首尾空白，最长 200 000 字符），模板把它放进内置 `<style>` 之后的第二个 `<style>`，同等优先级时用户的规则生效；为空就不输出。文本里的 `</style`（不分大小写）写成 `<\/style`：在 CSS 字符串和注释里意思不变，但关不掉 `<style>` 元素。
- 正文元素是 `<article id="write" class="doc markdown-body">`，Typora 的写法（官方 RTL 建议 `#write { direction: rtl; }`）原样能用。快照会去掉正文元素的 class / style，只留 Typora 的两个钩子（见下节）：代码块 `pre.md-fences`，任务项 `li.md-task-list-item.task-list-item`（勾选的再加 `task-list-done checked`，没勾的 `task-list-not-done`）；其余按标签和 id 选。
- `<html lang dir>`：文件头 YAML 顶层的 `lang` / `dir`（Pandoc 的元数据约定；`dir` 只认 `rtl` / `ltr` / `auto`，`lang` 要像 BCP 47 标签）优先，和是否导出 YAML 表无关；没有就用界面语言（`html.documentLang`：`zh-CN` / `en`），不写 `dir`。
- 持久化：全局设置 `settings.htmlExportCustomCss`。Studio 打开时读它，输入停 400 ms 或关闭 Studio 时经 App 的 `updateSettings` 写回（只有一个写入方，避免 App 之后保存设置时把旧值写回去）。
- 预览是 renderer 里的 srcdoc iframe，继承 renderer 的 CSP（`style-src 'self' 'unsafe-inline'`、`font-src 'self' data:`）：`@import` 网络样式和网络字体只在导出的文件里生效，预览里退回默认字体。
- 手机同一套模板和设置界面（设置页签最后一节）。

### HTML 侧边栏目录（#205，2026-12-13）

照 Typora 导出时带大纲的样子。「显示目录」打开后有「目录位置」：侧边栏（`tocPosition: 'side'`，默认）/ 正文前面（`'top'`，原来的样子，排得更紧凑）。上次选的位置记在 `settings.htmlExportTocPosition`。

- 结构和类名用 Typora 的：`<body class="typora-export-show-outline"><div class="typora-export-content"><nav class="typora-export-sidebar"><div class="outline-content"><ul><li class="outline-item-wrapper outline-h1"><div class="outline-item"><a class="outline-label">…`，内置样式和「当前主题」共用。给 Typora 侧边栏写的主题 / 自定义 CSS 直接能用。样式（`SIDE_TOC_CSS`）是普通优先级，和 Typora 的 base.css 一样：主题里裸写的 `ul` / `a` 不该排到目录上。
- 当前标题加粗：最后一个越过窗口顶部 60 px 的标题；最后一屏里这条线逐渐移到底部，到不了顶部的标题也会轮到。点目录跳过去的标题，在读者自己滚动之前一直算当前标题。加粗的宽度预先留好（`::after`），行高不变，目录不会跳。目录比窗口长时跟着当前标题滚。
- 这需要脚本。导出文件里只可能有这一段（常量 `SIDE_TOC_SCRIPT`），CSP 加 `script-src 'sha256-…'`，文档里的脚本照样不能运行；不用侧边栏时没有任何脚本，CSP 不变。脚本被禁用的环境里目录照样能点，只是没有加粗。改脚本后哈希要一起改两处（`html-side-toc.js`、`src/renderer/index.html`），`npm run test:document-export` 会报出新的值。
- 窗口 ≤ 800 px（手机）：目录移到正文上方（Typora 直接隐藏）。打印时不印（同 Typora）。`dir="rtl"` 的页面在右边。
- 预览：iframe 只在有这段脚本时带 `sandbox="allow-scripts"`（仍是独立来源），renderer 的 CSP 按同一个哈希放行。srcdoc 里 `#id` 会按应用自己的地址解析，所以脚本在预览里自己滚过去。预览区不到 900 px 时按比例缩小，桌面预览看到的始终是桌面的排法。
- 测试：`scripts/test-html-document.mjs`（位置、哈希、转义、其余情况无脚本），`scripts/test-html-side-toc-ui.mjs`（真实预览里的滚轮和点击、记住位置、手机宽度、保存的文件、打印、外来脚本不能运行）。

### HTML 当前主题（#198 第二步，2026-12-09）

编辑器正用着自定义（Typora）主题时，「样式」下拉多一项「当前主题：<名字>」（值 `'current'`，名字和设置 › 外观一样取主题列表的 `name`，`customThemes.js` `customThemeName`）。只在桌面、有自定义主题时出现；手机从不出现。

- **选项**：`theme: 'current'` + `customTheme: '<主题文件，相对主题文件夹>'`（`normalizeHtmlThemeFile`：`.css`、相对路径、不含 `..`）。没有主题文件时 `normalizeHtmlOptions` 把 `'current'` 归成 `clean`，其他样式不带 `customTheme`。
- **记住样式**：`settings.htmlExportTheme`（默认 `clean`），用户改「样式」时经 App 的 `updateSettings` 写入；只记样式，不记其余选项（同 PDF 的 `lastPdfDensityPreset`）。记的是 `current` 而现在没有自定义主题：这次按简洁导出，存的值不动。选 `current` 时隐藏宽度 / 字号 / 行高，换成一行说明「字号、行高和宽度由主题决定」。
- **主题 CSS 只由主进程读**（不收 renderer 的 CSS）：`html-export.js` `loadExportThemeCss` 用 `theme-css.js` 的 `resolveThemeFile`（与 `themes:read` 同一个：主题文件夹内的 `.css`，拒绝 `..` 和越界）+ `loadThemeCss`（内联本地 `@import`、相对 `url()` 变绝对 `file://`、保留 `?query` / `#hash`、远程 `@import` 提到最前）。主题文件夹由 `index.js` 的 `themesDir` 经 `registerDocumentIpc({ getThemesDir })` 传入。
- **主题里的文件进 HTML**：`theme-export-assets.js` `inlineThemeAssets(css, root)` 把指向主题文件夹内的 `file://` `url()` 换成 `data:` URL（字体 woff2 / woff / ttf / otf / eot，图片 png / jpg / jpeg / gif / webp / svg / avif / bmp；去掉 `?query`，`#hash` 只给 svg 留）。单个文件 ≤ 8 MB、合计 ≤ 32 MB，每个文件只读一次；按真实路径（realpath）检查，文件夹里的符号链接指不到外面。文件夹外、找不到、太大、别的类型的都写成 `url("")` 并计数；`@import` 一个 `file:` 地址的整条去掉（`@import url("")` 会请求页面自己）。`https:` / `http:` / `data:` / `url(#id)` 原样保留（导出 CSP 放行网络样式和字体）。
- **警告**：读不到主题 → 用简洁 + `warnings.themeMissing`；有文件没嵌进去 → `warnings.themeAssetsSkipped: n`。预览底部各一行。主题出任何错都不让导出失败。
- **模板**：`buildHtmlDocument(source, options, { themeCss })`，第三个参数只由主进程填。`current` 但 `themeCss` 为空（手机 `mobile-export.js`、读取失败）就完全等于 clean。有主题时：
  - Typora 的导出结构：`<body class="typora-export"><div class="typora-export-content"><article id="write" class="doc markdown-body">封面 + 目录 + 正文</article></div></body>`；封面和目录在 `#write` 里，由主题排版。
  - `<head>` 里依次是：我们的基础 CSS → 主题（`escapeStyleText`）→ 自定义 CSS。不写 `color-scheme`。
  - 基础 CSS（`THEMED_BASE_CSS`）只管结构，每个选择器都包在 `:where()` 里，优先级为 0，主题任何规则都赢：页面用 Typora 的 `--bg-color` / `--text-color`（没有就白底 #333）、`body` 占满窗口（主题只给 body 上色也铺满）、`#write` 860 px 居中 + `30px 30px 100px`（Typora 默认）、图片 / figure 对齐 / 说明、表格、代码行号、Typora 式任务框（`.md-task-list-item > input` 绝对定位在左侧）、块级公式、YAML 表、目录。颜色只用中性灰，不用我们样式的变量。
  - 正文换成 Typora 的形状（`typoraExportHtml`，只匹配快照自己的输出；其他样式和 PDF 不变）：列表项去掉编辑器的包装（`<ul><div><li><div><div>…` → `<ul><li>…`，任务项成 `li > input + p`），`pre.md-fences` 里去掉 `<code>`（主题的行内 `code {}` 背景 / 边框 / 颜色碰不到 Typora 的代码块，也不该碰到我们的），表格单元格去掉唯一的 `<p>`（主题的 `p { margin }` 会把每行撑高；空单元格写 `<br>` 保持一行高）。
- **Typora 类名**加在快照里（`editor-pdf-content.js`，PDF / 所有 HTML 样式都带，但没有任何导出样式表按它们选）：代码块 `<pre class="md-fences">`（`flattenCodeMirrorBlocks`，在 `data-hm-pdf-preserve` 里所以留得住），任务项的类在 `stripEditorAttributes` 之后加（`markTaskListItemsForExport`）。
- **预览**：srcdoc iframe 继承 renderer CSP（`font-src 'self' data:`），所以嵌进去的 `data:` 字体和图片预览里就能看到；主题的网络 `@import` 和网络字体只在导出的文件里生效。renderer CSP 不放宽。
- **不包括**：PDF；设置 › CSS 的用户片段（`hm-user-css`）不进导出，需要就写在「自定义 CSS」里。
- 测试：`scripts/test-html-document.mjs`（结构、基础 CSS 全在 `:where` 里、顺序、`</style` 转义、退回 clean、内置样式逐字节不变、Typora 形状），`scripts/test-theme-export-assets.mjs`（类型 / mime、`?query`、svg `#hash`、越界 / 缺失 / 超限 / 别的类型、只读一次、符号链接、`https` 保留），`scripts/test-document-export-ui.mjs`（真实 Electron：选项出现、控件隐藏、预览里主题 CSS 带 `data:` 且无 `file://`、字体真的加载、重开记住、主题读不到时的警告、关掉主题后选项消失）。

### 导出图片（#134，2026-12-16）

Typora 的 File › Export › Image：HTML 导出的样子画成一张长 PNG，放不下才在段落之间分成几张。完整方案、决定依据和取舍见 [png-export-plan.md](./png-export-plan.md)。

- 不是第四条管线：界面是 HTML Studio 的图片模式（`useHtmlExport` 的 `requestImageExport` / `format: 'png'`），页面是 HTML 预览（`html:preview` 带 `purpose: 'image'`，`html-export.js` 用 `normalizeImageHtmlOptions` 生成并记下字节和选项，`getPreview` 给图片导出读）。导出画的就是预览的那份字节，不重新生成。
- `image:export`（token + 清晰度）、`image:cancelExport`、`image:openResult`（`'file'` / `'folder'`，只开主进程刚写的文件）在 `documents.js` 注册，都要可信发送方；服务在 `image-export.js`（`createImageExportService`、`renderImageFiles`），纯逻辑在 `src/shared/export/image-export-plan.js`，PNG 编码在 `png-encoder.js`。
- 画法：离屏窗口 + `setZoomFactor` + 一屏一屏滚动，帧取自 `paint` 事件（capturePage 做后备），每屏一个红蓝轮换的色块确认帧和倍率、字节顺序；行直接进流式 PNG 编码器。窗口和 PDF 一样防卡：每一步都和停止 / `render-process-gone` / 超时赛跑，`finally` 里销毁窗口、删临时文件夹。
- 任务：每个窗口同时一个（第二个回 `busy`）；保存框在画之前；先写 `*.horsemd-part`，全部画完才改名；失败或停止删掉这次写的全部文件；多张时文件名避开文件夹里已有的（`<名字> (2)-1.png`）。上限：单张 16384 宽 / 32000 高 / 6400 万像素，一次 200 张、512 MB，超了报 `too-large` 和原因。
- 平台：桌面三端；`capabilities.imageExport` 在手机为 false，命令还要求 `window.api.exportImage` 存在。
- 测试：`scripts/test-image-export-plan.mjs`（纯逻辑 + 编码器解码回读）、`scripts/test-image-export-ui.mjs`（真实 Electron 导出的 PNG 逐像素检查，见方案文档）。

## 4. 任务模型

HTML 复用 PDF 已验证的 latest-request-only 语义：每个 renderer 同时只有一个活动预览；新设置使旧任务变 stale；主进程保存 token 对应的最终字节，保存不重新渲染；renderer 销毁时清理 token 和临时资源。

Pandoc 是用户显式的一次性任务：同一窗口同时只运行一个。导出请求返回结构化结果 `{ ok, canceled, path, error }`，已取消保存和执行失败分开处理。

图片导出同样是一次性任务：同一窗口同时只运行一个，可以停止；结果 `{ ok, files, dir, count, width, height, heights, layoutWidth, scale, warnings }` 或 `{ canceled }` / `{ ok: false, code, error, details }`。

## 5. 测试层

- 纯逻辑：HTML 选项、主题、CSP、TOC、标题转义、自定义 CSS 转义、`lang` / `dir`；Pandoc 白名单、参数、版本解析。
- 主进程：fixture executable 模拟成功、stderr、超时和非零退出，不依赖真实 Pandoc。
- 后台 CDP：表格、任务列表、公式、Mermaid、图片和代码；HTML 设置/预览/保存（含自定义 CSS 输入、重开仍在、写进文件，文件头 `lang` / `dir`）；Pandoc 缺失引导；导出前后 dirty 与选择不变。

## 6. 平台

Pandoc 和导出图片只在桌面。PDF Studio 和 HTML Studio 在手机上也有（2026-11-16），见 §7。

## 7. 手机端 PDF / HTML 导出

手机复用同一套 Studio 组件和同一份结构化快照，后面换成手机实现的预览/保存契约（`src/renderer/src/platform/mobile-export.js`，由 `capacitor-api.js` 在第一次打开 Studio 时懒加载，pdf-lib 不进启动包）：

| 契约 | 桌面 | 手机 |
|---|---|---|
| `previewPDF` | 主进程 BrowserWindow + `printToPDF` | `buildPdfDocument` → 原生 `HorsePdf.render`（离屏渲染，渲染完即销毁）→ pdf-lib 后处理 |
| `previewHTML` | 主进程暂存图片后内嵌 | 渲染进程内嵌图片 → `buildHtmlDocument` |
| `save*Preview` | 系统保存对话框 + 打开文件 | 写到 `Cache/export/<文件名>`（先删旧的）→ 系统分享面板；关掉面板 = 取消 |
| latest-request-only | `createLatestTaskRunner` | 同一个 runner（`src/main/latest-task-runner.js`，纯逻辑），每种导出一个 key；新请求等旧的结束（原生一次只渲染一份） |

- 图片：快照里每个占位符换成 `data:` URL。远程图片走原生 HTTP（`HorseHttp`，没有 CORS，30 秒，单张 ≤ 32 MB）；App 自己的地址（`capacitor://`、`https://localhost/_capacitor_file_/…`、`blob:`）用 `fetch`；`file://`（相对路径解析出来的）由 `capacitor-api.js` 的 `readLocalImage` 读：HorseMD 文件夹里的走 Filesystem，其他绝对路径走 `Capacitor.convertFileSrc`；从别的 App 添加的文件夹（`ext:`）没有二进制读取，保留原链接、计为 unresolved。总量 PDF 160 MB、HTML 48 MB（与桌面一致）。
- PDF：页面尺寸和边距由 mm 换成 pt 交给原生；`scale ≠ 100` 时往 `<style>` 里加 `html{zoom}`（桌面是 printToPDF 的 scale）。原生先执行共享的 `printableResourcesScript`（等图片、字体，折行过宽公式），结果作为 `resources` 返回，警告字段与桌面相同。原生打印没有 Chromium 的页眉页脚模板，也不生成书签，所以页码范围和页码由 `src/shared/export/pdf-postprocess.js` 用 pdf-lib 处理：范围按 `normalizePdfOptions` 的格式，超出总页数的页忽略，一页不剩就报错；页码「n / 总页数」（总数按范围之后算），Helvetica 8 pt、#777777，右对齐、距右边 12 mm、在下边距里垂直居中（对齐桌面页脚的样子）。`npm run test:pdf-postprocess` 锁住。
- 能力：`capabilities.pdfExport` 只在原生壳带 `HorsePdf` 时为 true；`htmlExport: true`；`pdfOptions: { headerFooterText: false, outline: false }`。PdfSettings 据此隐藏文档标题、页眉、页脚文字和「生成书签」，只留一个「页码」开关（开 = `footerEnabled` + `includePageNumbers`，关 = `footerEnabled: false`），请求里也强制 `headerEnabled: false`、`generateOutline: false`。桌面没有 `pdfOptions`，什么都不变。
- 界面：Studio 根节点在 iOS / Android 上加 `hm-export-phone`（`components/export/ExportPhoneTabs.jsx`），样式全在 `pdf-export-phone.css`：全屏、安全区、头部 48 px、下面「预览 | 设置」分段（默认预览）、底部「取消」+「导出并分享」，触控目标 ≥ 44 px，输入框 16 px（iOS 不会放大）。PDF 预览默认按宽度适配（手动缩放后不再跟随，点百分比恢复）；HTML 预览固定手机宽度，不显示桌面/手机切换。
- 入口：状态栏「分享」打开小菜单：分享 Markdown 文件 / 导出 PDF / 导出 HTML（与标签页菜单同一个 `exportPathToPdf` / `exportPathToHtml`）。没保存过的文档还没有文件：分享照旧提示先保存，导出两项变灰并显示同样的提示。
- iOS 打印的两个差别（2026-11-16 在 iPhone 13 mini 上量，对照同一份文档的桌面 PDF）：WKWebView 的打印 formatter 把 1 个 CSS px 画得比 Chromium 的 0.75 pt 大（不缩放时字是桌面的 1.28 倍），而且在 printableRect 之外又按 CSS `@page` 边距再缩进一次（正文起点右移 15 pt、下移 17 pt）。所以 iOS 上 `html{zoom}` 乘 `IOS_PRINT_ZOOM = 0.92`、`@page` 边距改 0、`viewportWidth` 按缩放后的版心宽度传给原生；调好后正文宽度与桌面相差不到 1%，页数相同。安卓用 CSS 边距（打印属性 NO_MARGINS），与桌面一致。已知差别：WebKit 不认 `break-after: avoid`，iOS 上标题可能落在页尾。
- 实测（2026-11-16）：安卓 16 模拟器（选项逐个导出核对：页码范围、横向 + 目录、缩放 70% 关页码、Letter + 宽边距 + 紧凑 + 按 H2 分页、超出范围的提示）、华为 nova 5 Pro（鸿蒙 4，WebView 114，走 legacy pdf.js）、iPhone 13 mini（iOS 27）。三台的分享面板都能弹出，关掉面板后 Studio 留着；安卓返回键关闭 Studio。
