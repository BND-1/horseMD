import { readFileSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'

const repoRoot = process.cwd()
const fixture = (...parts) => path.join(repoRoot, 'scripts', 'fixtures', ...parts)
const realLargeDoc = '/Users/yangtingyi/vibe_everything/置身钉内/MinerU_markdown_置身钉内_14.34.50_2064164636132720640.md'
const realComputerDoc = '/Users/yangtingyi/vibe_everything/电脑档案.md'

async function exists(file) {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

// A test that never ends must not hold the run: the nightly of 2026-11-16 sat
// 7.5 hours in the Issues 66-67 session. HM_TEST_TIMEOUT_MS overrides.
const TEST_TIMEOUT_MS = Number(process.env.HM_TEST_TIMEOUT_MS) || 30 * 60 * 1000

function runNode(script, args = [], env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: repoRoot,
      env: { ...process.env, ...env },
      stdio: 'inherit'
    })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      console.error(`[ui-regression] ${script} still running after ${Math.round(TEST_TIMEOUT_MS / 60000)} min: stopping it`)
      child.kill('SIGTERM')
      setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL') }, 10000).unref()
    }, TEST_TIMEOUT_MS)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      if (timedOut) reject(new Error(`${script} timed out after ${Math.round(TEST_TIMEOUT_MS / 60000)} min`))
      else if (code === 0) resolve()
      else reject(new Error(`${script} failed with ${signal || code}`))
    })
  })
}

async function runSession({ name, port, profileDir, appArgs = [], tests }) {
  console.log(`\n[ui-regression] ${name}`)
  const app = await launchBuiltElectron({
    profileDir,
    port,
    appArgs
  })
  try {
    for (const test of tests) {
      await runNode(test.script, test.args || [], {
        CDP_PORT: String(port),
        ...(test.env || {})
      })
    }
  } finally {
    await stopBuiltElectron(app, { removeProfile: true })
  }
}

const sessions = [
  {
    name: 'issues 57-60: LaTeX, inline code, PDF entry',
    port: 9480,
    profileDir: '/tmp/horsemd-ui-regression-57-60',
    appArgs: [fixture('issues-57-60.md')],
    tests: [{ script: 'scripts/test-issues-57-60-ui.mjs' }]
  },
  {
    name: 'PDF studio',
    port: 9481,
    profileDir: '/tmp/horsemd-ui-regression-pdf',
    appArgs: [fixture('issues-57-60.md')],
    tests: [{ script: 'scripts/test-pdf-studio-ui.mjs' }]
  },
  {
    name: 'Review UI',
    port: 9482,
    profileDir: '/tmp/horsemd-ui-regression-review',
    tests: [{ script: 'scripts/test-review-ui.mjs' }]
  },
  {
    name: 'Lightbox',
    port: 9483,
    profileDir: '/tmp/horsemd-ui-regression-lightbox',
    appArgs: [fixture('lightbox-aspect.md')],
    tests: [{ script: 'scripts/test-lightbox-ui.mjs' }]
  },
  {
    name: 'Issues 66-67: split outline and bold/sidebar shortcuts',
    port: 9485,
    profileDir: '/tmp/horsemd-ui-regression-66-67',
    appArgs: [fixture('outline-split-left.md'), fixture('outline-split-right.md')],
    tests: [{ script: 'scripts/test-issues-66-67-ui.mjs' }]
  }
]

