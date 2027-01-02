# HorseMD

[![CI](https://github.com/BND-1/horseMD/actions/workflows/ci.yml/badge.svg)](https://github.com/BND-1/horseMD/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/BND-1/horseMD?include_prereleases)](https://github.com/BND-1/horseMD/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![AtomGit G-Star](https://atomgit.com/YAng_yty/horseMD/star/new_badge.svg)](https://atomgit.com/YAng_yty/horseMD)

> **GitHub**: [BND-1/horseMD](https://github.com/BND-1/horseMD) ·
> **AtomGit (hosted in China)**: [YAng_yty/horseMD](https://atomgit.com/YAng_yty/horseMD) ·
> **Gitee (China mirror)**: [yty11167/horse-md](https://gitee.com/yty11167/horse-md) ·
> **Website**: [horsemd.yangsir.net](https://horsemd.yangsir.net)

**English** · [简体中文](./README.md)

A calm, modern **Markdown editor** — a Typora alternative built around the one
thing Typora gets wrong: **every file opens as a tab in the same window**, not a
new app instance. Browse a whole folder in the sidebar, flip between files in
tabs, and write in a clean WYSIWYG editor.

![HorseMD — folder workspace, tabs, and live WYSIWYG rendering](./docs/screenshots/hero_light.png)

## Why HorseMD

Most Markdown editors make you choose between a beautiful WYSIWYG canvas and a
real multi-file workflow. HorseMD gives you both: a **single window** that holds
your whole folder in a file tree, every open document in a **tab**, and an
in-place live-preview editor powered by [Milkdown](https://milkdown.dev/)
(ProseMirror). It runs on **Windows, macOS, and Linux**, with a shared mobile
renderer for iOS and Android, and the whole interface speaks both **English and 中文**.

## AI and terminal (optional, off by default)

Since v0.15.0 the desktop app can put AI beside your document. Until you turn it on you never see it. HorseMD charges nothing: bring your own API key, a model running on your computer, or the Agent you already use.

![Discussing a plan with the AI beside the document](./docs/screenshots/ai_chat.png)

- **AI chat** (`Ctrl/Cmd+Alt+J`) — talk about the current document, and add Word, Excel, PowerPoint, PDF, pictures or a whole folder; type `/` for ready-made commands; put an answer in at the cursor with one click; with annotations in the document, “Insert Annotations” gets a new sentence for each one, and a click puts it in place of the old
- **AI rewrite** (`Ctrl/Cmd+J` or right-click) — select a passage; every word taken out or added is marked, and nothing changes until you accept; changed numbers, links and code are pointed out
- **Terminal** (``Ctrl+` ``) — run Claude Code, Codex and other Agents beside your draft, here or on another computer over SSH; put your review notes into its input with one click, paste pictures, and `Cmd/Ctrl`-click a file address it prints to open it
- **Every prompt is yours** — all text sent to an AI is in Settings › Prompts, and you can add commands of your own
- **19 services to pick from**: DeepSeek, Qwen, Kimi, OpenAI, Claude, Gemini and more, with Ollama, LM Studio and any OpenAI-compatible address

| Rewrite: see every changed word | Terminal: hand your notes to an Agent |
| :---: | :---: |
| ![AI rewrite](./docs/screenshots/ai_rewrite.png) | ![Terminal](./docs/screenshots/terminal_agent.png) |

<sub>The model, Agent and answers in the screenshots are examples. [Guide (Chinese)](https://guide.horsemd.yangsir.net/ai/).</sub>

## Features

> For the current version and installers see [GitHub Releases](https://github.com/BND-1/horseMD/releases).

**Editing — everything Typora has**

- Seamless **WYSIWYG live preview** — type Markdown, see it render in place
- Slash menu (`/`) for inserting blocks; smart lists, selection toolbar, link tooltips
- Tables (**with in-cell line breaks**, content-adaptive columns, on-demand horizontal scroll, and live hold-to-resize columns), fenced **code blocks with syntax highlighting**, **LaTeX math**, **Mermaid and PlantUML diagrams, markmap mind maps** (drawn offline), images, task lists, blockquotes, footnotes
- Insert rows and columns with a hover “+”, paste from Excel; **paragraph alignment, text color and highlights** are written as standard HTML
- **Configurable image host** — paste / drop / upload an image and it runs your upload command (Typora-style), inserting the returned URL
- **Source mode** toggle (`Ctrl/Cmd+/`) for raw Markdown — preserves the reading viewport or a visible editing caret, and can display ordinary source newlines without changing the file
- **Source-preserving rich edits** — HorseMD writes back only what you changed instead of normalizing untouched list markers, blank lines, BOM/CRLF, tables, or surrounding Markdown
- **Plain-text files (`.txt`) open in a fast plain editor** — no markdown reflow, instant on huge files
- Rich-text copy with inline styles (paste into WeChat / email / Notion keeps formatting)
- **Browser-style PDF export studio** (`Ctrl/Cmd+Shift+E`) — real paginated preview with paper, orientation, margins, body font size, scale, contents page, bookmarks, headers/footers, page numbers and ranges; math, Mermaid, tables, and images print without editor chrome
- Relative-path images resolve against the file's folder (display only — your file stays untouched)
- **Double-click an image to view it enlarged** in a lightbox (Esc / click to close)
- **Raw HTML tables** (`<table>…</table>` in the Markdown) render as real tables, like Typora — display only, the source is preserved
- **CriticMarkup review marks** — additions, deletions, substitutions, and comments remain readable in Markdown and can be accepted or rejected individually or in bulk; a sidebar lists every note
- **HTML export studio**, export as **one long PNG**, **print**, and Word / EPUB / LaTeX through your own Pandoc

**Beyond Typora**

- **Tabs** — many files in one window (`Ctrl/Cmd+Tab` to cycle); a `+` in the top bar for a new doc; right-click a tab to copy its path / name, reveal it in Finder/Explorer, or close others
- **Tear off windows** — drag a tab out of the tab bar to give it its own window, drop it on another window's tab bar to merge it back; the window with the sidebar is the main one, closing it quits, and the windows come back next launch
- **Split view** — two documents side by side, both editable (right-click a tab → "Open in Split", or the split button in the top bar; close with the ✕ on the right pane)
- **Adjustable editor width** — status-bar presets (Narrow/Medium/Wide/Full) + a fine-tune slider
- **Document and code fonts** — choose separately from installed system fonts, with search and live preview
- **Composable Custom CSS** — enable, reorder, rename, and remove named CSS snippets; the expanded settings preview covers common Markdown elements, and desktop can inspect real document selectors
- **Custom themes** — drop a `.css` into the themes folder; **Typora themes work directly**; optional system appearance following lets you choose separate light and dark themes
- **Unsaved scratch tabs survive a restart** — a new, never-saved doc is still there next time you open HorseMD
- **Folder workspace** — a file tree with create / rename / duplicate / delete / reveal / export-PDF, plus **drag-and-drop to move or reorder** and expand-all / collapse-all
- **Cloud-sync folders** — explicitly connect an existing local folder to WebDAV or S3-compatible storage, with automatic two-way sync, conflict copies and optional **end-to-end encryption**, on phones too; folders you did not choose are never uploaded
- **Version history and recently deleted files** — a copy is kept before a save, a sync or a delete replaces anything
- **Open in the same window** — double-clicking a file in Finder/Explorer adds a tab; "Open with HorseMD" on a folder opens it as a workspace
- **Command palette** (`Ctrl/Cmd+P`) — fuzzy-jump to any file or command
- **Find in file** (`Ctrl/Cmd+F`) — highlights matches in the document with a live count; **search the whole workspace** with `Ctrl/Cmd+Shift+F`
- **Reading mode, full-screen mode, always on top, interface zoom**
- **Outline panel** (`Ctrl+Shift+L`) — jump, expand/collapse by level, and drag-reorder sibling sections; when the side outline is closed, a quiet floating chapter navigator is available at the right edge
- **Custom keyboard shortcuts** — record, clear, or restore application shortcuts with conflict feedback; menus and in-editor commands share the same effective configuration
- **Settings center** — Appearance now groups themes, typography, fonts, Custom CSS, tables, and source styling; Editor contains only writing behavior such as spellcheck, newline display, and the selection toolbar
- Live word / character count & reading time
- Session restore — reopens your folder and tabs
- **Files changed by other programs** — the tree and open documents refresh by themselves; with unsaved edits of your own, changes in different places are merged, and a clash in the same place keeps both versions
- **Home button** in the activity bar — back to the welcome page anytime (open tabs stay loaded)
- **Loading skeleton** for large documents, so opening a big file isn't a blank pause
- Unsaved-changes warning when closing the window or quitting (not just closing a tab)
- In-app updates — see what changed, then download and install; or set updates to automatic or manual
- **Mobile read-only mode** — a top-bar lock on iOS and Android prevents accidental edits while retaining scroll, selection, copy, and links

Command palette — fuzzy-jump to any file or command:

![Command palette](./guide/public/images/v0.15.0/command-palette.png)

## Themes

Six polished themes — warm light/dark plus four muted **Morandi** palettes —
switchable with the status-bar picker or *Cycle Theme* in the command palette
(you can bind it to a shortcut in Settings).

| Warm Light | Warm Dark | Morandi Dusk |
| :---: | :---: | :---: |
| ![Warm Light](./docs/screenshots/hero_light.png) | ![Warm Dark](./docs/screenshots/theme_dark.png) | ![Morandi Dusk](./docs/screenshots/theme_morandi_dusk.png) |
| **Morandi Sage** | **Morandi Rose** | **Morandi Mist** |
| ![Morandi Sage](./docs/screenshots/theme_morandi_sage.png) | ![Morandi Rose](./docs/screenshots/theme_morandi_rose.png) | ![Morandi Mist](./docs/screenshots/theme_morandi_mist.png) |

## Keyboard shortcuts

Most application shortcuts can be customized in **Settings → Keyboard**. Text-formatting commands such as bold, italic, and highlight remain editor-native shortcuts.

| Action             | Shortcut                      |
| ------------------ | ----------------------------- |
| New file           | `Ctrl/Cmd+N`                  |
| Open file          | `Ctrl/Cmd+O`                  |
| Open folder        | `Ctrl/Cmd+Shift+O`            |
| Save / Save As     | `Ctrl/Cmd+S` / `…+Shift+S`    |
| Export as PDF      | `Ctrl/Cmd+Shift+E`            |
| Close tab          | `Ctrl/Cmd+W`                  |
| Reopen closed tab  | `Ctrl/Cmd+Shift+T`            |
| Command palette    | `Ctrl/Cmd+P`                  |
| Find in file       | `Ctrl/Cmd+F`                  |
| Search workspace   | `Ctrl/Cmd+Shift+F`            |
| AI chat            | `Ctrl/Cmd+Alt+J`              |
| AI rewrite         | `Ctrl/Cmd+J`                  |
| Terminal           | `` Ctrl+` ``                  |
| Bold               | `Ctrl/Cmd+B`                  |
| Toggle sidebar     | `Ctrl/Cmd+Shift+B`            |
| Toggle outline     | `Ctrl+Shift+L`                |
| Toggle source mode | `Ctrl/Cmd+/`                  |
| Toggle theme       | Status bar / palette (customizable) |
| Cycle tabs         | `Ctrl+Tab` / `Ctrl+Shift+Tab` |

## Install

Grab the latest installer from the [**Releases page**](https://github.com/BND-1/horseMD/releases/latest).

📱 **iPhone / iPad**: free on the [**App Store**](https://apps.apple.com/app/id6834731820) (not yet available in mainland China).

🤖 **Android**: `HorseMD-x.x.x-android.apk` on the same page, or join the [Google Play test](https://horsemd.yangsir.net/#android-beta).

> ℹ️ Since v0.14.8 the macOS builds are signed with an Apple Developer ID and notarized by Apple, so they open with a double-click. Windows builds aren't code-signed yet, so SmartScreen warns on first launch — it's **not malware**. Follow the steps below to allow it. The source is fully open; build it yourself if you prefer.

### 🍎 macOS (step by step)

Needs macOS 13 or later.

1. Check your chip: **Apple menu → "About This Mac"**:
   - **"Apple M1 / M2 / M3…"** (Apple Silicon) → download **`HorseMD-x.x.x-arm64.dmg`**.
   - **"Intel"** → download **`HorseMD-x.x.x.dmg`** (the one without the `-arm64` suffix).
2. Double-click the `.dmg` and **drag the HorseMD icon into the Applications folder**.
3. Open **Applications** and double-click HorseMD. On first launch macOS asks "HorseMD is an app downloaded from the Internet. Are you sure you want to open it?" — click **Open**.

> If it says **"damaged"** or **"can't verify the developer"**, you have v0.14.7 or older (unsigned). Download the latest release and replace it.

### 🪟 Windows

1. Download **`HorseMD-Setup-x.x.x.exe`** and run it.
2. If a blue **SmartScreen** "Windows protected your PC" prompt appears, click **More info → Run anyway**.
3. Follow the installer (you can choose the install folder), then launch from Start menu / desktop.

### 🐧 Linux

1. Download **`horse_x.x.x_amd64.deb`** for Ubuntu/Debian-based 64-bit distributions.
2. Install it from the software center, or run:

   ```bash
   sudo dpkg -i horse_x.x.x_amd64.deb
   sudo apt-get install -f
   ```

3. Start HorseMD from the applications menu. On Arch / Manjaro, download `horse-x.x.x-x86_64.pkg.tar.xz` and run `sudo pacman -U` on it.

## Community & support

If HorseMD works well for you, come say hi 🐎 — talk Markdown, request features, report bugs.

| Add me on WeChat | WeChat group | Buy me a coffee ☕ |
| :---: | :---: | :---: |
| <img src="./docs/community/wechat-personal.jpg" width="220" alt="Author's WeChat"> | <img src="./docs/community/wechat-group.jpg" width="220" alt="HorseMD WeChat group"> | <img src="./docs/community/coffee.jpg" width="220" alt="Buy the author a coffee"> |
| Add me (note "HorseMD") and I'll pull you into the group | Scan to join (group QR refreshes periodically — **if expired, add me on the left**) | If it's useful, treat the author to a coffee — the best fuel for updates |

## Develop

```bash
npm install        # if Electron's binary download is blocked, set a mirror first:
                   #   ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
npm run dev        # hot-reload dev mode
npm run build      # bundle main + preload + renderer into out/
npm start          # run the built app
npm run dist       # package for the host OS (Windows NSIS / macOS dmg+zip / Linux deb + Arch pacman)
```

Working in this repo with an AI agent? Start from [docs/ai-handoff.md](./docs/ai-handoff.md), then read [AGENTS.md](./AGENTS.md) and [CLAUDE.md](./CLAUDE.md).

## Tech

Electron + Vite + React shell, with **Milkdown Crepe** (ProseMirror) as the
editor engine. The shell — tabs, file tree, command palette, outline, theming,
i18n — is custom. See [`docs/`](./docs/README.md) for architecture, feature
implementation, and the bugs/decisions log.

## Docs

- [ROADMAP.md](./ROADMAP.md) — shipped, next, and not planned for now (Chinese)
- [docs/architecture.md](./docs/architecture.md) — tech stack, process model, structure, data flow
- [docs/features.md](./docs/features.md) — how each feature works (mapped to files)
- [docs/implementation-notes.md](./docs/implementation-notes.md) — root causes of key bugs, design decisions
- [docs/development.md](./docs/development.md) — develop, build, Windows/macOS packaging, CDP e2e tests
- [docs/user-guide-feature-coverage.md](./docs/user-guide-feature-coverage.md) — user-visible features, code owners, guide pages, and release checks
- [CHANGELOG.md](./CHANGELOG.md) — what changed in every version (Chinese)

## Contributing

Issues and PRs are welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md). Found a
security problem? Please report it privately via [SECURITY.md](./SECURITY.md).

## License

[MIT](./LICENSE) © 杨庭毅 ([yangsir.net](https://yangsir.net))