const standalone = [
  {
    // Launches its own app (fixed 1280x820 viewport) on CDP_PORT, so it must
    // not run inside a pre-launched session on the same port.
    name: 'Table scroll and table controls',
    script: 'scripts/test-table-scroll-ui.mjs',
    env: { CDP_PORT: '9484' }
  },
  {
    name: '#181 tables: column lines,「+」at a column / row boundary inserts there, right-click 表格, Mod+Enter / Tab rows, drag column edges',
    script: 'scripts/test-table-add-ui.mjs'
  },
  {
    name: 'Typed tables: `| a | b |` + Enter is a table (Typora), a delimiter row joins the line above, LF + CRLF',
    script: 'scripts/test-table-typed-ui.mjs'
  },
  {
    name: 'Ragged tables: rows cut / padded to the header (GFM, Typora), a key changes only its cell, ignored cells stay in the file, cells saved without needless escapes, LF + CRLF',
    script: 'scripts/test-table-ragged-ui.mjs'
  },
  {
    name: '宽表自动换行: a dragged column edge divides the width between two columns, the table never leaves the text (#215, LF + CRLF)',
    script: 'scripts/test-table-wrap-resize-ui.mjs'
  },
  {
    name: 'Update icon: the GitHub icon becomes an update icon while a newer release exists, stays after the prompt is closed, a click shows the prompt and starts the download',
    script: 'scripts/test-update-icon-ui.mjs'
  },
  {
    name: 'Typed symbols: a new line is saved as typed (no needless backslashes), needed escapes kept, LF + CRLF',
    script: 'scripts/test-typed-symbols-ui.mjs'
  },
  {
    name: 'IME delimiters: a composed ` / > is one character, inline code / HTML tag / <https://…> convert, caret outside, LF + CRLF (PR #213)',
    script: 'scripts/test-ime-delimiters-ui.mjs'
  },
  {
    name: 'Multi-line input: text with line breaks in one insertText (voice input) goes in line by line, each break an Enter; nothing on screen the document lacks, LF + CRLF',
    script: 'scripts/test-multiline-input-ui.mjs'
  },
  {
    name: 'Activity bar toggles the sidebar (VS Code); no collapse button, no status-bar language switch',
    script: 'scripts/test-activity-bar-toggle-ui.mjs'
  },
  {
    name: '批注 sidebar (#65): every review item under its heading, filters, rich jump = caret + card, source jump selects the marker, live updates, reading mode',
    script: 'scripts/test-review-panel-ui.mjs'
  },
  {
    name: 'Theme surfaces: code blocks show the page, Crepe panels follow the theme (all built-in themes)',
    script: 'scripts/test-theme-surfaces-ui.mjs'
  },
  {
    name: 'Panels and block controls: every icon and text readable in 9 themes',
    script: 'scripts/test-panel-contrast-ui.mjs'
  },
  {
    name: 'A line between two blocks by a click, at a table start by Enter, from the menu',
    script: 'scripts/test-block-gaps-ui.mjs'
  },
  {
    name: 'Right-click › 插入: image, table, code, math, divider, footnote, YAML where Typora puts them',
    script: 'scripts/test-context-insert-ui.mjs'
  },
  {
    name: 'Aligned paragraphs (pure): <p align> / <h2 align> read and written, formatting tags, whitespace, random round trips, Pandoc',
    script: 'scripts/test-aligned-block.mjs'
  },
  {
    name: 'Right-click › 段落对齐: centre / right / left, typing, IME, Enter, undo, formula, containers, source mode, copy / paste, LF + CRLF',
    script: 'scripts/test-block-align-ui.mjs'
  },
  {
    name: 'Text colour (pure): which tags are a colour, the palette, changing / removing the colour of an authored tag',
    script: 'scripts/test-text-color.mjs'
  },
  {
    name: 'Text colour (#210): right-click and toolbar, with every mark and block, hand-written tags, undo, cells, copy / paste, dark theme, PDF / HTML, LF + CRLF',
    script: 'scripts/test-text-color-ui.mjs'
  },
  {
    name: 'Backspace at the start of a quote: its first block leaves the quote, the block above stays',
    script: 'scripts/test-quote-backspace-ui.mjs'
  },
  {
    name: 'Source mode: the drawn caret is where the native one is',
    script: 'scripts/test-source-caret-ui.mjs'
  },
  {
    name: 'List indent / outdent: mixed lists, tables, images, text; typed markers; saved bytes',
    script: 'scripts/test-list-indent-ui.mjs'
  },
  {
    name: 'Inline Markdown completed in any typing order (pure)',
    script: 'scripts/test-inline-pairs.mjs'
  },
  {
    name: 'Inline Markdown looks the same however it was typed: orders, IME, undo, save inside, reopen',
    script: 'scripts/test-inline-pairs-ui.mjs'
  },
  {
    name: 'Selecting across code blocks and tables: drags, delete / type / IME / cut / paste / move, reading mode',
    script: 'scripts/test-drag-select-ui.mjs'
  },
  {
    name: 'Inline tags + toolbar: deletes keep one <kbd>, right-click removes <u> / <kbd>, Mod+U, the toolbar stays and follows its size',
    script: 'scripts/test-inline-tags-ui.mjs'
  },
  {
    // Launches its own app (fixed 1440x900 viewport) to drag the
    // viewport-pinned table scrollbar at every editor-width preset.
    name: 'Table viewport scrollbar: tall/wide tables pan at every page width',
    script: 'scripts/test-table-viewport-scrollbar-ui.mjs',
    env: { CDP_PORT: '9491' }
  },
  {
    name: 'Source document equivalence, select-all replacement and the dispatch wrapper (pure)',
    script: 'scripts/test-source-transaction-sync.mjs'
  },
  {
    name: 'Background CDP: no native focus and per-character input',
    script: 'scripts/test-background-cdp-ui.mjs'
  },
  {
    name: 'Source textarea fidelity: CRLF, BOM, mixed EOL and offset mapping',
    script: 'scripts/test-source-text-fidelity.mjs'
  },
  {
    name: 'Durability boundary: delayed rich transactions settle before fail-closed recovery',
    script: 'scripts/test-editor-flush-settle.mjs'
  },
  {
    name: 'Source-sync recovery: persistent ambiguity writes only a separate recovery copy',
    script: 'scripts/test-source-sync-recovery.mjs'
  },
  {
    name: 'Real IME composition: committed CJK survives source switching',
    script: 'scripts/test-ime-source-fidelity-ui.mjs'
  },
  {
    name: 'Rich/source pause families: quote marks/soft breaks, table cells, Enter before inline code',
    script: 'scripts/test-rich-source-pause-families-ui.mjs'
  },
  {
    name: 'Source reprint engine (R1): authored bytes survive structural reprint',
    script: 'scripts/test-source-reprint-ui.mjs'
  },
  {
    name: 'Empty paragraph source: emptied paragraph keeps its line (Typora parity)',
    script: 'scripts/test-empty-paragraph-source-ui.mjs'
  },
  {
    name: 'Single tilde: `5~30` ranges stay plain, only ~~x~~ strikes (Typora parity)',
    script: 'scripts/test-single-tilde-strike-ui.mjs'
  },
  {
    name: 'Full-screen mode: shell hidden, document editable, Esc/shortcut/corner exit',
    script: 'scripts/test-immersive-mode-ui.mjs'
  },
  {
    name: 'Reading mode (#163): read-only documents, select/copy/find/links work, nothing edits',
    script: 'scripts/test-reading-mode-ui.mjs'
  },
  {
    name: 'Review marks around a selection inside one paragraph: breaks, bold, links, formulas, code; bytes, reopen, card, source mode',
    script: 'scripts/test-review-selection-ui.mjs'
  },
  {
    name: 'Review markup opens as written: click + source switch keeps the bytes',
    script: 'scripts/test-review-markup-open-ui.mjs'
  },
  {
    name: 'Links: plain click opens web / #heading / other.md as a tab; link card copy / edit / remove, Mod+K',
    script: 'scripts/test-link-click-ui.mjs'
  },
  {
    name: 'Obsidian links [[笔记]]: drawn as links, brackets at the caret, opened by name, no bracket cut in half, saved as written',
    script: 'scripts/test-wiki-link-ui.mjs'
  },
  {
    name: 'Text from right to left (#218): by the words of a block, per file by hand, table / fold / arrows, source mode, exports',
    script: 'scripts/test-text-direction-ui.mjs'
  },
  {
    name: 'Highlight over bold (#173): swatches / Mod+Alt+H across bold runs save exact Markdown, no warning',
    script: 'scripts/test-highlight-bold-ui.mjs'
  },
  {
    name: 'Raw newlines joined into a paragraph become soft breaks (fuzz seed 936)',
    script: 'scripts/test-textblock-newlines-ui.mjs'
  },
  {
    name: 'Mark combinations: every pair of inline marks in every shape / context / text kind round-trips, reprints, serializes stably',
    script: 'scripts/test-mark-combinations-ui.mjs'
  },
  {
    name: 'Spec corpus: 676 CommonMark / GFM examples reprint unchanged, edits stay in their block',
    script: 'scripts/test-spec-corpus-ui.mjs'
  },
  {
    name: 'Projection audit: every repo Markdown file and spec example keeps its meaning when serialized',
    script: 'scripts/test-projection-audit-ui.mjs'
  },
  {
    name: 'List join: lists an edit makes adjacent join (Typora), authored separate lists stay apart',
    script: 'scripts/test-list-join-ui.mjs'
  },
  {
    name: 'Image marks: Mod+B / Mod+I on a selected image save the marks, no warning',
    script: 'scripts/test-image-mark-ui.mjs'
  },
  {
    name: 'Image column width: every picture whole at every window width, narrower and wider again',
    script: 'scripts/test-image-column-width-ui.mjs'
  },
  {
    name: 'Image resize: bare / alt / titled images resized by the handle sync, save and reopen at their size; numeric alt text stays alt text',
    script: 'scripts/test-image-resize-ui.mjs'
  },
  {
    name: 'Image paste resize: pasted image gets side/corner handles, live badge, 100% snap, undo/redo height sync, and 25/50/75/100% menu presets',
    script: 'scripts/test-image-paste-resize-ui.mjs'
  },
  {
    name: '云同步 services: gallery, service forms, older connections shown as their services',
    script: 'scripts/test-sync-providers-ui.mjs'
  },
  {
    name: 'Heading folds: view-only, caret never hidden, outline/find open folds, export complete',
    script: 'scripts/test-heading-fold-ui.mjs'
  },
  {
    name: 'Local version history + recently deleted: save keeps the replaced version, restore (undoable), restore a deleted file',
    script: 'scripts/test-history-ui.mjs'
  },
  {
    name: '云空间: workspace + cloud trees, ☁ marks, independent folds, watcher after leaving the workspace, stop sync asks',
    script: 'scripts/test-cloud-space-ui.mjs'
  },
  {
    name: 'Folder watcher process killed (Air 2026-12-05 abort): HorseMD keeps running, the watcher restarts, missed files appear',
    script: 'scripts/test-watch-host-crash-ui.mjs'
  },
  {
    name: 'Save over an external change (sync): merge different places, conflict copy for the same place',
    script: 'scripts/test-save-external-merge-ui.mjs'
  },
  {
    name: 'Folded section: copy / cut / block-handle drag carry the folded content, bytes kept',
    script: 'scripts/test-heading-fold-section-ui.mjs'
  },
  {
    name: 'Closed tabs release their editors (heap snapshot Crepe count)',
    script: 'scripts/test-closed-tab-memory-ui.mjs'
  },
  {
    name: 'Image pasted into a text paragraph (empty title = no title)',
    script: 'scripts/test-image-paste-paragraph-ui.mjs'
  },
  {
    name: 'Image pasted on a new empty line (Enter, then paste)',
    script: 'scripts/test-image-paste-empty-line-ui.mjs'
  },
  {
    name: 'Video / audio / iframe embeds (render, play, drop a file)',
    script: 'scripts/test-media-embed-ui.mjs'
  },
  {
    name: 'SVG files and inline <svg> (render, lightbox, bytes, PDF/HTML export)',
    script: 'scripts/test-svg-render-ui.mjs'
  },
  {
    name: 'PlantUML code blocks',
    script: 'scripts/test-plantuml-ui.mjs'
  },
  {
    name: '```markmap code blocks: mind maps',
    script: 'scripts/test-markmap-ui.mjs'
  },
  {
    name: '```svg code blocks: 图 | 代码 switch, intrinsic size, export (#166)',
    script: 'scripts/test-svg-codeblock-ui.mjs'
  },
  {
    name: '$$ math blocks: typing in a slash-menu 公式 block and in LF / CRLF file blocks stays in sync; #191 $$\\begin{…} … \\end{…}$$ drawn and edited in its spelling',
    script: 'scripts/test-math-block-edit-ui.mjs'
  },
  {
    name: '$$ blocks whose formula starts / ends on the $$ lines (pure, #191): parse, spec corpus + repository files unchanged, scanners agree',
    script: 'scripts/test-math-flow.mjs'
  },
  {
    name: 'Paste into a list item (#171): fenced code into a new item, CRLF kept, lists below a nested fence / lone CR compared correctly',
    script: 'scripts/test-paste-into-list-item-ui.mjs'
  },
  {
    name: 'Plain multi-line text (WeChat) pastes one paragraph per line; Markdown text keeps its meaning',
    script: 'scripts/test-plain-text-paste-ui.mjs'
  },
  {
    name: 'Images copied from a document in another folder come along (copied into ./assets)',
    script: 'scripts/test-copy-images-between-docs-ui.mjs'
  },
  {
    name: 'Image folder: ${filename} / ~ expansion, relative links, settings, typora-copy-images-to (pure)',
    script: 'scripts/test-image-folder.mjs'
  },
  {
    name: 'Where inserted images go (Typora When Insert…): ./assets, ./${filename}.assets, ./, custom, front matter, untitled first save, drop names',
    script: 'scripts/test-image-save-location-ui.mjs'
  },
  {
    name: 'Image context menu (Typora): copy image / path / open location / default app / save as; local, missing, web, inline svg; reading mode',
    script: 'scripts/test-image-context-menu-ui.mjs'
  },
  {
    name: 'Aligned images (pure): <p align><img></p> read / written, other HTML left alone, Pandoc, export template',
    script: 'scripts/test-aligned-image.mjs'
  },
  {
    name: 'Image left / centre / right: hover buttons, context menu, bytes, undo, list / quote, save + reopen, clipboard, reading mode',
    script: 'scripts/test-image-align-ui.mjs'
  },
  {
    name: 'Status bar counts (pure, #186): words / characters, what is text in Markdown and HTML, parts = whole',
    script: 'scripts/test-text-stats.mjs'
  },
  {
    name: 'Status bar counts (#186): rich = source, selected / total by mouse, keyboard, cells, code, source, reading mode, split pane',
    script: 'scripts/test-text-stats-ui.mjs'
  },
  {
    name: 'Fold toggle (#187): none on a new document, an empty heading or a heading with only empty lines below',
    script: 'scripts/test-fold-toggle-empty-ui.mjs'
  },
  {
    name: 'Heading level hint (#140): H1–H6 beside the caret heading in 9 themes, nested headings, scroll, font size, fold, block handle, setting',
    script: 'scripts/test-heading-level-ui.mjs'
  },
  {
    name: 'Multi-window: move / drag a tab into a new window or another window, OS open routing, close and quit confirms, restore',
    script: 'scripts/test-multi-window-ui.mjs'
  },
  {
    name: 'Settings in their own window: appearance, live sliders, CSS, theme and hovered font reach the document; sync across windows; Esc / Close Tab; off = tab',
    script: 'scripts/test-settings-window-ui.mjs'
  },
  {
    name: '窗口置顶 (Always on Top) per window: palette / tab menu / top-bar pin (faint off, pressed on) / View menu / user shortcut, secondary on its own, settings window floats with a pinned window',
    script: 'scripts/test-always-on-top-ui.mjs'
  },
  {
    name: '界面缩放: one size for every window (Settings list, View menu), traffic lights, image copy point, smallest window at 200 %, exports unchanged, kept after a restart, an older zoom kept',
    script: 'scripts/test-ui-zoom-ui.mjs'
  },
  {
    name: '界面缩放 leaves the document its size: fonts, lines, column, pictures, source mode, three Typora theme styles at 100 / 150 / 200 %; real clicks, a drag and Ctrl + wheel at 150 %',
    script: 'scripts/test-ui-zoom-document-ui.mjs'
  },
  {
    name: 'A shortcut set for any command runs it: 高亮加评论 on Mod+D once, not from a text field; 显示批注 from the find input; own listeners once',
    script: 'scripts/test-keybindings-generic-ui.mjs'
  },
  {
    name: 'Mermaid colours follow the theme (pure): contrast, readable ink, light / dark look, sections / charts, Typora --mermaid-theme, own-theme diagrams',
    script: 'scripts/test-mermaid-palette.mjs'
  },
  {
    name: 'Mermaid in every theme: 22 diagram types × 6 built-in + 2 custom themes redraw on a switch; labels 4.5:1, connectors / arrowheads 3:1, none outside its diagram',
    script: 'scripts/test-mermaid-theme-contrast-ui.mjs'
  },
  {
    name: 'Mermaid labels keep the text size Mermaid measured (#192): every label element in 23 diagrams equals a copy in <body>; default, largest font / line height, custom theme',
    script: 'scripts/test-mermaid-font-size-ui.mjs'
  },
  {
    name: 'Pele look (pure): which diagrams it draws, names without -beta, readable page colours',
    script: 'scripts/test-pele-look.mjs'
  },
  {
    name: 'Pele diagrams (#208): default renderer with Mermaid as fallback, formulas, links, width, typing, --pele-*, setting, lightbox, HTML export',
    script: 'scripts/test-pele-diagrams-ui.mjs'
  },
  {
    name: 'Window position / size memory rules (missing monitor, oversized, minimized, full screen)',
    script: 'scripts/test-window-state.mjs'
  },
  {
    name: 'The main window comes back where and as large as it was closed (real app)',
    script: 'scripts/test-window-state-ui.mjs'
  },
  {
    name: '<kbd> / <u> / <b> keys and tags are editable in rich mode, bytes kept, adjacent keys stay two',
    script: 'scripts/test-kbd-edit-ui.mjs'
  },
  {
    name: 'Inline code / <kbd> edges: backticks for mouse and arrows, typing at start / end, IME inside without tearing',
    script: 'scripts/test-token-edit-ui.mjs'
  },
  {
    name: 'In-app update (#164): prompt, checksum, progress / cancel, background, mirrors',
    script: 'scripts/test-update-ui.mjs'
  },
  {
    name: 'Update mode (#170): manual never checks, auto downloads quietly and installs on quit, reused download, 已更新到',
    script: 'scripts/test-update-mode-ui.mjs'
  },
  {
    name: 'Default Markdown editor (#170): Settings › 通用 names the current app, 设为默认',
    script: 'scripts/test-default-app-ui.mjs'
  },
  {
    name: 'Pandoc export dialog: open file / show in folder / close, failures explained',
    script: 'scripts/test-pandoc-export-ui.mjs'
  },
  {
    name: 'Pandoc export: Mermaid / SVG figures reach Word, EPUB, LaTeX as rendered PNGs',
    script: 'scripts/test-pandoc-figures-ui.mjs'
  },
  {
    name: 'PDF / HTML export: image captions, code rows with syntax colours, centred math',
    script: 'scripts/test-export-fidelity-ui.mjs'
  },
  {
    name: 'Sync diagnostics: 查看详情 on the mismatch toast, editable report, copy, WeChat, prefilled GitHub issue',
    script: 'scripts/test-sync-report-ui.mjs'
  },
  {
    name: 'Edge hard break in a typed-from-scratch document',
    script: 'scripts/test-edge-hard-break-scratch-ui.mjs'
  },
  {
    name: 'URL typing: bare URLs and <url> save byte-exact without a pause',
    script: 'scripts/test-url-typing-ui.mjs'
  },
  {
    name: 'Context copy: tables copy as tab-separated rows with clean HTML',
    script: 'scripts/test-context-copy-ui.mjs'
  },
  {
    name: 'Context menus (#200): cut / paste / paste as plain text / select all in rich, code and source mode',
    script: 'scripts/test-context-paste-ui.mjs'
  },
  {
    name: 'Find in rich mode: code out of view, words across formatting, formulas, diagrams, folds; the matches replaced (LF + CRLF)',
    script: 'scripts/test-find-document-ui.mjs'
  },
  {
    name: 'An empty line inside a paragraph (Shift+Enter twice) is written as hard breaks, never &#10; (LF + CRLF)',
    script: 'scripts/test-empty-line-breaks-ui.mjs'
  },
  {
    name: 'Export switches (#220): every control over the activity bar can be clicked',
    script: 'scripts/test-export-switch-ui.mjs'
  },
  {
    name: 'Find bar open: an edit then a rich→source switch keeps the caret at the edit',
    script: 'scripts/test-find-open-mode-switch-ui.mjs'
  },
  {
    name: '#151 cell copy: partial cell text copies without the table',
    script: 'scripts/test-issue-151-cell-copy-ui.mjs'
  },
  {
    name: '#152 table paste: merged cells and pastes inside a cell keep a savable grid',
    script: 'scripts/test-table-paste-ui.mjs'
  },
  {
    name: 'List / quote partial copy: text inside one paragraph copies without its marker',
    script: 'scripts/test-list-partial-copy-ui.mjs'
  },
  {
    name: 'List copy: one marker per item when pasted elsewhere (no editor SVG dot; tasks as ☐ / ☑)',
    script: 'scripts/test-list-marker-copy-ui.mjs'
  },
  {
    name: 'Code-block language picker accepts any typed language name',
    script: 'scripts/test-codeblock-custom-language-ui.mjs'
  },
  {
    name: 'Code-block Tab with a selection indents its lines, keeps the code (#199)',
    script: 'scripts/test-codeblock-tab-selection-ui.mjs'
  },
  {
    name: 'PDF: a table with blank body rows keeps full row height',
    script: 'scripts/test-pdf-empty-table-rows-ui.mjs'
  },
  {
    name: 'PDF: code, quotes and YAML over a page\'s end, split or whole (#221)',
    script: 'scripts/test-pdf-split-blocks.mjs'
  },
  {
    name: 'PDF 内容跨页时: chosen with the mouse, kept for the next export (#221)',
    script: 'scripts/test-pdf-split-blocks-ui.mjs'
  },
  {
    name: 'Typora themes (#154): @import, ?t= fonts, bare element rules, raw <img>, white default page',
    script: 'scripts/test-custom-theme-typora-base-ui.mjs'
  },
  {
    name: 'Typora parity: image/link paths with bare spaces render; edits keep authored bytes',
    script: 'scripts/test-spaced-image-path-ui.mjs'
  },
  {
    name: 'CRLF file: Enter in a new or authored code block stays in sync, file stays CRLF',
    script: 'scripts/test-crlf-code-block-enter-ui.mjs'
  },
  {
    name: 'HTML comment of several lines pasted into LF / CRLF files: saved whole, no warning (#203)',
    script: 'scripts/test-crlf-html-paste-ui.mjs'
  },
  {
    name: 'Blocks dragged with the mouse: the YAML card stays on top, every other block moves as itself; no card below the top',
    script: 'scripts/test-block-drag-ui.mjs'
  },
  {
    name: 'Print (#209): the preview is the printed page; page numbers, header / footer, paper, scale, cancel, no printer',
    script: 'scripts/test-print-ui.mjs'
  },
  {
    name: 'YAML front matter pasted at the top / middle / a list, LF + CRLF: saved, no warning, reopened the same',
    script: 'scripts/test-frontmatter-paste-ui.mjs'
  },
  {
    name: 'YAML card follows the document font size (table = text, source / edit box = code)',
    script: 'scripts/test-frontmatter-font-size-ui.mjs'
  },
  {
    name: 'Tags written in a sentence show their source (#202); strikethrough goes through inline code (#204)',
    script: 'scripts/test-tags-in-text-ui.mjs'
  },
  {
    name: 'HTML export: contents in a sidebar that follows the current heading (#205)',
    script: 'scripts/test-html-side-toc-ui.mjs'
  },
  {
    name: 'Image export: one long PNG at 1× / 2× / 3×, long documents cut between blocks (#134)',
    script: 'scripts/test-image-export-ui.mjs'
  },
  {
    name: 'Yuque export: <font> spans, indented-code lists, in-font breaks edit and save in sync',
    script: 'scripts/test-yuque-export-edit-ui.mjs'
  },
  {
    name: 'Code-block fold: toolbar/bar toggle, caret entry unfolds, Markdown untouched',
    script: 'scripts/test-codeblock-fold-ui.mjs'
  },
  {
    name: '代码块自动换行: on by default, the setting reaches open and new blocks, folded blocks re-measured',
    script: 'scripts/test-codeblock-wrap-ui.mjs'
  },
  {
    name: 'Editable <font>/<span>: caret, partial selection, byte-exact typing, split, bold, anchors',
    script: 'scripts/test-html-span-edit-ui.mjs'
  },
  {
    name: 'Incremental parse: identical to the full parse under random Markdown edits',
    script: 'scripts/test-incremental-parse-ui.mjs'
  },
  {
    name: 'Incremental serialization: identical to the full serialization under random edits',
    script: 'scripts/test-incremental-serialize-ui.mjs'
  },
  {
    name: 'Subscript ~x~ / superscript ^x^: off by default, render, typing, bytes kept',
    script: 'scripts/test-subsup-ui.mjs'
  },
  {
    name: 'Typed HTML tags become HTML (span pair, void, inline, inside <font>), saved raw',
    script: 'scripts/test-html-tag-input-ui.mjs'
  },
  {
    name: 'Editing beside a raw HTML block: typed / composed text, Backspace, Delete, bold, heading; always has Markdown',
    script: 'scripts/test-html-block-edit-ui.mjs'
  },
  {
    name: 'Session restore: a kill or a close during the restore loses no tab; untitled text reaches the disk within seconds',
    script: 'scripts/test-session-restore-kill-ui.mjs'
  },
  {
    name: 'The first-run welcome document follows the interface language while untouched',
    script: 'scripts/test-welcome-language-ui.mjs'
  },
  {
    name: 'Cloud sync: an upload lock (数据胶囊-style 429) is waited out with progress shown',
    script: 'scripts/test-sync-throttle-ui.mjs'
  },
  {
    name: 'Cloud sync #161: confirm disabled while syncing, no-answer request times out, reload keeps state',
    script: 'scripts/test-sync-issue-161-ui.mjs'
  },
  {
    name: 'Sync request timeout and credential-free trace (pure)',
    script: 'scripts/test-sync-request.mjs'
  },
  {
    name: 'Cloud sync: the manifest is read once per run, not downloaded while unchanged, no change hidden (Apache, MinIO, odd servers)',
    script: 'scripts/test-sync-manifest-read.mjs'
  },
  {
    name: 'Automatic sync: a check with nothing to do shows and downloads nothing, transfers show 同步中, brakes, errors, setting persists',
    script: 'scripts/test-auto-sync-ui.mjs'
  },
  {
    name: 'Image host: upload command runs with the login-shell PATH (Finder launch, #160)',
    script: 'scripts/test-image-host-path-ui.mjs'
  },
  {
    name: 'Image host = PicGo app (#193): a temp-file path in {list} (not a data URI), PicGo\'s reason on failure, form data for another machine, paste → URL',
    script: 'scripts/test-picgo-upload-ui.mjs'
  },
  {
    name: 'Upload images already in the document (#196): 上传图片 / 上传所有本地图片 / palette; only the URLs change, one undo step',
    script: 'scripts/test-image-upload-local-ui.mjs'
  },
  {
    name: 'AI chat + rewrite: services, sending, commands, files, history (stand-in service)',
    script: 'scripts/test-ai-ui.mjs'
  },
  {
    name: 'Word, PDF, scans and pictures in AI chat: attached, shown, sent, kept, a model that cannot see (stand-in service)',
    script: 'scripts/test-ai-files-ui.mjs'
  },
  {
    name: 'Settings › 提示词: every ready-made text changed, hidden, added to, restored; used at once in chat, rewrite, comment card',
    script: 'scripts/test-prompt-settings-ui.mjs'
  },
  {
    name: 'A chat answer into the document: the place shown first, brought into view, tinted, 撤销; bubbles, hover words',
    script: 'scripts/test-ai-insert-ui.mjs'
  },
  {
    name: '填入批注 in AI chat: every place a note can stand in, 替换原句 / 全部替换 / 撤销, one ⌘Z, saved bytes, restart, source mode, follow-up',
    script: 'scripts/test-ai-notes-ui.mjs'
  },
  {
    name: 'What the context of an AI chat holds; /compact, the button, by itself when nearly full or refused as too long, restart, stop, failure',
    script: 'scripts/test-ai-compact-ui.mjs'
  },
  {
    name: 'A path or URL an Agent broke over several rows, copied whole by a double click in the terminal',
    script: 'scripts/test-terminal-wrapped-ui.mjs'
  },
  {
    name: 'A file address in the terminal opened with ⌘ / Ctrl + click: a tab, a look, the system, a copy from another computer',
    script: 'scripts/test-terminal-open-ui.mjs'
  },
  {
    name: 'File tree in the order it is dragged into (between rows, into / out of folders, workspace folders, restart)',
    script: 'scripts/test-tree-order-ui.mjs'
  },
  {
    name: 'An agent changes open files: new text + passing notice, merge with unsaved edits, file moved / renumbered / gone / back',
    script: 'scripts/test-external-edits-ui.mjs'
  },
  {
    name: 'External change keeps the reader in place (rich in place, source scroll+caret, #158)',
    script: 'scripts/test-external-reload-position-ui.mjs'
  },
  {
    name: 'F2 rename: inline tree / folder / dialog; open tabs follow tree renames (#156)',
    script: 'scripts/test-rename-f2-ui.mjs'
  },
  {
    name: 'Reopen closed tab: Mod+Shift+T menu item, old index + view, close others, untitled text, missing files (#197)',
    script: 'scripts/test-reopen-closed-tab-ui.mjs'
  },
  {
    name: 'Unsaved documents are named after their text: first H1, else the first sentence; the save dialog suggests it (#172)',
    script: 'scripts/test-untitled-name-ui.mjs'
  },
  {
    name: 'Ctrl (macOS also Cmd) + wheel over a document changes the font size; pinch, outside and the lightbox untouched (#155)',
    script: 'scripts/test-wheel-font-size-ui.mjs'
  },
  {
    name: 'File tree leaves out image folders (assets, *.assets) without Markdown; 显示隐藏文件 shows them (#194)',
    script: 'scripts/test-tree-image-folders-ui.mjs'
  },
  {
    name: 'Adding a folder to the workspace keeps the folds: only the new folder opens',
    script: 'scripts/test-workspace-add-folder-tree-ui.mjs'
  },
  {
    name: 'File tree on a network share follows changes made by another machine (new / deleted / renamed files, quick open, reopen, focus); a local folder keeps its watcher only',
    script: 'scripts/test-network-tree-ui.mjs'
  },
  {
    name: 'A workspace folder on a share that drops, comes back at another address, or is not connected at the start; a folder added before a kill',
    script: 'scripts/test-share-places-ui.mjs'
  },
  {
    name: '全部展开 / 全部折叠 of the file tree: answers at once on a slow share, a click always changes the tree, stop, limit',
    script: 'scripts/test-tree-fold-ui.mjs'
  },
  {
    name: 'A picture replaced on disk is shown at once (every place in a document, every way of writing), a document naming another one, recordings',
    script: 'scripts/test-picture-changed-ui.mjs'
  },
  {
    name: 'Files dropped on the side panel go to the terminal / the conversation (this computer, another one, the tree, pasted files), never opened as documents',
    script: 'scripts/test-panel-drop-ui.mjs'
  },
  {
    name: 'Outline default level, one-click expand all, Mod+Alt+[ / ], per-doc folds (#122)',
    script: 'scripts/test-outline-default-level-ui.mjs'
  },
  {
    name: 'Chinese / English document fonts render separately (legacy single font kept)',
    script: 'scripts/test-font-cjk-latin-ui.mjs'
  },
  {
    name: 'Settings fit a phone screen; typography preview page is padded',
    script: 'scripts/test-settings-mobile-width-ui.mjs'
  },
  {
    name: 'Blockquote transients: space+Enter, pending text+Enter, empty fill, quote-list tail',
    script: 'scripts/test-blockquote-transient-trace-regressions-ui.mjs'
  },
  {
    name: 'Blockquote list exit chain: Enter/exit/nested and bullet Backspace (CRLF+BOM)',
    script: 'scripts/test-blockquote-list-exit-backspace-chain-ui.mjs'
  },
  {
    name: 'Editor-only document changes and journal locality helpers (pure)',
    script: 'scripts/test-editor-only-document.mjs'
  },
  {
    name: 'List items follow their list type, also after a drop or paste (pure)',
    script: 'scripts/test-list-type-sync.mjs'
  },
  {
    name: 'Remark marker offset in BOM files (pure)',
    script: 'scripts/test-remark-marker-bom-fix.mjs'
  },
  {
    name: 'Leading-space sentinel: sentinel + blanks reads back empty (pure)',
    script: 'scripts/test-leading-space-sentinel.mjs'
  },
  {
    name: 'Auto-save: settings enable, rich/source debounce, external-change guard',
    script: 'scripts/test-autosave-ui.mjs'
  },
  {
    name: 'Diverged Markdown: paragraph and nested-list edits save directly without normalization',
    script: 'scripts/test-diverged-ordinary-save-ui.mjs'
  },
  {
    name: 'Issue 93: inline code editing boundaries and literal backticks',
    script: 'scripts/test-inline-code-ui.mjs'
  },
  {
    name: 'Issue 98: native code copy, Markdown copy, undo, and session restore preference',
    script: 'scripts/test-issue-98-copy-undo-ui.mjs'
  },
  {
    name: 'Issue 98: disabled session restore still accepts explicit startup files',
    script: 'scripts/test-session-restore-setting-ui.mjs'
  },
  {
    name: 'Issues 70-72: outline fold state and task list input',
    script: 'scripts/test-issues-70-72-ui.mjs'
  },
  {
    name: 'Task list: checkbox state saves and survives reopen',
    script: 'scripts/test-task-list-persistence-ui.mjs'
  },
  {
    name: 'Issues 74-75: inline math deletion and font picker names',
    script: 'scripts/test-issues-74-75-ui.mjs'
  },
  {
    name: 'Editor style settings: source font and custom CSS preview',
    script: 'scripts/test-editor-style-settings-ui.mjs'
  },
  {
    name: 'PDF LaTeX: display math prints rendered output',
    script: 'scripts/test-pdf-latex-ui.mjs'
  },
  {
    name: 'PDF rendered formats: Mermaid and structural Markdown',
    script: 'scripts/test-pdf-rendered-formats-ui.mjs'
  },
  {
    name: 'Mermaid paste: one clipboard diagram maps to one block and preview',
    script: 'scripts/test-mermaid-paste-ui.mjs'
  },
  {
    name: 'PDF preview churn: rapid settings stay serialized on a long document',
    script: 'scripts/test-pdf-preview-churn-ui.mjs'
  },
  {
    name: 'PDF preview always ends: changed at every stage, crashed page, silent image servers',
    script: 'scripts/test-pdf-preview-stall.mjs'
  },
  {
    name: 'PDF images: local and remote resources stage for printing',
    script: 'scripts/test-pdf-images-ui.mjs'
  },
  {
    name: 'PDF tables: editor column proportions survive export',
    script: 'scripts/test-pdf-table-layout-fidelity-ui.mjs'
  },
  {
    name: 'Issue 77: localized rich edits preserve original Markdown spelling',
    script: 'scripts/test-issue-77-source-preservation-ui.mjs'
  },
  {
    name: 'Paragraph source preservation: compact lines and Enter survive reopen',
    script: 'scripts/test-paragraph-source-preservation-ui.mjs'
  },
  {
    name: 'New Markdown source fidelity: typed list markers and empty paragraphs',
    script: 'scripts/test-new-markdown-source-fidelity-ui.mjs'
  },
  {
    name: 'List conversion source fidelity: immediate typing, save, and full reopen',
    script: 'scripts/test-list-conversion-source-fidelity-ui.mjs'
  },
  {
    name: 'Inline math never forms inside a code block (blur / source switch)',
    script: 'scripts/test-inline-math-code-ui.mjs'
  },
  {
    name: 'Table whose header row lost its cells: refilled, every row written',
    script: 'scripts/test-table-empty-header-ui.mjs'
  },
  {
    name: 'Large document: keys typed at a programmatic caret land there (content-visibility)',
    script: 'scripts/test-cv-caret-ui.mjs'
  },
  {
    name: 'Switching modes keeps the caret in documents of any size (pictures, tables, LF + CRLF)',
    script: 'scripts/test-mode-switch-large-doc-ui.mjs'
  },
  {
    name: 'Huge documents read as their whole text parses (references across parts) and edits save byte for byte',
    script: 'scripts/test-large-doc-whole-parse-ui.mjs'
  },
  {
    name: 'Opening a document: few layouts however many code blocks and formulas, files in order',
    script: 'scripts/test-open-work-ui.mjs'
  },
  {
    name: 'Footnotes: edits in the text, at a reference and in a note are saved and reopen the same',
    script: 'scripts/test-footnote-edit-ui.mjs'
  },
  {
    name: 'Quit flow traced: clean quit steps, unsaved edit shows the confirm',
    script: 'scripts/test-quit-trace-ui.mjs'
  },
  {
    name: 'IME composition ending in a code block: later edits still reach the source',
    script: 'scripts/test-composition-into-code-block-ui.mjs'
  },
  {
    // Outside the list it rotted (it still asked for the retired writers' bytes).
    name: 'Typed ```text``` stays literal text through source, save and reopen',
    script: 'scripts/test-literal-triple-backtick-source-ui.mjs'
  },
  {
    // Outside the list it failed unnoticed for the whole P3 stage (a list
    // whose type was converted joined the task list above it).
    name: 'List conversion: current level, task lists, a converted list stays its own',
    script: 'scripts/test-list-conversion-ui.mjs'
  },
  // Found stale or broken outside the suite (sweep 2026-11-06); kept here so
  // they cannot rot again.
  {
    name: 'Source + rich split: leading caret, preview menu (read-only, Esc), save, scroll links',
    script: 'scripts/test-source-rich-split-ui.mjs'
  },
  {
    name: 'Source + preview scroll link: headings / table rows line up both ways (CRLF, tables, code)',
    script: 'scripts/test-source-rich-split-scroll-ui.mjs'
  },
  {
    name: 'Table math pipes: \\| reads as |, | typed in a cell saved as \\|, table intact',
    script: 'scripts/test-table-math-pipes-ui.mjs'
  },
  {
    name: 'Table math pipes: parse / write round trip (pure)',
    script: 'scripts/test-table-math-pipes.mjs'
  },
  {
    name: 'LaTeX delimiters \\( \\) / \\[ \\]: off = unchanged on the spec corpus; on = math nodes (pure)',
    script: 'scripts/test-latex-delimiters.mjs'
  },
  {
    name: 'LaTeX delimiters: turned on live, edits keep \\( \\) / \\[ \\] byte for byte, reopen, off again',
    script: 'scripts/test-latex-delimiters-ui.mjs'
  },
  {
    name: 'Pinch zoom: a trackpad pinch magnifies the page (Typora), back to 1x',
    script: 'scripts/test-pinch-zoom-ui.mjs'
  },
  {
    name: 'Rich list source fidelity: paragraph → Enter → typed dash list',
    script: 'scripts/test-rich-list-source-preservation-ui.mjs'
  },
  {
    name: 'New document: empty nested list items never write <br />',
    script: 'scripts/test-list-marker-empty-source-ui.mjs'
  },
  {
    name: 'Diverged list structure: nested ordered marker removal and two-level lift',
    script: 'scripts/test-diverged-list-structure-ui.mjs'
  },
  {
    name: 'Deletion across a bold run keeps the authored bytes around it',
    script: 'scripts/test-diverged-delete-source-ui.mjs'
  },
  {
    name: '#139 HTML paste line breaks (CSS white-space, reset spans, CRLF)',
    script: 'scripts/test-issue-139-line-breaks-ui.mjs'
  },
  {
    name: 'System theme follows the OS light/dark preference',
    script: 'scripts/test-system-theme-ui.mjs'
  },
  {
    name: 'Block handle: one stable rail; inline HTML spans stay control-free',
    script: 'scripts/test-block-handle-gutter-ui.mjs'
  },
  {
    name: 'Inline <font>/<span> keep the block handle in the gutter',
    script: 'scripts/test-inline-html-block-handle-ui.mjs'
  },
  {
    name: 'Markers typed into list items stay text; outer markers kept (no stray 1) intent)',
    script: 'scripts/test-list-item-literal-marker-source-ui.mjs'
  },
  {
    name: 'Backtick deletion; successively emptied paragraphs keep their lines',
    script: 'scripts/test-code-fence-delete-source-ui.mjs'
  },
  {
    name: 'Bullet exit in the middle of a list keeps the sibling list',
    script: 'scripts/test-bullet-exit-keeps-sibling-ui.mjs'
  },
  {
    name: 'Leading spaces: sentinel spelling, scratch documents, held Space',
    script: 'scripts/test-leading-space-entity-ui.mjs'
  },
  {
    name: 'Emptied document retyped (Air 2026-11-06): new document and saved file',
    script: 'scripts/test-emptied-document-retype-ui.mjs'
  },
  {
    name: 'List input intents: reprint runs first, mixed line endings kept (4 rounds, cold reopen)',
    script: 'scripts/test-family-multicycle-ui.mjs'
  },
  {
    name: 'RS-51: new document empty bullet Backspace keeps the heading gap',
    script: 'scripts/test-generated-scratch-empty-bullet-backspace-ui.mjs'
  },
  {
    name: 'Fast `1. ` in an empty bullet: literal text, no trailing blank left',
    script: 'scripts/test-fast-empty-bullet-ordered-input-rule-ui.mjs'
  },
  {
    name: 'RS-63: empty last item joined above keeps the nested `*`',
    script: 'scripts/test-empty-bullet-after-nested-list-backspace-ui.mjs'
  },
  {
    name: 'RS-86: double Enter in a list keeps it tight',
    script: 'scripts/test-rapid-double-enter-bullet-exit-before-sibling-ui.mjs'
  },
  {
    name: 'RS-71: nested ordered Enter keeps indentation',
    script: 'scripts/test-diverged-nested-ordered-enter-ui.mjs'
  },
  {
    name: 'Ordered Enter before a fence keeps ordinal 2',
    script: 'scripts/test-ordered-enter-before-fence-ui.mjs'
  },
  {
    name: 'Ordered item trailing space then text',
    script: 'scripts/test-ordered-item-trailing-space-append-ui.mjs'
  },
  {
    name: 'List exit then `- ` joins the list above',
    script: 'scripts/test-human-list-exit-dash-space-ui.mjs'
  },
  {
    name: 'Empty bullet Backspace merges into the ordered list',
    script: 'scripts/test-isolated-empty-bullet-backspace-merge-ordered-ui.mjs'
  },
  {
    name: 'Isolated empty ordered item Backspace lifts to a bullet',
    script: 'scripts/test-isolated-empty-ordered-backspace-lift-ui.mjs'
  },
  {
    name: 'Empty `1) ` lifted into the `+` list (BOM, CRLF)',
    script: 'scripts/test-list-isolated-empty-ordered-lift-transaction-ui.mjs'
  },
  {
    name: 'Empty bullet + literal `1. ` before a fence',
    script: 'scripts/test-empty-bullet-literal-ordered-before-fence-ui.mjs'
  },
  {
    name: 'RS-84: cross-list selection delete',
    script: 'scripts/test-cross-list-selection-delete-empty-bullet-ui.mjs'
  },
  {
    name: 'List item mount keeps a selection made before the next frame',
    script: 'scripts/test-list-item-mount-selection-ui.mjs'
  },
  {
    name: 'Soft line breaks: visual lines preserve source bytes and explicit hard breaks',
    script: 'scripts/test-soft-line-breaks-ui.mjs'
  },
  {
    name: 'Mode switch raw offsets: hard breaks, inline atoms, and immediate input',
    script: 'scripts/test-mode-switch-raw-offset-ui.mjs'
  },
  {
    name: 'Source fidelity audit: heterogeneous Markdown stays byte-local',
    script: 'scripts/test-source-fidelity-audit-ui.mjs'
  },
  {
    name: 'Large source fidelity: chunked CRLF/BOM document keeps its first rich edit',
    script: 'scripts/test-large-doc-source-preservation-ui.mjs'
  },
  {
    name: 'Large-document classification and content-visibility gating',
    script: 'scripts/test-rich-cv-gating.mjs'
  },
  {
    name: 'Issue 79: list spacing follows typography settings',
    script: 'scripts/test-issue-79-list-spacing-ui.mjs'
  },
  {
    name: 'Issue 82: outline heading sections reorder together',
    script: 'scripts/test-issue-82-outline-reorder-ui.mjs'
  }
]

if (await exists(realLargeDoc)) {
  sessions.push(
    {
      name: 'Large document mode switch 10x',
      port: 9486,
      profileDir: '/tmp/horsemd-ui-regression-large-switch',
      appArgs: [realLargeDoc],
      tests: [{ script: 'scripts/test-mode-switch-10x.mjs' }]
    },
    {
      name: 'Large document source find',
      port: 9487,
      profileDir: '/tmp/horsemd-ui-regression-source-find',
      appArgs: [realLargeDoc],
      tests: [{
        script: 'scripts/test-source-find.mjs',
        args: ['--mode-switch'],
        env: { FIND_QUERY: '企业' }
      }]
    }
  )
} else {
  console.warn(`[ui-regression] skip real large document: ${realLargeDoc}`)
}

if (await exists(realComputerDoc)) {
  sessions.push({
    name: '电脑档案 mode switch chains',
    port: 9488,
    profileDir: '/tmp/horsemd-ui-regression-computer-switch',
    appArgs: [realComputerDoc],
    tests: [{
      script: 'scripts/test-mode-switch-chains.mjs',
      env: { CHAIN_RATIOS: '0.2,0.5,0.8' }
    }]
  })
} else {
  console.warn(`[ui-regression] skip real computer document: ${realComputerDoc}`)
}

// HM_KEEP_GOING=1 runs everything and reports every failure at the end; the
// default stops at the first failure.
const keepGoing = process.env.HM_KEEP_GOING === '1'
const failed = []
const attempt = async (name, run) => {
  try {
    await run()
  } catch (error) {
    if (!keepGoing) throw error
    failed.push(name)
    console.error(`KEEPGOING-FAIL ${name} ${error?.message || error}`)
  }
}

// HM_FROM=<script name part> resumes a stopped run: the sessions and every
// standalone test before the first matching script are skipped.
const from = process.env.HM_FROM || ''
let started = !from

// HM_SHARD=2/4: several runs side by side, each its own part. The sessions and
// every test that uses the system clipboard are in the first: two of those at
// once take each other's copy.
const [shard, shards] = (process.env.HM_SHARD || '1/1').split('/').map(Number)
const usesClipboard = (script) => /pbcopy|pbpaste|clipboard|command\('(copy|cut|paste)/i.test(readFileSync(path.join(repoRoot, script), 'utf8'))
let turn = 0
const mine = shards < 2 ? standalone : standalone.filter(({ script }) => (usesClipboard(script) ? 1 : 2 + (turn++ % (shards - 1))) === shard)
if (!from && shard === 1) {
  for (const session of sessions) {
    await attempt(session.name, () => runSession(session))
  }
}

for (const item of mine) {
  if (!started && item.script.includes(from)) started = true
  if (!started) continue
  console.log(`\n[ui-regression] ${item.name}`)
  await attempt(item.name, () => runNode(item.script, [], item.env))
}

if (failed.length) {
  console.error(`KEEPGOING-SUMMARY failed=${JSON.stringify(failed)}`)
  process.exit(1)
}
console.log(`\nPASS UI regression: ${shard === 1 ? sessions.length : 0} sessions + ${mine.length} standalone${shards > 1 ? ` (part ${shard} of ${shards})` : ''}`)
