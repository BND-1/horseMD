# CLAUDE.md

Guidance for Claude / AI agents (and new devs) working in this repo. Keep it
short; deep detail lives in [`docs/`](./docs/).

> New AI handoff: read [`docs/ai-handoff.md`](./docs/ai-handoff.md) first. It
> captures the current project state, user working style, risk map, website/guide
> ownership, verification matrix, and recent stable baseline. This file remains
> the detailed historical convention book.

## What this is

**HorseMD** — a warm, Typora-style Markdown editor. Electron shell + Vite +
React, with **Milkdown Crepe** (ProseMirror-based WYSIWYG) as the editor engine.
Core idea: every file opens as a **tab in one window**, not a new process. The
shell (tabs, file tree, command palette, outline, themes, i18n, welcome screen)
is all hand-written.

## Commands

```bash
npm install            # if Electron download is slow: ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
npm run dev            # electron-vite dev (HMR)
npm run build          # build main + preload + renderer → out/
npm start              # run the built app
npm run dist           # build + electron-builder package for the HOST platform
npm run dist:dir       # unpacked build (no installer)
npm run guide:dev      # user tutorial site
npm run guide:check    # tutorial content checks + static build
```

`npm run dist` packages for whatever OS you run it on — **Windows NSIS** on
Windows, **macOS dmg + zip** on macOS, and **Linux amd64 deb + Arch pacman
(`.pkg.tar.xz`)** on Linux. Installers
must be built and validated on their target OS; a dmg must be built on macOS and
a deb must pass `dpkg-deb --info` on Linux. If the
electron-builder binaries download slowly:
`ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`.

Windows builds are **unsigned**: Windows shows SmartScreen ("更多信息 →
仍要运行"). macOS release builds are signed with the Developer ID
certificate and notarized (2026-11-28; user decision: the website / GitHub
dmg, not the Mac App Store — its sandbox would cost the updater, Pandoc,
image-host commands and session reopening; Typora and Obsidian ship the
same way). They are built on the Mac mini, where the key lives
(`~/.horsemd-signing/developer-id.p12`, its password in the keychain item
`horsemd-developer-id-p12`, notarization with the App Store Connect team
key): `scripts/release-mac-signed.sh vX.Y.Z [--upload]` builds the tag in a
clean worktree, signs (hardened runtime), notarizes and staples both
architectures, checks every app as a quarantined download (`spctl`,
`stapler`), then with `--upload` replaces the mac assets and their
SHA256SUMS lines. `release.yml` no longer builds mac. Local `npm run dist`
stays unsigned (`CSC_IDENTITY_AUTO_DISCOVERY=false`). Linux users should
install only the `.deb` (or, on Arch, the `.pkg.tar.xz`) from the official
GitHub Release. Its postinst is our
`build/linux/after-install.tpl` (`deb.afterInstall`), which always installs
`chrome-sandbox` as `root:root 4755` — electron-builder's default probes
`unshare` as root and leaves it 0755, which crashes on launch under Ubuntu
24.04+'s AppArmor userns restriction (#143). `release.yml` asserts this. Packaging runs with `USE_HARD_LINKS=false`
(#157): on CI electron-builder hard-links copies of one source file, so
`resources/icons/32x32.png` became a hard link to the hicolor icon and dpkg
failed with "Invalid cross-device link" where `/opt` is its own mount
(deepin 25); `release.yml` rejects any hard link in the .deb / pacman
package. The Arch package (#153) reuses the same template
(`pacman.afterInstall`) and overrides `pacman.depends`: electron-builder's
default list names packages Arch no longer ships (`http-parser`,
`libappindicator-gtk3`), so `pacman -U` would fail. Keep the list to the
libraries the binary actually links. `release.yml` installs and launches it in
an `archlinux` container (`scripts/ci/verify-arch-package.sh`).

## Layout

```
src/main/index.js      main entry: window, menu, single-instance, launch args (extractArgs);
                       registers the IPC modules below + shell/themes/image/window/update/permissions IPC
src/main/documents.js  document/dialog IPC + PDF preview/save/dispose IPC registration
src/main/filesystem.js fs IPC (read/write/rename/delete/create/readDir/listFiles/duplicate) + showHidden
src/main/watchers.js   chokidar watchers (watch:start/stop/file/unfile) — crash-proof guards (isRestrictedRoot)
src/main/workspace-watch-host.js + workspace-watcher-host.js  folder watches in their own process (utilityProcess), restarted when it dies
src/main/security.js   external-URL protocol allowlist (https/http/mailto) + local-fonts permission gating
src/main/pdf-export.js  cancellable preview sessions, resource wait, printToPDF, save
src/main/pdf-document.js pure PDF document/TOC/header/footer construction
src/main/pdf-print-styles.js isolated print stylesheet and pagination rules
src/main/pdf-images.js  stages local/remote images for isolated PDF printing
src/main/html-export.js   HTML Studio: preview token, image embed, precise save (latest-request-only)
src/main/html-document.js pure HTML template (themes/widths/CSP/TOC) — no Electron
src/main/image-export.js  导出图片 (#134): offscreen capture of the HTML preview → PNG files
src/main/png-encoder.js   streaming PNG encoder (rows in, file out; no image in memory)
src/main/pandoc-export.js Pandoc detect/select/export + save dialog + error mapping
src/main/pandoc-core.js   Pandoc format whitelist, version parse, args (pure)
src/main/subprocess.js    no-shell subprocess: timeout→kill→SIGKILL, 64 KiB stderr cap
src/main/export-prefs.js  per-file export save-dir remembering (userData/export-prefs.json)
src/main/globalsearch.js workspace search IPC (search:workspace): scans roots via listMarkdownFiles,
                       mtime-validated content cache, latest-request-only caps
src/main/globalsearch-core.js pure search logic (multi-term AND, occIdx aligned with find.js
                       matchIndices, snippet ranges, caps) — locked by scripts/test-global-search.mjs
src/main/ai/              ai-service.js (chat / rewrite requests, encrypted keys) + Phase 0 pure logic
src/main/terminal/        terminal panel: terminal-host.js (node-pty, own process), -service.js (IPC), -commands.js (pure)
src/preload/index.js   contextBridge → window.api (whitelisted IPC)
src/renderer/src/
  App.jsx              shell: tabs, state, session, split, theme, lang, editor routing
  components/Editor.jsx        lifecycle orchestrator (~600 lines): Crepe create/destroy,
                          onReady API, huge-doc loading, new-doc H1 init, lightbox + block-menu JSX.
                          (The heavy logic was split into the editor-* modules below — see
                          docs/editor-feature-inventory.md for the full map.)
  components/{Sidebar,Tabs,Outline,CommandPalette,StatusBar,icons}.jsx
  components/LayoutControl.jsx  the "排版" popover (font size · line height · paragraph spacing · page width); uses the shared ui/AdjustGroup
  components/SaveFab.jsx       floating Save button (shown only while the active tab is dirty)
  components/SettingsView.jsx  full-tab Settings page (typography + live preview · spell-check · theme · language · image host · about)
  components/ui/{Toggle,AdjustGroup}.jsx  shared switch + segmented/slider adjuster (reused by SettingsView + LayoutControl)
  components/{Welcome,WindowControls,UpdateToast,RenameModal}.jsx  leaf views split out of App
  components/editor-crepe-setup.js     Crepe featureConfigs + Milkdown ctx + remark/prose plugins + HTML/frontmatter node views + Mermaid/LaTeX/code-block/review/highlight/table-break wiring; neutralizes Crepe's built-in slash + wires the self-built one
  components/editor-slash-menu.js      Feishu-style slash menu: raw ProseMirror plugin (prosePluginsCtx) + SlashProvider; keyword filtering + keyboard nav (see "Slash menu" convention)
  components/editor-dom-bindings.js    ProseMirror DOM behavior: shortcuts, context menu, selection sync, rich-copy, image paste/drop + relative-path resolve, lightbox trigger, caption focus, code-block copy feedback, selection-toolbar scan, slash-menu bounds
  components/editor-api.js             onReady API surface: export markdown/html, review apply, replaceMarkdown, restoreMarkdownOffset, markdownOffsetFromSelection
  components/editor-pdf-content.js     structured PDF snapshot, Mermaid/LaTeX materialization, table measurement, editor-DOM cleanup
  components/editor-source-map.js      markdown raw-offset ↔ ProseMirror block-level mapping (the mode-switch caret anchor)
  components/editor-image-persistence.js  image paste/drop → local save / image-host / data-URL fallback
  components/editor-lightbox.js        image/Mermaid lightbox (Esc / Ctrl-wheel zoom / drag-pan)
  components/editor-criticmarkup-plugins.js  CriticMarkup substitution rebuild + IME compositionend + strike guard
  components/editor-review.js          review plugin state machine + command entry points
  components/editor-review-decorations.js  CriticMarkup scan + Decoration construction
  components/editor-review-card.js     review card DOM + edit/navigation actions
  components/editor-{html,images,copy,highlight,mermaid,tablebreak,math,math-preview,autolink,frontmatter,md-paste,toolbar,toolbar-autohide,block-controls,chunked-parse,codeblock-eager,codeblock-tab,source-caret}.js  other Editor helpers
  components/GlobalSearchPanel.jsx  workspace search sidebar pane (third sidebarMode 'search', issue #120)
  components/ReviewPanel.jsx  批注 sidebar pane (fourth sidebarMode 'review', #65) + hooks/useReviewItems.js, lib/review-items.js
  hooks/useGlobalSearch.js   search state (debounce + stale-drop) + result-jump: source tabs land the
                          FindBar on the exact occurrence (occIdx), rich tabs restoreMarkdownOffset
                          then pick the nearest highlighted range
  hooks/useWorkspace.js multi-root workspace state + directory watchers
  hooks/useSidebarTree.js file-tree loading, expansion + active-file following
  hooks/useSourceModeSwitch.js per-tab source mode + rich/source sync + anchor restore
  hooks/usePopover.js   shared button→popover hook (closes on outside click / Esc)
  {paths,find,ui,settings,customThemes}.js  pure helpers: session · find · toast · prefs (page width / font / line height / paragraph spacing / image host) · custom-theme injection
  {blocks,themes,i18n,onboarding}.{js,jsx}
  styles/app.css       all styles + theme variables
build/                 icon.ico (Windows) + icon.icns (macOS) + icons/ PNG set (Linux) + installer.nsh
scripts/icon/          the app icon's source (mark.pbm) + renderer: build-icons.sh writes every icon,
                       logo, favicon and mobile splash; never edit those images by hand
scripts/               CDP-based e2e helpers (etv.mjs, inspect.mjs)
docs/                  architecture / features / implementation-notes / development
guide/                 VitePress user tutorial + versioned current-app screenshots
```

## Conventions & rules

- **Cross-platform — do not break the other OS.** This app ships on Windows,
  macOS, and Linux from one codebase. Platform-specific code is gated:
  - main process: `process.platform === 'darwin' | 'win32' | 'linux'`
  - renderer: `window.api.platform` → an `.app.is-win` / `.app.is-mac` /
    `.app.is-linux` class on
    the root; write platform CSS under those selectors only.
  - title bar: `hiddenInset` + `trafficLightPosition` on macOS (top bar spans
    full width, activity bar drops below the traffic lights). On Windows the
    native `titleBarOverlay` is **disabled** — the renderer draws Windows or GTK
    minimize/maximize/close buttons (`WindowControls` in `Topbar.jsx`, gated to
    `platform === 'win32' || platform === 'linux'`), driven by `window:*` IPC; main pushes
    `window:maximized` on `maximize`/`unmaximize` so the restore icon stays in
    sync. Keep all three desktop paths working when touching the top bar, and always leave a
    draggable area even when tabs fill the strip.
  - shortcuts accept both `Ctrl` and `Cmd` (`metaKey`).
  - resize cursors are `var(--hm-col-resize)` / `var(--hm-row-resize)`
    (app.css): the system's `ew-resize` / `ns-resize` on Windows and Linux,
    `col-resize` / `row-resize` on macOS (VS Code's sash). Chromium draws
    `col-resize` on Windows as its own ◀‖▶ bitmap (user report 2026-12-23).
    The platform is `data-hm-platform` on `<html>` (`main.jsx`): the
    body-level drag classes are outside `.app`. Locked by `test:table-add-ui`.
  - launch args: `extractArgs()` in `main/index.js` splits argv into markdown
    **files** (→ `open-paths`, tabs) and **folders** (→ `open-folder`, workspace
    — from the Explorer "Open with HorseMD" folder entry). Keep both handled.
- **Workspace** (`useWorkspace.js` + `useSidebarTree.js` + `Sidebar.jsx`): a SINGLE, UNNAMED
  workspace — just a bag of folder roots (`folderRoots: [abs,…]`, persisted in
  session). No name, no multi-workspace, no switching (one workspace is enough for
  a writing app; users add/remove folders within it). The sidebar head shows a
  FIXED「工作区」label (never the folder name); the file tree is **multi-root**
  (each `folderRoot` a synthetic top-level folder node reusing `renderNode`).
  "Open Folder…" (dialog, `Cmd/Ctrl+Shift+O`, or the Explorer folder launch)
  **adds** a folder — it does NOT replace; right-click a root node → "remove from
  workspace". `loadFolderRootsFromSession` migrates the prior multi-workspace
  shape (`workspaces:[{folderRoots}]`, merged) and the legacy single-`{workspace:
  {rootPath}}` shape losslessly. The watcher starts one `watch:start` per root
  (main's `watchers` Map is per-dir → reuses the crash-proof guards);
  `folderRoots.join('\n')` is the stable effect dep so the watcher/files effects
  don't re-run every render. Zero roots → sidebar shows an "add folder" empty
  state. Adding or removing a root leaves the tree as the user left it
  (`useSidebarTree`; user report 2026-12-15: every folded root opened again
  and open subfolders closed): only the new root opens and is read, what was
  under a removed root is forgotten, and the active file is revealed once per
  file and root (VS Code). Locked by `test:workspace-add-folder-tree-ui`.
- **Markdown vs plain text.** Supported extensions are centralized:
  `MD_EXTS`/`MD_RE` in `main/index.js` (open dialog + folder scan), and
  `MD_DOC_RE` in `App.jsx`. `.md/.markdown/.mdx` open in the Crepe rich editor;
  `.txt` (and any other file with a path) opens in the **plain textarea** —
  feeding plain text through Milkdown collapses line breaks and hangs on large
  files. New untitled tabs (no path) use the rich editor. **Heavy docs**
  (> 50 K lines, > 400 K chars, or > 150 consecutive non-blank lines — see
  `isHeavyDoc` in `paths.js`) also default to the textarea; the user can opt
  into rich per-tab via the banner button. See
  [`docs/performance-large-doc.md`](./docs/performance-large-doc.md) for the
  full analysis and remaining P1/P2 optimization options.
- **ProseMirror view**: get it via `crepe.editor.ctx.get(editorViewCtx)` —
  `crepe.editor.view` is `undefined` in this Milkdown version.
- **Crepe content callback**: register `crepe.on(markdownUpdated)` **before**
  `crepe.create()`, or changes never fire (saves would write stale content).
- **Lazy-mounted editors**: a rich tab's `<Editor>` is created only on its first
  activation, then kept mounted (`mountedIds` in `App.jsx`). This keeps startup /
  session-restore fast (restoring N tabs spins up one editor, not N). Code that
  needs a tab's editor API (`editorApis[id]`) must activate the tab first — see
  `exportPathToPdf`, which opens/activates then waits for the per-tab editor API
  readiness signal before reading `getPdfSource()`.
- **Opening a document** (2026-12-14; docs/performance-large-doc.md, first
  entry): the time goes to Chromium styling / laying out the WHOLE page, each
  time some code asks it something (`getSelection().anchorNode`,
  `scrollWidth`, a rect) after a change. 80 000 characters = 21 000 elements:
  157 layouts, 580 of 780 ms. So: the editor host is `display: none` while
  the document is built (`runCreate` → `showHost`); a code block that gets its
  language does not read the selection when unfocused, icons are sanitized
  once per icon, Milkdown's listener does not serialize the new document for
  nobody (all three in `vite.milkdown-fixes.mjs`); the code languages of the
  document are loaded before its editor is built (`lib/code-languages.js`, at
  most 150 ms) and a code block is created with its highlighting — it was
  grey first, coloured up to 0.5 s later; formula widths are read all
  at once, before the frame is drawn; a huge document paints its first part
  before the rest goes in (`lib/after-paint.js`); a session's files are read
  16 ahead, added in order. App state that comes from localStorage is
  `useState(load)`, never `useRef(load()).current` (the 1 MB session was
  parsed on every render). The outline measures its heading offsets again
  when the content's height changed (a document scrolled within 2 s of opening
  kept a wrong heading marked). Nothing on the way from `create()` to the first
  paint may read layout. Locked by `test:open-work-ui` (counts layouts);
  measure with `scripts/perf/bench-open.mjs` (old and new build in turns,
  `VITE_HM_OPEN_MARKS=1` builds).
- **Huge documents: one parse, drawn in parts** (`editor-chunked-parse.js`,
  2026-12-20). Above 120 000 characters the editor is created with the first
  part (cut at a blank line after 40 000 characters) for the first paint;
  then the WHOLE text is parsed once (390 000 characters ≈ 0.3 s on the mini;
  drawing is what is slow) and its blocks go in part by part: blocks of the
  first part that the whole parse reads the same stay, the rest is replaced.
  Each part used to be parsed alone: a reference link / footnote defined in
  another part showed as text and an edit in its paragraph SAVED it escaped
  (`\[a]\[ref]`, link gone, no warning); a loose list, `$$` with blank
  lines, an HTML block … across a cut split in two. While it loads no
  plugin's appendTransaction runs (`skipWhileLoading`: they tidy edits and
  saw half a document — every footnote reference became text) and the steps
  are not in the undo history (undo right after opening took the rest of the
  document out). Things read from the text before create() read the WHOLE
  text (list style, code-block mount mode). Locked by
  `test:large-doc-whole-parse-ui` (every construct that can hold a blank line
  across the cut, references both ways, undo, edits saved byte for byte,
  LF + CRLF). Found with it: `![alt][ref]` loses its position in
  remark-inline-links, and the reprint's inline map then printed the whole
  paragraph (every reference link in it written inline); it skips the
  reference spelling now (`IMAGE_REFERENCE_RE`, inline-map.js).
- **Raw HTML rendering**: Milkdown's `html` node shows markup as escaped text;
  we add a ProseMirror node view (`renderHtmlNodeView` in `Editor.jsx`) that
  renders recognized block HTML (e.g. `<table>`) as real, sanitized DOM.
  Display-only — the node round-trips through `attrs.value`, so the saved Markdown
  keeps the original HTML. **Register it by appending to `nodeViewCtx`**
  (`ctx.update(nodeViewCtx, v => [...v, ['html', …]])`), NOT by setting
  `editorViewOptionsCtx.nodeViews` — the core spreads `editorViewOptionsCtx` last
  into the EditorView, so the latter would overwrite every component node view
  (image-block captions, CodeMirror, tables, list items). Same channel Milkdown's
  `$view` uses; see [implementation-notes.md](./docs/implementation-notes.md).
- **Closing the window** warns about unsaved changes: main defers `close`
  (`allowClose` guard) and sends `app-close-request`; the renderer checks dirty
  tabs and calls `confirmAppClose()` to let it close. Covers the macOS traffic
  light, the Windows close button, and Cmd/Ctrl+Q (closing a tab is separate, in
  `closeTab`). With --horsemd-input-trace every step is traced (`kind: 'quit'`;
  main: before-quit, window-close, renderer-confirmed / -cancelled, will-quit;
  renderer: close-request-received, confirm-shown with the dirty tab count,
  confirmed / cancelled): a quit that never finished (mini 2026-11-10) had left
  nothing to read. The trace then showed why: one unsaved tab, so the quit
  waited on the unsaved-changes confirm — a `window.confirm`, a modal of the
  window, asked in a background window nobody looked at. Before the confirm
  the renderer asks main to bring the window forward (`app:show-for-confirm`:
  restore, show, focus; on macOS `app.focus({ steal: true })`; traced
  `window-shown-for-confirm`). Locked by `test:quit-trace-ui` (Windows closes
  the window: its SIGTERM is TerminateProcess).
  A dead renderer (crash, OOM; mini 2026-11-12: a blank 0.14.0 window
  ignored Cmd+Q and SIGTERM until SIGKILL) can never answer
  app-close-request: main listens to `render-process-gone` (traced
  `renderer-gone`), a close then goes through at once
  (`window-close-renderer-gone`), and while running a dialog offers
  重新打开窗口 (reload; the session restores the tabs) / 退出 (VS Code).
  A secondary whose renderer died closes without asking and is not waited
  for by app-quit-prepare. The quit test crashes the renderer through the
  main process inspector (`forcefullyCrashRenderer`).
- **Content-visibility keeps the caret's block** (`editor-cv-keep.js`): large
  documents skip layout for off-screen blocks (`.editor-scroll.hm-cv`), and
  Chromium put keys typed at a caret set without scrolling (mode switch,
  command) in a skipped block at the START of the paragraph (a paragraph
  ending with an `<img>` atom; Windows real-file test). A node decoration
  `hm-cv-keep` on the caret's top-level block exempts it. Only a COLLAPSED
  caret moves it: a decoration change between two range selections in
  different blocks makes ProseMirror re-set the DOM selection on Chromium
  (`forceSelUpdate`) — a copy of a selected `<strong>` lost its markup
  (`test:issue-98-ui`). Locked by `test:cv-caret-ui`.
- **An IME composition can end inside a code block** (`editor-composition-end.js`):
  ProseMirror ends a composition only on a compositionend that belongs to
  it, and one inside a CodeMirror code block does not. With a block selected
  (block drag + undo), the first candidate moves the selection into a code
  block and CodeMirror takes focus, so the end went to CodeMirror and
  ProseMirror stayed "composing" (no timeout on desktop): every later edit
  was held as candidate text, the tab never turned dirty and a save wrote the
  old file (fuzz seed 5964). After any compositionend that leaves
  ProseMirror composing, the plugin dispatches a non-bubbling compositionend
  on view.dom (ProseMirror's own handler ends it; CodeMirror's end is not
  always `isTrusted`). Locked by `test:composition-into-code-block-ui`.
- **Electron 45** (PR #214, 2026-12-24; macOS 13+ — 0.14.22's updater
  refuses the bundle on older systems). What changed under us: the clipboard
  module is the W3C async API (44): `await clipboard.readText()` / `write…`,
  an image is `clipboard.read()` → Blob (tests too); open / save dialogs
  without `defaultPath` open in Downloads every time (43): file / folder /
  attachment / Save As start in the last folder used
  (`main/dialog-dir.js`, `userData/dialog-dir.json`), exports keep their
  per-file folder; synchronous `safeStorage` is deprecated and
  `isEncryptionAvailable()` answers false on macOS: `sync/credential-store.js`
  uses the async methods (they read what the sync ones wrote). Test runs use
  Chromium's mock keychain on macOS (`use-mock-keychain`): the login
  keychain asked the new binary for access, which no test can answer.
- **App version** is injected at build time via Vite `define` (`__APP_VERSION__`
  in `electron.vite.config.mjs`, from `package.json`); shown on the welcome page.
  Main has the same define: in an unpackaged run (dev, tests)
  `app.getVersion()` is Electron's own version.
- **In-app update** (#164, `main/updater.js` + pure `main/update-core.js`,
  `UpdateToast.jsx`, `hooks/useUpdateDownload.js`): the prompt offers「直接下载」
  and「去 GitHub 查看」(Settings › About too). Main downloads only assets of the
  release it fetched itself (HTTPS; never a renderer URL) through net.request,
  with progress / background / cancel, and verifies SHA-256 — taken from
  GitHub only: the API's asset `digest`, else `SHA256SUMS.txt` from
  github.com (mismatch → deleted). Sources (`update-core.js`
  `downloadSources` / `rankSources`): GitHub + public mirrors (ghfast.top,
  gh-proxy.com) probed at once (Range, ≤ 512 KB / 5 s), fastest first,
  GitHub kept when ≥ 70 % of the best; a source that errors, sends nothing
  for 30 s or fails the checksum hands over to the next. Mirrors carry
  bytes only. Measured 2026-10-26: Windows PC in China — GitHub no answer
  in 5 s, gh-proxy chosen, 129 MB in 35 s; mini in the UK — GitHub chosen.
  The prompt says「经 <host> 加速」when a mirror is used.
  `HORSEMD_TEST_UPDATE_MIRRORS` replaces the mirror list in tests. Modes: Windows `install`
  (NSIS `--updated /S --force-run`, what electron-updater runs); macOS
  `install` (zip unpacked + Info.plist version checked; a detached script
  swaps `/Applications/HorseMD.app` after exit and opens it — Squirrel.Mac
  needs a signed app; a bundle whose `LSMinimumSystemVersion` is above this
  Mac's system is refused with both versions named and deleted — Electron 44
  dropped macOS 12, and a swapped-in app that cannot start would leave the
  user with none; `HORSEMD_TEST_SYSTEM_VERSION` in tests) or `open` (the dmg, when the bundle is not replaceable:
  read-only, /Volumes, AppTranslocation); Linux `reveal` (deb / pacman to
  Downloads — installing needs root). 「重启并安装」 quits through `quitApp`
  (the unsaved-changes confirm can cancel; `app:cancel-close` drops the
  pending install); the installer / script starts in `will-quit`. Refused when
  `!app.isPackaged`. `HORSEMD_TEST_UPDATE_FEED` points the feed at a local
  server (http://127.0.0.1 assets allowed then). Locked by `test:update-core`,
  `test:update-ui`; end-to-end checked on a packaged app (mini 2026-10-26:
  0.13.256 → 0.13.999 swapped and reopened). While a newer release exists
  the status bar's GitHub icon is an update icon (`.hm-update-available`,
  `circle-arrow-up`, accent, a red `--danger` badge dot; user request
  2026-12-24, VS Code's gear badge),
  also after its prompt was dismissed (`availableUpdate` in
  useAppLifecycle); a click shows the prompt and starts the download unless
  one for that version runs / is done (`updateNow` in App.jsx). Not in
  secondary windows, not while the 'auto' item shows. Locked by
  `test:update-icon-ui` (any OS).
- **Update mode + default app** (#170). `settings.updateMode`
  (Settings › 关于 › 更新方式; `useAppLifecycle` reads it once at start):
  - `notify` (default): the prompt.
  - `auto`: an installable release (`download.mode === 'install'`) downloads
    without a prompt and the status bar shows `.hm-update-ready`. Main
    (`update:setMode`) installs it in `will-quit` WITHOUT reopening (NSIS
    without `--force-run`; the macOS swap script gets `quiet`). It skips
    that on shutdown or log-off (powerMonitor `shutdown`, the window's
    `session-end`). Other modes and a failed download fall back to the
    prompt.
  - `manual`: no start-up check.

  A verified earlier download is reused (`reuse` trace). A newer version
  than last run toasts「已更新到」(`horsemd.lastVersion`). Packaged e2e
  (2026-11-03): mini — auto → quiet download → SIGTERM → bundle swapped to
  99.0.2, not reopened; Windows — the 0.14.0 installer served as 99.0.3,
  window closed → NSIS ran silently (14 s), not reopened.

  Windows, HorseMD in a folder with a blank (user reports 2026-12-30, ≤
  0.15.1): each update went to `C:\Program`. The app passes `/D=` as NSIS
  wants it, unquoted and last; electron-builder's multiUser.nsh reads it a
  second time with `StdUtils.GetParameter`, which stops at the first blank.
  `build/installer.nsh` replaces that macro (in the installer, since the
  versions out there start it) and takes a copy in `C:\Program` / `C:\Program1`
  back to the ordinary folder. `release.yml` installs, updates and removes the
  built installer (`scripts/ci/verify-windows-installer.ps1`).

  Default app (`main/default-app.js`, pure `default-app-core.js`, Settings ›
  通用 › 默认打开方式):
  - macOS: JXA via osascript. NSWorkspace
    `setDefaultApplicationAtURL:toOpenContentType:` shows the SYSTEM's
    confirm dialog. `LSSetDefaultRoleHandlerForContentType` returns 0 but
    does nothing on macOS 26.
  - Windows: reads the user's choice (UserChoice / 24H2 UserChoiceLatest),
    else the class default. The open command must run our exe — the
    electron-builder ProgId "Markdown Document" is generic. Setting it opens
    `rundll32 shell32.dll,OpenAs_RunDLL` for a probe file in temp\HorseMD;
    when the user picks HorseMD, that open is swallowed (`isProbeFile`) and
    sends `default-app:changed`. Windows 11 shows its picker with HorseMD
    under 默认应用; the picker ignores injected clicks / keys (UIA cannot
    see it either), so choosing in it is checked by hand.
  - Linux: `xdg-mime default` with our .desktop file, found by its Exec.

  Unpackaged runs hide it. `HORSEMD_TEST_DEFAULT_APP` (a JSON state file)
  stands in for the OS. Locked by `test:update-mode-ui`, `test:update-ui`
  (its fixture version is 99.0.0: the old 0.13.999 fell below 0.14.0 and
  the test had silently stopped finding a prompt), `test:default-app`,
  `test:default-app-ui`.
- **Releases** (GitHub): tag = `vX.X.X`, title = **`HorseMD vX.X.X`** (all 14
  historical releases unified to this format 2026-07-04 — keep it consistent).
  Release notes: Chinese, start directly with content (no HorseMD intro),
  structured as ✨ 新功能 / 🐛 修复 / 📦 下载 + unsigned-warning + full-changelog link.
  Release versions must be monotonically greater than every build that may have
  been distributed for testing: do not publish a lower "clean" version after
  internal builds such as `0.5.29`, because auto-update compares semver and will
  treat `0.5.5` as older than `0.5.29`.
  Build full set: mac dmg+zip (arm64+x64, signed + notarized on the mini:
  `scripts/release-mac-signed.sh vX.Y.Z --upload` after CI made the draft) +
  win nsis x64 + Linux amd64 deb + Arch x86_64 pacman. Linux must be
  built on Ubuntu, pass `dpkg-deb --info`, and be uploaded with
  `gh release upload "$TAG" dist/*.deb --clobber` after validation.
  `gh release create` sometimes leaves a draft (proxy flakiness) — check + `gh release edit --draft=false` to publish.
- **Multi-window (tab tear-off, 2026-11-15; user decisions)**: one MAIN
  window + secondary windows (`src/main/windows.js` registry; the renderer
  reads `window.api.windowRole`, `?hmWindow=secondary&wid=n`). Only main has
  the activity bar, sidebar, settings, Welcome, update UI and sync; a
  secondary = tab bar + editor + status bar (`isSecondary` in App.jsx;
  settings / folder / search actions → `windowToMain`). Gestures: a tab
  drag carries ONLY `application/x-horsemd-tab` (never text/plain — an
  editor drop would type it); main decides on `tab:dragEnd` from the cursor
  (`screen.getCursorScreenPoint()`, tests set `__hmTestCursorPoint`):
  dropped on another window (its tab bar reports `tab:dropIndex`) → moved
  there; inside the source's tab-bar band → nothing (reorder); elsewhere →
  new window at the cursor (a secondary's only tab moves its window).
  Tab menu 移到新窗口 / 移回主窗口. The payload carries content, saved
  content, source mode, caret offset and scroll (unsaved edits move; nothing
  is written). Closing a secondary closes its tabs (one confirm for its
  unsaved ones; a secondary with no tab closes); closing main = quit: main
  sends `app-quit-prepare` to every secondary, sums their `dirty`, ONE confirm
  in main (`extraDirty`; trace steps quit-prepare-sent / quit-prepared /
  secondary-*). OS opens go to the window already holding the path, else
  main; every `openPaths` asks `window:claimPaths` first, so a file is never
  open in two windows. Secondaries persist in `userData/windows.json` (tabs,
  active tab, bounds) and come back next launch; only main writes
  `minimd.session.v1`; settings / keybindings / appearance follow the
  `storage` event. Trust = any registered app window's webContents; dialogs
  parent to the sender's window; file watchers are per sender. Mobile is
  untouched (main role only). Locked by `test:multi-window-ui`.
- **Settings window (2026-11-28; user feedback, Obsidian 1.13)**: on the
  desktop Settings open in their own window (`settings.settingsInNewWindow`,
  default on; 通用 › 窗口; off = the Settings tab; phones always the tab),
  so themes, fonts and CSS change with the documents in view. Entry points
  go through App.jsx `openSettingsAt(section)` (gear, ⌘/Ctrl+, = command
  `app.settings` in the app menu / File menu, 云同步 links with
  `'sync'`) → `settings-window:open`. Main (`windows.js`): role
  `'settings'`, one at most (opening again focuses it and sends
  `settings:section`), bounds in `userData/settings-window.json`
  (`createMainWindowState({ fileName })`), no close confirm, closes with the
  main window, hidden / shown with it (tray), never a tab-drop target; its
  menu commands are dropped except Close Tab (closes it) — a document
  shortcut pressed in Settings never reaches a document. The preload maps
  `?hmWindow=settings` to that role (anything unknown is still 'main');
  `main.jsx` renders `SettingsWindowApp.jsx` there: the Settings page only,
  none of App.jsx's session / watcher / update / auto-sync code. Shared
  state: `hooks/useSharedPrefs.js` (settings, theme, custom theme,
  language — moved out of App.jsx unchanged, used by both) and
  `lib/settings-window-channel.js` (localStorage `storage` events): live
  slider values and the hovered font reach the documents; the main window
  publishes its automatic sync results (SyncAttention, 上次同步) and records
  the window's runs; a window that changed sync registrations says so and
  the others list them again. Requests the main window carries out
  (`window:toMain` + `window:request`): a folder enabled for sync joins
  the workspace, 最近删除, the update download prompt. Sync safety: every
  `sync:run` (any window) adds the unsaved files of every document window
  (main asks them, `sync:dirty-request`, 800 ms; trace
  `dirty-paths-collected`) — before, a run from the settings window would
  have known none, and the main window's automatic sync never knew a
  secondary window's. Progress goes to every window (`started` marks the
  folder busy there; a second start is refused before anything is
  broadcast). Esc closes the window unless a text field, a font list, a
  shortcut recorder or a dialog takes it. The typography block's sample
  document is not shown there (the documents are the preview). UI tests
  written for the tab keep it (`HORSEMD_TEST_SETTINGS_TAB`, set by
  `launchBuiltElectron` unless `settingsWindow: true`). Locked by
  `test:settings-window-ui`.
- **Always on top (窗口置顶, 2026-11-30; user request: no new permanent
  top-bar button, but it should read as "pinned"; Typora View › Always on
  Top, Obsidian "Toggle window always on top")**: per document window
  (main / secondary), `main/always-on-top.js` (IPC `window:setAlwaysOnTop` /
  `window:isAlwaysOnTop`, push `window:alwaysOnTop`; macOS level
  'floating'). The window's `always-on-top-changed` event is the truth (set
  also reads back, deduplicated). Entry points: tab context menu 窗口置顶 /
  取消窗口置顶 (every window, also a single torn-off tab), command
  `window.alwaysOnTop` (palette; no default shortcut — a user binding is a
  renderer capture listener, `hooks/useAlwaysOnTop.js`, like
  `view.immersive`), View › Keep Window on Top (checkbox following the
  focused window; disabled for the settings window), and a pin button
  left-most in the top bar's right group (`data-always-on-top-button`
  on/off; user feedback 2026-12-01: the tab menu alone was too hidden, but
  it should stay barely there): off = a tilted outline pin at 0.4 opacity
  (0.7 while the pointer is over the top bar, 1 on its own hover), on =
  upright and filled at full strength, same colour as its neighbours (the
  first version showed only while pinned, in the accent colour, and did not
  match the other icons). Hidden windows run no CSS transitions: tests read
  the end state with `transition: none`. Not persisted (PowerToys / Obsidian), except a window torn /
  moved out of a pinned one opens pinned (it lands over its source). The
  settings window floats (macOS one level higher) while any document window
  is pinned, so it never opens behind one; it cannot pin itself. Traced
  (kind `window`, step `always-on-top`). Linux Wayland: Electron cannot.
  Locked by `test:always-on-top-ui`, `test:keybindings` (palette count).
- **Interface zoom (界面缩放, 2026-12-18; user on a 32-inch 4K screen:
  menus, sidebar and Settings too small; VS Code / Obsidian zoom level)**:
  `settings.uiZoom` (percent, 80–200, default 100; steps in
  `shared/ui-zoom.js`), Settings › 外观, desktop only (`capabilities.uiZoom`).
  The page zoom of every app window (`main/ui-zoom.js`, sync IPC
  `window:uiZoom`): the preload sets it before the first paint, each window's
  `useSharedPrefs` on every change. View › Zoom In / Out / Actual Size (were
  Electron roles: one window, unknown to Settings) step that setting
  (`window:uiZoomStep`). It enlarges the interface, NOT the document (user
  request 2026-12-24, a 4K screen at 150 %: the document set to 24 px drew
  at 36 px): app.css divides the document's font size, source offset, text
  column (`(--editor-max-width - 120px) / zoom + 120px`: the 60 px gutters
  hold the block handle and grow), Crepe's 4 px paragraph padding, the list
  label box and an image block's 100 px floor by `--hm-ui-zoom` (set in
  `main.jsx` before the first paint); spacing is em and follows. Pictures:
  an image block's natural width counts divided by the zoom (app.css, see
  Image size), other `<img>` in the text get `zoom: 1 / zoom` (a % max-width
  is not zoomed). Custom themes: px / rem in their `#write` rules are divided
  too (`customThemes.js` `documentLengths`; html / body / :root rules reach
  the interface and stay). Interface controls drawn on the page (handles,
  toggles, a textarea's scrollbar) stay interface. Locked by
  `test:ui-zoom-document-ui`. An install
  without the setting keeps the zoom its window had (Chromium stores one per
  page URL). `event.returnValue` is assigned ONCE: the assignment sends the
  reply. Not scaled by the zoom: macOS's traffic lights (moved to the bar's
  middle; their gap divides by `--hm-ui-zoom`) and points sent to main, which
  are CSS px (`image:copyAt` multiplies; `tabStripScreenRect` reads the zoom
  itself) — a new one must convert. Export windows have their own URL, so
  their own zoom. Settings narrower than 480 CSS px show the sections as
  icons. Locked by `test:ui-zoom-ui`, `test:ui-zoom-document-ui`.
- **Window position memory** (`main/window-state.js`, pure
  `window-state-core.js`; Windows 10 report 2026-11-22 — the main window was
  never remembered, on any OS: every start was 1280×820 centred): the main
  window's NORMAL bounds + maximized are kept in `userData/window-state.json`
  (saved debounced on move / resize / (un)maximize / restore and
  synchronously on `close`, which also runs for close-to-tray and quits);
  minimized / full-screen moments keep the last normal state, full screen is
  not restored (VS Code). On start the bounds are fitted to the displays
  there are now (`fitToWorkAreas`: title bar ≥ 100 px on a display → as
  saved, shrunk only if larger than that work area; a monitor that is gone →
  centred on the primary) and a maximized window is maximized before its
  first show (`attach` registers its ready-to-show first; a background test
  run only traces it). Windows mixed-DPI: the bounds are set again when the
  created window differs (`restoredBounds`). Windows at a fractional scale
  rounds bounds outwards on every conversion (measured at 125 %: asked
  1000×640, got 1002–1004 × 642–644; five round trips → 1008×652), so while
  a restored window still reports exactly what it got, the asked-for bounds
  are saved (`withRequestedBounds`) — no creep per launch. Secondary windows (windows.json) use the same
  fitting and minimized / full-screen rule. Trace kind `window`
  (`window-state-restored` / `-saved`). Locked by `test:window-state`,
  `test:window-state-ui` (main process via the Node inspector; macOS closes
  the window then quits).
- **Split view**: `splitId` in `App.jsx` is the tab shown in the right pane
  (`split` is the live derived flag: right tab exists, differs from `activeId`,
  not on Home). The two panes are **flex siblings inside `.editor-area`** (a flex
  row) — visibility is driven by per-tab `display`/`order`, NOT by re-parenting,
  so toggling split never re-creates an editor (no Crepe re-parse). `editorHostRef`
  stays on the left/active pane (find, outline, scroll-ratio target it);
  `focusedTabRef` tracks the last-focused pane so Save/Export hit the pane you're
  editing. The right pane never shows global source mode.
- **Custom themes (Typora-compatible)**: user `.css` lives in `userData/themes`
  (scanned **recursively** — Typora themes ship as a folder); `themes:read` rewrites
  relative `url(...)` to absolute `file://` so theme fonts/images load. The CSS is
  injected via `customThemes.js` into one `<style>`; the editor content carries
  Typora's `#write` + `markdown-body` hooks so its selectors match. While a custom
  theme is active (`body.hm-has-custom-theme`) app.css yields the writing area's
  background/width AND sets content text `color: inherit` so the theme's colors win;
  the app chrome keeps its own styling. `applyTheme` preserves `hm-*` body classes.
  Typora parity (#154): `theme-css.js` (main) inlines local `@import`s per file
  (themes-dir only, cycles once, remote imports hoisted) and keeps url()
  `?query`/`#hash`. `customThemes.js` re-serializes the theme via CSSOM with
  ONE uniform extra ID: bare selectors become `#write …` (also keeps theme
  `p, li, button` rules off the chrome), `#write`/`.markdown-body`/`body …`
  ones get a `:not(#hm-theme)` ancestor, bare html/body/:root stay. Typora's
  base is weak, so bare `h2 {}` must beat `.milkdown .ProseMirror h2`. User
  snippets get the same +1 ID (no scoping) so snippet-vs-theme is unchanged.
  Under `hm-has-custom-theme`, app.css drops our content spacing/surfaces
  (p padding, li margin, quote/code/table fills, html-block margin, code-block
  wrapper) and floats the Crepe list label into the gutter (native outside
  marker); `hm-theme-default-bg` (theme paints no html/body/:root/#write
  background) = Typora's white page + #333; `hm-theme-font` (the theme sets
  font-family there) → .milkdown and the headings inherit it, unless a
  document font is chosen in Settings (`.app.hm-user-font-write`): our stack
  and Crepe's heading font had hidden every theme's page font (newsprint's
  PT Serif showed only in the HTML export, 2026-12-10). No line under h1
  unless the theme draws one (Typora). `<img>` is an allowed inline raw
  HTML tag. Locked by `test:theme-css` + `test:custom-theme-typora-base-ui`.
  The theme list (`main/theme-list.js`, #195: typora-vue-theme dropped in
  whole listed its `vue/fonts.css`, Typora's `*.user.css` showed up too):
  Typora lists every top-level `*.css` but `*.user.css`; in a subfolder a
  CSS file another CSS there `@import`s, or one inside a theme's resource
  folder (`<dir>/<name>/…` next to `<dir>/<name>.css`), is not a theme
  either. Top-level files always stay (a theme may import another).
  Locked by `test:theme-list`.
- **Mermaid** (`editor-mermaid.js`): rendered through Crepe's **built-in code-block
  "preview" mechanism** (the same one LaTeX-style blocks would use), via
  `codeBlockConfig.renderPreview` + `previewOnlyByDefault`. A ` ```mermaid ` block
  shows only the diagram by default; the code block's own toolbar gets a Hide/Edit
  toggle next to Copy. Mermaid is `import()`-ed lazily; `ensureRender` retries once
  on a flaky first render (the lazy import can race with Mermaid's init). Do NOT
  use a custom widget decoration for this — `previewToggleText` must be set on the
  **feature** config (`featureConfigs[CrepeFeature.CodeMirror]`), not
  `codeBlockConfig`, because the feature reads it to build the toggle button.
  Colours follow the theme (user report 2026-12-01: a sequence diagram was
  nearly invisible on a dark theme; Obsidian's forum has years of the same):
  the old code chose Mermaid's 'dark' / 'default' by `body.dark` once per
  render and never redrew, and a diagram rendered before the theme applied
  stayed light. Now `lib/mermaid-palette.js` (pure) turns the colours on
  screen (the first opaque background behind the visible editor content,
  its text colour, `--accent`) into Mermaid's `base` theme + variables
  (darkMode by luminance; Gantt / pie / architecture / quadrant hard-codes
  replaced; categorical colours for pie / mind map / timeline / xychart;
  `packet` and `xyChart` objects are replaced WHOLE by Mermaid, so every
  key); a custom theme's `--mermaid-theme` / `--mermaid-font-family` are
  kept (Typora); a diagram with its own `%%{init theme}%%` / front matter
  theme renders with plain defaults. After each render
  (`editor-mermaid-contrast.js`, in an off-screen host — opacity 0, never
  visibility hidden) every label reaches 4.5:1 on what most of it sits on
  (its HTML box, else the last filled shape painted before it, via
  `isPointInFill` — Chromium takes an SVGPoint only, a DOMPoint throws —
  else the page), connectors / arrowheads 3:1 on the page (grid / tick
  excepted), `multiply` blending off on dark pages (sankey); only label /
  line colours change, never a diagram's own fills. Cache key = look; SVGs
  carry `data-hm-mermaid-look`; a MutationObserver on body class + head
  redraws every diagram drawn for another look, and a live render uses the
  look current when its queue turn comes. Milkdown's preview panel
  sanitizes with DOMPurify, which drops `dominant-baseline` (the only
  attribute of Mermaid 11's output it drops): quadrant / xychart text was
  misplaced on first open only — the value in effect is written inline.
  Exports keep Mermaid's 'default' on white (+ the contrast pass), and so
  does the lightbox (user report 2026-12-01: it is a white box and showed a
  clone of the copy drawn for a dark page — light text on white; the click
  renders the code_block's source with `renderMermaidForExport`, cached,
  ≤ 200 ms the first time; a non-Mermaid preview svg is still cloned). Locked
  by `test:mermaid-palette`, `test:mermaid-theme-contrast-ui` (22 diagram
  types × 6 built-in + 2 custom themes, plus every diagram's lightbox on
  the dark theme; backdrop by `document.elementsFromPoint`;
  `SHOTS=<dir>`, `HM_MERMAID_LOOKS=`).
  Label text metrics (#192, Windows: document font 20 px → every flowchart
  label cut off, `k3` read `k=`): Mermaid sizes each HTML label's
  foreignObject by measuring it in a container in <body>, but the editor
  draws the SVG inside `.milkdown .ProseMirror`, where the document `p` rule
  (font size, Crepe's 4 px padding), the editor line height /
  `white-space: break-spaces` and a custom theme's `#write` / `#write p`
  reached the labels (1 px clipping even at 16 px). app.css gives the
  preview SVG root <body>'s text settings back and resets label `<p>` with
  `!important` (a theme's `#write p` has an ID); Mermaid's own `#id` rules
  still win. Locked by `test:mermaid-font-size-ui` (23 diagrams: every
  label element's computed metrics = a copy of the SVG in <body>, no label
  overflowing its box more than there; default settings, font 24 / line
  height 2.4 / spacing 2, a Typora-style theme; `REPORT=<file>`).
- **Pele draws the Mermaid diagrams** (#208, 2026-12-18; Obsidian's renderer,
  npm `pele`, MIT, no dependencies, pinned exactly): `settings.diagramEngine`
  `'pele'` (default) | `'mermaid'`, Settings › 编辑器 › 图表渲染. Pure choices in
  `lib/pele-look.js`, the call in `lib/pele-render.js` (lazy chunk, 1 MB), all
  in front of the Mermaid path in `editor-mermaid.js`, which stays. Measured
  on 568 diagrams (Mermaid's docs): both draw 431, only Pele 6, only
  Mermaid 11.15 none; median 0.4 ms vs 5.5 ms (≈ 10×). Mermaid draws what
  Pele would leave out WITHOUT an error (`needsMermaid`: own theme /
  themeVariables / themeCSS / handDrawn, HTML labels with style, `<font>`,
  `<img>`, lists), what Pele rejects (`peleFailed`, per source), and
  everything when a custom theme names `--mermaid-theme`; a diagram both
  reject shows Pele's message (line + what was expected). Mermaid 13's
  names without `-beta` are retried with it. Pele is synchronous, no DOM:
  typing / theme / width redraw in the same task (`now`), but NOT while a
  document opens (the contrast pass measures; `test:open-work-ui`); a picture
  stays until the next one is there (`keep`). Same id (`hm-mermaid-N`) and
  `data-hm-mermaid-*` as Mermaid's, plus `data-hm-diagram-engine`; colours
  are `--pele-*` set inline on the root (exports and images carry them), so
  never clear a diagram's `style` — `clearDiagramSize` (lightbox, PDF) takes
  only the size. A theme's / snippet's own `--pele-*` win. The width (20 px
  steps, one ResizeObserver) is part of the Pele look only; a long
  left-to-right chart stands upright below 480 px (Pele's own 640 would turn
  charts in an ordinary window). `$$…$$` labels: KaTeX MathML without its
  `<annotation>` (the sanitizer drops the tag, not the TeX in it). A click on
  a link in a diagram opens only the link. Locked by `test:pele-look`,
  `test:pele-diagrams-ui`, `test:mermaid-theme-contrast-ui`.
- **Code-block eager mount** (`editor-codeblock-eager.js`, #25 root-fix): Milkdown's
  `CodeMirrorBlock` node view lazy-mounts its CodeMirror editor via an
  IntersectionObserver(200px) + 5s teardown — a plain placeholder while off-screen,
  the real editor only in view. The placeholder↔mounted height delta (~127px) is
  what scroll-anchoring can't absorb when the editor has a selection (Chromium
  disables `overflow-anchor` for a focused contenteditable w/ selection) → "scroll
  to a code block, stop, select → page jumps". We modify `CodeMirrorBlock`'s
  **prototype** (it's exported) to mount EAGERLY (`renderPlaceholder` →
  `initializeCodeMirror`) and NEVER tear down (`scheduleTeardown` → no-op),
  keeping the height stable so no delta exists. A nodeView override can't do this
  (`nodeViewCtx` adds views but can't override `$view`-registered component views;
  `editorViewOptionsCtx.nodeViews` overwrites ALL component views) — the prototype
  mod is the surgical fix. `destroy()` still cleans up directly, so no leak. If
  Milkdown adds a config flag / renames these methods, revisit.
- **Outline jump** (`useOutline.js` `jumpAndStabilize`): clicking an outline heading
  triggers a custom ease-out scroll animation (200–500ms, rAF-driven — NOT
  `behavior:'smooth'`, which is unpredictable on large docs + fights overflow-anchor),
  then polls every 200ms re-scrolling until the position stabilizes (async content
  like images/mermaid/CV keeps shifting scrollTop). `overflow-anchor` is temporarily
  disabled during the poll + restored when stable. `forcedActiveRef` overrides the
  scrollspy's active heading during the poll (the `tops` cache may be stale mid-settle).
  Large-doc chunked-load: `richLoading` gates the outline list (skeleton during load)
  + queues the jump until `richDocVersion` bumps.
- **Mode-switch (rich↔source)** — keep-mounted + block-level offset mapping; the
  design that ended the drift on large/image-dense docs (#28/#41):
  - **Crepe stays mounted in source mode** (`EditorArea.jsx`): the source
    `<textarea>` overlays a `display:none` Crepe, so switching back does NOT
    re-parse the doc or reload its images — the rich selection/scroll is retained.
  - **Source edits sync only when real** (`useSourceModeSwitch.js` `syncSourceToRich` → Editor
    `replaceMarkdown`): a source buffer equal to baseline is a no-op, so a pure
    view-toggle never dirties the doc or rebuilds Crepe. `sourceEditedIds` is the
    "edited?" signal; `sourceModeIds` makes source/rich **per-tab** (#42).
  - **Caret anchor = markdown raw-offset ↔ ProseMirror block mapping**
    (`editor-source-map.js` `markdownOffsetToPmPos` / `pmPosToMarkdownOffset`,
    via Editor `markdownOffsetFromSelection` / `restoreMarkdownOffset`). It first
    locates the BLOCK (by visible text + occurrence index), then converts the
    in-block char offset — robust against repeated words and against image/link
    atoms that make global visible-char indices diverge between modes.
  - **One pairing of all blocks** (2026-12-20, user report: in a large file
    with pictures and tables the caret was elsewhere after a switch). The map
    searched each block by its text, then by its number; Milkdown's
    `image-block` was not known as a block, so behind every picture the
    numbers were off by one (empty cells, repeated text found the wrong
    block), and text after a soft break has no position (Milkdown splits it
    off), so it mapped to the start of its paragraph. Now
    `lib/pair-sequences.js` pairs the two block lists once per (source,
    document), and every block has one item per ProseMirror position
    (`collectInlineItems` / `collectCodeItems`: soft breaks, escapes,
    entities, code in lists and CRLF files, inline HTML, footnotes). A new
    mdast / PM node kind has to be added there. Two causes moved the page so
    that the caret was no longer visible (and the switch did not follow it):
    `hm-cv-keep` had no `contain-intrinsic-size: auto`, so the block the
    caret LEFT fell back to 5em (721 → 80 px), and Milkdown's table view
    answered "cannot update" when only a decoration changed, so every click
    into a table built it again (`vite.milkdown-fixes.mjs`). Locked by
    `test:mode-switch-large-doc-ui` (2.2 million caret positions: every repo
    file + spec example, LF / CRLF / BOM; real clicks on 10 K, 220 K CRLF and
    420 K documents). Run it after any change to the parse, the caret or
    content-visibility.
  - **The settle retries end at the first input anywhere** (2026-12-20):
    after a switch the caret is brought back into view for up to 3 s while
    the layout settles. Only input inside the shown pane ended that, so an
    outline heading (a search result, a review item) clicked right after the
    switch was scrolled back to the caret (6 of 6 in a 220 K document).
    Found by a click test that moved only on Windows: a script that scrolls
    is not input — tests start with a real wheel event.
  - **Follow vs keep by caret visibility** (`useSourceModeSwitch.js` `toggleSource` + effect,
    `scrollAnchor.js` facade → `mode-caret-anchor.js`): rich caret
    visible (editing) → restore caret + follow it (scrollIntoView/focus); caret
    off-screen (reading) → keep the viewport. The textarea carries
    `__horsemdSource*` flags (selectionUser / viewportMoved / selectionAt) so a
    programmatic scroll isn't mistaken for a user scroll. `#50` keeps source
    scrollTop stable across Enter.
  - `scrollAnchor.js` is a stable facade. Implementations live in
    `mode-visible-map.js`, `mode-caret-anchor.js`, `mode-viewport-anchor.js`, and
    `mode-source-headings.js`; visible text remains a fallback path. Full
    post-mortem + design: `docs/handoff-mode-switch.md`
    (2026-07-09 entry) and `docs/editor-feature-inventory.md` §8. **CDP gotcha:** N
    tabs = N mounted editors — filter `.ProseMirror` by `offsetParent`; place
    carets with real `Input.dispatchMouseEvent` (a raw DOM selection doesn't sync
    PM state).
- **Outline folds** (#122): `settings.outlineDefaultLevel` ∈ 1/2/3/4/0
  (`OUTLINE_DEFAULT_LEVELS`, default 2, 0 = all; Settings › Editor) feeds
  `defaultCollapsedHeadings(headings, tiers)` — by hierarchy depth, not level
  numbers. Fold state is a per-tab entry in `hooks/useOutlineFolds.js`
  (structural paths + `known` + `rest` from expand/collapse-all; pure logic in
  `outline-model.js`), so folds survive tab switches and text edits; changing
  the setting clears the memory. Head button: any branch folded → expand all,
  else collapse all. Commands `outline.expandAll` / `outline.collapseAll`
  (`Mod+Alt+]` / `Mod+Alt+[`) are renderer-only capture listeners that write
  the memory, so they work with the panel hidden. Locked by
  `test:outline-default-level` + `test:outline-default-level-ui`.
- **External change reload** (`useFileOps.js` `reloadTabFromDisk`, #158):
  a clean tab whose file another program changed takes the new Markdown IN
  PLACE when its rich editor is mounted and no source textarea is (the
  source-mode `replaceMarkdown` path: programmatic, not dirty, unchanged
  blocks keep their DOM, so the viewport stays); the caret is mapped through
  the change (`lib/offset-through-change.js`) and restored without scrolling.
  Textareas / unmounted tabs remount (reloadNonce) with
  `restoreOffset`/`restoreScrollTop` + `restoreNonce`; EditorArea applies a
  restore only for the mount generation whose reloadNonce equals restoreNonce
  (open-time positions have none = 0), so other remounts never jump to a
  stale spot. `heavy` is not flipped in place. Undo can revert the reload
  (like a source-mode edit). Locked by `test:external-reload-position-ui`.
- **An agent changes open files** (user report 2026-12-26: an agent on the
  mini renumbered folders, `第09集-零下/剧本.md` → `第10集-零下/剧本.md`, and
  the Air's tabs kept the old text without a word; wanted: say so while an
  agent edits, then show the new text). `FileNotice.jsx`, one per pane:
  - A change taken in → a dot in the page's right margin that breathes
    (`.hm-file-pulse`; user 2026-12-26: no sentence, not the four-pointed
    star — Gemini's — nor a horse, a pen, "AI": the plain dot) until no change came for 4 s, then it fades
    (`lib/external-edits.js`, outside React state). Any program's write shows
    it, cloud sync too: who wrote is not known.
    It starts with the first write: no program says beforehand that it will.
  - Unsaved edits in another place are merged IN PLACE at once
    (`absorbExternalChange` in useFileOps.js: `mergeText` with the disk text
    as the new base; the tab stays dirty; auto-save's `modified` conflict goes
    there too). Never while an IME composes, within 800 ms of typing or while
    our own save is under way. The same place = the alert and the conflict
    copy, as before.
  - Only the very same mtime is our own echo: a file replaced by an OLDER one
    (`mv`, `cp -p`) was never shown.
  - Gone for 1.5 s (`watchers.js` `file:missing`; not when its share / drive
    is away, `volumeAway`) → `tab.missingPath`: the title struck through and a
    notice at the bottom (at the top it covered the document's title) with
    另存为 / 关闭标签 and, when ONE place fits, 打开 (`main/moved-file.js`: the
    same bytes nearby, else the same path below a folder whose name differs
    only in its number; asked every 5 s while shown — the new file is written
    after the old folder is gone). Never followed without a click: an archive
    copy has the same bytes. Saving with the folder gone asks where.
  Measured Air ⇄ mini over SMB: a change 1.1 s, a renamed folder 2.5 s.
  Locked by `test:external-edits`, `test:external-edits-ui` (LF + CRLF;
  Windows too), `test:save-external-merge-ui`, `test:panel-contrast-ui`.
- **A picture replaced on disk** (`lib/changed-pictures.js`,
  `main/picture-versions.js`; user report 2026-12-27: an agent makes a picture
  again under the same name, the old one stayed until the file was reopened).
  Chromium keeps a loaded picture by its address for the page's life and
  nothing watched picture files. Every second the files of the pictures (and
  players) in the documents ON SCREEN are asked for size / mtime / inode; a
  changed one is dropped from Chromium's memory (`webFrame.clearCache`), loaded
  whole and only then put in place — never a `?v=` in the address: copy,
  export and 打开图片位置 read it. Half written or deleted: the old one stays.
  What is known is kept per address for the page's life (a hidden or reopened
  document would get the old picture from memory). Same report, second cause:
  an `<img>` whose address the document changed was skipped as resolved already
  (`fixImage`) and showed as broken. 200 pictures = 2 ms a pass; Air ⇄ mini over
  SMB 0.3–2.5 s. Not: web pictures, a video's poster, phones. Locked by
  `test:picture-changed-ui` (LF + CRLF, `NET=1` = as on a share).
- **Order of the file tree** (`lib/tree-order.js`, `Sidebar.jsx`; user request
  2026-12-26). By name with numbers as numbers (`shared/natural-compare.js`,
  main + phones: `v4` before `v11`, 第9集 before 第10集; it was letter by
  letter), folders first — until a person drags an entry between two rows:
  then that folder alone has an order by hand, files and folders mixed.
  - `dropSpot`: a row's upper / lower edge is a place (a line at the indent of
    the folder it means), a folder's middle is the folder (moves in, as
    before; 700 ms on a closed one opens it), under an open folder's row its
    first place, under a folder's last entry with the pointer left of the
    indent the place after that folder. From another folder the file is moved
    first. A drop on a file row no longer moves the file into the first root.
  - Kept in `localStorage horsemd.treeOrder.v1` by folder path, this device
    only; nothing is written into the folder (it may be synced or an agent's).
    `treeOrder.moved` in `retargetTabs` / `commitTabRename` keeps it through
    HorseMD's own renames and moves.
  - Entries the order does not know (made by an agent, a sync) go next to
    their neighbour by name, before it where the newest is on top
    (`orderNodes`). `childrenMap` stays as listed: the share poll compares it.
  - Workspace folders are dragged among each other (`reorderFolders`);
    `useWorkspace`'s key is sorted, so that never watches or lists them again
    (4 min on the Air). 云空间's roots are not.
  - Alt+↑ / Alt+↓ on the focused row; phones (no drag): 上移 / 下移 in the
    menu; right-click ›「x」恢复按名称排序 where there is an order.
  Locked by `test:tree-order`, `test:tree-order-ui` (real drags).
- **全部展开 / 全部折叠 of the tree** (`lib/tree-fold.js`, `toggleAll` in
  `useSidebarTree.js`; user report 2026-12-27: now and then the button did
  nothing). Two causes: it read EVERY folder one after another before it
  showed anything (548 folders over SMB on the Air: 14 s, later clicks came
  from memory), and it compared numbers (open folders ≤ roots) instead of
  looking at the tree. Now the tree opens level by level, eight reads at a
  time, shown every 120 ms; the button breathes meanwhile and a click stops
  and folds. What a click does comes from what is SHOWN (`treeFoldAction`): a
  folder open inside a root → fold (folded roots stay folded), else something
  folded → open, else fold the roots (VS Code). It stops at 1500 folders with
  a toast. Locked by `test:tree-fold` (every state of small trees: a click
  always changes something), `test:tree-fold-ui` (slowed reads).
- **Rename (F2, #156)**: command `file.rename` (renderer-only capture
  listener; skipped in inputs / the rename dialog). Tree rows are focusable
  (`tabIndex -1`, `data-path`): a focused row is renamed, else the current
  document — inline via the Sidebar's `apiRef.startRename(path)` when its row
  is rendered, else the RenameModal. Tree renames/moves call `onPathMoved` →
  `retargetTabs` (exact path or folder prefix; recents too). Locked by
  `test:rename-f2-ui`.
- **Every shortcut runs its command** (user report 2026-12-24: 高亮加评论 set
  to ⌘D on the Air did nothing): a binding set in Settings › 快捷键 reaches a
  command by ONE of: the app menu (`electronAccelerator`), the OS
  (`globalAccelerator`), the editor's keymap (`editorOwned`), a listener of its
  own (`ownKeyListener: true` — the listener reads `keybindings['id']`), or the
  generic dispatcher in `useGlobalKeys` (capture phase, the command's handler
  as from the palette; not while an IME composes or on the Settings tab; a
  non-`app` command is not taken from an input / select / non-source
  textarea). 12 commands (history, 最近删除, upload all images, show files /
  批注, every review command) had none: saved, never run. A new own listener
  must set `ownKeyListener` or the command runs twice. Locked by
  `test:keybindings` (scans the listeners), `test:keybindings-generic-ui`.
- **Outline in source mode** (`useOutline.js` + `scrollAnchor.parseSourceHeadings`,
  #40): the outline used to blank in source mode. Now `mode-source-headings.js`
  parses CommonMark/GFM headings from the textarea (also used by caret fallback),
  the scrollspy maps `scrollTop→char→nearest heading`,
  and `jumpToHeading` scrolls the textarea via `scrollSourceToHeading`. A textarea
  `input` listener (debounced) live-refreshes the list. Rich-mode paths are unchanged
  (all source branches are `if (sourceMode)`-gated; the `richLoading` guard became
  `!sourceMode && richLoading`, identical in rich mode).
- **Build-time Milkdown fixes** (`vite.milkdown-fixes.mjs`, both Vite configs,
  build + dev pre-bundle): library code we cannot reach at runtime (closures
  inside compiled node views) is patched by exact source text; the build fails
  when the text or the file is gone, so a Milkdown upgrade has to review it.
  Current fix: Crepe's list item node view put back the mount-time selection
  one animation frame later, checking only the document — a click inside that
  frame (seconds in a background / just-opened window, Windows 2026-11-06)
  landed at the document start. Now a microtask after the mounting update, and
  only while the selection is unchanged. Vue calls that mount callback on
  every re-render (ticking a task): it no longer re-appends a contentDOM that
  is already in place — the move lost the DOM caret, ProseMirror's mutation
  observer read the lost caret and the next Enter went to the heading above.
  Locked by `test:list-item-mount-selection-ui`. Second fix: prosemirror-tables
  put a text selection that ends at the START of a text block back into its
  first block when an end is in a cell — a table with an empty last cell ends
  there (see Selecting across blocks).
- **Code-block Tab at cursor** (`editor-codeblock-tab.js`, #39): Crepe's code-mirror
  feature bundles `indentWithTab`, so Tab re-indented the whole line. Override =
  `Prec.highest(keymap.of([{key:'Tab',run:insertTabAtCursor}]))` injected via the
  `[CrepeFeature.CodeMirror]` featureConfig `extensions` field (the supported channel
  — the feature pushes `config.extensions` AFTER `indentWithTab`). **No prototype mod,
  no `editorViewOptionsCtx`/nodeView change** (those would clobber component node views).
  Shift-Tab (dedent) untouched; prose Tab unaffected (CM-scoped only).
  It runs CodeMirror's `insertTab`: a tab at an empty caret, and with
  something selected the selected lines move right by one indent unit
  (#199, Windows: Tab replaced a selection with a tab — the selected code was
  gone — while Shift-Tab moved it left; Typora / CodeMirror 5 and VS Code
  indent). Locked by `test:codeblock-tab-selection-ui`.
- **Tab reorder** (`useFileOps.js` `reorderTabs`, #31): HTML5 drag in `Tabs.jsx`
  (draggable + onDragStart/Over/Drop/End). Close-button area cancels drag. Session
  persists tabs in array order (existing logic). Mobile skips draggable.
- **Show hidden files** (`settings.showHiddenFiles`, #29): main `showHidden` global +
  `settings:setShowHidden` IPC; `readTree`/`listFilesFlat` check it (always skip
  IGNORED_DIRS). App.jsx useEffect syncs + refreshes the tree.
  Image folders (#194; the tree lists Markdown only, so an `assets` folder
  of pasted images showed and opened empty): `assets`, `*.assets` (Typora)
  and the folder set under 插入图片时 (first segment of a relative one —
  with `${filename}` only next to a Markdown file of that name, else
  `./${filename}` would match every folder; an absolute one by path) are left out of the
  tree unless Markdown is inside (three levels down) or 显示隐藏文件 is on
  (`lib/tree-image-folders.js` wraps `readDir` in `useSidebarTree`, so
  phones too; `imageFolderMatcher` in `lib/image-folder.js`). `assets` /
  `*.assets` count whatever the setting: documents keep folders an earlier
  setting or Typora made. Search and quick open are unchanged (Markdown
  only anyway). Locked by `test:tree-image-folders`,
  `test:tree-image-folders-ui`.
- **Windows Ctrl+W** (#30): Win/Linux use a custom Window submenu (`close` binds
  `Alt+F4`, NOT `Ctrl+W`) instead of the bare `{ role:'windowMenu' }` whose injected
  `close` defaults to `CmdOrCtrl+W` (collides with Close Tab). mac keeps the bare role.
- **Highlight** (`editor-highlight.js`): `==text==` is a custom Milkdown mark
  (yellow), plus red/blue via toolbar color picker (round-trips as
  `<mark class="hm-hl-…">`). Built as `$markSchema` + a two-way remark plugin
  (`mdast-util-find-and-replace` on parse; a `highlight` stringify handler). A
  selection-toolbar color button applies it (`applyHighlightInView`); `Mod-Alt-H`
  toggles yellow. Register via `crepe.editor.use(highlightFeatures)` — the **array**
  form (editor.use keeps only its first arg), and `highlightAttr` /
  `toggleHighlightCommand` MUST be in that array or Crepe init throws
  ("Context … not found"). The inline-code `inclusive:false` fix uses the same
  `extendSchema` pattern; a belt-and-suspenders post-create override is applied too.
  Parsing is `lib/remark-highlight-parse.js` (#173, Typora parity): a
  highlight may hold other formatting — `==a **b** c==`,
  `<mark class="hm-hl-blue">**b**</mark>` — which is what the editor writes
  when a highlight covers bold text. The old text-node-only regex left those
  literal, so every such highlight ended in「富文本与源码不一致」(0.14.0).
  One left-to-right pass pairs each `==` with the nearest later one across
  siblings (same result as the old regex inside one text node); the
  stringify handler passes `=` / `>` `<` as the content's neighbours. The
  parse follows the source to tell `\=` from `=`: a break split off from
  `&#10;` and a leading U+200B sentinel (stripped with its position kept,
  `alignText`) are followed too — losing track there made `\==g==` reopen
  as a highlight (fuzz seed 2829). Text after a soft break has no position
  (Milkdown's remarkLineBreak splits it off): `alignChildren`
  (`lib/source-text-align.js`, shared with sub / superscript) follows it from
  the start of the content, in a paragraph and (fuzz seed 9208) inside bold,
  a link, a heading…; before, `**a⏎b \==g\==**` reopened as a highlight and
  `H~2~O` on a paragraph's second line as text. The writing side lost the `\`
  of a literal `==` at the start of a cell or right after an italic
  (`restoreHighlightEscapes`, fuzz seed 9402). Locked by
  `test:highlight-parse`, `test:highlight-bold-ui`, `test:subsup-ui`.
  The selection toolbar fades 1.5 s after the selection is made
  (`editor-toolbar-autohide.js`); the countdown starts at mouseup, not
  while the button is held (Feishu / Notion) — a slow drag used to fade it
  mid-drag and it never came back. While the button is held it does not
  show at all (`hm-toolbar-selecting`, visibility: hidden so Milkdown keeps
  positioning it; user report 2026-11-23: it appeared mid-drag and followed
  the selection — Notion / Feishu / Medium show it on release). The same UI
  test holds a drag 2 s and checks hidden while held, shown on release.
  No auto-hide any more (user report 2026-11-27: it faded 1 s after the
  selection and a far button meant selecting again); size
  `settings.selectionToolbarSize` small / medium (default, 28 px) / large
  (Crepe's 32 + 6 px margins) via `.app.hm-toolbar-size-*`. Locked by
  `test:inline-tags-ui`.
- **Inline serialization** (`lib/inline-serializer.js`, 2026-11-04): a text
  block's marks are written by our own pass, installed by replacing
  `SerializerState.create` (Milkdown's `state.next` per node + private
  `#moveSpaces` moved blanks across text inside crossing marks, wrote
  `****` for a mark on a blank, split a link around inline code). Blanks
  (`lib/markdown-blanks.js`: CommonMark Unicode whitespace) and line breaks
  leave the edges of every mark run and element (prosemirror-markdown
  practice); marks opening together nest longer-outside, HTML spans
  innermost, ties in Milkdown's order; the tree is rebuilt until the
  marks of every piece stop changing (= what reopening gives, so saving
  twice writes the same bytes); adjacent `*` runs take `_`
  (`marker` is spelling: the validator ignores it). A soft break right
  after another break (soft or hard) is `&#10;` — two line endings would
  be a blank line (seed 3788). Inline code never
  covers an atom (`editor-inline-code-atoms.js` appendTransaction).
  Strikethrough is CJK-friendly (`lib/remark-cjk-strikethrough.js`, the
  micromark extension only — it replaces GFM's `~~` tokenizer by name;
  `deleteStringifyHandler` reuses the CJK strong handler with `~`). A
  task item's paragraph position starts after its checkbox
  (`lib/remark-task-paragraph-position.js`). Sub/superscript pair across
  siblings (formatting inside), and `<sub>`/`<sup>` without attributes
  ARE those marks while the syntax is on (`setHtmlMarkTags`; written where
  `~` would touch `~~`). Source reprint: verified strictly first, Option A
  (literal `*`) only when no escape level spells the mark; image / formula
  marks count. Byte-compatible with Milkdown wherever its output parsed
  back (261 repo files, 55 000 blocks). Locked by
  `test:mark-combinations-ui` (FULL=1: all contexts; ~325 000 cases).
  Also (fuzz FORMAT, 2026-11-04): the hardbreak is ProseMirror's
  `linebreakReplacement` and `editor-textblock-newlines.js` turns any raw
  `\n` in a non-code text block into a soft break (code block → paragraph /
  heading, a joined `$$` block) and drops a just-converted block's
  blank-only first / last lines (no Markdown: the editor showed lines the
  file never held; `test:textblock-newlines-ui`); a highlighted `=` beside others is written
  `<mark class="hm-hl-yellow">`. The document's spelling (bullet, `1)`,
  two-space or backslash breaks) is chosen at compile time, never by regexes
  over the output (`serializer-style.js`: getter options, `styledHardBreak`,
  `hmLineBreakRun` — they tell the compiler what follows, so a line of only
  `-` / `=` before a two-space break is escaped by remark's own rules, seed
  3908). Lines of only breaks / blanks at a text block's edges are not
  written (`trimEdgeLines`, not in table cells), blanks before any line
  break are dropped (`remark-text-handler.js` `blankLines`; a line of only
  blanks keeps one `&#x20;`, else it is an empty line), empty paragraphs in items /
  quotes are not written and lists they separated are one
  (`normalizeEmptyParagraphs`). Settings changes ask main
  to `flushStorageData()` (`storage:flush`): Chromium may hold localStorage
  for minutes, and a crash / forced quit lost them.
- **CJK-friendly emphasis** (`remark-cjk-friendly`, first in `remarkPluginsCtx`):
  `这是**「重点」**内容` parses as bold, matching Typora. Plain CommonMark
  flanking rules treat CJK punctuation like ASCII punctuation and leave the
  asterisks literal, which also made the source reprint engine pause whenever a
  user bolded text next to Chinese punctuation.
- **Media embeds** (`editor-html.js` `sanitizeMedia`, 0.13.250): `<video>` /
  `<audio>` / `<iframe>` raw HTML render as players (Typora parity). Players
  always get `controls`, never autoplay; iframes are kept only for `https:` and
  always sandboxed. The node view's `stopEvent` hands player clicks to the
  player. Relative `src`/`poster`/`<source>` resolve via the same DOM scan as
  images (`editor-dom-content.js`). Dropping a video/audio file inserts the tag
  (empty line → replaces it; inside text → own line after the top-level block);
  `useDropOpen.js` must keep media drops inside the editor. CSP needs
  `media-src … file:` and `frame-src https:`. Locked by `test:media-embed-ui`.
- **Inline SVG** (`editor-html.js` `renderSvgNodeView`, #162): an html node
  whose value is one `<svg>…</svg>` renders as an `<img>` of a
  `data:image/svg+xml` copy of the markup (scripts dropped; root
  `font-family` = the editor font when the SVG sets none) — never as live
  DOM: an image runs no script and keeps each SVG's ids and `<style>` to
  itself (two AI diagrams both using `id="g"` would repaint each other).
  Alone in its paragraph → block (no width → fills the line); next to text →
  inline icon. The export snapshot keeps that layout with preserved inline
  styles (`materializeInlineSvgForExport`); SVG images open in the lightbox
  fitted to the window on white (`hm-lightbox-vector`). `![](x.svg)` was
  already an ordinary image. Locked by `test:svg-render-ui`.
- **SVG code blocks** (`editor-svg-codeblock.js`, #166): a ```` ```svg ````
  block's preview is Crepe's `renderPreview` (like Mermaid) returning the
  #162 image (`svgCodeImage`: prolog/comments allowed, scripts dropped,
  never live DOM) at its intrinsic size (width/height, else viewBox),
  scaled down only. A 图 | 代码 switch replaces Crepe's preview toggle and
  drives it (图 = Crepe's preview-only state; 代码 = code + preview with
  the panel hidden, `hm-svg-mode-code`); typing in a focused block whose
  preview appears switches it to 代码. View-only, works read-only. Export
  always shows the picture. Highlighted as XML (an `SVG` language entry).
  Locked by `test:svg-codeblock-ui`.
- **PlantUML code blocks** (#217, 2026-12-28; `lib/plantuml.js`,
  `editor-plantuml.js`): ```` ```plantuml ```` / `puml`, with or without
  `@startuml`, drawn by the official `@plantuml/core` (MIT, Java compiled to
  JavaScript; no Java, no server, 9 MB in the app, loaded with the first
  diagram). It runs in a hidden iframe with a page of its own
  (`plantuml.html`, `plantuml-frame.js`), because Graphviz needs
  `wasm-unsafe-eval`, which the app's page does not get. Left alone the engine
  adds a `<script>` with the name in `!include <x/y>`:
  `PLANTUML_STDLIB_LOADER` takes every such request and must never return
  false. So no `!include` works (C4, AWS… libraries, files, URLs); themes,
  emoji and icons do. Shown as an `<img>` with the svg block's 图 | 代码
  switch; the engine's mistake picture becomes one line (第 3 行：…). Dark page =
  the engine's dark colours; a source with colours of its own
  (`plantumlHasColors`) stays as written on white paper; enlarged and exported
  = drawn for white. `@startuml … @enduml` pasted as text makes a block. A
  preview drawn late is dropped when the block's text changed since
  (`vite.milkdown-fixes.mjs`, Mermaid too). `.puml` files are not opened.
  Phones build it but it was not tried on one. Locked by `test:plantuml-ui`,
  `test:pandoc-figures-ui`.
- **Mind maps: ```` ```markmap ````** (user request 2026-12-30;
  `lib/markmap.js`, `editor-markmap.js`): headings + lists drawn by the
  official `@markmap/parse` + `@markmap/render` (MIT; markmap-lib / -view 0.x
  are deprecated), text → SVG markup, no d3, no script. Option names of 0.x
  (`colorFreezeLevel`, `initialExpandLevel`, `maxWidth` …) are mapped. The one
  preview that is live SVG, not an `<img>` (a node closes / opens on a click):
  raw HTML in it is dropped and pictures are their alt text, so nothing loads
  or runs. Closed nodes are per block, view only, kept while typing; enlarging
  and every export draw the whole map on white. Not done: formulas, pictures
  in a node. Locked by `test:markmap-ui`, `test:pandoc-figures-ui`.
- **Plain multi-line paste** (`editor-md-paste.js` `plainTextParagraphs`,
  user report 2026-11-15): a clipboard with only text/plain and no Markdown
  structure (WeChat, Notepad) pastes one paragraph per non-blank line
  (Notion / Feishu / Word / ProseMirror). Milkdown's clipboard plugin parsed
  it as Markdown, so single line breaks stayed inside one paragraph and a
  heading or triple-click + bold took every line. A line keeps its inline
  Markdown when it parses as one paragraph alone, else it is literal text;
  the first / last lines join the text around the caret (`Slice.maxOpen`);
  in a table cell the lines join with `<br>`. Markdown-looking text and HTML
  clipboards are unchanged (macOS native apps put RTF, which Chromium turns
  into one `<p>` per line). One whole SVG on several lines (AI output, an
  .svg file; XML declaration / doctype / comments allowed, `svgCodeImage`)
  is the exception (user report 2026-11-29: it had become escaped text
  lines): `svgPaste` makes a ```` ```svg ```` block (#166) with the pasted
  bytes, checked before the HTML test (VS Code also puts styled HTML); read
  as raw HTML a blank line inside it would end the HTML block. One line
  stays the #162 inline SVG; a table cell joins the lines as before.
  Locked by `test:plain-text-paste-ui`.
- **Source + preview scroll link** (`hooks/useSplitScrollSync.js`,
  `lib/split-scroll-map.js`; user report 2026-11-19, Windows: a table- and
  code-heavy document drifted by whole sections, rich → source by up to two
  screens). VS Code's Markdown preview: block pairs (`scrollAnchorPairs` in
  `editor-source-map.js`, one linear pass, kind + text with a resync
  window) give each block's source scrollTop (one textarea mirror for all
  offsets, `textareaOffsetsY`) and preview scrollTop (`view.nodeDOM`); a
  position between two blocks is interpolated, (0, 0) and both scroll ends
  are the first / last points. The map is rebuilt when either side's text,
  width or height changes. Echoes are recognized by position (the pane is
  still where the hook wrote it), not by a time window; user input on a pane
  records the other pane's position, so its late scroll events cannot take
  ownership; the flush runs on a frame or a 50 ms timer (an occluded Windows
  window got one frame in 1.5 s). The source textarea's Enter scroll guard
  (#50) works only within 250 ms and stops on wheel / pointer input: run
  seconds late it pulled a scrolled source (and the preview) back. The old
  `scrollAnchor` path is only the fallback. Locked by
  `test:source-rich-split-scroll-ui` (headings both ways, table rows, ends;
  CRLF) and `test:source-rich-split-ui`; both pass on Windows.
- **Selection toolbar default** (user decision 2026-11-19,
  `settings.js` `selectionToolbarFor`): new installs start with
  `selectionToolbar: false` (formatting / review / conversion in the
  right-click menu); an install that already ran (stored settings, a
  session or onboarding) and has no stored choice keeps it on. The answer is
  stored on first load, so a new install's own session never flips it.
  Tests that drive the toolbar call `enableSelectionToolbar(evaluate)`
  (`scripts/lib/electron-test-app.mjs`: stored + a `storage` event).
  Locked by `test:selection-toolbar-ui`.
- **Wide-table swipe** (`editor-dom-layout.js` `mountTableHandleBounds`,
  user report 2026-11-20, phone and earlier desktop): a press on a cell or a
  table control starts a 16-frame guard that holds the table's scrollLeft
  (Crepe can swap the table node view on the click, and the new wrapper
  starts at 0). The guard is for a CLICK: it is dropped on pointercancel (the
  touch became a pan), a pressed pointer / touch moving ≥ 6 px, and a
  horizontal wheel. Before, every swipe that began on a cell had its first
  ~14 scroll events reset to the start (the Huawei: a 240 px swipe moved the
  table 80 px). Locked by `test:table-ui` (`verifySwipeIsNotPulledBack`:
  every scroll position during a touch swipe ≥ the previous one).
- **Android keyboard** (`MainActivity.installKeyboardResize`, 2026-11-20):
  the status bar overlays the WebView (`setOverlaysWebView(true)`), and then
  Android does not resize the window for the keyboard (AndroidBug5497).
  Capacitor's SystemBars pads the WebView's parent by the IME inset only on
  Android 15+ or WebView 140+; below both (Huawei / HarmonyOS: Android 10,
  WebView 114) the keyboard covered the caret line and the sync unlock box.
  There the parent is padded by the keyboard's height from the visible frame
  (@capacitor/keyboard `resizeOnFullScreen`'s method). The manifest keeps
  the default soft input mode (Android 15+ unchanged). Checked on the
  Huawei: WebView 918 → 591 px with the keyboard up, the caret line and the
  unlock field above it (`test-sync-e2ee-phone-ui.mjs` asserts it).
- **Formulas in table cells** (`lib/remark-table-math-pipes.js`, #179
  follow-up): a cell's `\|` is a `|` inside inline math too (GitHub and
  markdown-it; mdast-util-gfm-table did it for inline code only, so
  `$\left\| x \right\|$` drew ‖ and a `|` typed in a cell formula was
  saved bare and split the table). Parse: the inline-code unescape; write
  (`inlineMathStringifyHandler`): `|` → `\|`, the formula's own `\|` →
  `\Vert` (not writable in a cell). A formula KaTeX rejects gets a visible
  reason under / after it (`editor-katex-dom-prune.js`, attribute + CSS
  `::after`; #179's formula lacks `\right.` — MathJax rejects it too).
  Locked by `test:table-math-pipes`, `test:table-math-pipes-ui`.
- **Ctrl + wheel font size** (#155, `hooks/useWheelFontSize.js`; VS Code's
  `editor.mouseWheelZoom`, Typora): over `.editor-area`, Ctrl + wheel (macOS
  ⌘ too) changes `settings.fontSize` 1 px a notch (50 px of wheel travel),
  12–24 px like the 排版 slider: the CSS variable at once, the setting saved
  300 ms after the last notch; a `.hm-font-size-badge` shows the size for a
  moment. A trackpad pinch reaches the page as wheel events WITH ctrlKey and
  no key: only a wheel while Control / ⌘ is really held (a keydown seen,
  cleared on keyup / blur) is taken, so pinch stays the visual zoom (#180,
  measured: 9 ctrlKey wheels per pinch, font unchanged). The lightbox's
  capture listener prevents its wheel first (`defaultPrevented` skipped).
  The block under the pointer keeps its place (its fraction at the pointer;
  a textarea keeps its scroll ratio). Phones: none. Locked by
  `test:wheel-font-size-ui`, `test:pinch-zoom-ui`.
- **Pinch zoom** (#180, Typora): app windows allow visual zoom 1–4×
  (`setVisualZoomLevelLimits` after every load, `installWindowGuards`); the
  lightbox keeps its own Ctrl+wheel / pinch. Locked by `test:pinch-zoom-ui`.
- **Images pasted from another document** (user report 2026-11-19): a copy
  keeps the authored `assets/p.png`, which the target read against its OWN
  folder — every image broke. A rich copy / cut holding an image (bubble
  phase, after ProseMirror's handler; not 复制纯文本) and a source-mode copy
  with image syntax add `application/x-horsemd-source` = `{docPath}`
  (`editor-pasted-images.js`). A paste from another folder (rich: first step
  of the md-paste handler; source textarea: `onPaste`) with relative images
  (`lib/pasted-image-refs.js`: resource images, image reference definitions,
  `<img src>`, found with mdast positions) waits for main
  (`image:importPasted`, `main/pasted-images.js`): a file inside the
  target's folder → a relative path to it; else a copy in the target's
  image folder (see Image folder; `./assets` by default; same name, `-1`…
  on a clash, an identical file is reused) —
  the rule for any image inserted from a local file, and it keeps a synced
  folder self-contained; an unsaved target → the paste folder (moved into
  ./assets on first save). Image extensions only (the clipboard can be
  written by other programs). The clipboard is rewritten at exactly those
  byte ranges and pasted again through the normal path (re-dispatched
  paste, `__hmPastedImagesResolved`); same-folder pastes are untouched and
  synchronous. Not handled: links / attachments, an image host upload.
  Locked by `test:pasted-images`, `test:copy-images-between-docs-ui` (real
  system clipboard).
- **Image folder** (Typora: Preferences › Image › When Insert…; user request
  2026-11-30 from a Typora user, #119): Settings › 文件与图片 › 插入图片时 =
  `settings.imageSaveMode` ∈ `assets` (default, `./assets`) /
  `filename-assets` (`./${filename}.assets`) / `same` (`./`) / `custom`
  (`imageSaveFolder`: relative to the document or absolute, `${filename}` =
  the document name without its extension, `~`; empty = ./assets). A
  document's front matter `typora-copy-images-to` wins (`upload` / `ipic`
  are ignored: the image-host command decides uploads). The renderer
  (`lib/image-folder.js`, prefs set live by useSharedPrefs like the LaTeX
  flag) sends the folder AS WRITTEN with every `image:save`,
  `image:inlineForSave`, `image:importPasted` and `attachment:save`
  (attachments follow images, Obsidian); main (`main/image-folder.js`)
  expands and resolves it and returns the link relative to the document
  with `/` (a file:// URL when there is none: another Windows drive);
  inlineForSave writes it as raw text, so a path with a blank is `<…>`. The
  editor reads its document path live (`docPathRef` → persister,
  `getDocPath` in the DOM bindings): an untitled document saved without
  images keeps its editor, and its next image used to be parked in the paste
  folder and a relative src had no folder to resolve against. Dropped files
  keep their names (forEach passed the index as `fromClipboard`). Phones
  keep data: URLs (no setting). Locked by `test:image-folder`,
  `test:image-save-location-ui`.
- **Image context menu** (`editor-image-menu.js` + `main/image-actions.js`;
  user request 2026-12-01, a Typora user: "right-click an image to jump to
  where it is stored"): a right-click on an editor `<img>` (image block,
  inline image, raw `<img>`, inline SVG; not the caption / resize handle /
  toolbar) puts an image group at the top of the editor context menu:
  复制图片 (`image:copyAt` → `webContents.copyImageAt` at a visible point
  of the image after the menu is gone — Chromium's own Copy image: any
  loaded image, remote and SVG included, full size; disabled until it
  loaded), 复制图片路径 / 复制图片链接 (native path from the file: URL /
  the URL), 打开图片位置 (Typora's Open Image Location;
  `shell.showItemInFolder`, local only, a missing file toasts), 用默认应用
  打开 / 在浏览器中打开 (`openFileUrl` / `openExternal`), 图片另存为…
  (Typora's Save Resources As…: save dialog in Downloads — then the last
  folder — with the image's own name, `image.svg` for an inline SVG; copy /
  `net.fetch` download / data: decode). Nothing changes the document, so
  the group shows in reading mode too (the `copyOnly` menu). Desktop only
  (phones have no context menu). Not done yet (Typora has them): Move /
  Copy Image to… with the path rewritten, Delete Image (with the file),
  Zoom Image. Locked by `test:image-context-menu-ui` (real right-clicks,
  the system clipboard read in main, dialog / shell stubbed through the
  inspector).
  Upload Image (#196, `editor-image-upload.js`; Typora: Upload Image /
  Format › Image › Upload All Local Images): a local image (relative,
  absolute, file:, data:image — not a web URL; image blocks, inline images,
  `<img src>` in raw HTML) adds 上传图片 and, when the document has more
  than one local image, 上传所有本地图片 (editable menus only); the command
  `image.uploadAll` (palette, `requiresApi: 'uploadLocalImage'`, rich mode)
  does the same. Main (`image:uploadLocal`, `main/image-upload-local.js`)
  reads the src AS WRITTEN against the document's folder (decoded, query
  dropped; image extensions only, ≤ 64 MB) and uploads through the same
  function as a paste (`uploadImageBytes`: command / PicGo server). Each
  src once, one after another; then ONE transaction sets the URLs (one undo
  step; the doc is read again, so text typed meanwhile stays); only the
  link text changes in the file; the local file stays. No image host → an
  alert card 还没有设置图床 with 打开设置 (Settings › 文件与图片; the
  card's `action.title` / `closeOnRun`). Failures are summed up in one
  sticky toast with the first reason. Locked by `test:image-upload-local`,
  `test:image-upload-local-ui` (stand-in PicGo server; saved bytes = the
  original with only the URLs changed).
- **Image alignment** (`editor-image-align.js` + `lib/aligned-image.js`;
  user request 2026-12-04: left / centre / right): for an image block (alone
  on its line). Three buttons in Crepe's `.operation` (put there from outside
  on pointerover; hidden when read-only) and context menu 图片对齐. Markdown
  has no alignment and Typora none of its own ("use HTML"), so left / right
  is written as `<p align="right"><img src alt title></p>` (GitHub keeps
  `align`, drops CSS); centred = the plain `![…](…)` (Crepe's and Typora's
  layout). `alt` / `title` carry the same as in the Markdown spelling (a
  resized image's ratio, the caption). Node attr `align` ('' | left | center |
  right); `remarkImageBlockWithPosition` reads ONLY that exact shape (p with
  just `align`, one img with just src / alt / title) as an image block — with
  `width`, `style`, a link… it stays raw HTML as before. Shown by a node
  decoration `data-hm-align` (the Vue node view knows src / caption / ratio
  only; attribute steps have an empty step map, so the plugin reads
  `step.pos`). Also handled: `image:inlineForSave` and the auto-save
  pending-images check (data: / paste-images links inside that HTML), source
  map (kind image), PDF / HTML export (`data-hm-pdf-align` on the figure),
  Pandoc (`pandocMarkdown`: back to a plain image — its docx / odt / rtf /
  latex writers drop raw HTML, and the picture with it; the alignment is
  lost). A rich copy writes every image block as `<div style="text-align…">
  <img></div>` (`materializeCopiedImageBlocks`): before, the caption button's
  icon and the caption `<input>` were pasted with each image. A change
  redraws the decoration of every image TOUCHING the changed range (user
  test 2026-12-08: Milkdown sets heading ids after every load, and the old
  redraw dropped the alignment of an image right next to a heading — aligned
  images under a heading reopened, exported and copied centred). Only an
  image alone in its paragraph is an image block. An image INSIDE a paragraph
  (user test 2026-12-08, a CSDN export: `![](a)␣␣⏎![](b)␣␣⏎text`,
  `text![](c)`; Notion / Feishu: every picture is a block) gets the same
  three buttons as an overlay at its top-right corner (`.hm-image-align-layer`
  beside the editor DOM — Milkdown's inline image view is a Vue app; ≥ 48 px,
  so not an icon in a sentence; shown on pointerover AND pointermove — an
  image scrolled under a resting pointer gets no pointerover; a finger's
  pointerout does not hide it, a press elsewhere / scroll / key does) and
  图片对齐 in the context menu, with nothing marked as chosen. Any of the
  three splits it out (`inlineImageSplit`, one step, one undo): the text
  before stays in the paragraph, the text after becomes the next one, the
  blanks and line breaks between them go; the block's attrs are
  `imageBlockAttrs` — the same function as the parse, so the editor holds what
  reading the written Markdown gives. Not in a table cell, not a linked image,
  not where the container refuses it (a list item must start with a
  paragraph: an image first in an item stays). `<img>` with a width / style
  still has no alignment. NB: N tabs = N editors, each with its own layer —
  tests take the layer whose parent has an `offsetParent`. Locked by
  `test:aligned-image`, `test:image-align-ui` (§10 headings, §11 images inside
  paragraphs), `test:export-fidelity-ui`.
  An image pasted or dropped on an empty line is an image block at once
  (`editor-image-insert.js`; Air 2026-12-05: a pasted screenshot was an
  inline image, no buttons until the file was reopened as a block): no
  caption (the file name stays the alt), then — a second step, after
  `publishReprintNow` — the caret on an empty line below (Notion / Feishu).
  In one step the empty paragraph beside the printed block was spelled as a
  blank line, and typing into it left an extra blank line in the file. Next
  to text, on a list item's first line or in a table cell it stays inline.
  Locked by `test:image-paste-empty-line-ui`, `test:image-align-ui` §9.
- **Paragraph alignment** (`editor-block-align.js` + pure `lib/aligned-block.js`;
  user request 2026-12-15: select a paragraph, centre it): right-click ›
  段落对齐 › 左对齐 / 居中 / 右对齐 for every paragraph / heading the
  selection touches (one undo step; no default shortcut). Markdown has no
  alignment, so it is written as HTML like aligned images (GitHub keeps
  `align`): `<p align="center">…</p>`, `<h2 align="right">…</h2>`; 左对齐 =
  plain Markdown again. The content is written as HTML tags (bold
  `<strong>`, italic `<em>`, `<del>`, `<code>`, `<a href title>`, `<img>`,
  `<br>`, highlight `<mark class="hm-hl-…">`, sub / sup, inline HTML spans
  as written; `&<>` escaped; a soft break = a line break inside the block,
  `&#10;` after another break — a blank line would end the HTML block). The
  read (`parseAlignedBlockHtml`, a remark transform registered LAST so
  `==x==` inside stays literal, as Markdown says) takes ONLY that shape:
  `<p` / `<h1-6` with nothing but `align`, tags paired strictly, text that
  is not only blanks — anything else stays raw HTML as before. Node attr
  `align` on paragraph / heading, put into Milkdown's OWN schema slots
  (`ctx.update(paragraphSchema.key, …)`): `extendSchema` registers the node
  again at the end of the schema, and the schema's first text block is
  what Enter makes — every Enter made a code block. Shown by `align` +
  `text-align`. Content HTML cannot spell (a formula, a footnote
  reference, a raw HTML block) takes the alignment away with a toast
  (appendTransaction, `blockAlignPlugin`, never while an IME composes);
  the same text read back with another structure (`<strong>` typed as an
  inline span) is replaced by what reading the written block gives. Not
  offered in a table cell, on a task item's first line, in a paragraph
  with a formula / footnote (the submenu says why). Enter at the end of an
  aligned block aligns the new line (Word / Google Docs). The reprint
  prints an aligned block whole (no character patches: a Markdown escape
  inside HTML is literal). Tight list item before a sublist: a blank line
  is written after the block (`alignedBlockJoin`). A rich copy writes
  `align` + `text-align` (公众号 keeps the style); a paste of HorseMD's own
  `<p align>` Markdown takes the Markdown, a web page's centring is not
  taken. Export: PDF / HTML templates centre `[align]` (themed HTML too,
  beating a theme's `#write p`); Pandoc gets plain Markdown (Word drops raw
  HTML; the alignment is lost). Text stats read through it. Not handled:
  turning an aligned block into another type drops the alignment; an
  EMPTY aligned line is not written (an empty line has no Markdown, as
  any other). Every paragraph / heading now carries `align` (default
  `''`): test normalizers that build bare `{ type: 'paragraph' }` (padded
  table cells, emptied items) drop `align: ''` and empty attrs
  (pause-families, fuzzer). Locked
  by `test:aligned-block` (shapes, ~2900 random round trips),
  `test:block-align-ui` (real right-clicks, typing, IME, Enter, undo,
  formula, list / quote / footnote, source mode, copy / paste, a
  hand-written file, LF + CRLF), `test:block-gaps-ui`,
  `test:export-fidelity-ui`.
- **Text colour** (#210, 2026-12-19; `lib/text-color.js` pure,
  `editor-text-color.js`, `TextColorMenu.jsx`): select text → right-click ›
  文字颜色 (toolbar:「A」card): 7 palette colours, the last custom one,
  自定义颜色… (`<input type=color>`, desktop only), 默认颜色. Written as
  `<span style="color:#…">`. It is its OWN mark `text_color` (open / close =
  exact tag bytes), not `html_span`: a text holds one html_span, so a colour
  would have excluded underline, keys, … Any authored `<span>` / `<font>`
  whose only job is a colour is the same mark and keeps its bytes
  (`color: true` from `convertHtmlSpans`); one that does more (Yuque's
  `color` + `background-color`) stays html_span, and recolouring it takes
  only its `color` out. One text, one colour: a colour inside a colour stays
  raw HTML. It nests like a normal mark (longer outside), except `<font>`,
  which stays innermost as Yuque writes it (`inline-serializer.js`). The
  palette is ≥ 4.5:1 on every light theme's page; dark themes draw palette
  colours lighter (display only: `data-hm-text-color` + app.css; the file and
  exports keep the hex). Exports used to drop every inline `style`; a
  colour survives now (`editor-pdf-content.js`). Pandoc drops it, GitHub
  too; a web page's colours are not taken on paste. Fuzz with
  `FUZZ_COLOR=1`. Locked by `test:text-color`, `test:text-color-ui`
  (`PART=edit-LF|edit-CRLF|look|export`), `test:mark-combinations-ui`
  (`ink`, `ink2`), `test:panel-contrast-ui`, `test:image-export-ui`. The chooser's input must
  have been drawn before it is opened (two frames), else Chromium puts the
  popup at the window's corner; `change` comes once, when it closes.
- **Status bar counts** (#186; `hooks/useTextStats.js` inside StatusBar, so a
  drag never renders App; Typora / Word): characters = the visible text, not
  the Markdown length (that is 源码字符数 in the popover); 字数 = one per
  Chinese / Japanese character + one per other word; reading time 400 字 or
  220 words a minute (the old word count took a Chinese sentence for one
  word). Pictures count nothing: images, formulas (`$$` is a LaTeX
  code_block), Mermaid, ```` ```svg ````; front matter neither; raw HTML
  counts its visible text. One counter for both sides (`lib/text-stats.js`
  `countText` per text block): rich = the ProseMirror document with a
  WeakMap per node (an edit recounts only its blocks), source =
  `lib/markdown-text-stats.js` (lazy; the remark plugins that change what is
  text; long sources in parts cut at a blank line before a margin line,
  cached per part, with idle pauses). A selection shows 选中 / 全文: read on
  `selectionchange` from the PM state (code blocks, cell selections) or the
  textarea; it ends with the selection or when a text field takes the focus,
  and stays while the status bar is used. A two-document split counts the
  focused pane (`statsTab`). A new remark plugin that changes what is text
  must be added to `markdown-text-stats.js` too. Locked by `test:text-stats`,
  `test:text-stats-ui` (rich = source on five repo documents).
- **Image size** (`editor-image-markdown.js`; Air 2026-11-29): Crepe's
  resize handle keeps the ratio in the Markdown alt and the caption in the
  title (`![0.79](u "说明")`); an unresized image keeps its real alt (#84).
  The read takes the ratio back from that spelling — with a title any
  number, without one only the written `\d+.\d\d`. It had required a title,
  so resizing an image with neither alt nor title (every pasted WeChat
  image) could not be verified (「富文本与源码不一致」) and a saved one
  reopened full size captioned「0.79」. Any other numeric alt
  (`![2024](…)`) is alt text at its own size (the ratio had applied to any
  number). An image with both an alt and a different title loses the alt
  when resized (the spelling has room for one). The handle sets the ratio
  on release, and an edit counts only within 8 s of the press that marked
  it (`markUserEdit`): a resize held longer never synced, the tab stayed
  clean and a save lost it (Windows test, 1 frame/s). Releasing a press that
  began in the editor renews the mark (`editor-dom-interactions.js`, window
  capture `pointerup`, before Crepe's window listener). The sync report
  logs a press on the handle (`press image-resize-handle`): it prevents the
  mouse events, so a resize left no event. Locked by `test:image-resize-ui`
  (real drags on the handle, one held 9 s; save, cold reopen; Windows too).
  - Side / corner handles, live badge, presets & undo sync (`editor-image-resize.js`):
    `.milkdown-image-block > .image-wrapper` gets desktop left/right pill
    handles (`.hm-image-resize-handle.is-left` / `.is-right`, scaling
    symmetrically `2×dx` when centred and `1×dx` when `data-hm-align` is
    left/right) and a bottom-right corner handle (`.is-corner`), plus a live
    percentage/pixel badge (`.hm-image-resize-badge`, also shown during native
    `.image-resize-handle` drags). Dragging within ±3% of `100%` snaps to
    `1.00` (`Alt` bypasses snap). The image context menu adds `25% / 50% / 75% /
    100%` presets (`setImageRatio`, upgrading a lone inline image paragraph to
    `image-block`). Handles and badge are hidden on mobile/touch
    (`.app.is-ios` / `.app.is-android` / `.app.is-mobile`, `@media (pointer: coarse)`,
    skipped in `editor-dom-bindings.js`, and `pointerType === 'touch'` ignored).
    The size on screen is CSS only (user report 2026-12-25: a column made
    narrower cut the sides off every picture — Crepe fixed the height in
    pixels once, at load, with `object-fit: cover`; its 100 px floor cropped
    banners and badges at any width): the node view puts `--hm-img-w`
    (natural width) and `--hm-img-r` (ratio) on the wrapper
    (`vite.milkdown-fixes.mjs`), app.css makes the width min(own, column) ×
    ratio, at most the column, height auto. Never set a pixel height on an
    image block again. Without that floor the buttons and handles covered a
    small picture and no click reached it: `is-small` puts the buttons above it,
    `is-tiny` (< 48 px) has no handles. Locked by `test:image-column-width-ui`,
    `test:wheel-font-size-ui`. A lone inline image with marks (a linked
    image `[![](a)](url)`, bold, highlight) gets no presets and no handles:
    an image block has no marks and the conversion dropped the link; the
    conversion uses `imageBlockAttrs` (what the parse gives). The corner
    handle and badge are placed from the picture's bottom edge
    (`--hm-img-inset-b` = the `<img>`'s margin-bottom, measured on attach and
    pointerover: the wrapper is taller than the picture by that margin, and
    the corner sat ~20 px below it). Locked by `test:image-paste-resize-ui`.
- **Table paste** (`editor-table-paste.js`, #152): a GFM table is a plain
  grid with one paragraph per cell, so anything else fails the save gate
  closed. Merged cells (colspan/rowspan from Excel/WPS/web) are split by a
  `transformPasted` **plugin** in `prosePluginsCtx` — never put
  `transformPasted` in `editorViewOptionsCtx`: core spreads those options last
  and would replace Milkdown's paste-rule runner (incl. its empty-header-row
  fix). Inside a table cell, `handlePaste` (an `editorViewOptionsCtx` direct
  prop, so it runs before Milkdown's clipboard plugin, which replaces the
  selection and splits the table) fills cells from the caret, growing the
  table, or joins other blocks into the cell with hardbreaks; the Markdown
  paste path (`editor-md-paste.js`) routes through the same function. Pasted
  HTML is normalized first (`normalizePastedTableHtml`, called from
  `normalizeWebPasteHtml`): a cell holds ONE paragraph and any `<tr>` with a
  `<th>` parses as the header row, so block content in cells (paragraphs,
  lists, headings, `<pre>`, nested tables) is flattened to inline + `<br>`,
  body `<th>` become `<td>`, `<caption>` moves above. Locked by
  `test:table-paste-ui`.
- **复制纯文本 (Copy as Plain Text, Typora)**: the editor context menu's
  second item (`data-context-copy-plain`, read-only menus too).
  `captureEditorContextCopy(...).copy({ plainOnly: true })` flags
  `view.dom.__hmPlainCopy` around the copy; `fillClipboard`
  (`editor-dom-content.js`) then writes ONLY text/plain — the same plain
  flavor as a normal copy (list markers, tab-separated table rows). Plain
  text puts a blank line between top-level blocks (`spaceTopLevelBlocks`:
  innerText only spaced <p>, so a list glued to a following table). Locked by
  `test:context-copy-ui`.
- **Cut / paste in the context menus (#200, Typora / Obsidian)**: the
  editor menu reads 剪切 · 复制 · 复制纯文本 · 粘贴 · 粘贴为纯文本 · 全选
  (editable only: read-only menus keep the copy items; selected code gets
  剪切 / 粘贴 too — ctxMenu `editable`). 剪切 is `captureEditorContextCopy`
  `cut()` (the browser's cut on the captured selection, like copy). A page
  cannot read the clipboard for a paste (`execCommand('paste')` is refused),
  so 粘贴 / 粘贴为纯文本 ask main to run Chromium's own command on the
  sender (`main/edit-commands.js`, IPC `edit:command`: only `paste` /
  `pasteAndMatchStyle`, app windows only): a trusted paste event, the same
  path as Cmd/Ctrl+V, at the caret the right-click left. Paste-as-plain
  gives the page text/plain only (md-paste still reads Markdown-looking
  text as Markdown). Edit menu: Paste as Plain Text, Shift+Mod+V (role
  `pasteAndMatchStyle`; `Mod+Shift+V` is reserved for user bindings). The
  source / plain-text textarea had no menu at all (Electron draws none):
  `TextContextMenu.jsx` (EditorArea) — 剪切 · 复制 · 粘贴 · 全选, same
  look, cut / copy by `execCommand` on the focused textarea (its onCut /
  onCopy still run), paste via `edit:command` (onPaste too), Esc / outside
  click close; phones keep the system menu. On macOS a menu role goes to the
  window in front, so a hidden test window cannot click the menu item; the
  test checks its role / label / shortcut and runs the command itself.
  The taller menu showed two old placement faults (`editor-context-menu-fit.js`):
  the menu's pull-up measured the open animation's scaled box (5 % short:
  an image's menu ended ~30 px below the window), and a submenu opened from a
  row near the window's bottom ran past it (列表 / 块 items unreachable) —
  heights are layout sizes now, and a submenu moves up just enough on
  mouseover / focus. A window shorter than the menu (image menu ≈ 530–610 px,
  minimum window 480 px) still cuts it.
  Locked by `test:context-paste-ui`, `test:context-copy`.
- **Table add / resize (#181, 2026-11-23)**: inner cells draw column lines
  (`border-right`, Typora / Obsidian / Notion; they had been removed).
  `editor-table-insert-buttons.js` inserts where the pointer is
  (Feishu; user 2026-11-23: bars at the bottom / right end were rejected — "a
  column is added after a certain column"): the pointer within 10 px of a
  column boundary (or in the strip above the header at it) shows a 22 px「+」
  ABOVE the header at that boundary and marks the boundary with a 2 px accent
  line; a row boundary shows it LEFT of the table at that line. Every
  boundary counts (before the first / after the last column, under the last
  row; not above the header). An overlay next to the editor DOM (like the
  heading-fold layer), hidden = `display: none` (a stale position widened
  the scroll area at phone width), 400 ms grace while the pointer travels
  to the button, never read-only. A new column has no alignment (`---`),
  caret in its header; a new row's caret is in its first cell. Before the
  insert the caret is put in the cell beside the boundary as its OWN
  transaction: undo restores the selection from before the insert, and a
  button click never moved the caret (often still at the document start) —
  ⌘Z jumped the page to the top (Air trace 2026-11-23).
  Crepe's own「+」on a hovered grid line (centred on the table edge: half
  hidden in the header / first column) is hidden
  (`.line-handle[data-display-type='tool']`; the same line stays as the
  drop indicator of a row / column drag). Right-click › 表格 too (Typora:
  row above / below, column left / right, delete row / column; `tableMenuContext` /
  `runTableMenuAction`, header row: no row above, not deletable; a GFM table
  keeps one body row and one column). Keys (`editor-tablebreak.js` →
  `editor-table-insert.js`): Mod+Enter inserts a row under the caret's row,
  same column (Typora; it was a second line-break key); Tab in the last cell
  adds a row (Typora / Word); Enter / Shift+Enter stay the in-cell `<br>`
  (#7), but Enter at the table's very start opens a line above the table
  (see Writing between two blocks). Column edges (`editor-dom-layout.js`): a draggable edge (8 px each
  side of the line, Crepe's band; 6 px missed a real press, Air trace) shows
  `col-resize` (`hm-col-edge` on the block); a press there that moves ≥ 2 px
  sideways resizes at once (the 220 ms hold still works; only > 10 px of
  vertical movement with no sideways one cancels; a click changes nothing);
  under 宽表自动换行 (#215)
  the table stays as wide as the text: the dragged edge divides the width of
  the two columns beside it (Word), its own right edge is fixed, every column's
  width is stored and drawn as its part of the whole (`--hm-col-share`; only
  when most columns have one). Locked by `test:table-wrap-resize-ui`. Widths stay
  editor-only `colwidth` (GFM has no spelling; lost on reopen, like Typora).
  Locked by `test:table-add-ui`; `test:table-scroll-ui` checks the rest.
- **Typed tables** (`editor-table-typed.js`, pure `lib/typed-table-row.js`;
  user report 2026-12-15: `| 序号 | 功能 |`, Enter, `| --- | --- |` stayed two
  paragraphs, a blank line apart in the file, until the line was deleted in
  source mode). Typora: Enter at the end of a paragraph that is one line
  starting and ending with `|` with at least two cells
  (`^ *\|([^\|]+\|.+)\|\s*$`, its TypeMark rule) makes a table — that
  header (marks kept, a `|` inside inline code / a formula does not split),
  one empty row, no alignment, the caret in the row's first cell. Enter at
  the end of a delimiter row (`| :-- | --: |`) right under such a line (the
  two paragraphs the editor made before) joins them, aligned as written.
  The last command of `tableBreakKeymap`'s Enter chain; one undo step of its
  own (undo gives the line back); not where the container cannot hold a table
  (a list item's first line), not with a line break in the paragraph, not
  while composing. Not handled: `\|` typed in the line splits too (the
  editor's text cannot tell it from `|`). Locked by `test:typed-table-row`,
  `test:table-typed-ui` (saved bytes, cold reopen, LF + CRLF).
- **A table has its header's width** (`lib/remark-table-columns.js`,
  2026-12-23; user report: rows an AI joined with a literal `\n`, one row of
  19 cells under a 3-column header). GFM (example 7), GitHub and Typora
  ignore a row's excess cells and pad a short row; micromark's HTML does,
  mdast-util-gfm-table kept every cell. The editor drew 19 squeezed columns,
  and the first keystroke anywhere let prosemirror-tables' `fixTables`
  (appendTransaction, traced `fix-tables$`) pad every row and the header to
  19 — the save wrote 27 changed lines for one character and no check
  complained: the file matched the (wrong) editor table. Rows are cut /
  padded in the parse (editor, text stats); a row's bytes stay as written
  (ignored cells kept in the file), a key in a cell patches that cell, a
  padded cell rewrites only its row. A cell printed again (whole table)
  takes out escapes it does not need (`withFewerCellEscapes`, read in a
  one-cell table: `HAL_NAND_Reset`, not `HAL\_NAND\_Reset`). The spec
  corpus now also compares every table's cells per row with the spec's
  HTML (it had example 7 and passed: it only checked file ↔ editor).
  Locked by `test:table-ragged-ui`, `test:spec-corpus-ui`.
- **Mouse cell selection** (`editor-table-cell-drag.js`, Windows): a drag
  across cells left the first cell over Crepe's row handle, prosemirror-
  tables set a one-cell CellSelection whose DOM selection covered the press
  point, and Chromium on Windows (no text-drag delay, macOS has ~150 ms)
  started a text drag that ended the cell drag — no cells selected. While a
  cell drag is in progress a native dragstart is cancelled (capture on the
  editor root: the table node view hides events from ProseMirror, the table
  plugin stops on a dragstart that reaches the document). A right-click on
  a selected cell moved the caret; Windows opens the menu on the release,
  so 复制 was disabled: that press is prevented and the selection at the
  press is put back when the menu opens. The menu handler
  (`editor-dom-interactions.js`) keeps a CellSelection: it used to commit
  the DOM selection — for a CellSelection only the last cell's text — so
  the cells were deselected while the menu was open, on macOS too (seen
  with real OS mouse input on Windows, 2026-11-12). Locked by
  `test:context-copy-ui` (a fresh drag from a caret outside the table;
  cells still selected while the menu is open; a press ON a range
  selection drags its text, as in any browser).
- **Partial copy inside one paragraph** (`editor-copy.js`
  `copiedMarkdownContent`): `selection.content()` keeps every ancestor, so
  text inside one list item / quote / table cell serialized as `- x` / `> x` /
  a one-cell table, and md-paste (which prefers text/markdown) pasted the
  wrapper. A selection inside one paragraph copies only that paragraph's
  inline content. A whole item still copies as a list (#98: pasting it into a
  plain paragraph keeps the list), but md-paste inserts a SINGLE pasted list
  item's inline content when the caret is in another list item
  (`pasteListItemTextIntoItem`, marker-stripped source hint
  `listItemInlineMarkdown`); two or more items paste as a list. Locked by `test:list-partial-copy-ui` and
  `test:issue-151-cell-copy-ui`.
- **List markers in a rich copy** (`editor-copy.js` `replaceListLabels`,
  `restoreClonedTaskLabels`; 2026-11-22): Crepe draws each item's marker as
  an editor-only SVG label, and a copy carried it along — pasted into
  公众号 / mail every item had two bullets. The copy drops bullet / number
  labels; a task item becomes `☐ ` / `☑ ` text with `list-style-type:none`
  (plain text: the box, no `- `). A selection starting at an item's text
  clones that `<li>` without its label, so the task state is taken from the
  live item the range intersects. Locked by `test:list-marker-copy-ui`.
- **Code-block language** (`editor-codeblock-language.js`): Milkdown's picker
  only selects listed languages. Enter in its search box, or a click on the
  relabelled no-result row, sets the typed name as-is (first word, no
  backticks) via `setNodeAttribute`; the loader still highlights known
  names/aliases. DOM-level capture listeners only — the picker is a compiled
  Vue component. Locked by `test:codeblock-custom-language-ui`.
- **Spaced link destinations** (`lib/remark-spaced-link-destination.js`,
  Typora parity): `![](a b.jpg)` / `[x](my notes.md "t")` is literal text in
  CommonMark but an image/link in Typora (Zhihu/WeChat exports use titles as
  image names). A remark transform, FIRST in `remarkPluginsCtx` (before
  `remarkImageBlockWithPosition`), re-scans text nodes with Typora's TypeMark
  image/link regexes, only for destinations containing a space, and gives the
  new nodes exact source positions (text aligned to source; escapes/entities
  → skipped) so reprint keeps the authored bytes. Re-serialized nodes print
  `<a b.jpg>`. Locked by `test:spaced-link-destination` +
  `test:spaced-image-path-ui`.
- **CRLF code values** (`lib/remark-code-line-endings.js`): micromark keeps
  `\r\n` inside `code`/`math` values, but CodeMirror inserts `\n`, so in a
  CRLF file every code-block Enter failed the save check (editor `x\n` vs
  re-parsed `x\r\n`). The transform normalizes those values to `\n`; owners
  spell line breaks with the file's EOL on write. `html` values too (#203,
  Windows: a comment of several lines pasted into a CRLF file paused every
  save), and `yaml` (Windows 2026-12-18: front matter pasted at the top of a
  CRLF file, every save paused, rich-edit-not-mapped). Pasted text that
  starts with a `---` block is front matter only where a document can have
  it (`frontmatterInContext` in `editor-md-paste.js`: the caret at the very
  start, no front matter yet); anywhere else it is read as the file reads it
  there (a divider and the lines under it, Typora) — a front matter card in
  the middle has no Markdown. Locked by `test:crlf-code-block-enter-ui`,
  `test:crlf-html-paste-ui`, `test:frontmatter-paste-ui`. The YAML card's sizes are
  `em` of the document font (table = paragraph, source / edit box = code
  block; they were 0.9em and a fixed 12.5px), its source is a `div` (a `pre`
  drew a second box), the edit box is as high as its text (`field-sizing`,
  `rows` where missing): `test:frontmatter-font-size-ui`.
- **Front matter stands first, once — in the schema** (2026-12-19; user
  video: a press on the empty part of the YAML card + a small move, and the
  YAML was a paragraph, saved as `\---` / `\- dev/db`). `frontmatter` is in no
  group; only `doc` names it (`frontmatterDocSchema`: `(frontmatter block*) |
  block+`, replacing Milkdown's `doc`), so no drag, paste, drop or Enter can
  put one anywhere else. `value` has NO default: ProseMirror fills an empty
  document with the first node that needs nothing. A piece of Markdown that
  starts with `---` … `---` and does not stand at the top goes through
  `parseBelowTop` (`lib/frontmatter-place.js`): pastes, HTML from another
  window, and the parts of a long document (a part that began with a divider
  had become a second card in the middle). The card is not dragged (body or
  block handle), Enter on it opens a line under it, a drop above it goes
  under it (`dropPlace` in `editor-block-range.js`; a new drop handler uses
  it). The cause of the video: `editor-drop-text.js` read drags from INSIDE
  the document as text (a divider became `***`): now only drags from
  outside, and those no longer delete what is selected elsewhere. Locked by
  `test:block-drag-ui` (real presses, `Input.setInterceptDrags`: every kind
  of block, body / handle, LF + CRLF), `test:frontmatter-paste-ui`.
- **Theme surfaces** (user report 2026-11-23): Crepe paints a code block's
  wrapper (language row, toolbar, padding) and its floating panels with
  `--crepe-color-surface(-low)`, which were one fixed warm white / brown —
  a cream or brown slab around every code block on the Morandi themes. The
  wrapper is transparent in every theme (`.milkdown .ProseMirror
  .milkdown-code-block`, beats Crepe's lazily injected CSS), and the Crepe
  surfaces map to the theme's `--popover-bg` / `--hover-elevated`. Locked
  by `test:theme-surfaces-ui` (all built-in themes).
- **Readable controls in every theme** (user report 2026-12-12: the table
  menu's icons could hardly be seen on a dark custom theme; app.css, top:
  `--panel-*` / `--page-*`). `--crepe-color-outline` is Crepe's ICON colour
  (table / slash / link / image / code menus, block handle) as well as a few
  hairlines; mapped to `--border` every one of those icons was 1.2–1.7:1 (#33
  had fixed only the selection toolbar). It is `--icon` now. Pick by what a
  control sits ON: on a floating panel (`--popover-bg`) `--panel-muted` /
  `--panel-faint` / `--panel-selected` / `--panel-danger` (`--muted` /
  `--faint` are made for the window background, too weak on a dark theme's
  lighter panel); drawn straight on the document (code toolbar, block handle,
  fold toggle, caption) `--page-text` / `--page-icon` / `--page-muted` /
  `--page-hover` — a custom theme paints the page in its own colours while
  `--text` stays the built-in theme's, so there they come from
  `--hm-page-ink`, the theme's text colour measured on a hidden copy of the
  document's elements (`customThemes.js` `measurePageInk`, again when a
  remote `@import` arrives); a label on `--accent` is `--on-accent` (dark ink
  in the dark themes). Selected text on a dark custom theme was near-black
  (`::selection` took `--text-strong`). Locked by `test:panel-contrast-ui`
  (22 panels opened with real input × 6 built-in + 3 custom themes: icons
  3:1, text 4.5:1, shortcuts / disabled items less; `LOOKS=`, `PANELS=`,
  `SHOTS=<dir>`): a new panel gets an entry there.
- **Writing between two blocks** (`editor-block-gaps.js`; user report
  2026-12-12: nothing could be inserted between a code block and a table
  without source mode). Between two such blocks the browser put the caret
  into the table's first cell or at the START of the document. A click in a
  gap where NEITHER side is a paragraph or a heading (also above the first
  block) opens an empty line there; next to one the caret goes to that text
  (Enter there makes the line); a drag selects; a thin accent line shows the
  place after 110 ms. The text of a quote or a list does not count as a
  place to write: it is inside its block (2026-12-14: the first rule, "a
  caret fits on one side", sent a click between a code block and a quote
  into the quote; CKEditor's Magic Line also names blockquote / ul / ol).
  Between two items of one list nothing opens. The line
  has no Markdown: the click never dirties the tab, undo takes it back (the
  caret is moved beside the spot first, as its own transaction, so undo does
  not jump). Never above front matter, beside a folded section, while
  composing or read-only. It is a capture-phase `mousedown` with
  `preventDefault` only: ProseMirror skips a prevented event, open menus
  still close. Also right-click › 插入 › 空行（上方）/ 空行（下方）(Typora: Insert
  Paragraph Before / After; `data-insert-line`). The menu keeps a selected block selected (Windows selects
  an image before its menu opens; a click does on macOS): read back as a
  text range between two blocks, it lost 插入 › 空行 and offered 文本格式. Enter at the
  very start of a table (caret before the first character of its first cell)
  opens a line above it (Word / Google Docs; user feedback), elsewhere in a
  cell it is the `<br>` as before and Shift+Enter always is. Enter on a
  selected raw HTML block adds a line under it (it used to delete the
  block). Found with it: in a quote the parser ends a list after the `>` of
  the blank line under it, so a block put after that list was written with
  two blank lines above and none below (`endOf` in `reprint.js`). Locked by
  `test:block-gaps-ui` (EVERY ordered pair of the 16 block kinds, not a
  hand-picked list; a new block kind goes into its `BLOCKS`),
  `test:source-reprint-ui`.
- **Right-click › 插入** (`editor-insert-block.js`; user feedback 2026-12-15,
  Typora's Insert menu, rules read from its main.js `insertBlock`): 图片 ·
  表格 · 代码块 · 公式块 · 分隔线 · 脚注 · YAML 属性, then the two empty
  lines. The caret in a paragraph / heading: an empty line is replaced, at
  its start the block goes above, at its end below, in the middle the line
  is split and the block goes between the halves; text selected in one line
  is taken out and becomes a code / math block's content; elsewhere (a cell,
  a code block, a selected picture) after the innermost block whose parent
  takes it. The caret goes into the new block: the first header cell (table
  3 × 3, no dialog — the slash menu's size), the code, the picture's link
  box (`input.link-input-area`, Enter sets it), the YAML card's text box; a
  divider on the last line gets a line below. 脚注 follows Obsidian's
  "Insert footnote": the next number after the highest numeric label at the
  caret, its definition with an empty paragraph at the end of the document
  (before trailing empty paragraphs: one after them was written a blank line
  apart) and the caret in it. YAML is off when the document has front
  matter. Typora's 链接引用 and 内容目录 are left out (definitions are read as
  inline links; no [TOC]). One undo step each (`closeHistory`); a command,
  so its reprint is published at once (`api.insertBlock`). The menu asks
  `insertTargets(state)` which kinds fit (disabled otherwise). Locked by
  `test:context-insert-ui` (real right-clicks, every kind, saved bytes,
  cold reopen, LF + CRLF, split, selection, cell, undo, footnote numbers).
- **Footnotes** (2026-12-14, found while measuring the opening speed;
  0.14.15 and earlier): any document with a definition `[^1]: …` could not
  be saved after ANY rich-mode edit, anywhere in it (「原文件未被覆盖」 /
  「富文本与源码不一致」; the file was left alone, the edit not stored).
  Milkdown has PM nodes `footnote_definition` (a block container) and
  `footnote_reference`; the reprint skipped `footnoteDefinition` in the
  source as if it had none (`MD_SKIP_IN_DOC`), so its children never lined
  up with the editor's. Now it is a container (continuation lines indented
  four, `childFrame`; movable; tight neighbours as after a paragraph,
  `tightAllowed`). Two more pieces: `reprintVerified` went on to the next
  level only when a level printed something that did not verify, and gave up
  at the first level that could not print (the `document` level would have
  written it) — it now tries every level; and the projection reads one block
  alone, where `[^1]` without its definition is text, so a paragraph with a
  reference never matched: `projectDocument` adds a stand-in definition for
  each footnote the block uses and does not define and removes it from the
  result; a reference whose definition was deleted reads as the text `[^1]`
  (`withoutDanglingFootnotes`), as reopening the file gives. The editor
  says so too (`editor-footnote-dangling.js`, appendTransaction, Typora /
  Obsidian): once a definition is gone its references become the text
  `[^1]` (same undo step; not while an IME composes) — the footnote fuzz
  found them drawn as footnotes until a reopen showed text. The reprint
  keeps their bytes: an old reference to a label the editor no longer
  defines is compared as the characters of its authored `[^1]`, and a
  deleted definition beside a changed block is its own region (the block
  was printed whole, `\[^1]`). GFM's spec text
  has no footnote examples, so the spec corpus had none: it now carries 27
  footnote documents × LF / CRLF (`FOOTNOTES` in `test-spec-corpus-ui.mjs`).
  Locked by `test:footnote-edit-ui` (real keys, saved bytes, cold reopen),
  `test:spec-corpus-ui`.
- **Backspace at the start of a quote** (`editor-quote-backspace.js`; user
  decision 2026-12-14, Typora / Notion): the quote's first paragraph leaves
  the quote (`lift`, one level a press); the next press joins it with the
  block above, as at the start of any paragraph. Milkdown's Backspace is
  `joinTextblockBackward`, so the press depended on what stood above: the line
  went into a code block or a formula, and under a table or a picture that
  block was selected (a second press deleted it). The first item of a list
  right under a quote too (the whole list went into the quote; everywhere else
  the item becomes a paragraph). A heading or an item at the start of a quote
  becomes a paragraph first, as before. Locked by `test:quote-backspace-ui`
  (9 kinds of quote × 15 blocks above, saved bytes, LF + CRLF).
- **Selecting across blocks** (`editor-drag-select.js`, `editor-block-range.js`;
  user report 2026-12-12: pressed above a code block and released below a
  table, only lines of the code were selected; Notion, Feishu, Word take both
  blocks). A code block is a CodeMirror editor and a table selects cells: each
  kept the drag. A drag that leaves or enters one selects the whole block and
  everything up to the pointer, both ways; back in the block it started in it
  selects inside it again; a drag within one block or text to text is the
  browser's. While it is ours: `domObserver.suppressingSelectionUpdates` (a
  Chromium press rewrites the page's selection every frame) and a frame loop
  that puts ours back and scrolls at the page's edges; dispatch the selection
  BEFORE focusing the document. A press on the selection drags it; but ours
  covers the place of the press as well, and Chromium then began a drag of the
  text just selected (at once on Windows, on macOS after a moment's hold): that
  `dragstart` is cancelled.
  Such a TextSelection starts in the code / ends in the last cell;
  `blockRange` is what it means (whole blocks, also a picture / divider at an
  end, all of a quote or list) and every edit goes by it: Backspace / Delete /
  Enter, typing, IME (the keydown 229: Chromium starts no composition when
  the selection begins in a code block's frame), cut, copy (from the
  document, not CodeMirror's drawn lines), paste, dragging it elsewhere. With
  no text left on either side an empty line takes its place (they left an
  empty code block before). A right-click on it keeps it (`onSelectedBlocks`).
  Code, tables and pictures wholly inside any selection are tinted
  (`hm-in-range`). A dragged picture moves (Chromium adds its file to the
  drag: it was copied into the image folder a second time). A drag over a
  folded section keeps it folded: a boundary under it ends above it
  (`spot.above`; inside it the fold would open). Any copy across code blocks
  (also text to text, Select All) takes the code from the document
  (`materializeCopiedCodeBlocks`): the DOM clone pasted 复制, line numbers
  and only the lines CodeMirror had drawn. The page's margin
  starts no selection (as before; the block handle is there). Locked by
  `test:drag-select-ui`; fuzz with `FUZZ_PAIRS=1`.
- **List indentation** (`editor-list-indent.js`; user report 2026-12-12: a
  numbered list could not go inside a bullet list, Ctrl+[ / Ctrl+] did
  nothing in most places and never for tables / images). Milkdown's
  sinkListItem only nests under the previous item of the SAME list; the rules
  are now Typora's moreIndent / lessIndent (read from its main.js), one level
  per press, every selected item / block, children along: an item joins the
  sublist already there (its kind) or starts one of its own kind; a list's
  FIRST item goes under the last item of the list right above, of any kind;
  any block right after a list goes into its last item (empty lines between
  have no Markdown and go). Out: an item takes what follows it in its parent
  as children; a block inside an item (not its first line) leaves it with the
  blocks after it (the whole item used to leave the list); a block leaves its
  quote. Mod+] / Mod+[ are ours everywhere, also in tables (Milkdown's
  next / previous cell; Tab does that); in a code block CodeMirror keeps
  them — right-click › 缩进 (`api.listIndent`) indents the block. Tab indents
  only in a list (a paragraph still gets spaces); Shift+Tab never takes the
  focus out of the document. `1. ` / `- ` typed at the start of an item of
  the other kind changes that item (Notion, Feishu; one undo gives the text
  back); Mod+Alt+7 / 8 in a list convert its level. Built from
  ReplaceAroundSteps that move the list's tokens, so text, nodes and the
  selection stay. Source: a block that moved keeps its authored bytes,
  re-indented (`movedText` in reprint.js, level `minimal` only: table
  columns, fences, markers, a loose list's blank lines, the blank line above
  it); moved, not copied (no more of it than the source had). Locked by
  `test:list-indent` (the report's cases + random documents),
  `test:list-indent-ui`; fuzz with `FUZZ_INDENT=1`.
- **Source-mode caret** (`editor-source-caret.js`, `textarea-metrics.js`;
  user report 2026-12-12: "Enter needs two presses", clicks seemed not to
  land). Source mode hides the native caret and draws its own from a mirror
  of the textarea. Chromium reports a COLLAPSED range on an empty line, or at
  the start of a soft-wrapped row, at the end of the line before: the real
  selection was right, the drawn caret one line up. `mirrorCharRect` measures
  the character AFTER the offset (surrogate pairs whole); never measure a
  mirror with a collapsed range. At a soft wrap one offset has two places:
  the last click / arrow / End decides. The split-scroll offsets use the same
  measure. A click on the right half of a line's first character goes after
  it (native; an earlier snap pulled it to the line start). After a mode
  switch the restore retries stop at the user's first wheel / press / key in
  the pane (a scroll right after the switch was taken back). Locked by
  `test:source-caret-ui` (native caret pixels from a screenshot vs the drawn
  one: empty lines, wraps, random clicks, keys; LF + CRLF).
- **Code-block wrap** (`lib/code-wrap.js`; user report 2026-12-15: a long
  JSON line could only be read by scrolling sideways): Settings › 外观 › 代码块
  › 代码块自动换行 = `settings.codeBlockWrap`, ON by default (Typora:
  Preferences › Markdown › 代码块, `noLineWrapping: false`). CodeMirror's own
  wrapping class (`cm-lineWrapping`, what `EditorView.lineWrapping` adds)
  through a FUNCTION in `contentAttributes`, part of the CodeMirror feature's
  `extensions`: read on every update, so a block created later takes the
  current value, and `setCodeBlockWrap` (useSharedPrefs) reaches the open
  blocks with an empty dispatch each (`EditorView.findFromDOM`; Milkdown's
  code block forwards nothing for an update without a change). Folded blocks
  are measured again (`hm-code-wrap-changed`). View only. Locked by
  `test:codeblock-wrap-ui`, `test:settings-view-ui`.
- **Code-block fold** (`editor-codeblock-fold.js`): view-only toggle added
  from outside into Crepe's Vue toolbar `.tools-button-group` (first child;
  a MutationObserver re-adds it, and every DOM write is change-guarded or the
  observer loops). Blocks under 8 lines and preview-only (Mermaid) blocks hide
  it; folded = `.codemirror-host` max-height of the measured first 5 lines,
  still scrollable (`overflow-y:auto`), + a footer-style `.hm-code-fold-bar`.
  Code and bar are one surface (user screenshot 2026-11-23: scrolled to the
  end, the editor's rounded bottom + margin showed as a light gap and the
  scrollbar made the code ~11 px narrower than the bar): no scrollbar, the
  folded `.cm-editor` has no bottom margin / border / radius, the window's
  top corners are rounded, the bar continues the side borders with a fade
  (`::before`) over the last visible line.
  Focus entering the CodeMirror unfolds and scrolls the page by the window's
  scrollTop so the clicked line stays put. Toolbar button
  CSS must out-specify Crepe's `.tools .tools-button-group button`. Locked by
  `test:codeblock-fold-ui`.
- **Yuque exports** (`<font style=…>` everywhere, breaks inside `<font>`,
  nested lists as blank + 4 spaces = indented code): the list-slot
  fingerprint (`source-structure-fingerprint.js`) follows micromark — a line
  4+ columns past its item (or the margin) is never a slot, `2.`/bare marker
  right after top-level paragraph text or indented code is paragraph text,
  and lazy/indented continuation lines do not split a list group. Milkdown's
  default `strong`/`emphasis` stringify handlers skip attention encoding
  (`**foo.**abc` reparses as literal `**`); `remark-text-handler.js` swaps
  in the CJK-friendly ones (encode `&#x61;`) keeping `node.marker`, and the
  reprint segment printer includes a neighbour ending/starting with a
  delimiter. Locked by `test:yuque-export-edit-ui`, `test:remark-text-handler`,
  `test:source-structure-fingerprint`, `test:source-reprint-ui`.
- **Large-doc sync cost** (2026-10-23): one rich→source sync used to parse
  and serialize the whole file several times. The serializer in
  `serializerCtx` is memoized per document (and per serializer-style
  object). The sync listens to Milkdown's `updated`, not `markdownUpdated`:
  Milkdown serializes the whole document for markdownUpdated listeners on
  every 200 ms pause, even while a heavy document's sync is deferred; the
  handler serializes only when the pipeline runs now. A verified candidate's mdast seeds the
  reprint `parseSource` cache (`rememberParsedSource`; a unified processor is
  `typeof 'function'`, not 'object' — the cache never hit before). An
  unforced flush returns at once when the live doc is the exact document the
  Coordinator snapshot (or a passed committed-baseline flush check) was
  proven for (identity or `Node.eq`). `pointerdown` marks an edit without a
  block key (the selection has not moved yet). The dirty-reconcile timer
  (260 ms after a DOM mutation) does not flush while a markdownUpdated
  callback is still coming or deferred (`isMarkdownSyncPending`, capped at
  3 s because Milkdown never delivers addToHistory:false transactions): it
  used to run the full reprint between keystrokes and defeat the heavy-doc
  idle deferral (4 s of 11 s on Windows). Never write `X:has(...) <descendant>` rules over the
  editor content: Chromium restyles every match in the document on any
  child class change (was 50 000 restyles per click on a Yuque export).
  Incremental parse (`lib/source-reprint/incremental-parse.js`): the
  reprint base and the verified candidate are parsed by reparsing only the
  changed top-level blocks of a cached neighbour (3 entries per editor) and
  reusing the rest (mdast positions shifted, ProseMirror nodes reused). The
  window is cut only where micromark's state is empty (after a real
  paragraph + blank line, a heading or a thematic break) and must END in the
  same kind of closed block in its own parse (an unclosed fence/`$$`/HTML
  block falls back). Always full: any `]:` in the text (definitions are
  global and remark-inline-links deletes them), a file starting with
  `---`/`+++` (an unclosed frontmatter fence turns every later list into
  paragraph text), BOM. `areSourceDocumentsEquivalent` memoizes each
  top-level node's semantic form (WeakMap) and replays the doc-level steps
  (drop empty top-level paragraphs, image units, merge adjacent same-kind
  lists); path-bound or unknown options take the full comparison. Large
  docs (> 100 000 content size) stay deferred while typing even though the
  sync is now fast. `VITE_HM_SYNC_SELF_CHECK=1 npm run build` re-checks both
  against the full computation on every sync (toast on difference); run the
  regression/fuzz with it after touching either. Locked by
  `test:incremental-parse-ui` (seeded random edits, chained splices).
  Measurements, design and the remaining list: `docs/performance-large-doc.md`
  (2026-10-23 archive); benches in `scripts/perf/`.
  Incremental serialization (2026-10-24, `lib/incremental-serialize.js`,
  inside the memo serializer): the document is kept as segments of
  top-level children (runs of adjacent lists never split — bullets
  alternate) holding their in-context text; an edit serializes a window
  (changed segments + one unchanged neighbour each side) and splices the
  middle only when the window output starts / ends with the neighbours'
  cached text, else full. The tail segment keeps the final newline
  (Milkdown's empty-last-paragraph `<br />` rule reads the LIVE view's last
  child). Only the live document (`isPrimary`) or a document sharing half
  its nodes with the base may rebase/bootstrap — the sync also serializes
  one-block helper docs and freshly parsed docs. Heading-id-only twins reuse
  the bytes and re-key the base (`adoptEquivalent`). Wide middle segments
  are re-split at idle time. Self-check build compares every result;
  normal builds verify one in 100 at idle and disable on mismatch. Locked
  by `test:incremental-serialize-ui` (random edits, fixture + optional
  `HM_INCREMENTAL_SERIALIZE_DOC`). Bench for the user-facing operations
  (tab switch, typing, Backspace, Bold/Italic, heading level, scroll;
  `PROFILE=1`, `TIMELINE=1`): `scripts/perf/bench-heavy-ops.mjs`.
- **Cloud sync review + roadmap**: [`docs/cloud-sync-review.md`](./docs/cloud-sync-review.md)
  (2026-10-29) — current behaviour, the data-safety audit (`node
  scripts/audit-sync-safety.mjs`, `scripts/audit-sync-dirty-tab-ui.mjs`; 7
  risks incl. an unsaved-tab overwrite that loses the other device's edit),
  industry research and the P0–P3 plan. Update its log when sync changes.
- **Sync data safety (P0, 2026-10-29)**: the engine never overwrites,
  deletes or conflict-replaces a local file that is (a) open in a tab with
  unsaved edits — the renderer passes `dirtyPaths` with every `sync:run`
  (`useSyncWorkspaces` `getDirtyPaths`) → `busyPaths` — or (b) changed
  since the scan (`localStillAsPlanned` re-hashes right before the write;
  a throttled run can sit between plan and write for 20 min). Those paths
  are `deferred`: state / manifest left exactly as before, so the next run
  sees a conflict. (P0 held deletions / conflicts in automatic runs; since
  P2 they run — see Automatic sync below.) Conflict copies are
  `name (冲突副本 <host> <YYYY-MM-DD HHmm>).md` (`sync/conflict-name.js`,
  host name via `deviceLabel`), never an existing name, never overwritten.
  Uploads record the hash of the bytes actually sent. A lost manifest race
  is tagged `manifestChanged` and `SyncService.run` re-plans (3 tries).
  Save over an external change (`useFileOps` `saveOverExternalChange`):
  three-way merge (`lib/three-way-merge.js`, node-diff3; base = the tab's
  `savedContent`), merged text shown in place (`adoptDiskContent`, shared
  with the external reload); overlapping edits keep the disk version and
  save the editor text as a conflict copy the tab moves to. Saves are atomic
  (`writeFileAtomic`: copy with metadata — `/bin/cp -p` on macOS keeps
  Finder tags — write, fsync, rename; hard links / failures write in place;
  Windows replaces a file held open by moving it aside first). Temp files
  (`*.hmtmp`, the sync's `.<pid>.<uuid>.tmp`) never sync. Locked by
  `test:sync-safety`, `test:atomic-save`, `test:save-external-merge-ui`,
  `test:sync-auto`, `test:autosave-ui`; `npm run audit:sync-safety` reports
  the remaining risks.
- **Local version history + 最近删除 (P1, 2026-10-29)**: `main/history/`
  (`history-store.js` pure: `userData/history/objects/<sha>.gz` stored once
  per content, `index/<hash>.json` per file, `deleted.json`;
  `history-service.js`: hooks + IPC `history:*`). It always keeps the version
  ABOUT TO BE REPLACED: `fs:writeFile` → `recordBeforeSave` (≤ 5 MB, one per
  5 min per file (Obsidian), forced when a save removes > 30 % of the text), `fs:delete`
  → `recordBeforeTrash`, the sync engine → `keepLocalVersion`
  (`sync-overwrite` / `sync-delete`, ≤ 100 MB; local deletions no longer go
  to `<folder>/.horsemd/trash` — that is only the fallback when the history
  cannot keep the bytes), `history:restore` keeps the current file first.
  `fs:rename` moves a file's / folder's history. Retention: all < 1 h,
  hourly < 1 day, daily < 30 days, weekly up to `historyRetentionDays`
  (30/90/365, Settings › 通用 › 保存与恢复, `SaveRecoverySettings.jsx`); pinned never pruned; 1 GB cap, oldest
  first; unreferenced content collected after a minute (re-used content is
  touched). The root is resolved lazily (after --user-data-dir). Renderer:
  `HistoryDialog` / `DeletedFilesDialog` (opened via `lib/history-ui.js`
  events; file-tree / tab context menu, commands `file.history` /
  `file.deleted`, hidden when `window.api.historyList` is missing — mobile).
  Locked by `test:history-store`, `test:history-ui`; the audit is 0 risks.
- **Sync throttling** (`main/sync/request-pacer.js`): S3/WebDAV requests go
  through a per-provider pacer — 429/503 retried (Retry-After or jittered
  backoff, 8 attempts, re-signed each time), the request gap doubles per
  throttle and decays on success. A sync stopped half way left uploaded
  objects without a manifest; the engine now adopts an existing object with
  identical bytes on a create-only conflict. 数据胶囊 (measured 2026-10-23)
  limits only PUTs: ~200, then every PUT is 429 for ~20 min with no
  Retry-After. After the short retries the pacer probes every 2 min (up to
  45 min) and reports `{locked, resumeAt}` via `onThrottle` → `sync:progress`
  → Settings › Sync; after a lock, PUTs stay ≥ 10 s apart. Write and read
  gaps are tracked separately (reads are never slowed by upload throttling).
  Pause / continue / stop (`sync/sync-control.js`, IPC `sync:control`): the
  engine checks the control between files; the pacer sleeps through it, so a
  stop ends a throttling wait at once. A stop commits the completed part
  (manifest first, quick retries only, then local state — the two must agree,
  else the next sync would take new local files for remote changes); if the
  manifest cannot be written, nothing is recorded and the next run resumes by
  adopting identical objects (also for modified files, If-Match 412).
  Locked by `test:sync-throttle`, `test:sync-control`, `test:sync-throttle-ui`.
  Empty folders (`scanLocalEmptyDirs`, `buildDirPlan`, manifest/state
  `dirs`): only leaf folders with nothing in them are tracked; S3 writes a
  zero-byte "path/" marker (`createDirectory`), WebDAV a collection. A folder
  that holds (or receives) files is just forgotten (`forgetDir`) — never
  deleted. `removeDirectory` deletes only after a listing / PROPFIND shows it
  empty: 数据胶囊 deletes "folder/" RECURSIVELY (all objects under it, even
  without a marker), and WebDAV DELETE on a collection is recursive too.
  Locked by `test:sync-empty`.
  Requests (#161): every provider request goes through
  `sync/sync-request.js` (in SyncService): a deadline over the WHOLE
  exchange (60 s + bytes at 32 KB/s; the body is read there) — before, a
  request the service never answered kept the folder locked ("这个文件夹正在
  同步") until restart. With --horsemd-input-trace each request is logged
  (method, credential-free URL, status, bytes, ms; never headers). Renderer
  `useSyncWorkspaces.run` refuses a second start and only the starting call
  clears busy; the plan's confirm is disabled while busy; `sync:status`
  restores the busy state in a reloaded / reopened window (progress falls
  back to `sendToRenderer`). Locked by `test:sync-request`,
  `test:sync-issue-161-ui`.
  Trash copy + system files (#161 follow-up, `sync/sync-ignore.js`): a
  cloud file is backed up to `.horsemd/trash/<stamp>/` before it is deleted
  or replaced — by S3 server-side copy (`S3Provider.copy`, CopyObject;
  nothing downloaded) when the copy's ETag equals the planned revision,
  else download + sha256 compare + upload as before (WebDAV always).
  数据胶囊 (measured 2026-10-25) ignores `x-amz-copy-source-if-match` and
  answers a missing source with 200 + empty ETag, so only the ETag
  comparison counts. `.DS_Store` / `._*` / `Thumbs.db` / `desktop.ini` never
  sync (by file name; other dot files do); one in the cloud is deleted
  there without a trash copy, hidden from the preview list and not counted
  as a deletion; a folder holding only those is an empty folder (and is
  removed with them). Locked by `test:sync-trash-copy`.
  Renamed / deleted folders (2026-10-27): a file deleted on another device
  takes the local folders it leaves empty with it (`removeEmptiedParents`,
  rmdir only, system files ignored) — before, the old folder stayed empty,
  the next sync uploaded it as a new empty folder and it came back on every
  device. Right after the deletions (before any upload), cloud folders
  emptied by this run's deletions are removed too — later, a case-insensitive
  WebDAV server put Notes/a.md into the still-present notes/
  (`removeEmptiedRemoteParents`, deepest first,
  via `removeDirectory`'s emptiness check, best effort): WebDAV collections
  and 数据胶囊's automatic "folder/" objects stayed behind. Tracked empty
  folders are skipped (the folder step recreates / keeps them). Locked by
  `test:sync-empty` §8.
  Moves / renames (2026-10-27): there is no rename operation — a move is a
  delete of the old path + an upload of the new one. Deletions run FIRST
  (`prepare` sorts them ahead): on a case-insensitive disk a case-only
  rename (notes/ → Notes/) is a download and a delete of the SAME file;
  download-first moved the only copy to the trash and the next sync spread
  the deletion everywhere. Locked by `test:sync-move` (13 scenarios: moves,
  case-only renames, concurrent edit / new file / different moves on the
  other device, swaps; `HM_SYNC_MOVE_WEBDAV` + `_ROOT` run them against a
  real server, e.g. WsgiDAV, and check its disk); end-to-end checked with two
  HorseMD instances on 数据胶囊 and Windows ⇄ macOS on 七牛.
  WebDAV workspace prefix (2026-10-27): `HorseMD/<id>` was never created, and
  a standard server (Apache, WsgiDAV, Nextcloud) answers 409 to PUT / MKCOL
  under a missing collection — every new WebDAV workspace failed its first
  sync with「上传失败（HTTP 409）」. `ensurePrefix` creates it once per
  provider. The mock servers accepted anything; `test:webdav-apache` now
  covers a prefixed new workspace on real Apache.
  七牛 (#161, measured 2026-10-26 with a real bucket): every download
  carries `content-disposition: …filename="<key>"` with the key's Chinese
  as raw UTF-8. Electron's `net.fetch` throws on that header inside its own
  listener (uncaught, swallowed by the process guard) and never settles, so
  every Chinese-named download hit the 60 s timeout. Sync requests use
  `sync/electron-request.js` (`net.request`, raw headers → non-Latin-1
  values passed on as UTF-8 bytes, `cache: 'no-store'` — net.fetch served
  manifest GETs from the HTTP cache); do not switch back to net.fetch.
  七牛 also writes ETags as `&#34;…&#34;` in XML, so both XML parsers use
  `htmlEntities: true` (numeric references; `&amp;` still decoded once).
  Locked by `test:sync-electron-request` (bare Electron + raw server).
  Automatic sync — 无感同步 (P2, 2026-10-29; `hooks/useAutoSync.js`):
  `settings.syncAuto` default ON (SiYuan), `syncAutoMinutes` ∈ 5/15/30/60
  (default 5) is only the fallback check. Triggers per bound folder: a save
  inside it (`hm:file-saved` from `useFileOps`) → 30 s after the last save,
  at most 2 min after the first unsynced one (数据胶囊 PUT budget); start
  (+10 s); focus / visibility when the last run is > 60 s old; the fallback
  interval. One pass at a time. `sync:run` `{ automatic: true }` (`safeOnly`
  is the old name): deletions and conflicts RUN (recoverable from P1
  history); brakes return `{ needsConfirmation, reason }` and touch nothing:
  `remote-reset`, `mass-delete` (`massDeletion`: > 50 % of tracked files
  and ≥ 10, or ≥ 100; deletions whose content reappears = moves, not
  counted). A folder that waits shows `SyncAttention` under it in Settings ›
  云同步 (what happened — `counts` from the remote-reset preview: files here /
  in the cloud — and the choices: re-upload, use the cloud's files only when
  it still lists some, review the deletions, stop syncing; each opens the
  confirmable plan); the first one scrolls into view, so the status bar's
  需要确认 lands on it. A one-line status with the choices behind the
  双向同步 icon told users nothing (mini 2026-10-29: a cleared 数据胶囊
  workspace). Manual 双向同步 runs without a preview unless it is a mass
  deletion (the brake is automatic-only, so a confirmed run goes through).
  Both-sides edits of a text file (`sync-base.js`: last-synced content per
  file in `userData/sync/base/<ws>`, backfilled after a commit) merge with
  `shared/three-way-merge.js`; otherwise a conflict copy. Results carry
  `merged` / `conflicts` (copies made) / `deferred`. Toasts: first error of
  a streak only (SiYuan), one per brake situation, merged / conflict counts.
  Auto-save is 3 s when auto sync is on and a folder is bound
  (`autoSaveDelay || 3`). Status bar `SyncStatusItem` (同步中 / 需要确认 /
  同步出错 / 已关闭 / 已同步 HH:MM; click → Settings › 云同步). The scan
  reuses hashes of files whose size + mtime did not change
  (`local-files.js` cache).
  An automatic run is first a CHECK and shows nothing (user report
  2026-12-13: 同步中… came up every few minutes and on every return to the
  window, with nothing to sync). `busyRoot` = any run (gates a second start,
  `isBusy`); `activeRoot` (`useSyncWorkspaces`) = worth showing: started by
  the user, or an automatic one with `total > 0` / a throttle wait — the
  status bar, the 云空间 title and Settings (spinner, disabled buttons) use
  only that. `started` events carry `automatic`, `sync:status` has `checking`
  (a window opened meanwhile). Since the buttons stay usable during a check,
  the user's own sync waits for it instead of「正在同步」(renderer `run` and
  main's `runs`, across windows); a second manual start is still refused.
  Manifest reads (`shared/sync/manifest-cache.js`): a run read it twice
  (`engineFor` looking for the workspace's cloud path, then the engine); the
  first read is handed to the engine (`manifestRead`, first plan only), and
  it is a conditional GET (If-None-Match, kept in memory per connection +
  prefix): 304 = nothing downloaded. An idle check = the key-file probe + a
  304. A 304 must never hide a change: only bytes a GET returned are kept;
  not when the object was written < 2 s before the answer (Date -
  Last-Modified; an ETag of second + size can repeat) or the service sends no
  dates; a full read once an hour; 404 stays "cleared"; a service that
  refuses the condition (403 …) is read again without it. Not yet measured on
  real 数据胶囊 / 七牛 (falls back to a full read there if unsupported).
  Locked by `test:sync-auto` + `test:auto-sync-ui` (`__hmAutoSyncTick`,
  `__hmAutoSyncSaved(path)`), `test:sync-manifest-read` (Apache, MinIO,
  plain + encrypted, odd servers).
- **Sync services (2026-11-03)**: 云同步 › 云端连接 starts from a service
  gallery (`SyncConnections.jsx`, catalog `lib/sync-providers.js`): 坚果云,
  数据胶囊, 七牛云, Cloudflare R2, Nextcloud + 其他 WebDAV / 其他 S3 (the full
  forms, `SyncConnectionForm.jsx`). Layout (redesign 2026-11-04, macOS
  互联网账户 / Raycast): one card per view, rows split by hairlines — the
  services as a list (each service's own logo on a white tile in both
  themes — `assets/providers`, sources in its README — name, one line,
  WebDAV / S3 badge),
  the service form as label | input rows with the buttons bottom right
  (取消 · 测试并保存; 使用完整设置 bottom left), saved connections one row
  each. Each entry is protocol + `build(values)`
  (fixed endpoint / region / client id) + `parse(connection)` (null = the
  service form cannot show it exactly → full form, never rewritten) +
  `matches` (recognize an older connection by address). Connections store
  `provider` (display only; update without it keeps it). `connections.js`
  keeps entries of unknown types on every write (a newer HorseMD's GitHub
  connection survives an older version). Measured 2026-11-03: 数据胶囊
  needs User-Agent `rclone` (empty → 401), region us-east-1; 七牛 endpoint
  `s3.<region>.qiniucs.com`, a wrong region → 400 IncorrectRegion. The S3
  provider is path-style only (no 阿里云 OSS yet). Service-form errors name
  the field (region / keys / client / network) and show only the server's
  `HTTP …` code. Locked by `test:sync-providers`, `test:sync-providers-ui`
  (real accounts with `HM_QINIU_*` / `HM_CSTCLOUD_*` env only).
- **End-to-end encrypted sync (2026-11-20)**, step 1 of the official paid
  sync (`docs/official-sync-design.md`; user decision: app free, revenue from
  our own sync): `EncryptedProvider` (`src/shared/sync/encrypted-provider.js`)
  wraps any provider (rclone crypt model). Random 32-byte master key wrapped
  by the password (PBKDF2-SHA256 600 000, random salt, AES-GCM) in the plain
  `.horsemd/encryption.json` with a key check; HKDF content key (AES-GCM,
  `HMX1` + nonce, not path-bound so cloud-trash copies work) and name key
  (whole path → `o/<hmac>`, trash `t/<stamp>/<hmac>`; no folders, names or
  manifest fields visible). Empty folders live only in the encrypted
  manifest; `list()` is empty. Every instance checks the key file before its
  first request (`KeyChangedError`: a replaced / missing key never looks
  like an empty workspace). Settings (2026-11-20, `SyncEncryption.jsx`):
  端到端加密 when a folder first goes to the cloud (password ≥ 8, twice);
  an encrypted cloud workspace is listed as such and joined with its
  password (checked before the folder changes); the unlocked key lives in
  the credential store as `e2ee:<workspaceId>` (removed on stop syncing);
  修改加密密码 rewraps only (other devices are not asked). `SyncService`
  checks the cloud key file before every run: no key here / replaced /
  missing → `SyncLockedError` → `{ needsConfirmation, reason: 'e2ee-…' }`
  (preview: `status`), nothing written, the folder shows `SyncUnlock`. A
  folder registered unencrypted whose cloud copy is encrypted stops too
  (never plain text); one synced before in plain text cannot switch. Found
  on the way: Apache marks the ETag of a file changed within the last
  second weak (`W/"…"`), which the WebDAV provider kept as `W/"…` — every
  If-Match within that second failed (the connection check: PUT then a
  conditional DELETE). `normalizeEtag` + one retry after 1.1 s when the
  file is still at that revision (`stillAt`); `test:webdav-apache` now runs
  Apache multi-process (`-X` made every request wait seconds and hid it).
  Locked by `test:sync-e2ee`, `test:sync-e2ee-service` (real Apache, S3
  mock and real MinIO when installed, several devices;
  `HM_E2EE_REMOTE_DAV=<url>` runs it against another machine's server),
  `test:sync-e2ee-ui`, `test:mobile-sync-api` (the phone's window.api lists
  every desktop sync method: 修改加密密码 and the unlock box once said
  「当前平台暂不支持加密同步」on phones). Manual: two machines through one
  DAV (`scripts/test-sync-e2ee-cross-machine.mjs`, mini ⇄ Windows);
  phones (debug build with its own package):
  `scripts/test-sync-e2ee-phone.mjs` (API) and
  `scripts/test-sync-e2ee-phone-ui.mjs` (Settings › 云同步 by touch input).
- **HorseMD 同步 — our own sync service (2026-11-20, prototype, not
  deployed)**: contract `docs/official-sync-api.md`, design
  `docs/official-sync-design.md`. Account service `server/` (Node 22, only
  built-ins + the repo's @smithy signer; `node:sqlite`; `npm run
  account:dev`; admin CLI `server/admin.mjs grant|revoke|show`): email +
  6-digit code login (no password), HMAC access tokens (1 h), rotating
  refresh tokens (a reused one ends the session), plans (`standard` 1 GB /
  5 MB / 30 d, `plus` 10 GB / 200 MB / 365 d), usage measured per prefix,
  STS AssumeRole session policy limited to `users/<uid>/` (no plan + data /
  over quota → read-only), Paddle Billing webhook (signature, idempotent).
  App: connection type `horsemd` (`connections.js`,
  `shared/sync/official-account.js`): the credential store holds only the
  refresh token (renewals serialized); `S3Provider` takes a `credentials`
  provider (session token) and `beforePut` (read-only / per-file limit);
  a run renews credentials older than 15 s, so an ended plan is read-only
  on the next run. Settings: HorseMD 同步 heads the service list
  (`SyncOfficial.jsx`), its folders default to 端到端加密. Public builds
  hide it (user decision 2026-11-22, v0.14.5): shown only with
  `HM_OFFICIAL_SYNC=1` at build time (TestFlight / test builds), with
  `HORSEMD_SYNC_SERVER` (tests), or once the device has a horsemd connection
  (`SyncService.officialSyncEnabled`, IPC `sync:officialEnabled`). Test
  deployment: `https://sync.yangsir.net` (Dell service + MinIO behind the
  Huawei Cloud nginx; the website's 账号 link is off until launch). The engine no
  longer rewrites an unchanged manifest (a pull of a read-only cloud works;
  one PUT less per run). Website: `website/account.html` (login, plan,
  usage, Paddle checkout when configured; `?api=` for a local service).
  Locked by `test:official-sync` (service + MinIO + 2 devices + 2 accounts
  + webhook), `test:official-sync-ui`, `scripts/test-website-account.mjs`
  (headless Chrome), `scripts/test-official-sync-phone.mjs` (Huawei).
- **Phone cloud sync (2026-11-15)**: the sync engine lives in
  `src/shared/sync/` on injected platform adapters (contract:
  docs/mobile-cloud-sync-architecture.md §6); desktop wraps it with
  `src/main/sync/node-platform.js` (unchanged behaviour), phones with
  `platform/mobile-sync/` + native `HorseHttp` / `HorseSecureStore` /
  `HorseDevice` (`platform/native-sync.js`). Phones sync only the `HorseMD/`
  library, only in the foreground (start, resume after 60 s, 30 s after a
  save, 5-minute fallback), keep secrets in Keychain / Keystore, state in
  Library/NoCloud / Data (not backed up), and have no local history
  (`.horsemd/trash`). Tested on the Android emulator against a local WsgiDAV
  with desktop interop (§7).
- **云空间 (Cloud space, 2026-10-29)**: the file pane is `SidebarPanes.jsx`
  — 工作区 above 云空间, each the same `Sidebar.jsx` tree (`variant:
  'workspace' | 'cloud'`) with its own expanded folders / rename / drag
  state. 云空间 lists every registered sync folder (also ones not in the
  workspace); the workspace marks them ☁; a cloud root's menu has 加入工作区
  / 云同步设置… / 停止同步 (window.confirm, deletes nothing). Titles fold the
  section, the line between drags (double-click resets); both remembered in
  `localStorage horsemd.sidebarPanes.v1`. The title status is
  `lib/sync-status.js` `syncSummary` (shared with the status bar). Folder
  watchers have owners: main keeps one watcher per folder until every
  owner ('workspace' default, 'cloud') stopped — a stop + restart when a
  folder left the workspace missed the first new file. Without cloud sync
  (mobile) only the workspace tree shows, as before. Tests find a row with
  `.sidebar[data-variant=…] .tree-row` when a folder is in both. Locked by
  `test:cloud-space-ui`.
- **Editable inline HTML spans** (`editor-html-span.js`, 2026-10-23, Typora
  parity; 2026-10-31 extended from font/span to `lib/html-span-tags.js`:
  kbd u ins del s strike b i strong em sub sup small big samp var cite dfn
  abbr q tt time bdi bdo — `<kbd>Esc</kbd>` was a locked atom, editable only
  in source mode; `<a>`, `<mark>` (highlight colours), `<img>`, ruby stay
  raw). Nested pairs: the OUTER pair is the span, inner pairs go back to raw
  html (a typed tag inside a span stays raw too, `editor-html-input.js`);
  adjacent `<kbd>`/`<q>` pairs alternate the mark's `part` attr (derived from
  the source) so `<kbd>Ctrl</kbd><kbd>V</kbd>` stays two keys; font/span/b…
  still merge (Yuque's break-only `<font>` relies on it). `part` follows
  edits (`createHtmlSpanPartPlugin`: re-derived in touched text blocks —
  typing `+` between two keys left part 1 that no parse gives → mismatch;
  a deletion that brings two equal keys together gives the right one the
  other part, so they stay two keys). Keys edit like inline code
  (`editor-html-token-editing.js`, kbd/samp/var/tt only; Obsidian/Typora
  parity, Air trace 2026-11-01: after `<kbd>Esc</kbd>` + Enter + Backspace
  every typed letter went into the key): the mark stays inclusive (font/u
  continue at their end like bold), but at a key edge the caret is OUTSIDE
  unless the user went in — the side is the stored marks
  (appendTransaction; an edit inside or a same-spot selection reset keeps
  it), ←/→ first cross the edge, a click on the key's box enters; grey
  `<kbd>` `</kbd>` widgets show while inside (`marks: []`, clickable: they
  push the key aside, so a second click lands on one and must keep the
  caret in the key — clicks toggled them before); the DOM caret is put on
  the state's side (IME composes there). A typed opening tag of an editable
  pair stays text until its closing tag (`editor-html-input.js`). Export
  strips the widgets. Locked by `test:kbd-edit-ui`. `keysJoinedBy` (the
  part flip that keeps two keys a deletion brought together apart) needs
  something that was not the key in the deleted range: a Delete inside
  ONE key split it (`<kbd>En|ter</kbd>` → `<kbd>En</kbd><kbd>er</kbd>`,
  user report 2026-11-27). Removing a tag in rich mode
  (`editor-html-span-commands.js`): right-click inside a span → 去掉下划线 /
  去掉 <tag> (the whole run), Mod+U toggles `<u>` (Typora; not over another
  span — one html_span per text). Locked by `test:inline-tags-ui`. Inline code is the same
  kind of TOKEN since 2026-11-22 (user report: arrows into inline code
  showed no backticks — only a click did, its start could not be typed at,
  editing a key name with a Chinese IME went wrong): one plugin
  (`editor-html-token-editing.js`) gives both the edge side, ←/→ crossing,
  clicks at either edge and the delimiters while inside (backticks /
  grey tags, for mouse and keyboard alike); `editor-inline-code.js` only
  turns a typed `` `x` `` into code. A backtick typed at the code's end
  inside leaves it; elsewhere inside it is a literal backtick. IME:
  ProseMirror ends a composition whenever stored marks are set while it
  runs (`updateStateInner`), and hands composed text to handleTextInput —
  setting the side then tore every word apart (inline code `ab` →
  `aabab`; a key's second word after the key). Nothing touches the state
  while an IME composes (or 150 ms after); composed text stays
  ProseMirror's transaction, given the code mark when the browser composed
  it inside the `<code>` at its end (inclusive: false), and the side is read
  from the DOM caret on compositionend — except after a composition that changed nothing (Esc): Chromium on Windows leaves the DOM caret across the edge then (Microsoft Pinyin, 2026-11-27: the next word went outside the code), so the side the composition started on is kept and the DOM caret put back at once. At a token's end with the caret outside, ProseMirror starts a composition by drawing a mark cursor (`view.cursorWrapper`, an `<img>` after the token, DOM caret after it); the plugin view's caret placement runs after that (`updatePluginViews` follows `selectionToDOM`) and must leave it: moving the caret to "after the `<code>`" made Chromium compose into the code's text, and every word typed after inline code that ended a line became code (user report 2026-11-28, Rime and Microsoft Pinyin; a CDP composition on macOS shows it too). Locked by `test:token-edit-ui`. A balanced `<font …>`…`</font>` / `<span …>`…`</span>` pair inside
  one phrasing parent (paragraph/heading/cell/strong/…; never at block level)
  becomes an `hmHtmlSpan` mdast node → the `html_span` mark (attrs: exact
  open/close tag bytes), so Yuque text takes a caret and partial selections
  instead of being one locked atom. Pairs with no visible text (anchors,
  Yuque's `<font>  \n</font>`), nested same-kind pairs and unbalanced tags
  stay raw html. Stringify prints open + phrasing + close; a break inside
  stays `  \n` (the close tag then starts the next line, as Yuque writes it).
  Milkdown's `#moveSpaces` moves edge blanks out of EVERY mark run, so: the
  validator and reprint compare blanks without strong/emphasis/link/html_span
  (run-wide, not just edges) and ignore line-start blanks after a hard
  break; reprint prints those line-start blanks via a U+E000 stand-in
  (`&#x20;` at a line start, a space after the open tag); reprint keeps
  html_span on a break only when it is the break's only mark; edge blanks
  split from a span run drop the span. Adjacent identical spans merge in PM
  (an edited block may print `<font a>x</font><font a>y</font>` as one).
  `diffSequences` resynchronises in a window when the LCS table would be too
  large (it used to reprint every block between two distant changes).
  Locked by `test:html-span-edit-ui`, `test:yuque-export-edit-ui`.
- **Typed HTML tags** (`editor-html-input.js`, Typora parity): typing the `>`
  of a tag (or `-->`) in rich mode replaces the raw text — back to the
  matching `<name …>` for a closing tag — with the editor's own parse of it
  (html atom / editable `<font>`/`<span>`), keeping the surrounding marks.
  Before, typed tags stayed text and saved as `\<tag>`. Skipped: inline code,
  code blocks, mixed marks/atoms, a block tag (`<div>`, `<p>`…) at the start
  of a text block (Markdown makes the whole paragraph an HTML block). A
  closing tag of an editable pair with no opener before it, or with nothing
  in the pair, stays text: it can still be completed (Inline Markdown in any
  order). Locked by `test:html-tag-input-ui`.
- **Raw HTML blocks stand alone** (`editor-html-block.js`, 2026-12-04): a
  `<div>` / `<table>` / comment is an inline `html` atom in a paragraph, and
  Markdown has no spelling for anything beside it (the line is HTML to the
  next blank line; a block of several lines cannot stand in a line, a
  heading or bold). Typing or composing after it, Shift+Enter, Backspace
  below, Delete above, bold / heading over it always ended in
  「富文本与源码不一致」. Now an appendTransaction over the changed text
  blocks gives the block its paragraph back (the rest becomes paragraphs;
  same undo step; only when the projection says the paragraph has no
  Markdown). Never while an IME composes: the range is kept in plugin state
  and split 30 ms after compositionend (a later word's end otherwise).
  Backspace below / Delete above select the block, like an image block; ←
  from a selected block goes to the line above (typed text at the place
  before it landed in the previous paragraph, with an IME's letters). In a
  table cell a block goes on one line. Where HTML can stand is asked of the
  parser (`createHtmlPlaces`: `v+a`, `v+\n+a`, `a+v+a`), not a tag list, so
  `<img>` / `<ruby>` / `<span>` behave as before. Also: a highlight around
  HTML (`<mark class="hm-hl-…"><img src="a.png"></mark>`, which a highlighted
  `<img>` is written as) read back as text — the highlight's tags are no
  longer merged with what they hold. Locked by `test:html-block-edit-ui`
  (real keys + 33 spellings × 27 edits in document / quote / list item /
  cell), `test:highlight-parse`.
- **Subscript / superscript** (`editor-subsup.js`, Typora parity): `H~2~O`
  / `x^2^`, each behind a setting (`markdownSubscript` / `markdownSuperscript`,
  default OFF like Typora — Chinese `1~2天，100~200元` would subscript the
  middle), read live (`markdownSyntaxRef`): toggling re-parses the open
  documents (flush unforced → reset parse caches → replaceMarkdown, not
  dirty). With subscript OFF a lone `~` is not escaped on save
  (`setLoneTildeEscaping`); only `~~` is.
  A remark transform pairs `~` / `^` left to right across one phrasing
  parent's children (other formatting inside: `~a **b** c~`, Pandoc /
  markdown-it-sub parity; 2026-11-04), text aligned to the source
  (escaped `\~` never delimits; entities followed; unalignable nodes are
  left alone), content without whitespace written literally (`\ `, and a
  tab is `&#x9;`), positioned so reprint keeps bytes (inline-map treats
  the nodes like `delete`). It runs before the highlight parse
  (`==~x~==`). Where `~` would touch a `~~` strikethrough the serializer
  writes `<sub>…</sub>`, which reads back as the subscript mark. Marks always exist; parseDOM
  (own `.hm-sub/.hm-sup` copies) and input rules only when on; `^`/`~` added
  to stringify `unsafe` when on. Locked by `test:subsup-ui`.
- **LaTeX delimiters** (`lib/latex-delimiters.js`, #124, Typora 1.11):
  `\( x \)` inline and `\[ … \]` block math behind
  `settings.markdownLatexDelimiters` (default OFF: `\(` is an escaped
  bracket in CommonMark), read live (a module flag set in `useSharedPrefs`;
  the editor re-parses open documents like sub/sup). micromark constructs on
  `\` that emit remark-math's own tokens (`mathText` / `mathFlow`), so every
  consumer sees ordinary `inlineMath` / `math` nodes; off, they decline at
  once (`test:latex-delimiters` checks the 676 spec examples parse
  identically). `\[` is a block only (its own lines, or one whole line
  `\[ x \]`; it interrupts a paragraph like `$$`): the serializer writes
  every literal `[` as `\[` and a `]` in link text as `\]`, so inline `\[…\]`
  would turn link text into math; a `[` alone on its line is written `&#91;`
  (serializer-style stringify wrapper). The reprint keeps the spelling: an
  edited `\( \)` formula rewrites only its content (step 0a), `\[` blocks
  patch like `$$` (`patchCodeBlock`, `fenceLeftOpen`); the list-slot parser,
  the style scan and the chunk splitter know `\[` blocks; a plain-text
  paste with a `\[` line takes the Markdown path. Pandoc's gfm reader has no
  `tex_math_single_backslash`: exports keep them as text. Locked by
  `test:latex-delimiters`, `test:latex-delimiters-ui`.
- **Input-rule anchoring** (`lib/input-rule-guards.js`): Milkdown's underscore
  emphasis rule `/\b_(?![_\s])(.*?[^_\s])_\b/` had no `$`, so `_x_` anywhere
  before the caret (inline code `_<font>…</font>_`) fired on every keystroke,
  deleting a character and swallowing the typed one (pre-existing). Patched in
  place in `inputRulesCtx` after create: anchored regexp, and every
  non-backtick rule skips ranges that contain inline code. The mark rules'
  patterns are replaced too (2026-12-12): no blank inside a delimiter (`2 * 3
  * 4` became italic), an escaped opener stays text, `**` / `__` close with
  what opened them.
- **Inline Markdown in any order** (`lib/inline-pairs.js` pure,
  `editor-inline-pairs.js`; user report 2026-12-12, Typora / Obsidian: "it
  should look the same whenever it is rendered"). Input rules fire only when
  the CLOSING delimiter is typed last: both backticks first and the text then,
  the opening one last, a blank removed, pasted text between them — all stayed
  literal and were saved escaped (`` \`perf\` ``). Every edit now asks
  `completedPair`: does it complete a pair around the change (code, bold,
  italic, both, strike, highlight, sub / sup, formula, link, image, inline
  HTML) that was not one before? The pair is replaced by the PARSER's reading
  of that text, so it is what the saved file reopens as. Inline code converts
  at once with the caret inside; the others are drawn as what they will be,
  delimiters greyed, until the caret leaves (Typora, Obsidian) — plugin state
  `{ from, to }`, also settled before a save, an export or the switch to
  source (`settleInlinePairs`; flush options `force` / `settle`: the source
  view showed `\*it\*` for what a save wrote as `*it*`). Never while an IME
  composes (30 ms after), never for undo / reload / source edits, literal text of the file, or a pair pasted
  whole. Undo gives the characters back and they stay. In-order typing uses
  it as well where no rule existed (bold around code, `**a_b**`, links,
  images: a typed image alone on its line becomes the image block, the caret
  below). Left as typed: double-backtick code, `src/**/foo/**`. Locked by
  `test:inline-pairs`, `test:inline-pairs-ui`; fuzz with `FUZZ_PAIRS=1`.
  `<https://…>` / `<mailto:…>` are a pair too (kind `autolink`, converted at
  once like code).
- **Text with line breaks in one input** (`editor-multiline-input.js`;
  Air 2026-12-22, voice input into a list item: four dictated lines, only
  the first reached the document, the rest stayed on screen and a source
  switch dropped them with the text after the caret). ProseMirror leaves
  `insertText` to the browser; with line breaks in it Chromium splits the
  block itself, and in a list item the new `<li>` lands outside the item's
  contentDOM, where Milkdown's list item view ignores every mutation — shown,
  never in the document, no warning. A beforeinput `insertText` /
  `insertReplacementText` with a break, and an `insertParagraph` /
  `insertLineBreak` no keydown handled (a dictation "new line"), are taken
  over: lines through handleTextInput, each break a keydown Enter dispatched
  on view.dom (the editor's own Enter at that place: a new item, a `<br>` in
  a cell, a new paragraph). Not while composing, not in CodeMirror.
  Markdown that comes this way is pasted instead (user report 2027-01-02: a
  phone keyboard's clipboard row sends ONE insertText and no paste event; `## x`
  stayed characters, saved `\## x`): a synthetic paste event, by
  `looksLikeMarkdown`; one line with a block marker only on an empty line.
  Seen on the Huawei (Baidu keyboard); iPhone keyboards not tried. Locked by
  `test:multiline-input-ui` (8 kinds of block, a keypress `\r` with no
  keydown, a replaced selection, saved bytes, cold reopen, LF + CRLF).
- **No handleTextInput acts while an IME composes** (PR #213, 2026-12-22;
  Windows with an input method installed — even in English mode every key is
  composed). ProseMirror hands composed text to handleTextInput while the
  composition runs; a handler that dispatched its own transaction then
  redrew the text under Chromium's composition, which was lost, and the
  commit arrived as a plain insertText: one key, two characters (`` ` `` →
  `` `` ``, `<b>x</b>>`, `<https://a.com>>`). editor-inline-code.js,
  editor-html-input.js and editor-autolink.js now return false while
  `view.composing` (as prosemirror-inputrules, the token, list-indent and
  task-list plugins already did); the pair converts when the composition
  ends, through inline-pairs. Milkdown's own inline-code input rule is off
  (`input-rule-guards.js`): ProseMirror runs input rules again on
  compositionend, and it made the code with the browser's caret left inside
  — the next composed word became code. The token plugin does not read the
  side back from the DOM after a composition when a transaction set it
  since (`leaveToken` from inline-pairs). A new handleTextInput must check
  `view.composing`. Locked by `test:ime-delimiters-ui` (every key composed
  through CDP's IME calls).
- **Inline HTML** (`editor-html.js`): Milkdown splits `<span>x</span>` into
  open/text/close atom nodes; `remarkMergeInlineHtml` coalesces a balanced
  open…close run into one html node so the node view can render it. Block tags →
  `hm-html-block`, safe inline tags → `hm-html-inline`, everything else → escaped
  text. Sanitized (scripts/styles/on* handlers stripped).
  A tag written ABOUT, with nothing closing it (`标题标签 <h1> 没有闭合`, #202),
  shows its source (Typora): drawn, it was an empty heading across the page
  and in the outline, and `<b>` was invisible. `isTagWrittenAsText`: a lone
  block tag beside other content or in a heading / table cell; a lone inline
  tag without attributes and no closing tag later in the block. A CLOSED or
  void block element beside other content or in a heading shows its source
  too (#207: `（如<h3>实体关系图谱</h3>）` in a list item was a heading that
  broke the sentence; `<hr>` mid-line a rule): Typora pairs only inline tags
  inside a line (its `INLINE_TYPE` list) and shows block tags there as
  source. Source tags are drawn lighter (`.hm-html-source-tag`,
  `--page-muted`). As before: HTML that is a block by itself
  (`<div align="center">` above Markdown, a table cell holding only
  `<ul><li>…</li></ul>`), players, inline tags with attributes. Inline code is
  an inline-block (Crepe), which a line-through / underline around it does not
  go through (#204): app.css draws it on the code. Locked by
  `test:tags-in-text-ui`.
- **GFM autolink + non-ASCII** (`editor-autolink.js`): remark-gfm's
  autolink-literal extends a `www.`/`http://` URL across non-ASCII text (Chinese,
  full-width punctuation) because its terminator set is ASCII-only — so prose like
  `www.caixuetang.cn，中文…1` became ONE bogus link whose URL had raw non-ASCII
  chars, turning the sentence into a `[text](url)` visible in source mode.
  `remarkUnwrapNonAsciiAutolinks` (parse-side, appended to `remarkPluginsCtx` so it
  runs AFTER preset-gfm) replaces any link whose URL has non-ASCII chars with its
  own text children. Valid ASCII autolinks (`www.example.com`, `https://`) keep an
  ASCII URL → untouched. (Source mode then shows `www\.example.cn` — the `\.` is
  remark's standard escape that prevents re-autolinking on re-parse; renders as `.`.)
- **Layout settings** (`settings.js` + `LayoutControl.jsx`): font size, line
  height, paragraph spacing, and page width are CSS variables
  (`--editor-font-size` / `--editor-line-height` / `--editor-para-spacing` /
  `--editor-max-width`) applied live. The slider writes the var DIRECTLY during a
  drag (no React round-trip) and commits once on pointer-up, so reflowing the whole
  editor per tick stays smooth. `ui/AdjustGroup.jsx` is the shared control, reused by
  both `LayoutControl` (the StatusBar 排版 popover) and the Settings page.
- **Activity bar** (`shell/ActivityBar.jsx`, user report 2026-11-23, VS
  Code): files / outline / search toggle — a click on the view that is
  showing hides the sidebar; an icon is active only while its view shows.
  No collapse button (Mod+Shift+B stays). The desktop status bar has no
  language switch (Settings › 通用; the phone's ••• sheet keeps one). Locked
  by `test:activity-bar-toggle-ui`.
- **Settings page** (`SettingsView.jsx`): on the desktop it opens in the
  settings window by default (see Settings window); as a full-tab view when
  that is off and on phones, opened from the
  ActivityBar gear (bottom-left) / mobile `•••` sheet. Tabs carry a `kind` field
  (`'doc'` default, `'settings'` for this page); `EditorArea` skips `kind!=='doc'`
  tabs and `App.jsx` renders `<SettingsView>` as a sibling. Settings tabs are
  transient — `useAppLifecycle` filters `kind!=='doc'` out of session persistence.
  StatusBar/SaveFab/saveTab gate on `kind!=='settings'` (no save on the page).
  StatusBar quick-controls (排版/主题/语言) stay — Settings is their full-version home.
- **Body font-size** (`.milkdown .ProseMirror p`): MUST set
  `font-size: var(--editor-font-size)`. Milkdown Crepe's `reset.css` hardcodes
  `.ProseMirror p { font-size: 16px }`; without the override the font-size slider
  only affects headings (which use `em`), not body paragraphs.
- **Spell-check** (`settings.spellcheck`, default OFF): applied as the `spellcheck`
  attribute on the Crepe `.ProseMirror` contenteditable in `Editor.jsx` (on mount +
  via effect). No IPC — the attribute is enough; all other surfaces opt out via
  `spellCheck={false}`.
- **Save**: a floating FAB (`SaveFab.jsx`) appears at the bottom-right only while
  the active tab is dirty. `usePopover` (hooks/) is the shared close-on-outside
  hook for all popovers — don't hand-roll a per-component copy (a previous one
  missed the outside-click close).
- **Slash (`/`) menu** (`editor-slash-menu.js`) is **self-built**, NOT Crepe's
  built-in BlockEdit slash. Crepe's filters items by `label.includes(filter)`
  ONLY (no keyword field), so typing past `/` (e.g. `h1`, `#`, `ol`) against the
  Chinese labels matched nothing and the menu appeared to "vanish". We keep
  `Feature.BlockEdit` ENABLED (the block drag/add handle `.milkdown-block-handle`
  is a separate slice we must preserve) but **neutralize its slash** by overriding
  the slice named `"CREPE_MENU_SLASH_SPEC"` (a `$ctx` slot whose `$prose` reads a
  PluginSpec from it) with a no-op view — `disableCrepeSlash(ctx)` in
  `editor-slash-menu.js`, called from `editor-crepe-setup.js`. Reach it by **string
  name** (`ctx.update('CREPE_MENU_SLASH_SPEC', …)`): Milkdown slice ids are
  per-call **Symbols**, so re-running `slashFactory('CREPE_MENU')` here would mint
  a different id and MISS Crepe's registered slice (→ config callback throws →
  `crepe.create()` silently rejects → editor never mounts). Our menu is a raw
  ProseMirror plugin in `prosePluginsCtx` (the channel for raw plugins; do NOT use
  `crepe.editor.use` for it) owning a `SlashProvider` for positioning; filter =
  label OR i18n keywords (`slash.kw.*`, zh+en+abbrev+symbol) ranked exact > prefix
  > substring (so `/-` → bullet's exact `-`, not divider's `---` substring); with
  a query it renders a flat ranked list, without one the grouped full menu. Insert
  semantics are byte-identical to Crepe's block-edit (`clearTextInCurrentBlockCommand`
  then `setBlockType`/`wrapInBlockType`/`addBlockType` with `view.state.schema.nodes`
  node types). **`/<language>`** (e.g. `/java` `/python` `/mermaid` `/js` `/c++`):
  when the query matches a known language alias (`LANGUAGES` table → canonical
  name), the generic "code" item is replaced by a "code · <lang>" item that
  inserts a `code_block` with `attrs.language` preset (Typora/Feishu behavior);
  `/mermaid` thus yields a diagram block (rendered via the code-block preview).
  The menu DOM mirrors Crepe's structure (`.milkdown-slash-menu` >
  `.menu-groups` > `.menu-group` > `h6` + `li[svg,span]`, `.hover`/`.active`) so it
  inherits Crepe's `block-edit.css` theme + the bounds-fixer in
  `editor-dom-bindings.js` (which keys off those classes).
- **Math**: enable `CrepeFeature.Latex` (off by default). `$$` blocks
  (`lib/math-flow.js`, #191, Pandoc / GitHub): remark-math's `mathFlow` is
  replaced by name (`hmMathFlow`, same tokens). It took text after the
  opening `$$` for an info string (dropped: `$$\begin{aligned}` lost its
  `\begin`, KaTeX "Expected 'EOF', got '&'") and closed only at a `$$` line,
  so `\end{aligned}$$` ran the block on to the end of the document. Now a
  block ends at a `$$` line or at a content line ending in an unescaped `$`
  run ≥ the opening one; `$$` + formula text opens one only when such a line
  follows before a blank line and no line in between holds another `$$`
  (else the line is text; a first line with any `$` stays with the inline
  rules: `$$x$$`). A bare `$$` block is unchanged (blank lines allowed,
  unclosed → end of container). Registered in every parser (editor,
  exact list-slot fingerprint, text stats, Pandoc figures); the line
  scanners use its helpers (`mathOpenLine`, `mathCloseIndex`,
  `hasInnerMathRun`: list-slot scanner, `withLiteralBlocksProtected`,
  serializer-style). The reprint keeps the spelling (`patchCodeBlock`
  rewrites only the formula between the delimiters; `fenceLeftOpen` reads
  the same close rule). Locked by `test:math-flow` (spec corpus + every
  repo .md parse as before) and `test:math-block-edit-ui` §8–9.
  Two inline formulas side by side (`lib/math-text.js`, 2026-12-15; Windows
  fuzz, 0.14.15 too): a formula typed right after another one is two
  `math_inline` nodes, written `$x^2$$y$`, and remark-math's `mathText`
  reads a `$` run as one delimiter — ONE formula `x^2$$y`, so every save
  after it paused. Replaced by name in `mathFlowSyntax` (so in every parser):
  a formula opened by n dollars ends at the first n of a longer run when the
  rest opens the next formula (checked ahead; after a blank that formula must
  start with a non-blank) — Pandoc 3.12 and TeX read two there; `$a $$ b$`,
  `$5 和 $$10` keep their reading. The writer
  (`remark-table-math-pipes.js` `inlineMathStringifyHandler`) spells a value
  holding `$` with one dollar more than its longest run (mdast-util-math wrote
  `a$$b` as `$a$$b$`). Locked by `test:math-flow` §1b (readings, writer round
  trips; spec + repo files unchanged), `test:math-block-edit-ui` §10 (real
  typing, CRLF, cold reopen).
  Crepe's `remarkMathBlock` rebuilds every `math` node as a
  `code` node (lang LaTeX) WITHOUT `position`, so the source reprint engine
  sliced at `undefined` (the whole document printed twice around the edit)
  and every edit inside a `$$` block — a new 公式 from the slash menu or one
  read from the file — ended in「富文本与源码不一致」(Windows trace
  2026-10-27; 0.13.257 too). `lib/remark-math-block-position.js` does the
  same conversion first, keeping the position (registered before Crepe's
  plugins, like `remarkImageBlockWithPosition`); `patchCodeBlock` treats `$$`
  as a fence for LaTeX nodes (only the content lines change); `reprintSource`
  refuses any edit without integer offsets (`reprint-unpositioned`). Locked
  by `test:math-block-edit-ui`. A line that is exactly `$$…$$` (#18) is a
  math block in the parse itself (`remarkSingleLineDisplayMath`, positioned;
  `- $$x$$`, `> $$x$$`, `a $$x$$ b` stay inline); an edit on one line keeps
  the one-line spelling (`patchCodeBlock`). Opening a file used to rewrite
  the text first (`normalizeDisplayMath`, now only for Markdown pastes), so
  the editor held a block the authored source did not parse to and the
  first sync after any click rewrote the line as three — dirty with no edit
  (mobile review 2026-11-14; test cases 6–7). Review markup had the same
  bug (2026-11-16): `normalizeReviewMarkupMarkdown` ran on open, on
  source → rich and on chunked loads (`{== a ==}` → ` {==a==} `, escaped
  `{\~\~…` unescaped, also inside code), so a click + source switch rewrote
  untouched lines. The editor now parses the authored bytes everywhere
  (micromark + `remarkReconstructSubstitution` read escaped substitutions
  the same; edge spaces stay inside the highlight); the normalization is
  left for generated text (`canonicalForSource`). Locked by
  `test:review-markup-open-ui`. The serializer's authored-style pass
  (`serializer-style.js` `mapSyntaxLines`: two-space hard breaks, bullet /
  `1)` markers, and the hard-break count it detects from) skips fenced code
  AND `$$` math lines — it turned LaTeX `\\` / a trailing `\` into `  `, so
  every full serialization changed the formula (user report 2026-10-30;
  `test:serializer-style` + the math UI test's case 4). The user only saw it
  in a NEW (untitled) document: its source is generated from the
  serialization on every sync (`generatedScratchMarkdown` + the
  `new-document` branch), so the formula also went through escape
  restoration (`canonicalTextToSource`: `\\` → `\`, `\{` → `{`) and the
  `<br />` / empty-list-item clean-up. Both now run through
  `withLiteralBlocksProtected` (closed fenced code and `$$` blocks become one
  token line for the passes and come back byte for byte);
  `canonicalTextToSource` / `inlineLiteralRanges` skip `$$` blocks and
  `$…$`; `withoutStandaloneEmptyBlockLines` skips code and math. A saved
  file never showed it (the reprint keeps authored bytes). Locked by
  `test:math-literal-source`, the math UI test's case 5 (fails on 0.13.259
  exactly as reported) and `fuzz:math-block-ui` (seeded random formula
  editing; even seeds use a new document; `EDIT_ONLY=1` hunts warnings
  only). Long display math scrolls (`.katex-display { overflow-x:auto }`).
  Inline math `$x^2$` converts when its pair is complete (Milkdown's input rule
  for the closing `$`; any other order: Inline Markdown in any order, which
  replaced a second conversion in `editor-inline-math.js`: a letter typed
  between two literal `$` — `\$5 和 \$6` — made a formula of both prices), so
  there's no preview while typing the content. `editor-math-preview.js`
  (#45) adds a live KaTeX tooltip near the caret while typing an unclosed `$<mathy>`
  span — purely additive (reads state + renders a floating div, no typing change),
  wired via `prosePluginsCtx` (the channel for raw ProseMirror plugins; `crepe.editor.use`
  is for Milkdown FEATURES and silently breaks init if you pass a raw `Plugin`).
  Hides on non-empty selection, code blocks, blur, and non-mathy content (`$5`).
- **Raw ProseMirror plugins** (keymaps, view plugins like the math preview) go into
  `prosePluginsCtx` (`ctx.update(prosePluginsCtx, (plugins) => [...plugins, yours])`),
  NOT `crepe.editor.use(...)`. `crepe.editor.use` is for Milkdown `$nodeSchema`/`$inputRule`/features
  (highlight, frontmatter, inlineCodeSchema); a raw `new Plugin({...})` passed there
  silently breaks Crepe init (editor never mounts, no error). See `tableBreakKeymap()`
  + `mathPreviewPlugin()` for the pattern.
- **An empty line inside a paragraph** (`editor-empty-line-breaks.js`; user
  report 2026-12-30: Shift+Enter twice, no gap on their Hugo site). Shift+Enter
  is a soft break (a plain newline, Typora); a second one was written `&#10;`,
  which no other program shows as a line. When an edit puts a soft break right
  behind another break, the breaks of that run become hard (`one␠␠⏎\⏎two`).
  Only runs the edit made: a file's own `&#10;` stays. Wanted by the user and
  not done: a setting "write breaks as `\`" (a gap between paragraphs is the
  site's CSS; `\` alone in a paragraph is a visible backslash). Locked by
  `test:empty-line-breaks-ui` (LF + CRLF, `<br>`s counted with micromark).
- **Table-cell line breaks** (`editor-tablebreak.js`): GFM cells are single-line,
  so a break must round-trip as `<br>`. A keymap inserts a hardbreak; a custom
  remark stringify `break` handler emits `<br>` **only inside `tableCell`** (else
  default); a remark transform parses inline `<br>` back to a break. Don't let a
  cell break serialize to a newline — it corrupts the table.
- **List conversion source fidelity**: right-click conversion is a command:
  `convertList` / `convertBlockToList` dispatch the change and publish the
  source reprint of the converted document at once (`publishReprintNow`) —
  `markdownUpdated` can arrive during dispatch, after the next keystroke, or
  at source flush. The reprint's `patchListType` rewrites only the changed
  markers. `npm run test:list-conversion-ui` must cover immediate human-like
  typing, source bytes, save, process exit and full reopen.
- **List item lead** (`editor-list-item-lead.js`, appendTransaction over the
  touched top-level blocks): a list item never starts with an empty paragraph
  followed by a paragraph — that has no Markdown (`-` + `  x` reads back as
  `- x`). Milkdown puts an empty paragraph before an item that starts with a
  list (`- 2. x`); Backspace before `x` used to leave it as an empty line no
  reopen gave back. An empty paragraph before a nested list stays (schema).
  The reprint writes an item led by a list on the marker line (`- 1. a`).
  The editor context menu closes on Esc (capture phase: ProseMirror's Escape
  would select the parent node). Locked by `test:diverged-list-structure-ui`
  (regression) and `test:source-reprint-ui`. UI tests outside the regression
  list rot: `node scripts/sweep-unlisted-ui.mjs` (docs/rich-source-fuzzing.md
  §2.2).
- **Forced rich flushes** must serialize `view.state.doc` with `serializerCtx`.
  `crepe.getMarkdown()` is a listener-backed snapshot and may lag behind a
  keyboard transaction that is already visible in ProseMirror; using it for an
  immediate save or source switch can lose the last input after reopen.
  `saveTab()` must call `getMarkdownForTab()` and update `tabsRef` before writing;
  `commitAllLive()` alone covers only uncontrolled source textareas.
- **Sync diagnostics** (`lib/sync-diagnostics.js`, `editor-sync-event-log.js`,
  `SyncReportDialog.jsx`): users hit「检测到富文本与源码不一致」/ the save-time
  recovery prompt without --horsemd-input-trace, so nothing reached us. Every
  editor keeps the last 40 input events in memory (passive capture
  listeners: keys, beforeinput, IME, paste/cut/drop, clicks, each with the
  caret's block path). A failure keeps the stale source + the live doc
  (references only); the toast asks the user to send the details (`action.hint`) and its
  prominent「查看详情」button (toast `action`) builds the
  report lazily: version, OS, reason, the differing top-level blocks (heading
  ids ignored) as raw source (CRLF ␍ / tab → visible) and as the editor
  serializes them, the events. The dialog's text is editable; 复制 /「在 GitHub
  提交」(bug form prefilled via URL params; > 7000 chars → copied + paste
  prompt) use the box. 「复制，微信发给作者」copies it and shows the author's
  WeChat ID (`AUTHOR_WECHAT`, public in guide/community.md; copyable). The
  dialog is top-anchored (a status line or the expanded text grow it
  downward; centred, it jumped up and a click on the ID missed it). Save (`useFileOps`) and source-switch recovery toasts
  carry the same button (`getSyncReport`). The report's region skips empty
  top-level paragraphs (no Markdown; the source check skips them too): one
  left between two blocks started the region early and the 4000-character
  clip hid the real difference (#173). The trace harness has
  `forceSyncFailure(reason, staleSource)`. Locked by `test:sync-diagnostics` +
  `test:sync-report-ui`.
- **List-slot check + pastes (#171, 2026-10-31)**: Windows user, Enter
  after a list item + Ctrl+V of a fenced block →「检测到富文本与源码不一致」
  (`source-list-structure-mismatch`). Chain: an earlier paste on a new line
  under a list in a CRLF file was spliced between CR and LF
  (`createPmPosToMarkdownOffsetMapper` answered "block end + 1" for the empty
  line) and left `常用\r```…` (a lone CR + the clipboard's LF lines); the
  list-slot scanner (`source-structure-fingerprint.js`) split lines on LF
  only, glued the fence to the line before, took its closing fence for an
  opening one and compared every later list with the wrong one. Fixes: the
  mapper never answers inside a CRLF pair; raw pastes take the line ending of
  the line they land on (`localLineEnding`); the scanner splits on every
  CommonMark line ending and reads fences, `$$` math, thematic breaks
  (`* * *`) relative to the enclosing item's content column (a fence under
  `  - b` hid nothing before, its `- x` lines counted as items), skips front
  matter, and treats link definitions as blank; a difference the scanner
  reports is confirmed with the real parser (micromark + GFM / math / front
  matter, `markdownListSlotFingerprintExact`, ≤ 400 000 chars) before it can
  stop a sync — the parser's verdict wins (traced as
  `list-slot-scanner-overruled-by-parser`); a raw paste whose bytes cannot be
  kept goes to the source reprint (`source-reprint-after-paste`) before the
  legacy owners (it skipped the reprint). The sync event log listens on the
  editor's parent in the capture phase (the Markdown paste handler's
  stopImmediatePropagation hid every Markdown paste from the report) and
  records the first 24 pasted characters. The fuzzer pastes with
  `FUZZ_PASTE=1` (opt-in: it changes every seed's ops). Locked by
  `test:list-slot-parser-parity` (scanner = parser on a corpus; listed
  scopes: lists in quotes, raw HTML blocks), `test:paste-into-list-item-ui`,
  `test:sync-report-ui`. The paste fuzz then found (all present in 0.13.259):
  the Markdown paste handler read the clipboard as-is, and its checks use
  `.` (stops at CR) — a CRLF (Windows) Markdown table was not taken for
  Markdown, went in as text and Milkdown's conversion pulled the rest of the
  paragraph into its last cell; the clipboard is now read with LF. One-line
  blocks (`editor-one-line-blocks.js`, appendTransaction over the touched
  top-level blocks): a soft break (hardbreak isInline) in a table cell
  becomes a `<br>` break, one in a heading ends the heading there (the rest
  becomes a paragraph) — a two-line quote pasted into a cell, two lines
  pasted into a heading. The reprint verifier's last step is
  `escape: 'block'` (changed text blocks printed whole, degraded, so only
  the rescue publishes it): a character/segment patch that prints a wrong
  line (inline code edited + a blank after a soft break lost the break) no
  longer leaves the verifier with nothing.
  A fence indented 1–3 spaces (` ```js`, `   ``` ` one past a list item's
  column) has that many spaces removed from every content line: the reprint
  code patch and the code-block owner (`fenceIndentOf`,
  `fencedCodeBlockContent`) now read and write content with it (a line typed
  as `  a` read back as ` a`; seed 48).
- **Rich/source pause families (0.13.235)** — found by
  `scripts/fuzz-rich-source-ui.mjs` (seeded real-Electron random editing; oracle =
  live PM doc vs Save → cold reopen, plus mismatch toasts). Fixes, each locked by
  `test:rich-source-pause-families-ui` + a pure test. (The blockquote /
  table-cell owners, the journal and `preserveParagraphSplit` below were
  removed with the other fallback writers on 2026-11-10; the fixes now live
  in the source reprint. Kept: the validator rule, the editor-only
  adoptions and the BOM marker fix.)
  - Blockquote owner: quote paragraphs with marks or several `> `/lazy lines no
    longer fail closed on every keystroke. `planInlineLocalizedPatch` diffs the
    paragraph, aligns PM text to the paragraph's own prefix-stripped raw lines
    (the shared `pmPosToMarkdownOffset` ignores continuation `> ` prefixes and
    can collapse to the block start), verifies deleted raw bytes == deleted
    text, tries literal / escaped / mark-delimiter-wrapped spellings (`*e*`
    input rule), and validates on a BOM-less LF copy. Pure mark toggles stay
    fail-closed; legacy stays blocked for the family.
  - Validator (`semanticJson`): table-cell **edge** whitespace is ignored (GFM
    trims it); interior text stays strict.
  - Table cell owner: when position mapping fails it falls back to
    `mapTableCellBySlot` — table found by content (header row + delimiter row +
    every body row cell-for-cell), only the target slot's trimmed bytes change,
    `|` always escaped, in-cell line breaks spelled `<br>` (hardbreak is now part
    of the plain-cell contract). Use text-node concatenation, not
    `textContent`: Milkdown's hardbreak has `leafText` "\n".
  - Milkdown's trailing-paragraph append (doc ending in table/list/code/quote)
    is adopted as an editor-only document change
    (`isTrailingEmptyParagraphAppend` + `sourceSyncBridge.adoptEditorOnlyDocument`)
    after validating source ≈ new doc, instead of becoming step 1 of the next
    journal (which made every focused owner see two top-level changes).
  - `preserveParagraphSplit`: Enter next to inline markup splits after the
    closing delimiters and before the opening ones, using the canonical output
    around the inserted separator as the oracle.
  - **Editor-only changes** (`lib/source-sync/editor-only-document.js`):
    Milkdown's `syncHeadingIdPlugin` dispatches separate id-only
    `setNodeMarkup` transactions after heading edits; `isHeadingIdOnlyChange`
    adopts them as editor-only (ids have no Markdown), like the trailing
    empty paragraph above (`handleSourceTransactions`).
  - `remarkFixMarkerOffsetForBom`: Milkdown's `remarkMarker` reads
    `file.value.charAt(offset)` where offsets exclude a BOM but `file.value`
    includes it → every `*`/`_` marker in a BOM file was the char to its left
    and canonical printed delimiters as spaces. The fix is order-independent.
- **Source reprint engine is the primary rich→source path** (R3,
  [`docs/source-reprint-architecture.md`](./docs/source-reprint-architecture.md)):
  `reprint(source, editorDoc)` diffs `parse(source)` against the editor
  document, keeps authored bytes of unchanged subtrees and the frames of changed
  containers, patches text blocks at character/segment level, and is verified
  **directly against the editor document** (never via canonical). It is
  the only writer (2026-11-10; the ~40 focused owners, the transaction
  journal and mapper, the list-conversion / slash snapshot owners and the
  10 000-line legacy mapper `preserveRichMarkdownSource` were deleted): exact
  patches → text blocks printed whole → changed top-level blocks printed
  whole (`top`) → the whole document (`document`: the serializer's own
  output, which is the projection) → a pause only if even that fails the
  guard. A NEW paragraph / heading is the serializer's spelling with every
  escape it does not need taken out (`withFewerEscapes`, level `minimal`
  only; user report 2026-12-22: typed `` ``ad `` / `` ` `` / `a*b` were saved
  `` \``ad `` / `` \` `` / `a\*b` — typing into an existing block already
  wrote what was typed, the first character of a new line did not): all at
  once, else one by one, each kept only when the block alone still has the
  editor block's projection; a lone `*` `-` `+` `#` `>` `1.` keeps its
  escape. Locked by `test:typed-symbols-ui`. Commands (list conversion,
  slash blocks, front matter / inline code values) publish its reprint
  right away. Kept besides it: raw pastes
  and select-all replacements (their own bytes, else the reprint), history
  restore (undo back to a recorded document). New untitled documents go
  through the reprint too (their untouched empty title placeholder is
  editor-only: `withoutSyntheticTitle` — any other empty heading is written
  as `#`); `generatedScratchMarkdown` remains only for the
  recovery copy and whole-document replacements. Editor-only/no-encoding states are listed
  once in the design doc §5 — extend that table, do not add per-gesture
  owners. It also runs while a list input
  intent (`- ` / `1. ` just typed) is pending: a list with no authored
  marker is printed with the typed one (`newListMarkers`), and the intent is
  dropped once the caret is in the list or a published reprint printed a list
  with no authored marker (`new-list-marker`; a late callback on a slow
  machine came after the caret had left it) — left pending, the old writers
  applied it to a later edit (glued lists, `1)`, RS-51). When an edit makes an
  authored ordered list directly adjacent to another (Backspace merge),
  its delimiter switches `.`↔`)` so it does not read back as one
  (`list-boundaries.js`; the list's node must be in the document paired
  with the source and not adjacent there). A list the user just typed
  keeps `1.` (user report), bullets keep theirs; a language change, a refilled empty cell and a single column
  insert / delete patch only those bytes (authored fences / column padding
  kept); a typed `---` stays `---`. Printed text takes
  the line ending of the bytes it replaces (mixed-EOL files); containers
  equal but for empty paragraphs (no Markdown) keep their bytes (RS-63),
  a paragraph of only line breaks (hard or soft) counts as such an empty paragraph — printed as new each time, it grew a quote by two blank lines per sync (seed 3815: 1 KB saved as 5 MB; the fuzzer now reports `BLOAT`), text blocks equal but for blanks Markdown cannot hold (cell edges, around
  soft breaks) too (seed 3716; a lone literal U+200B followed by blanks in
  the source reads back as an empty paragraph); a fence left open (it ends
  with its container) is printed again, closed, once a block follows it
  (seed 3737); the print passes rewrite only the serializer's own
  `&#x20;`, not an escaped `\&#x20;` (literal text, seed 3735); two
  lists that read back as one are never separated by blank lines (RS-86).
  Projection (2026-11-08, `lib/source-sync/projection.js`,
  docs/reprint-root-cause-plan.md): the reprint compares and verifies by ONE
  definition — a block's meaning is parse(serialize(block)) without
  editor-only attrs (heading id, spread, label, colwidth, `*`/`_` marker),
  guarded so text and block skeleton never change; text blocks via
  `textblockMeaning` (cached per node; cells as their cell type), documents
  top-level block by block (`areDocumentsEquivalentByProjection`: empty
  paragraphs gone, lists separated only by them are one, directly adjacent
  lists two). No hand-written blank / break exceptions in the reprint; only
  Option A still asks the older comparison, scoped by `literalEmphasisOnly`.
  Lists an edit makes directly adjacent join in the editor
  (`editor-list-join.js`, Typora: a typed `1. ` after a list continues it;
  never for source-mode / reload / chunk-load transactions, nor for a list
  whose type was just converted — it stays its own list); lists still
  adjacent are written apart (`list-boundaries.js`: `-`↔`*`, `.`↔`)`, first
  number = `order`). An emptied first item line keeps no blank line after
  it (`joinEmptyItemContinuations`, CommonMark 5.2, tried only after a
  failed verification). `test:projection-audit-ui` checks the serializer
  over every repo file + spec example, and that each reprints to its own
  bytes unedited. The Coordinator's save check (`validator.js`
  `createSourceIntegrityValidator`, 2026-11-10: ~160 lines) and
  `validateTransactionMarkdown` ask only the projection for every
  candidate (reprint, raw paste, select-all replacement, history restore)
  — it is the list check too; besides it only an unchanged trusted
  checkpoint passes, and Option A for the reprint. Owner proofs, the
  transition fallback and semantic contexts are gone. (A second
  comparison with its own exceptions paused saves the engine had proven,
  and counted directly adjacent lists as one.) The guard keeps
  soft vs hard for every break between visible content, a lone unmarked
  image paragraph = an image block, autolink literals; the list join asks
  the source (`readsAsOneList` → `listsReadAsOne`: only a same-marker pair
  joins). The reprint does not reshape nodes before printing (no break-mark
  stripping); a whole cell is printed inside a one-cell table by the
  serializer (`printCellFragment`). Root empty paragraphs stay `<br />`
  (the incremental serializer's segments depend on it). ProseMirror
  `forEach` is (node, offset, index) — list-boundaries.js read the offset
  as the index (seed 5210). Tests: `test:source-reprint-ui` (real Crepe,
  `__hmSourceReprintHarness` under `--horsemd-input-trace`); fuzz reports carry
  shadow stats; `scripts/lib/shadow-triage.mjs` summarizes them.
- **Full-screen mode** (`hooks/useImmersiveMode.js`, command `view.immersive`,
  default `Mod+Shift+Enter`, top-bar button, View menu): the `.app.hm-immersive`
  class hides the whole shell (tabs, activity bar, sidebar, status bar, save FAB,
  floating outline, block handles); the window is NOT resized (user choice). Esc
  exits unless a popup owns it — decided in the CAPTURE phase, because
  ProseMirror's base keymap prevents every Escape (selectParentNode) and the
  slash menu has already closed by the bubble phase. Mobile also hides the system
  status bar (`window.api.setSystemBarsHidden`). Desktop edge reveal
  (`.hm-immersive-edges` + `hm-reveal`): the pointer within 16 px of the
  top (the empty space above the first line) or 10 px of the bottom / left
  edge (no button pressed) slides the WHOLE shell in — top bar, status bar,
  activity bar + open sidebar, in the normal window arrangement — as fixed
  overlays, after the pointer rests 100 ms in the zone (crossing it on the
  way to the Dock / menu bar and leaving the window reveals nothing), and
  out 450 ms after the pointer leaves all of them. In 0.26 s
  (decelerating), out 0.2 s, with a fade; static shadow, `will-change`
  bars. The document slides right just enough to clear the sidebar: an
  INLINE `transform` (or, in a window too narrow for that, `margin-left`)
  on `.pane-center`, measured on the plain layout BEFORE the reveal and
  committed in the same task (`flushSync`), so bars and text start in the
  same frame; re-measured when the sidebar opens/closes and after every
  click while out (measure against the transform's CURRENT animated
  value). Never a CSS variable on `.app` / `.pane-center` (inherited: every
  change restyled the ~6 000 elements of a long document, 10+ ms in the
  slide's first frame), and never a `.app.hm-… X *` rule (a universal
  descendant makes every `hm-reveal` toggle restyle the whole app). The
  hide timer checks where the pointer last was (`pointerStays`), not
  focus: a click on a bar moves focus without moving the pointer (held
  while a `.menu-backdrop` is open or a text field inside has focus).
  Hidden bars sit outside the window with `-webkit-app-region: no-drag`
  (named drag elements only), so the top of the document never drags the
  window. First-use hint (`hint`, `.hm-immersive-hint`): entering shows a
  pill ("any of the top / bottom / left edges") + a glow on the three edges
  for 4.5 s, `pointer-events: none`; never again once the bars were
  revealed, at most 3 times (`localStorage horsemd.immersiveHint.v1`).
  Locked by `npm run test:immersive-mode-ui`.
- **Reading mode** (#163, `hooks/useReadingMode.js`, `settings.readingMode`,
  command `view.readingMode`, default `Mod+Shift+R`, status-bar switch,
  persisted): desktop documents become read-only through the same `readOnly`
  prop the mobile lock (`settings.mobileReadOnly`, mobile only) and the
  source/rich preview use — `editable` false, contentEditable false, the
  capture-phase key/beforeinput/paste/drop blocks in `editor-dom-interactions.js`,
  readOnly source textareas. App-level writers are blocked too:
  `READ_ONLY_BLOCKED_HANDLERS` in `menuHandlers.js` (replace, attach,
  review commands → hint toast), no replace row in the find bar, no outline
  drag, review cards keep only their copy actions. A plain click opens a link
  (Ctrl/Cmd still needed while editing). A click on inline code does not enter
  its editing state (no backtick delimiters; `editor-inline-code.js` skips
  `view.editable === false`, and a read-only view hides any left over). External-change reloads still apply.
  Entering with the caret in the editor is safe: Chromium moves focus off the
  now non-editable view, so ProseMirror keymaps (Mod-B…) never run. Locked
  by `test:reading-mode-ui`.
- **Links** (`editor-dom-content.js` `openHref` / `onLinkClick`,
  `editor-link-card.js`, `lib/link-anchor.js`; user decision 2026-11-03,
  Feishu / Notion): a plain click opens a link (not after a drag — pointer
  moved > 4 px between press and click, not Shift/Alt/double clicks; touch
  devices keep the caret while editing); Mod+click too. Web links →
  `openExternal`; `#标题` → the heading with that id or slug (lower case,
  punctuation dropped, spaces → `-`, repeats `-1`…) scrolls to the top
  (re-scrolled while the page settles; the user's wheel / click / key stops
  that); `.md/.markdown/.mdx` → `openFileUrl(url, { markdownInApp: true })`,
  main answers `{ inApp, path }` for an existing file and the renderer opens
  it as a tab (`hm:open-document` → `useFileOps`), then jumps to
  `file.md#标题` (before, `shell.openPath` sent it to the system's default
  Markdown app); other files → their app; a missing heading / file toasts.
  Editing goes through ONE link card (Crepe's hover preview is switched off
  by name, `LINK_PREVIEW_TOOLTIP_SPEC`; its edit tooltip for the toolbar's
  link button stays): hover 0.3 s (mousemove, so it comes back after a
  click) → target · 复制 · 编辑 · 取消链接 (raw HTML `<a>` and
  read-only: target · 复制). The target is the href AS WRITTEN (user report
  2026-11-23: `decodeURI` turned `#标题%EF%B8%8F` into `#标题` + an invisible
  U+FE0F); a click on it edits the link with the caret at the clicked
  character (`editAt`; the text click already opens), except read-only /
  raw `<a>` / coarse pointers, where it opens; 编辑 / Mod+K in a link → 文本 + 链接 fields;
  Mod+K on a selection → a new link; after applying, typing goes on as
  plain text (stored marks). The card is in document.body, never inside the
  contenteditable. Source bytes: an href/title-only change is the reprint
  level `link-destination` (`patchLinkDestination`: only `](…)` rewritten,
  title / `<…>` form kept; a reference link falls to the segment printer
  and becomes inline, its definition kept). Found on the way:
  `remarkUnwrapNonAsciiAutolinks` unwrapped EVERY link with a non-ASCII URL
  (`[维基](https://zh.wikipedia.org/wiki/马)` showed as plain text) — now
  only autolink literals (source char at the link start is not `[` / `<`);
  `preserveLocallyAlignedTextChange` replaced only the visible part of a
  change that spans syntax (`[新](b](a)`) — declines now. Locked by
  `test:link-click-ui`, `test:nonascii-autolink`,
  `test:markdown-source-preservation`, `test:reading-mode-ui`.
- **Obsidian links `[[笔记]]`** (`lib/wiki-links.js` pure, `lib/wiki-files.js`,
  `components/editor-wiki-link.js`; user feedback 2026-12-29). Drawing only:
  the document holds the text `[[目录/笔记#标题|别名]]`, no mark and no node, so
  parse, reprint and save know nothing of it. Decorations: the words an
  `<a href="hm-wiki:…">`, the brackets without width; at a caret they show
  (Obsidian), never in a document not focused yet or read-only.
  - Hidden brackets are never cut in half: a caret at a drawn link's edge goes
    outside (`wholeLinks`), a selection crossing its edge takes it whole.
    `display: none` is not usable: Chromium's Backspace deletes unseen text
    along with the character next to it (review marks still use it).
  - Nothing is redrawn while a button is held or an input method composes. A
    click that opened a link leaves the caret in it with the brackets hidden
    (`quiet`) until the next key.
  - Which file (`resolveWikiPath`): by name in `useWorkspace`'s list (NFC, any
    case), folders written before it as the end of the path, `../` from the
    document, of several the nearest. Added to that list (user report
    2026-12-30: only one folder of the vault was in the workspace): the
    document's vault, the nearest folder above with `.obsidian` / `.horsemd`
    (`main/note-folder.js`, ≤ 20 000 files, 15 s, not over a network share).
    Grey (`is-missing`) only when sure: all of it read, not away, ≤ 5000 files
    in the workspace. A click also tries that path beside the document and in
    each root, then looks on the disk (`fs:findNote`: vault, else the
    document's workspace folder, else the folders above it — never home, a
    drive or a share's top; 6 s), then a toast; no file is made.
  - The serializer writes `[[x]]` / `![[x]]` without backslashes
    (`plainWikiBrackets`, remark-text-handler.js): `\[\[x]]` is no link in
    Obsidian. Copy gives the text as written; exports, Pandoc and the outline
    its words. `settings.wikiLinks` (on). Not done: a list at `[[`, embeds
    `![[…]]`, renaming links with a file, backlinks (not wanted: no knowledge
    base).
  Locked by `test:wiki-links`, `test:wiki-link-ui` (LF + CRLF; a letter typed at
  every caret place, selections across links, input method),
  `test:remark-text-handler`, `test:export-fidelity-ui`.
- **Text from right to left** (#218, 2026-12-29; `lib/text-direction.js`,
  `editor-text-direction.js`; Typora has none, Obsidian decides per line).
  Drawing only: a `dir` attribute on TOP-LEVEL blocks (a list, quote or table
  goes one way as a whole) and on the editor for what has no word. By itself a
  block is RTL when over 40 % of its words are (Google's rule, not Obsidian's
  first word: Persian sentences often begin with a Latin name; Chinese counts
  by character), the file when over half. A document without such letters gets
  nothing, not even the menu entry (right-click › 文字方向).
  - Per file: the person's choice (`localStorage horsemd.textDirection.v1`, by
    path, this device; follows HorseMD's renames), else `dir:` in the front
    matter, else the words. Command `view.textDirection` (no default key).
  - Left and right on the screen are not first and last there: `isRtl(element)`
    for anything placed or read by x (table「+」, column edges, fold button, H1
    hint, 左侧插入列, ← → at a token). New CSS in the document uses
    `inline-start` / `inline-end`. Milkdown writes `text-align: left` on a
    column that says nothing: `hm-cell-start`.
  - Source mode: `dir="auto"` on the textarea (each line by itself), and then
    the browser's own caret, not ours. Exports carry `dir`; Pandoc gets
    `--metadata=dir:rtl` when the file goes that way.
  Not done: the interface itself (menus, sidebar) stays left to right. Locked
  by `test:text-direction`, `test:text-direction-ui` (LF + CRLF, restart).
- **Heading folds** (`editor-heading-fold.js`, a raw plugin in
  `prosePluginsCtx`): a folded top-level heading hides every top-level block
  after it up to the next heading of the same or a higher level. View-only:
  plugin state (`{pos, end}` per fold: the heading maps with assoc 1, the
  section end remembered at fold time with assoc -1, capped at the next
  same-or-higher heading) + node decorations (`hm-fold-hidden` →
  `display:none`); nothing reaches the Markdown, never dirty, not saved.
  Enter at the end of a folded heading inserts a paragraph AT the end (the
  next visible line, Obsidian/Feishu) and keeps the fold — it used to split
  the heading into the section and open it; Backspace in that empty line
  deletes it and returns to the heading end (`handleDOMEvents.keydown`, so it
  runs before Milkdown's keymaps; `handleKeyDown` for Android's synthetic
  Enter). The blank-area click (`editor-dom-layout.js`) measures the last
  VISIBLE block: a folded last section is display:none, so every click
  counted as "below the content" (empty paragraph appended, caret thrown to
  the end). A folded heading carries its section: copy / cut of a selection
  covering the whole heading text take the section (`foldedSelectionRange`
  → `editor-dom-content.js` builds that clipboard from the document —
  hidden CodeMirror blocks render no lines — and plain text via layout);
  a block-handle drag of it (`dragstart` on document after Milkdown's,
  `view.dragging` swapped for the section slice, plugin `handleDrop`) moves
  / Alt-copies the whole section and folds it again where it lands
  (`foldRange`). A deleted heading's fold is dropped (`mapResult.deleted`;
  it used to land on the next heading). Locked by
  `test:heading-fold-section-ui`. Raw Markdown paste into an empty
  top-level paragraph (`prepareRawMarkdownPaste`) pads the pasted bytes with
  a blank line each side — the empty line has no source bytes, so a paste
  after Enter wrote `尾段\n## 标题`. The selection never stays in hidden
  content: a non-fold transaction whose selection lands there opens the folds
  around it; a fold action that would hide the caret moves it to the folded
  heading's end (appendTransaction). Toggles are an overlay after the editor
  DOM (outside the contenteditable), right after the heading text — the
  leading gutter is the block handle's. Hover shows one, folded headings keep
  one, Alt-click = every heading of that level. No toggle on a heading
  without text (it covered a new document's placeholder, #187), and empty
  paragraphs are not content to fold (`test:fold-toggle-empty-ui`). App code talks to it through
  a `hm-heading-fold` CustomEvent on the editor DOM (`toggle`/`foldAll`/
  `unfoldAll`; `reveal` dispatched on a hidden element by `find.js`
  `scrollRangeIntoView` and the outline's `jumpAndStabilize`). The outline
  scrollspy skips box-less (hidden) headings. Export suspends the folds while
  the snapshot measures the live DOM. Commands `editor.fold.toggle`
  (`Mod+Alt+Period`) / `editor.fold.all` / `editor.fold.none` are
  renderer-only capture listeners (reading mode moves focus off the editor);
  the context menu offers fold / fold every H<n> / unfold all, also when
  read-only. Locked by `test:heading-fold-ui`.
- **Heading level hint** (#140, `editor-heading-level.js`; Bear / MarkText):
  while the caret is in a heading (any depth; the whole selection inside
  it), 「H1」…「H6」 sits in the leading gutter beside its FIRST line, its
  right edge 8 px left of the top-level block that holds it (the heading, or
  the list / quote around it: never over a bullet or quote bar; not the
  editor's box — a Typora theme pads `#write`). Setting
  `settings.headingLevelHint` (default on, Settings › 编辑器), read live
  (`setHeadingLevelHint` from useSharedPrefs). The first version (0.1.4 –
  0.6.4, removed in 0.6.5) was a `position: fixed` tag placed from React
  state every 200 ms: it trailed scrolling, covered the block handle,
  labelled every paragraph 「正文」 and forced layouts while typing. Now an
  overlay after the editor DOM like the fold toggles (scrolls with the text;
  outside `#write`, so a theme's heading `::before` / `span` rules never
  reach it), measured in one frame only when the caret's heading, the
  document or a size changes (ResizeObserver on the editor and the heading),
  nothing before the first focus (no layout on the way to the first paint),
  hidden while the block handle is shown on its line (`data-covered`), on
  blur, read-only, phones and print. Locked by `test:heading-level-ui`
  (10 heading kinds × 9 themes by real clicks: centred on the first
  character's line, beside its block, contrast ≥ 3; scroll in the same
  frame, font size, fold above, block handle, typing, setting, empty title;
  Windows too).
- **Reopen closed tab** (#197; VS Code / Chrome / Obsidian): command
  `tab.reopenClosed` (`Mod+Shift+T`, File › Reopen Closed Tab after Close
  Tab, palette, tab menu after 关闭其他 — disabled when there is nothing).
  It took the key from `view.cycleTheme`, which keeps its command, View
  menu item and palette entry with NO default shortcut (a stored user
  binding still works; one still on Mod+Shift+T shows as a conflict).
  Recorded per window, in memory only, ≤ 20, plain data
  (`lib/closed-tabs.js`, `hooks/useClosedTabs.js`): every doc tab
  `closeTab` closes and each tab `closeOthers` removes (right to left, so
  reopening restores the layout), after the unsaved confirm passed —
  path / title / index / source mode / caret (raw offset, mapped onto the
  saved text when dirty) / scrollTop; an untitled tab its text (clean only
  if never edited, e.g. the welcome document). Not recorded: settings
  tabs, deleted files, tabs moved to another window, a closing window,
  untitled tabs without text. Reopen (`App.jsx` `reopenClosedTab` →
  `receiveTabs` at the old index, clamped): a file from DISK (edits
  discarded at the close stay discarded), caret / scroll only when the
  length matches; the editor then takes the focus (`restoreFocus`,
  EditorArea: rich waits for `data-horsemd-ready` — onReady comes while
  the view is not yet editable and focus() did nothing — and never takes
  it from another field); open here → activated; open in another window →
  `claimPaths` shows it there; gone → toast `tab.reopenMissing`, next entry.
  Reading mode does not block it. Traced (kind `tab`, step
  `reopen-closed-tab`). Locked by `test:reopen-closed-tab-ui`,
  `test:closed-tabs`, `test:keybindings`, `test:closed-tab-memory-ui`.
- **Closed tabs release their editor** (2026-10-26, Windows "twice
  Typora's memory"): every closed tab used to stay in memory (15 rounds of
  opening/closing 5 files: 184 → 465 MB, 228 Crepe instances). Anything
  app-wide or module-level must not hold an editor strongly — an editor's
  `getT`, remark processor, view or ctx closes over its whole setup scope.
  Register per-editor entries with a `cleanups.push` removal
  (`__hmIncrementalSerializeAll`, the trace harness), hold processors in
  caches through `WeakRef` (`editor-source-map.js` block cache), reach a
  translator from shared code via `lib/live-translator.js`, and stop idle
  work on destroy (`incrementalSerializer.dispose()`): an idle serialize
  after destroy throws `editorView not found` in Milkdown's paragraph rule,
  and the console keeps the uncaught error — and through its stack, the
  editor. Milkdown's own `$command` objects remember the most recently
  created editor (one at most; library). Diagnose with a heap snapshot and
  shortest retainer paths (ignore WeakMap key→value edges). Locked by
  `test:closed-tab-memory-ui`.
- **Auto-save** (`hooks/useAutoSave.js`, `settings.autoSaveDelay` ∈ 0/3/10/60 s,
  default **0 = off**, Settings › 通用 › 保存与恢复 (Typora: General › Save & Recover), #136): after N s of inactivity (and on
  window blur) a dirty tab **with a path** is written via `saveTab(id, false,
  { auto: true })` — the same live-markdown + source-sync integrity gate as
  Cmd/Ctrl+S, but silent. Auto mode never: opens a dialog, writes a recovery
  copy, relocates pasted images (`data:`/`paste-images` links wait for an
  explicit save — that rewrite remounts the editor), or overwrites a file
  changed/removed on disk (`fs:writeFile` `expectedMtimeMs` guard → `{conflict}`;
  the tab is paused until its mtime changes). `writeTab` marks
  `savedContent: written` (the bytes written, never the newer `t.content`), and
  `saveTab` clears `pendingRichEdit` when it resolves the live markdown, not
  after the write — so typing during an in-flight save keeps the tab dirty.
  While auto-save will write a tab (`useAutoSave` → `isAutoSaved`: a path,
  auto-save on, not paused by a conflict / pending images / an error / a
  source-sync pause) the floating Save button is hidden (VS Code / Office);
  untitled and paused tabs keep it. An explicit save under auto-save
  (`keepVersion`) also keeps the written content as a `manual` (手动保存)
  history version (Sketch: ⌘S = a version), and the first two times the
  toast says saving by hand is not needed (`horsemd.autosaveHint.v1`).
  Locked by `npm run test:autosave-ui`.
- **Image host** (Settings › 文件与图片 + `image:upload` IPC): a Typora-style custom
  command. Renderer reads the file bytes and calls main, which writes a temp file,
  runs `<command> "<file>"`, and returns the last http(s) URL it prints. Empty
  command ⇒ paste/drop isn't intercepted (no dead blob: URLs). PicGo-Core
  (`picgo upload`) works directly as the command; the PicGo GUI app (no CLI) is
  reached by entering `picgo` (→ its local server `127.0.0.1:36677/upload`, #35).
  That server reads `{"list": [...]}` entries as FILE PATHS (or http URLs),
  like Typora sends them; HorseMD sent a base64 data URI, which PicGo
  3.0.5 / PicGo-Core 3.2.2 answers with 500 "All uploads failed" (#193; the
  #35 mock accepted anything). `main/picgo-upload.js`: the image goes to a
  temp file whose path is sent (removed after the answer); a non-loopback
  endpoint gets the file as multipart `files` (PicGo-Core 3.x); errors show
  PicGo's own message. Locked by `test:picgo-upload-ui` (a stand-in that
  follows PicGo-Core's rules; `HM_PICGO_BIN=<…/node_modules/picgo/bin/picgo>` runs it against a
  real `picgo server` with a test uploader plugin — its CLI `-p` is
  --proxy, use `--port`). Checked on Windows with the PicGo app 3.0.5,
  2.5.3 and 2.3.1 (2026-12-07; a real clipboard paste, `picgo` and the URL;
  3.0.5 with a secret in `?secret=`; 0.14.8 showed #193's toast): each
  refuses the data URI (2.3.1 with HTTP 200 + success false). The app asks
  to accept its privacy terms before its first upload and holds the request
  until answered.
  **Image-host URLs can be `http://`** (e.g. PicGo's `local-uploader` plugin returns
  `http://127.0.0.1:<port>/...`), so the renderer CSP (`src/renderer/index.html`)
  `img-src` MUST include `http:` — without it those images render as broken
  (CSP-blocked), which presents as "pasted image doesn't display" even though the
  upload succeeded.
- **User command PATH** (`main/shell-path.js`, #160): a macOS app started
  from Finder / the Dock has PATH=/usr/bin:/bin:/usr/sbin:/sbin, so npm /
  Homebrew / nvm tools (`picgo`, itself `#!/usr/bin/env node`) were "command
  not found". The image-host command runs with `userCommandEnv()`: the login
  shell's PATH (`$SHELL -ilc`, markers, 5 s timeout, resolved once at startup)
  + process PATH + common tool dirs. Windows unchanged. Locked by
  `test:shell-path`, `test:image-host-path-ui`.
- **Renderer CSP** (`src/renderer/index.html`, the `Content-Security-Policy` meta):
  `img-src 'self' data: https: http: blob:` — `http:` is intentional (local picbeds
  / http image hosts, Typora-compatible). `script-src 'self'` (no `'unsafe-inline'`)
  and `default-src 'self'` stay strict. There is NO main-process CSP header
  override, so this meta is the single source — don't regress `http:` from img-src.
- **Phone files outside the app** (#175, 2026-11-14; iA Writer / Runestone /
  Markor parity): native plugin `HorseFiles` (`ios/App/App/HorseFilesPlugin.swift`
  registered in `MainViewController.swift`; `android/…/HorseFilesPlugin.java`;
  spec in the plugin headers). A granted file or folder is a root; the renderer
  sees `ext:<id>/<name>[/<rel>]` (`platform/capacitor-api.js` dispatches every fs
  call on the prefix; `paths.js` `displayPath` for anything a person reads; mobile
  `isAbsolutePath` accepts sandbox paths — the library `HorseMD` was dropped as
  relative and 添加文件夹 did nothing). 打开文件 / 添加文件夹 use the system
  pickers and edit in place (iOS bookmarks, Android persisted SAF grants);
  the library is always the first root (`useWorkspace` `withLibrary`). Files
  other apps hand us (iOS open-in-place, Android VIEW / EDIT / SEND) are edited
  in place when the grant allows, else imported as a copy with a toast; a file
  inside an added folder resolves to that folder's path so its open tab is
  focused (`adopt` → `rel`). Writes are read back and compared; `expectedMtime`
  conflicts + `conflictCopyPath` make merge-on-save work on phones; changes made
  while the app was in the background are reported on resume (`onFileChanged`).
  Found on the way: an iOS bookmark follows its folder into 最近删除 (.Trash) —
  treated as lost, with a one-time toast; Android `createDocument` with a text
  mime appends `.txt` (octet-stream keeps the name); Android's WebView turned a
  long press on a tree row into an HTML5 drag (rows are not draggable on
  phones); WKWebView never fires `contextmenu` on touch
  (`lib/ios-long-press-menu.js`); the sidebar menu is a portal (the drawer's
  transform clipped it); phones delete for good, so the confirm says so
  (`confirm.deleteForever`). Android's back button (`setupBackButton` in
  `capacitor-api.js`) closes the top layer first — menu / sheet / palette /
  dialog (Escape, else its backdrop), then the drawer, then full screen —
  and only then minimizes the app (Capacitor's default finished the
  activity). Tested on the Android 15 emulator, the Huawei
  nova 5 Pro and iPhone 13 mini (2026-11-14).
- **Welcome document language** (App Store report 2026-12-05: a phone with a
  Chinese system language, switched to English, kept the Chinese welcome
  document): the first-run welcome tab is written in `session.lang ||
  DEFAULT_LANG` (the interface language); while it is untouched (no path, not
  dirty, still the text of the language it was written in) a language change
  replaces it with the other language's text (`useAppLifecycle`
  `welcomeRef`, reloadNonce remount). Edited, it stays. Locked by
  `test:welcome-language-ui` (`--lang=zh-CN`; checked on the iOS simulator
  and the Huawei too).
- **Unsaved scratch tabs persist**: the session stores untitled (pathless) tabs
  whose content is dirty under `untitled: [{title, content}]`, and the mount
  restore recreates them (with `savedContent: ''` so they stay marked unsaved).
  Saved files are still reopened from disk via `openPaths`. The onboarding/welcome
  doc is skipped if either `openPaths` or `untitled` is present.
- **Unsaved documents are named after their text** (`lib/document-title.js`;
  user request 2026-12-16, #172; VS Code's untitled tabs, iA Writer / Bear):
  a tab with no path shows a name instead of 未命名 — the front matter
  `title:`, else the first level-1 heading anywhere (ATX, setext,
  `<h1 align>`), else the first line of text cut at its first sentence end
  (a new document starts on its empty H1 placeholder, so what is typed first
  is usually that heading). Markdown / HTML / CriticMarkup deletions and
  comments taken out; `/ \ : |` → `-`, `" * ? < >` dropped, no leading dot /
  trailing dot or space, Windows device names get `_`; at most 40
  characters (whole graphemes, an English word not cut when a space is near)
  and 200 UTF-8 bytes; '' → 未命名 / Untitled (follows the language). Done
  in ONE place: App.jsx wraps `setTabs` with `withUntitledTitles`, so every
  way the text changes (typing, source mode, paste, review accept, restore,
  another window) renames it; it reads at most 100 000 characters, memoized
  per text. A document the app gave and nobody edited keeps its title (the
  welcome document: `content === savedContent`, non-empty). The save
  dialog (desktop `saveAs`, the phone name prompt) suggests the same name
  (`suggestedSaveName` in useFileOps.js), editable there; exports of an
  unsaved document use it too (they read `tab.title`). Once saved, the file
  name stays when the heading changes (VS Code, Typora). Locked by
  `test:document-title`, `test:untitled-name-ui`.
- **Session while restoring** (`lib/session-snapshot.js`, 2026-12-04; seen
  on the Air with 101 files and 63 untitled documents): the restore opens
  the files one by one and adds the untitled documents after them, and the
  debounced session write (0.4 s after start), a quit or a reload in between
  saved a session without them — their only copy. Until the restore is done
  every snapshot carries what is still to come (`withPendingRestore`; the
  open files come from `tabsRef`, the last render can lag). Chromium also
  holds a localStorage write back (minutes for a 1 MB session that changes
  often), so a changed untitled text asks main to `flushStorageData`
  2–15 s later (by size). Locked by `test:session-restore-kill-ui` (restore
  slowed through the main inspector: SIGKILL and a quit mid-restore, typing
  then SIGKILL; all three lose tabs / text on the old code).
- **State**: session is `localStorage["minimd.session.v1"]` (includes the selected
  `customTheme`); prefs (page width, image-host command) are
  `localStorage["horsemd.settings.v1"]` (`settings.js`); onboarding flag is
  `localStorage["horsemd.onboarded.v1"]`; dismissed update notice is
  `localStorage["horsemd.update.dismissed"]`. Themes are `body` classes
  (`light|dark` + optional `theme-*`), with custom themes as an injected `<style>`.
- **Find** (`hooks/useFindReplace.js`): rich mode looks in the ProseMirror
  document, never in the page (`lib/document-find.js`; user report 2026-12-30:
  a word in line 270 of a code block was found in source mode only —
  CodeMirror draws the lines in view; the page also cuts a word at every change
  of colour or weight, and has buttons and line numbers in it). Kinds: text,
  code, a formula's source, a picture's caption, and what only the page knows
  (raw HTML, the YAML card, footnote numbers).
  - On the page (`components/editor-find.js`): text by the CSS Highlight API
    (the ranges around the current match at once, the others in 6 ms turns:
    one letter in 380 000 characters is 24 000), code by a CodeMirror
    StateField, a formula / diagram whose code is not shown by a frame.
  - Positions are good for the document they are from: `findPlugin` maps the
    current one and says when the text changed; `refresh` searches again (also
    before next / replace). Global search picks its match the same way.
  - Source mode as before: offsets in the textarea (`find.js`).
  Locked by `test:find-document-ui` (every kind, replace, LF + CRLF),
  `test:find-open-mode-switch-ui`, `test:source-find`.
- **Layers over the app are `no-drag`** (#220, app.css before `.activity-bar`):
  the system knows the drag areas (`-webkit-app-region`), not what covers them.
  A switch of the export window over the 48 px activity bar moved the window. A
  new full-window layer or floating panel goes into that list. CDP presses
  never meet it: `scripts/lib/drag-region.mjs` works it out the way Electron
  does, for the export windows (`test:export-switch-ui`) and all panels of
  `test:panel-contrast-ui`. Checked on Windows with WM_NCHITTEST (2 → 1; ask
  the VISIBLE window).
- **Global search** (issue #120): the sidebar's third mode (`sidebarMode
  'search'`, ActivityBar button, `Mod+Shift+F`). Space-separated keywords are
  AND-matched per file in the main process (`search:workspace` reuses the
  sidebar's `listMarkdownFiles` scope + `isRestrictedWatchRoot` guard, with an
  mtime-validated content cache). Clicking a result opens the file and lands
  the in-document FindBar on that occurrence: source/plain tabs jump by
  `occIdx` (globalsearch-core counts occurrences with the EXACT find.js
  `matchIndices` semantics — case-insensitive, non-overlapping — so the index
  is exact), rich tabs call `restoreMarkdownOffset(fileOffset)` then pick the
  nearest highlighted range at/before the caret. Untitled tabs carry
  `path: null` — path comparisons must tolerate it.
- **批注 sidebar** (#65, Feishu's comment panel): the fourth sidebar mode
  (`sidebarMode 'review'`, ActivityBar button after the outline, command
  `view.review` 显示批注 with no default shortcut). It lists the review items
  of the document the outline follows (`outlineId`, `outlineSourceMode`), in
  document order under the nearest heading: 批注 = `{==text==}{>>note<<}` and
  a bare `{>>note<<}`, 修改 = `{++ ++}` / `{-- --}` / `{~~old~>new~~}`;
  filters 全部 / 批注 / 修改. The list is read from the Markdown, not the DOM
  (`lib/review-items.js` `listReviewItems`, linear, a paragraph at a time, a
  table line by line): nothing in fenced / indented code, `$$`,
  HTML comments, front matter, inline code or `$…$`; empty contents as
  `getReviewMarkupDisplayParts` (a highlight with an empty note counts);
  escaped substitutions; CRLF offsets. Rich mode reads `tab.content` (300 ms
  after a change), source / plain / heavy tabs the textarea (`input`). It is
  computed inside `ReviewPanel` (`hooks/useReviewItems.js`), so a list change
  never renders App. A click: source → the marker's raw range selected and
  centred; rich → editor API `revealReviewItem({ start, raw, kind })` (waits
  for the API and the chunked load): the marker found in the mapped block
  (as written, `\~` unescaped, or a highlight parsed into the mark), a
  collapsed caret at its START (strictly inside would reveal the syntax),
  centred again while layout settles (`scrollEditorToPos` measures the
  visible side: coordsAtPos next to the hidden `{==` answered 0 × 0 at the
  window's top and the jump scrolled nowhere), a highlight comment's card opened
  (`openReviewNoteAt`, the badge's `activate`), folds opened by the heading
  fold plugin. Reading mode lists and jumps (no focus); phones close the
  drawer and do not focus. Not done: accept / reject per row, plain
  `==highlights==`, a phone layout of its own. Locked by
  `test:review-items`, `test:review-panel-ui`, `test:activity-bar-toggle-ui`,
  `test:panel-contrast-ui`, `test:keybindings`.
- **Review marks go around the selection** (`applyReviewMarkupInView`,
  editor-review.js; user report 2026-12-26: a selection over the line breaks of
  ONE paragraph was refused as「单段选区」— a break reads as `\n` in
  `textBetween` —, and one with bold or a link in it was replaced by its plain
  text). The two delimiters are inserted, what they hold is never touched; they
  carry only marks that go on at both sides and go outside inline code. One text
  block: several paragraphs, code blocks and pictures are refused
  (`review.inlineOnly`). So a marker may hold breaks, marks and atoms: every
  reader scans the whole text block (`reviewBlockText`, ONE character per
  position: `\n` = break, U+FFFC = atom / inline code), never a text node or a
  line, and draws no decoration on a break (an empty box at the line's end).
  The card changes such a text's note only; 完成 / 删除 take out the delimiters.
  A substitution over several nodes was printed `{\~\~…\~>…\~\~}`:
  `withPlainSubstitutions` (source-reprint/index.js) writes it plainly where
  that reads back the same. Headings in the outline and the list are shown
  without markers (`withoutReviewMarkup`). Locked by `test:review-selection-ui`
  (4 kinds × 17 selections by real right-clicks, saved bytes, cold reopen, LF +
  CRLF).
- **File watcher must stay crash-proof.** chokidar recursively watching a tree
  with permission-protected paths throws a flood of `EACCES`/`EAGAIN`/`EBUSY`
  that, left unhandled, `abort()`s the whole main process on launch. The trap:
  a **relative** workspace path like `"."` resolves against the process CWD, which
  is `/` under Finder/launchd → it watches `/dev`, `/System/Volumes`, … (works in
  `npm run dev` only because the shell's CWD is the repo). So `watch:start` only
  watches **absolute** paths and refuses restricted roots (`isRestrictedRoot`:
  `/`, `.`, `..`, relative, `/dev`, `/System/Volumes`, …), ignores system trees,
  sets `followSymlinks:false`, and every watcher has an `'error'` handler; the
  renderer drops non-absolute/restricted folder roots (`sanitizeFolderRoots` +
  `isRestrictedPath` in `paths.js`, mirroring main's `isRestrictedRoot`); and a
  process-level `unhandledRejection`/`uncaughtException` guard in `main/index.js`
  is the final safety net. Don't remove these. On Windows the folder watcher
  (`workspace-watch-core.js`) is ONE recursive `fs.watch` on the root,
  not chokidar (2026-10-27): chokidar opens a handle per folder and Windows
  refuses to rename a folder while anything inside is open, so with a
  workspace open no folder holding subfolders could be renamed, in HorseMD's
  tree or in Explorer (EPERM). Same events / filters. macOS too since
  2026-12-05 (one FSEvents stream; Linux keeps chokidar): the Air died at
  02:56 with SIGABRT in the watcher thread — chokidar put a kqueue watch on
  every Markdown file and libuv calls abort() when re-arming one fails
  (`uv__fs_event`; disassembled at the crash address), nothing touched.
  The JS guards cannot catch a native abort, so folder watches also run in
  their own process (VS Code): `workspace-watcher-host.js`, an Electron
  utilityProcess for every folder, managed by `workspace-watch-host.js` —
  started with the first watch, stopped with the last; when it dies it is
  started again after 1 s … 30 s (growing with deaths in 10 minutes), every
  folder is watched again and each tree refreshed once (missed changes).
  Traced as kind `watch` (`watch-host-started` with its pid,
  `watch-folder` native, `watch-host-exited`). The worker-thread path
  (`workspace-watcher.js`) remains for plain-Node tests. Open files are
  watched by polling (`watch:file`), no kqueue. `test:workspace-watcher`
  runs both modes, `test:workspace-watch-host` the restart logic,
  `test:watch-host-crash-ui` SIGABRTs the real process (packaged too).
  Files on a network share (`main/network-volume.js`; user report
  2026-12-10: an agent on the mini edited a document open on the Air through
  the mini's SMB share, and the Air showed it late): macOS's SMB client
  answers stat / open / read for a path with the file it looked up before,
  seconds after the server replaced the file by a rename (how agents and most
  editors save) — 2–3 s measured, 2–13 s in a day of edits. Reading the
  folder's first entry makes it look the name up again (0.1–0.2 s; stat or
  open of the folder does not). On macOS a path on an smbfs / nfs / afpfs /
  webdav / ftp mount (`/sbin/mount`, cached 30 s) is watched by
  `watchNetworkFile` (1 s, that look-up before every stat, two equal reads
  200 ms apart; an error other than ENOENT — a share asleep — keeps the last
  state), and `fs:readFile` / `fs:writeFile` look it up first (else an
  auto-save's mtime check could miss the change and save over it). Measured
  on the Air through the real modules: change seen in 0.4–0.5 s, the old
  chokidar poll 1.5–2.5 s. Other systems unchanged (not measured). Locked by
  `test:network-volume`.
  The file tree there (`useSidebarTree.js`, 2026-12-11): FSEvents on an SMB
  share reports only this Mac's own changes, so files an agent on the other
  machine creates / deletes / renames never reached the tree (or quick
  open). Roots on a share (`fs:networkPaths`, asked at start and on window
  focus — a share mounted later counts) get their SHOWN folders (open, and
  every folder above them open) read again every 3 s
  (`window.__hmNetworkTreePollMs` in tests), on window focus /
  visibilitychange, and when a loaded folder is opened again; a listing
  there is fresh (new file listed within 0.1 s). `fs:readDir(dir, {strict:
  true})` throws instead of answering [] so a share away (laptop asleep)
  keeps the tree. A changed folder patches the quick-open list
  (`useWorkspace` `patchListedDir`) — never a whole re-listing: the Air's
  workspace (/Volumes/vibe_the_wrold) takes 4 min / 9 785 folders to list.
  Local roots keep the watcher only; Windows / Linux / phones ask nothing
  (`networkPaths` false / absent). `HORSEMD_TEST_NETWORK_PATHS` (with
  HORSEMD_TEST_RUN=1) makes folders count as on a share. Locked by
  `test:network-tree-ui`. Also: main-process network calls
  use Electron's `net.fetch` (Chromium stack), not Node's global `fetch` (its
  c-ares resolver can abort an unsigned app under launchd).
- **A share that comes and goes** (`main/share-places.js`,
  `hooks/useSharePlaces.js`; user report 2026-12-28: after a dropped
  connection or a restart the folder had to be added to the workspace again).
  macOS mounts a share as `/Volumes/<name>-1` while its old place is taken and
  as `<name>` after a restart; the workspace kept the address (the Air's
  session had `-1`, the share was at the plain name), and documents open there
  were dropped from the session and 最近打开 by a start without the share.
  - The share behind an address is kept in `userData/shares.json`: server,
    share name, birth time of its top folder (the server's own date, the same
    by Bonjour name, IP address or Tailscale). Same name + same server or
    birth time = the same share; its folders, tabs, recents, caret places, tree
    order and history follow without a question (`followShare`). An address
    from before that: the name without macOS's number, one candidate only. Two
    servers with one share name are never mixed up; nothing moves halfway.
  - Not connected: the folder stays with what it showed, 未连接 + 连接 (`smb://…`
    handed to the system). Documents of the last session wait
    (`waitingFilesRef`, still in the saved session) and open when it is back.
    A folder that is really gone says 找不到.
  - Asked at start, on focus, when a watched folder changed, and every 4 s
    while something is on a share or away. No answer in 3 s says nothing.
  - A changed list of workspace folders goes to disk within seconds
    (`keepOnDisk`): before, a kill soon after 添加文件夹 lost it.
  Not done: secondary windows, cloud-sync folders on a share (registered by
  path). Locked by `test:share-places`, `test:share-places-ui`
  (`HORSEMD_TEST_MOUNTS` = a file with `mount`'s output).
- **Don't commit `dist/` or `out/`** (gitignored). `build/icon.*` IS tracked.
- **Chinese / English document fonts**: `settings.fontWrite` is the Chinese
  font, `settings.fontWriteLatin` the English one; `writeFontStack(latin,
  cjk)` builds English → Chinese → default (unset English = the default
  Latin fonts, so letters never take the Chinese font's Latin glyphs unless
  chosen). Per-glyph fallback does the split (English fonts have no CJK).
  Settings saved before the split (no `fontWriteLatin` key) load with
  `fontWriteLatin = fontWrite` → same look. Locked by `test:font-cjk-latin-ui`
  (rendered fonts via `CSS.getPlatformFontsForNode`).
- **Font settings (#38)**: `settings.fontWrite` / `settings.fontMono` (empty =
  default stack) are applied as inline CSS vars `--font-write` / `--font-mono` on
  the `.app` root div (so they beat `body.light/dark` AND the `.app.is-win`
  Consolas override). `fontStack(name, base)` in `settings.js` prepends the
  user font (quoted) to the default stack. The settings **preview** must
  explicitly use `var(--font-write)` (it inherits `body`'s `--font-ui` by
  default, which is the CHROME font, not the document font — without the override
  the preview silently ignores the document-font setting).
- **CodeMirror `--font-mono` fix**: CodeMirror's default theme hard-codes
  `.cm-content { font-family: monospace }`. Without an explicit override, the
  `--font-mono` CSS var NEVER reaches fenced code blocks — which is why #34's
  Windows Consolas override didn't fix curly quotes AND why a custom code font
  wouldn't apply. The rule `.milkdown .cm-editor .cm-content, .cm-line {
  font-family: var(--font-mono) }` (in app.css, specificity beats CM's default)
  is the root fix — don't remove it.
- **CodeMirror long-code copy**: CodeMirror virtualizes long code blocks, so
  `.cm-line` contains only the visible window (often 30–65 lines). Whole-block
  copy must resolve the complete ProseMirror `code_block`; never fall back to
  DOM text, and never show success after a partial/failed resolution. Keep
  native CodeMirror selection copy untouched, then run `npm run test:issue-98-ui`
  for the 122-line whole-copy and 65-line partial-selection cases. Full report:
  `docs/long-code-copy-virtualization-regression.md`.
- **queryLocalFonts (Local Font Access API)**: the Settings font pickers
  enumerate installed system fonts via `window.queryLocalFonts()` on first
  focus/click (needs a user gesture). Permission is granted in `main/index.js`
  via `session.defaultSession.setPermissionRequestHandler` + `setPermissionCheckHandler`
  (grant-all — safe for a local editor; Markdown content isn't executed as JS).
- **FontPicker** (inline in `SettingsView.jsx`): a button trigger showing the
  current font in its own glyph + a popover with a search box + scrollable list
  where each font is previewed in its own font. **Hover-preview**: `hoverFont`
  state in `App.jsx` temporarily overrides `settings.fontWrite/fontMono` while
  the cursor is over an option (cleared on leave/close/pick). Pinned footer at
  the dropdown bottom links to font sites (doc → foundertype.com, code →
  nerdfonts.com).
- **`useColDrag` hook** (`hooks/useColDrag.js`): shared horizontal-drag helper
  for the split-pane divider + the outline/file-tree resizer. Both used to
  hand-roll the same mousemove/mouseup + body-class dance. onStart returns state
  (e.g. mousedown x / start width) passed to onMove as 2nd arg.
- **PDF visual fidelity**: PDF Studio renders the same final PDF Buffer that is
  saved to disk. Do not validate layout only from source HTML or print CSS.
  Body font size is a separate 8–24pt setting (11pt default); overall scale
  still scales the complete page, while headings, tables, code, and spacing
  remain relative to the body size.
  Table export preserves measured total width and column ratios, while
  `th/td > p` margins stay reset so document paragraph spacing cannot inflate
  rows. An empty cell is an empty `<p>` (the trailing-break is stripped), so
  `p:empty::after { content: "\\200B" }` keeps blank rows one line tall in
  both PDF and HTML export (`test:pdf-empty-table-rows-ui`). Follow [`docs/pdf-visual-fidelity-runbook.md`](./docs/pdf-visual-fidelity-runbook.md)
  for final-PDF X/Y coordinate checks, PNG rendering, regression commands, and
  handoff stop conditions.
- **PDF preview cancellation**: latest-request-only does not mean destroying a
  BrowserWindow during `printToPDF()`. Chromium can reject the Promise before
  its native print backend has recovered, causing the next request to fail with
  `Printing failed`. Let active printing finish, discard stale output, and wait
  for the worker's asynchronous cleanup before starting the latest request.
  Every stage must END (2026-12-14: a preview stuck on「正在生成预览…」about
  once in nine quick font-size changes, until a restart): Electron's
  `executeJavaScript` never settles when its window is destroyed or its
  renderer dies, and the next preview waits for the one before. Stages race
  with the abort / `render-process-gone` (`unlessStopped`). Nor may a picture
  hold it: a server that accepts and never answers held the download, and
  `loadFile` (did-finish-load) waits for every picture, so the 12 s limit in
  the page never began. Now 12 s without a byte gives a picture up, its
  server's next ones get 3 s, after three in a row the rest are not asked for
  (`pdf-images.js`, HTML export too), and the page gets 12 s after dom-ready,
  then `webContents.stop()`; the preview shows how many failed. Known, Electron
  34 itself: a renderer that dies WHILE printing makes every later print of
  the app fail ("Printing failed", shown as an error). Locked by
  `test:pdf-preview-stall` (bare Electron, each stage cancelled on purpose;
  `HM_PDF_SRC=<old src>` shows the old code hang), `test:pdf-export`.
- **Document export subsystem** (PDF / HTML / Pandoc / AI): three independent
  output pipelines. PDF and HTML share the structured editor snapshot
  `{ html, headings, title, images }` from `editor-pdf-content.js`
  (`getPdfSource()`/`getExportSource()`) but have **separate templates and
  settings** — never paste PDF print CSS into the HTML template. Pandoc does
  **not** use the snapshot: it reads the active tab's raw Markdown only (source
  textarea live buffer, or `flushMarkdown()` in rich mode — never a stale React
  tab snapshot), and export must not change dirty/cursor/disk. See
  [`docs/document-export-architecture.md`](./docs/document-export-architecture.md).
- **Export snapshot fidelity** (2026-10-27): image blocks export as
  `<figure><img><figcaption>` (the caption was Crepe's `<input>`, a text box
  under every captioned image; read from the live input before the first
  await); code rows `.hm-code-line` need the template rules in BOTH
  templates (HTML had none: every line on one line); code gets the editor's
  oneDark colours as inline styles (`lib/export-code-highlight.js`, same
  @codemirror/language-data parser; ivory / white rules skipped for paper);
  HTML block math is `display: block math` (plain `block` left it
  left-aligned). Locked by `test:export-fidelity-ui`.
  A table column's side (2026-12-29: exports and the rich copy dropped it,
  every column came out left): `lib/table-cell-align.js` reads it from the
  cell, written back as an inline `text-align` as Typora does; same test.
  YAML front matter (user report 2026-11-16: an agent SKILL.md exported
  without its header): the snapshot removed the editor card as a control.
  It now becomes `<section class="hm-frontmatter-export">` (the card's key /
  value table, nested keys indented; raw YAML when not a simple mapping;
  `data-hm-pdf-preserve` keeps its class), styled by both templates.
  Option 包含 YAML 属性 (`includeFrontmatter`, default on, PDF + HTML)
  leaves it out (`shared/export/frontmatter.js`). Locked by
  `test:pdf-document` / `test:html-document`.
- **HTML export** (`html-export.js` + `html-document.js`): the main-process
  preview returns an opaque token; the saved file is the SAME bytes the token
  refers to (no re-render on save). No script of the document's: the snapshot
  strips dangerous nodes/attrs, the template ships a strict CSP, the renderer
  preview is a no-permission sandbox iframe (`allow-scripts` only with the
  sidebar contents, below). Latest-request-only like PDF.
  Custom CSS (#198, Typora's Export › HTML): option `customCss` (≤ 200 000
  chars), a second `<style>` after ours with `</style` written `<\/style`;
  global `settings.htmlExportCustomCss` (the Studio writes it through App's
  `updateSettings`, 400 ms / on close). CSP `style-src` / `font-src` allow
  `https:` (`@import`, web fonts); still no script. The article is
  `#write.doc.markdown-body` (Typora's RTL `#write { direction: rtl; }`);
  `<html lang dir>` from the front matter's `lang` / `dir` (snapshot
  `frontmatter`, Pandoc metadata) else the interface language. The preview
  inherits the renderer CSP: remote `@import` / fonts show only in the file.
  Locked by `test:document-export` (`test-html-document.mjs`),
  `test:document-export-ui`.
  Contents in a sidebar (#205, `html-side-toc.js`; option `tocPosition`
  'side' (default) / 'top', remembered as `settings.htmlExportTocPosition`):
  Typora's structure and class names (`body.typora-export-show-outline`,
  `.typora-export-sidebar > .outline-content`, `.outline-item-active`), in
  our styles and the current theme, at ordinary specificity (as Typora's
  base.css: a theme's bare `ul` / `a` must not lay it out). The current
  heading is bold (its width is reserved: no row changes height) and the
  list follows it; ≤ 800 px the contents go above the document (Typora hides
  them); not printed; RTL pages have it on the right. The mark needs the one
  script an export ever holds: a constant, allowed by its SHA-256 in the
  export's CSP and in `src/renderer/index.html` (the srcdoc preview inherits
  it) — after editing it, `test:document-export` prints the new hash for both
  places. In the preview `#id` links resolve against the app's URL, so the
  script scrolls there itself; a preview area under 900 px shows the page
  scaled down. Locked by `test-html-document.mjs`, `test:html-side-toc-ui`.
  Current theme (#198 step 2, user decision: an option, not a switch):
  样式 offers 当前主题：<name> (`'current'`, name as Settings › 外观 lists
  it) only on the desktop while a custom theme is active. Default clean;
  only the style is remembered (`settings.htmlExportTheme`, written on
  change); a remembered 'current' with no theme active exports clean and
  stays stored. Width / font size / line height hide (the theme decides).
  Options carry `customTheme` (the theme file); MAIN reads it
  (`resolveThemeFile` — shared with `themes:read` — + `loadThemeCss`), never
  renderer CSS, and `theme-export-assets.js` embeds the theme's files inside
  the themes folder as data: URLs (fonts / images, ?query dropped, svg #hash
  kept, realpath-checked, ≤ 8 MB each / 32 MB total; others → `url("")`,
  counted → `warnings.themeAssetsSkipped`; unreadable theme → clean +
  `themeMissing`; never fails the export). `buildHtmlDocument(source, opts,
  { themeCss })` (third argument from main only; without it = clean byte
  for byte, so phones fall back): Typora's `body.typora-export >
  .typora-export-content > #write` (cover + TOC inside), styles ours →
  theme → custom CSS; ours (`THEMED_BASE_CSS`) is structural, every selector
  in `:where()` (zero specificity), Typora's `--bg-color` / `--text-color`
  else white + #333, no color-scheme. `typoraExportHtml` gives Typora's
  shapes there only: list items without the editor's wrapper divs, no
  `<code>` inside `pre.md-fences` (a theme's inline `code {}` must not
  reach it), a cell's single `<p>` unwrapped. The snapshot carries the
  class hooks for every export (no export stylesheet keys on them):
  `pre.md-fences`, task `li.md-task-list-item.task-list-item` (+
  `task-list-done checked` / `task-list-not-done`). Settings › CSS
  snippets are not exported; PDF unchanged. Locked by
  `test-html-document.mjs`, `test:theme-export-assets`,
  `test:document-export-ui`.
- **Export as image** (#134, 2026-12-16; Typora File › Export › Image —
  ONE long image, not pages: docs/png-export-plan.md replaced its paginated
  plan): command `file.exportImage` (导出为图片…, no default key, palette,
  File menu, right-click 导出 › 图片 (.png)…), capability `imageExport`
  (false on phones). The HTML Studio in image mode (`format: 'png'`,
  `requestImageExport`): style incl. 当前主题, width 680 / 820 / 1040 (no
  全宽), font size, line height, title / YAML / contents (top only), custom
  CSS (shared with HTML), 清晰度 1× / 2× (default) / 3×; remembered apart
  from HTML (`imageExportTheme` / `imageExportWidth` / `imageExportScale`).
  The preview is `html:preview` with `purpose: 'image'`
  (`normalizeImageHtmlOptions`); `image:export` draws THOSE bytes
  (`html-export.js` `getPreview`), after the save dialog. Main
  (`image-export.js`): an offscreen, sandboxed window as wide as the page +
  2 × 32 px (the template's margin; ≥ 744, never the ≤ 720 px phone layout),
  `setZoomFactor(scale / frame scale)` so 1 CSS px = scale pixels (fonts never
  shrink), scrolled a screen at a time; frames come from `paint` events
  (`capturePage` only as a fallback: it answers at the SCREEN's scale), each
  checked by an 8 px red / blue square (right frame, byte order, scale). A
  paint right after `invalidate()` resends the frame already drawn (measured
  2026-12-16: eight tries in a row got the last tile's square), so every
  paint is looked at (the square only, `image.crop`) until the colour
  changed, invalidated again every 200 ms. A page shorter than the window is
  measured by its own box (scrollHeight is the window's height: a blank band
  under a short document). Rows
  stream into `png-encoder.js` (RGB, adaptive filters, pHYs 96 × scale dpi).
  Limits (`shared/export/image-export-plan.js`): 16384 wide, 32000 tall,
  64 MP per image, 200 images / 512 MB per export (`too-large` with the
  reason; never smaller text, never a cut-off end). A longer page is cut
  midway between top-level blocks into even parts (`<name>-1.png …`, a free
  `<name> (2)-1.png …` when any exists — never overwritten); parts are
  written as `*.horsemd-part` and renamed at the end; stop / failure / a
  dead renderer removes all of them; the window is destroyed and the temp
  folder removed in `finally`; one export per window. Done → a Pandoc-style
  dialog (打开文件 / 在文件夹中显示 / 关闭; several images: the folder),
  `image:openResult` opens only what main wrote. Locked by
  `test:image-export-plan` (in `test:document-export`), `test:image-export-ui`
  (decoded PNG: width = page × scale, pHYs, the document's red picture still
  red, text top to bottom, long document cut in a blank gap, stop, sources
  unchanged). Not verified when written: OSR frame scale / byte order on
  Windows and Linux (measured at run time, an error if wrong).
- **Print** (#209, 2026-12-19): command `file.print` (打印…, `Mod+Alt+P` —
  Mod+P is quick open; File menu, palette, under 导出 in the tab / file-tree
  menus), capability `print` (false on phones). The PDF Studio in print mode
  (`request.purpose === 'print'`, `requestPrint`): the same preview and
  settings without bookmarks and page range (the system's dialog asks for
  those). The document that is PRINTED is the preview's own HTML
  (`main/print-page.js` `webContents.print`, system dialog), not the PDF:
  Electron 34 prints a loaded PDF as an empty file and never calls back
  (measured on Windows). `print()` knows none of printToPDF's header /
  footer templates, scale or `@page` size, so for printing they are in the
  document — page margin boxes with `counter(page)` and `html { zoom }`
  (`buildPrintPageCss`) — and the preview PDF is made from that same file;
  paper and orientation are passed as well. The preview's temp folder is kept
  until the next preview / the Studio closes (`forget`; a stale task hands
  its folder back through latest-task-runner's `value`). Windows: the dialog's
  owner is the hidden print window, so that one is a child of HorseMD's
  window, over it; else the dialog went behind. Test runs never open the
  dialog: the settings are recorded (`__hmTestPrintCalls`,
  `__hmTestPrintResult`); `HORSEMD_TEST_PRINTER=<name>` prints silently to
  that printer. Locked by `test:print-ui`.
- **Phone PDF / HTML export** (2026-11-16, `platform/mobile-export.js`,
  lazy from `capacitor-api.js`): phones run the same PDF / HTML Studio
  against the desktop preview/save contract. Images are inlined as data:
  URLs (remote via HorseHttp, app URLs via fetch, library `file://` via
  Filesystem; PDF ≤ 160 MB, HTML ≤ 48 MB). PDF = `buildPdfDocument` (scale
  as `html{zoom}`) rendered off-screen by the native `HorsePdf` plugin
  (`native-export.js`; WKWebView print formatter / Android WebView print
  adapter), then page ranges + "n / total" numbers with pdf-lib
  (`shared/export/pdf-postprocess.js`, `test:pdf-postprocess`). Save =
  Cache/export/<name> + the share sheet (dismissed = cancel).
  `capabilities.pdfOptions` `{ headerFooterText: false, outline: false }`
  hides header / footer text and bookmarks (one 页码 switch); desktop has
  no pdfOptions. Phone layout (`hm-export-phone`, `ExportPhoneTabs`):
  预览 | 设置, fit-to-width PDF, phone-width HTML, 导出并分享. The status
  bar's 分享 opens a sheet: share Markdown / export PDF / HTML. Pandoc
  stays desktop-only. iOS (measured on an iPhone 13 mini against the
  desktop PDF of one document): WKWebView's print formatter draws a CSS px
  larger than Chromium's 0.75 pt and insets the content by the CSS `@page`
  margin on top of printableRect, so iOS gets `html{zoom: 0.92 × scale}`
  (`IOS_PRINT_ZOOM`), `@page { margin: 0 }` and a matching
  `viewportWidth`; text widths then equal desktop within 1 %. Android uses
  the CSS margin (NO_MARGINS in the print attributes). Known difference:
  WebKit ignores `break-after: avoid`, so on iOS a heading can end a page.
  Checked on the Android 16 emulator, the Huawei nova 5 Pro (WebView 114:
  legacy pdf.js build) and the iPhone 13 mini (2026-11-16). Found on the
  way: phones never showed a relative image in the editor (the editor's
  `file:///HorseMD/…` URL is not loadable in the web view);
  `window.api.displayUrlForFile` maps library files to Capacitor's served
  URL (`editor-dom-content.js`). Task lists in PDF / HTML export put the
  checkbox beside the item's text (desktop too; it stood on its own line).
- **Pandoc export** (`pandoc-export.js` + `pandoc-core.js` + `subprocess.js`):
  the executable is verified by absolute path + `--version`; the target format
  is a whitelist; args are built main-side; Markdown goes via stdin; `shell:
  false`; 2-min timeout. The source file's directory is passed as
  `--resource-path` so relative images resolve. Only the chosen executable
  path is persisted (`userData/document-tools.json`).
  Detection also reads `--list-extensions=gfm` (#167): Pandoc ≤ 2.10 rejects
  `gfm+tex_math_dollars` ("not supported for gfm", e.g. Ubuntu 22.04's 2.9),
  so those get plain `--from=gfm` (formulas as text) and a hint
  (`mathUnsupported`, `pandoc.oldMath`); 2.11+ keep `gfm+tex_math_dollars`.
  Checked with real 2.9.2.1 / 2.10 / 2.11 / 2.14 / 2.19 / 3.0 / 3.1 / 3.12
  (Windows too: 2.9.2.1 and 3.12.1 through the menu).
  Figures (2026-10-27, Typora parity — its docx/epub exports carry the
  rendered diagrams): Pandoc reads the source, so Mermaid / ```svg / an
  `<svg>` paragraph / a local `.svg` image reached Word as code or not at
  all. `lib/pandoc-figures.js` (renderer, lazy-loaded) finds them by mdast
  position and makes SVG data URLs (`renderMermaidForExport`,
  `svgCodeImage`: scripts dropped, intrinsic size); main
  (`pandoc-figures.js`) rasterizes each in an offscreen window as an <img>
  (foreignObject labels paint, scripts never run) at 2× with a 192-dpi pHYs,
  then replaces ONLY the rendered ranges (`pandoc-figures-core.js`
  validates offsets) — docx/odt/rtf via a temp resource dir (removed after),
  EPUB as a sized raw `<img>` (EPUB ignores DPI), LaTeX into
  `<name>-figures/` beside the .tex; MediaWiki / txt unchanged. Locked by
  `test:pandoc-figures` + `test:pandoc-figures-ui`. `txt` uses `--to=plain`
  (Pandoc wrote Markdown for .txt).
  Success dialog (`PandocExportStatus.jsx`): file name + folder, then 打开文件
  (focused, Enter) / 在文件夹中显示 / 关闭 (Esc). Nothing opens by itself.
  `pandoc:openResult` takes only 'file' | 'folder' — main opens the path it
  just wrote (`lastExportPath`), never one from the renderer; a failed or
  missing open keeps the dialog with the reason. Locked by
  `test:pandoc-export-ui` (fake `pandoc` script, stubbed shell).
- **AI chat, AI rewrite and the terminal panel** (2026-12-25,
  [`docs/ai-and-agent-prd.md`](./docs/ai-and-agent-prd.md); two groups of
  users: an API key / local model, or their own Agent in a terminal). Both off
  by default (`settings.aiEnabled` / `terminalEnabled`, Settings › AI 与
  Agent, desktop only); off = no button, menu item, command
  (`setFeature` / `isFeatureOn` in command-definitions.js) and no code loaded.
  - Panel (`components/assistant/AssistantPanel.jsx`, state in
    `hooks/useAssistant.js`): right of `main.pane-center`, tabs AI 对话
    (Mod+Alt+J) / 终端 (Ctrl+`); closed = hidden, the terminal goes on. Not in
    secondary windows (they send it to main); the rewrite works there too.
  - Rewrite (Mod+J, right-click › AI 改写): `editor-ai-range.js` marks the
    range (a decoration, mapped through edits); 接受 replaces it in ONE step
    and publishes the reprint; edited meanwhile → refused; tables, pictures,
    formulas, code → a toast. Changed numbers / links / code need a second
    click (`protected-facts.js`). The card is a layer in the editor's
    scroller and gives the focus back to the text.
  - Requests (`main/ai/ai-service.js`): two protocols, OpenAI-compatible and
    Anthropic (official SDK with our `fetch`). Keys encrypted in
    `userData/ai/credentials.json`, never sent to the renderer, only to the
    host they were saved for; redirects refused; `http://` only for private
    hosts. The result carries the WHOLE answer (`text`): stream events and
    the invoke answer travel apart, and a rewrite was once accepted with its
    first six characters only — never build the final text from events.
    Answers show as text: no images loaded, no HTML.
  - Services (`shared/ai/services.js`; user 2026-12-25: like 云同步, every logo
    and command ready): 18 named ones + 其他, each with address, key page,
    logo (`assets/ai-providers`, sources in its README), one line, what to
    prepare; `components/settings/AiServices.jsx` uses the `.sync-provider-*`
    cards. A new service needs all of these, in both languages
    (`service-strings.js`); `test:assistant-core` checks it. Never write a
    model name in the code: `ModelPicker.jsx` reads the list once there is a
    key (paste / leaving the field) and puts models that write no text aside
    (`isChatModel`). A local program that does not run is a state, not an
    error. Gemini and Grok answer a wrong key with HTTP 400. Checking the
    addresses from plain Node fails now and then for Beijing (Node's 250 ms
    connect attempt); ask from the app.
  - Reasoning level + context length (user 2026-12-30: ask the service which
    a model has, let the user choose; `ModelSettings.jsx`, per conversation and
    on the service). `ai:about` → `{ context, output, levels, applies }`
    (`shared/ai/model-about.js`, field names from each service's
    documentation): from `/models`, Ollama's `/api/show`, LM Studio's
    `/api/v1/models`, Gemini's own list (key in a header, never in the
    address), Claude's `/v1/models/{model}`. Kept in memory; asked when the menu
    opens or a question goes (which waits ≤ 4 s), never an error. Most services
    list names only: then the usual levels are shown. Traced (kind `ai`,
    step `about`: which fields came, the status of a refusal). Both stand
    in the composer beside the model's name (user 2026-12-30, fourth version:
    "take them out, right where the model is chosen"; Codex): a button and a
    plain list each, the chosen value is the button's text, grey 推理 /
    上下文 = default. Nothing there for what a model does not have: no levels →
    no 推理; the service does not say how much it holds → no 上下文 (Ollama
    always). No pages, no coloured segments, no lines of points. The bar stays
    ONE line at any width (the model's name gives way). A refused key is said
    in the model menu. In the form a select. No model table of
    our own, no third-party one (models.dev).
    - Levels (`shared/ai/thinking.js`): each service has its own words;
      `thinkingBodies` lists the bodies to try, `sendThinking` goes on at a
      refusal, last without, and remembers. A level the model does not have
      counts as none.
    - Context: no request field anywhere but Ollama, so it is what we SEND
      (`lib/assistant/fit-question.js`: question, selection, document, files;
      older messages out first; told under the answer; tokens estimated high,
      a quarter kept for the answer). Not known + not chosen = as before
      (300 000 characters). Ollama's default is 4K below 24 GB of graphics
      memory and drops the rest silently; its OpenAI address cannot set it: a
      chosen length goes to `/api/chat` with `num_ctx`.
    One real service was tried in the app (SenseNova, 2026-12-31: every level,
    the length, compacting, notes, rewrite, a picture, stop, a wrong key), and
    OpenRouter's public list; the others and Ollama only as stand-ins. A model
    whose `output_modalities` have no text is put aside (`writesText`). Locked by `test:ai-model-about`, `test:ai-service`,
    `test:ai-ui`, `test:panel-contrast-ui`.
  - What the context holds, and compacting (user 2026-12-30; after Claude Code,
    Codex, OpenCode; `lib/assistant/compact.js`): a ring beside the model
    (`ContextUsage.jsx`; a number where the limit is not known) with what the
    document, the files and the talk take. `used` on an answer: the service's
    own count (`stream_options.include_usage`, asked without it where refused;
    Mistral does not know the field) shared out over our estimates (`parts`);
    the talk is counted as it is now. `/compact [what to keep]`, the button, or
    by itself: over 80 % or when messages would be left out, and once more after
    a `too-long` where nobody said the limit. The older part → a summary
    (`chat.compacts: [{ upto, text }]`; every message stays in the file and on
    screen), sent in the system text as `<earlier>`; whole exchanges stay word
    for word (≤ 15 000 tokens or 15 %, the last one always). A question changed
    above a summary takes it out of force (`inForce`). A talk too long for one
    request goes in parts, each with the summary so far. Not when it would save
    little; not again after two failures in a row (then the oldest messages are
    left out, as before). What a summary must hold: Settings › 提示词 ›
    压缩对话. It is asked for in a third of the talk's length at most. No switch to turn it off. Locked by `test:chat-compact`,
    `test:ai-compact-ui`.
  - Several at once (user 2026-12-26: neither could be opened twice; VS Code,
    Cursor): both panes have a row of tabs with + (`PaneTabs.jsx`). A hidden
    one goes on; a dot = being answered / something new (an answer, a bell).
    Closing a conversation's tab keeps it in the history and lets its answer
    finish; the open ones are back after a restart, terminals are not. Each
    conversation keeps the service + model of its last question (`ai:run`
    takes `model`), its draft and its scroll place. A terminal tab takes the
    program's own title (OSC 0 / 2); a herdr session already open is shown,
    not attached twice; closing asks about that terminal's program only
    (`terminal:busy` with an id).
  - Chat pane (`ChatPane.jsx`; user 2026-12-25: bubbles, icons, files and
    folders, smooth text, history — finish the whole class, look at it):
    conversations are not tied to a document (`useChats.js`; kept in
    `userData/ai/chats/<id>.json` + index, `main/ai/chat-store.js`; saved
    every 3 s while an answer runs, at once when it ends). Files / folders are
    read when the question goes (`main/ai/attachments.js`, `ai:collect`): the
    text of an unsaved tab instead of the disk's, the current document never
    twice, 300 000 characters together, relative paths only.
    `lib/assistant/stream-text.js` closes half-written Markdown before it is
    drawn (`settleMarkdown`) and splits the answer so only its last block is
    read again; a new mark needs a case in `test:ai-chats` (every prefix of an
    answer: no symbol shows, text never goes back). The chat's own buttons
    are a portal into the panel's head (`slot`).
  - Word, PDF, pictures in the chat (user 2026-12-28; "no complexity, best
    practice": libraries, not parsers of ours). Office files →
    `main/ai/office-text.js`: Word (mammoth → HTML, word-extractor for .doc;
    told apart by the first bytes), tables (SheetJS from its own server: npm's
    `xlsx` is old), slides / odt / rtf / epub (`officeparser/slim`); read in a
    thread (`office-reader.js`, unpacked from the asar), else 100 000 rows stop
    every window for 1.6 s. Which files: `shared/ai/office-files.js`; .ppt /
    .key / .pages are told to be saved anew. Any other file with text in it is
    text (`decodeText`: UTF-8, UTF-16, GB 18030), whatever its name.
    PDF → `lib/assistant/pdf-text.js` in the window (pdf.js; the character maps
    come through `ai:cMap` from node_modules, without them a PDF that only
    names its Chinese font has no text); pages without text go as pictures.
    Pictures → `lib/assistant/pictures.js` (≤ 2000 px, drawn anew: upright,
    no EXIF), stored at once in `userData/ai/pictures/<chat>`
    (`picture-store.js`), named in `messages[].pictures`, sent again with every
    follow-up (20 a request); main turns ids into base64 (`load` in
    ai-service.js), before the text; a message without any stays a string. A
    4xx / 5xx that says so → `no-pictures` (`refusesPictures`). Locked by
    `test:ai-files-ui`, `test:ai-service`.
  - 插入文档 of an answer (user 2026-12-26: it went in with no caret in the
    text — to the document's first line, off screen — and nothing said where;
    `editor-insert-spot.js`, source mode `lib/assistant/source-insert.js`,
    drawn by `insert-spot.js` over the page). Hovering names the place in words
    and marks it (a line between blocks, a caret in a text); a click inserts,
    scrolls there, tints it for 5 s with 撤销 beside it. A caret counts only
    where the user clicked / typed (`touched`, by tab) or away from the
    document's start; else the end. Selected text is never replaced; the
    answer goes exactly where the caret is: one paragraph into the text,
    several blocks between the halves of the paragraph (user 2026-12-27: they
    went below it, while the words said "at the cursor"), also in a quote or
    an item; the end of a list's / quote's last line = below the whole of it.
    A heading, a table, code take none: below it, and the words say that. 撤销 does nothing once
    something was edited since (`undoDepth`).
    Bubbles are as wide as their text; a wide panel keeps an 800 px column.
    Icon buttons say what they do through `data-tip` (`tips.js`, 0.3 s), not
    `title`; the words come back when the list stops gliding under a
    resting pointer (a pointer at rest sends no event). Locked by `test:ai-insert-ui` (LF + CRLF, source, large file).
  - 填入批注 in the chat (user 2026-12-29: it was only in the terminal; a thing
    built for one pane: ask whether the other needs it). `note-edits.js` (pure):
    the notes go along as `<notes>`, the answer gives `<edit n="…">` per note
    (`NOTE_RULES`, fixed; the request itself is `prompts.chatNotes`), read at
    any cut of the stream. `n` = the number on the note's dot, bare notes
    after them. The set is kept on the question (`message.notes`, `applied:
    { n: text }`); what a card offers comes from the DOCUMENT (`matchNotes`: the
    note still stands there), so ⌘Z brings 替换原句 back. Later answers belong to
    the last question with notes. `editor-note-edits.js`: any number at once =
    one step; ranges mapped through edits for 撤销 (passage AND note back);
    refused rather than guessed; bold / link around the note stays.
    `note-source.js`: the same in a textarea. Locked by `test:note-edits`,
    `test:ai-notes-ui`.
  - `/` commands (`lib/assistant/chat-commands.js`): name, English or pinyin;
    `、` counts as `/`; Enter sends, Tab adds a request; the talk shows the
    command's name, the model gets the whole text; `@` opens the picker.
    Agents with a start command and a logo: `lib/assistant/agents.js`.
  - Terminal (`TerminalPane.jsx`, xterm; `main/terminal/`): node-pty in a
    utilityProcess; only the main window may open one. Local shell, the
    system's `ssh`, herdr itself (every running one: `herdr` / `herdr session
    attach <name>`; user 2026-12-25: only single Agents could be opened) or one
    Agent of it (`herdr agent list` / `terminal attach`). Mouse in pixels
    (mode 1016, Claude Code): herdr needs the pty's pixel size, which node-pty
    leaves 0 — `terminal-host.js` sets it, `lib/assistant/terminal-pixels.js`
    keeps every size and position on whole pixels per cell. Copying and
    scrolling as in Ghostty (user 2026-12-26: text selected in herdr could not
    be copied, scrolling was dull): what a program copies comes as OSC 52,
    which xterm drops (`terminal-clipboard.js`; writing only, a question gets
    no answer); xterm counts a trackpad at 0.3 and sends one report per event
    however far it went, so on macOS `terminal-wheel.js` counts it twice and
    sends every row (a synthetic one-line wheel event each; plain scrollback
    stays xterm's). Option + drag selects over a program that has the mouse.
    Drawn by `@xterm/addon-webgl` while shown (about a quarter less CPU per
    painted frame), elements without it; CDP's emulated device scale draws it
    at the wrong size — test with `--force-device-scale-factor`.
    Its colours are a setting of their own (`settings.terminalTheme`, user
    2026-12-26; `lib/assistant/terminal-themes.js`, values from the theme files
    Ghostty ships, never from memory; '' = the app's look read from the page;
    contrast ≥ 4.5 kept, as in VS Code).
    Text selected in the document (user 2026-12-26: like the chat's chip)
    waits as a chip in the terminal's foot and goes in with the FIRST WORDS
    typed to an Agent (`typing-gate.js`, `term.onData`: after an input method,
    ahead of the word, one bracketed paste), not with the selection itself:
    what is in a terminal cannot be taken back. Not before `/…`, `!…` or a
    digit (a menu), not into a plain shell (`agentListens`: the program in
    front, asked again every 2 s while the chip waits), not above 20 000
    characters; `settings.terminalSelection` turns it off. It never saves the
    file; unsaved changes are said in the text. The foot keeps its height: a
    row of its own would resize the program at every selection.
    `hooks/useSelectedText.js` is shared with the chat.
    Pictures (user 2026-12-26: a screenshot could not be pasted to Claude Code
    in herdr on the mini). A terminal carries text only, and the Agent looks in
    the clipboard of the computer IT runs on. A pasted (⌘V, on macOS over ssh
    ⌃V too, `terminal:clipboardImage`) or dropped picture goes over ssh's stdin
    into `~/.cache/horsemd/images` there (`main/terminal/terminal-images.js`:
    size checked, ours older than 7 days removed, ≤ 30 MB, BatchMode: SSH key
    needed), local ones into the temp folder; then the paths go in as ONE
    bracketed paste, blanks between them (Claude Code: `[Image #1] [Image
    #2]`; with line breaks it takes none). Text that comes with a picture
    (Excel) stays text. A paste event can come empty while the clipboard is
    full (once in 30): it is asked for once more.
    Files dropped on the panel (user 2026-12-28: from WeChat or the desktop
    they were opened in the editor) are the panel's, wherever on it they are let
    go: `useDropOpen` leaves `.hm-assistant` out, `AssistantPanel` takes the
    drag and hands `[{ file, path }]` (`lib/panel-drop.js`) to the pane in front
    (`drops`), with words of its own over it. Conversation =
    attached; terminal = the paths, one paste, no Enter. A tree row carries
    `application/x-horsemd-path` and allows `move` only (another `dropEffect`
    refuses the drop). On another computer (`terminal-files.js`): the place in
    the shared folder when it is there, else a copy by tar over ssh in
    `~/.cache/horsemd/files/drop-…` (7 days, ≤ 300 MB / 20 000 files; folders
    too), said as a copy: what an Agent changes there stays there. Pasted
    files the same (`copiedFiles`: each must be on the disk). Locked by
    `test:panel-drop-ui`.
    A path or URL on several rows is copied whole by a double click on any of
    them (user 2026-12-27; `lib/assistant/terminal-wrapped.js`). Claude Code
    breaks its lines itself (no soft wrap to follow) and copies the clicked row
    only, in every terminal; its own DRAG joins them. When its OSC 52 (or ⌘C of
    xterm's selection) carries what was double-clicked, the other rows' parts
    are added from the screen: only where the next piece had no room left,
    inside the pane's / column's borders, not into another item or path. OSC 8
    says a URL exactly (Claude Code marks URLs, not paths). A path is then asked
    for (`terminal:firstPath`: here, else over ssh) and another reading that
    exists replaces the guess. Locked by `test:terminal-wrapped`,
    `test:terminal-wrapped-ui`.
    A file address clicked with ⌘ / Ctrl opens (user 2026-12-28; no IDE: no
    code editing, running, projects). The screen gives READINGS
    (`lib/assistant/terminal-paths.js`, longest first: rows broken by the
    program, brackets, Chinese glued to it, `:12:5`, OSC 8), the disk says which
    one is there (`main/terminal/terminal-open.js`). Relative paths: herdr's pane
    in front, then its tab and workspace; a local shell's cwd (lsof / proc; not
    on Windows). Markdown / UTF-8 text → a tab (`hm:open-document`); picture,
    film, sound → `FileLook.jsx` over the window (`Lightbox.jsx`, shared with the
    editor); documents → the system; a program is never started, only shown in
    its folder (a script is text; links are followed first). Another computer:
    the shared folder's own file when size and time agree, else a read-only copy
    (≤ 300 MB, 7 days) that is only looked at and says so. The click is taken in
    the capture phase: the program in the terminal does not get it.
    `linkHandler.activate` stays a no-op (xterm's own asks with confirm()).
    Not found: a word in the middle of a name with blanks. Locked by
    `test:terminal-open` (11 550 clicks: paths × words around × widths × every
    cell), `test:terminal-open-ui`.
    填入批注 saves the document, maps the path (`remotePath`),
    checks the file there and never presses Enter. It gives the notes and the
    file's path ONLY (`annotationPrompt`; user 2026-12-26: what to do with them
    is theirs to say) and ends with a line break for the user's own words. EVERY paste goes through
    `terminalSafeText` (xterm keeps an `ESC[201~` in it, which ends the
    bracketed paste); without bracketed paste it becomes one line. Keys in
    the terminal belong to the program (`keybindingMatchesEvent`; Windows /
    Linux menu shortcuts via `setIgnoreMenuShortcuts`). A running local
    program asks before closing / quitting.
  - Packaging: `npmRebuild: false` (node-pty is N-API; electron-builder's
    node-abi does not know Electron 45). A platform's `files` list needs
    `out/**/*` first: with only `!` patterns electron-builder packs the whole
    repo. terminal-host runs from app.asar on macOS and from the unpacked
    folder elsewhere (`terminalHostModulePath`); `scripts/fix-node-pty.mjs`
    restores spawn-helper's execute bit. Check a packaged app with
    `HM_TEST_APP_EXE=… npm run test:terminal-ui`.
  - Prompts (`lib/assistant/prompts.js`, `prompt-strings.js`,
    `settings/PromptSettings.jsx`; user 2026-12-27): every text HorseMD sends
    for the user is theirs to change in Settings › 提示词 — terminal notes /
    selection, `/` commands, rewrite actions, standing wishes, 复制给 AI — with
    own ones added and unused ones hidden. `settings.aiPrompts` holds only what
    differs ('' = ready-made, so better defaults and the language still
    apply). A new text we send gets a `pr.default.*` / `chat.cmdText.*` string
    and a row there, never a literal in the code. `fillTemplate`: one pass,
    `{文件}` and `{file}` alike; a text without its main token gets the content
    at the end. Fixed, and said on the page: the rewrite's output rules (the
    card replaces text with the answer) and the chat's safety line.
  Not done: per-change review of an Agent's edits (PRD 4.4), phones. Locked by `test:ai-service`, `test:ai-chats`, `test:ai-office`, `test:ai-ui`, `test:ai-files-ui`, `test:ai-compact-ui`,
  `test:assistant-core`, `test:prompt-settings-ui`, `test:terminal-commands`,
  `test:terminal-ui` (a
  stand-in `ssh` / `herdr`; PowerShell on Windows), `test:panel-contrast-ui`.
- **PDF blocks over a page's end** (#221, 2026-12-31; option `splitBlocks`,
  内容跨页时 in the PDF Studio, printing and phones too; kept as
  `settings.lastPdfSplitBlocks`): a code block, a quote and the YAML card go on
  on the next page (default, Typora) or move there whole (the only way before:
  a long code block left most of a page empty). Split parts have their own
  border (`box-decoration-break: clone`), code keeps ≥ 2 lines on either side.
  Pictures, diagrams, formulas are never cut; table rows always could be.
  Locked by `test:pdf-split-blocks` (read from the final PDF),
  `test:pdf-split-blocks-ui`.
- **AI Phase 0** (`src/shared/ai-contracts.js` + `src/main/ai/`): pure, no-UI,
  no-network contracts (`AiRequest`, `ProviderAdapter`, `ContextSnapshot` with
  sha256 revision, `ChangeProposal` with before-check + stale refusal). Not
  used by the features above (their range is checked in the live document);
  meant for the per-change review. The phases in
  [`docs/ai-vmark-phase-plan.md`](./docs/ai-vmark-phase-plan.md) are replaced
  by the PRD.
- **Export save-dir remembering** (`export-prefs.js` + `export-prefs-logic.js`):
  PDF/HTML/Pandoc save dialogs default to the source Markdown's folder, and the
  choice is remembered **per file** — the same file keeps its chosen folder, but
  a different file still defaults to its own folder (do NOT use a single global
  last-dir); untitled docs fall back to a global last dir. Persisted in
  `userData/export-prefs.json`. The pure decision logic is split into
  `export-prefs-logic.js` so `scripts/test-export-prefs.mjs` can lock the
  per-file semantics without Electron.
- **PDF density** (`PDF_DENSITY_VALUES` in `src/shared/pdf-options.js` +
  `pdf-print-styles.js`): a comfort/standard/compact preset. The 12 spacing
  rules (body line-height, para/heading/list/li/blockquote/figure/img/math/hr
  margins) are CSS vars (`var(--hm-pdf-*, literal)`); `standard`'s values ARE
  the pre-density literals, so the default renders identically — validate via
  the rendered PDF, **not a CSS string diff** (the string changes because of
  `var()`). Heading line-height (1.3), code (1.6) and table-cell (1.4)
  line-heights + the `th/td > p { margin:0 }` reset stay **hardcoded** (not
  density levers — protects table measurement + heading hierarchy). Note `em`
  margins do NOT scale with `line-height` (em is font-size-relative), so ALL
  spacing rules must be parameterized for uniform compactness. Persist only
  `densityPreset` (`settings.lastPdfDensityPreset`), **not the whole options
  bag** (header/footer/title/page-ranges are per-document and must not leak
  across docs). The live page-count estimate is the preview's real `numPages`,
  lifted via an `onPageCount` callback. Locked by `scripts/test-pdf-density.mjs`.

## Testing

There is no single `npm test` command. The repository has deterministic Node
tests plus hidden, isolated Electron/CDP UI sessions. Run `npm run build` before
focused tests and use `npm run test:ui-regression` for editor/PDF/UI changes;
the suite currently covers seven sessions plus standalone regressions. Input
rules and source-fidelity tests type one character at a time through
`scripts/lib/human-input.mjs`. See [`docs/development.md`](./docs/development.md).

Systematic (not random) coverage of the rich/source contract:
`test:mark-combinations-ui` (every pair of inline marks × shape × context ×
text kind, ~325 000 cases with FULL=1) and `test:spec-corpus-ui` (all 676
CommonMark / GFM spec examples: unchanged reprint is exact, single-character
edits reprint and stay inside their block). Run both after touching the
serializer, the parsers' remark plugins, the validator or the reprint engine.

Test tiers (docs/development.md): a small change runs its own and the
directly related tests; a core change (editor core, reprint / serializer /
validator, App.jsx shell, main lifecycle / quit / session) or a release runs
the full `test:ui-regression` (`HM_KEEP_GOING=1`, resume with `HM_FROM=`;
`HM_SHARD=1/4` … `4/4` side by side: the clipboard tests are all in part 1).

Nightly (mini, launchd `com.horsemd.nightly-rich-source`, 03:30;
`scripts/nightly-install.sh` / `--remove`): `scripts/nightly-rich-source.mjs`
builds the LAST COMMIT in its own worktree and runs the full combination test
and the fuzzer (FORMAT + PASTE) with seeds from the date, the spec
corpus and the full UI regression; summary in `~/Library/Logs/HorseMD-nightly/<date>.md`. Read it at the
start of a session and triage new families.

Rich/source sync work: run the seeded fuzzer (`npm run fuzz:rich-source-ui`,
`FUZZ_FORMAT=1` adds shortcut formatting over ranges and block conversions,
`FUZZ_UI=1` the slash menu, block-handle drags and table row / column handles,
`FUZZ_INDENT=1` Mod+] / Mod+[, `FUZZ_COLOR=1` text colours, `FUZZ_PAIRS=1` inline pairs typed out of order
and edits over whole selected blocks),
reproduce with `scripts/lib/probe-session.mjs`, and follow
[`docs/rich-source-fuzzing.md`](./docs/rich-source-fuzzing.md) (triage flow,
fixed families with root causes, prioritized open list). UI tests must wait
for the asynchronous source-mode switch before touching the textarea.

Test runs never open anything outside the app: under `--horsemd-test-background`
or `HORSEMD_TEST_RUN=1` (set by `scripts/lib/electron-test-app.mjs` on every
launch) main replaces `shell.openExternal` / `openPath` / `showItemInFolder`
with recorders (`globalThis.__hmTestShellCalls`) — the fuzzer's random clicks
on the fixture's link opened the user's browser (2026-11-05). A script that
spawns Electron itself must set `HORSEMD_TEST_RUN=1`.

The input trace is `<temp>/horsemd-input-trace-<pid>.jsonl`. Windows reuses
process ids: main moves a file left by an earlier process aside at start
(`…-<pid>-<mtime>.jsonl`), so a test reading `getInputTraceInfo().path` sees
only its own run. Update events are written synchronously (the install on
quit is traced in `will-quit`, just before the process exits).

On macOS, scripting `osascript "tell application \"Electron\""` can launch the
generic `node_modules` Electron bundle. Automated regression must use
`scripts/lib/electron-test-app.mjs` in background mode; user handoff must rebuild,
install and verify the current `/Applications/HorseMD.app`.

## When in doubt

Read the matching doc in `docs/` before changing a subsystem — many non-obvious
behaviors (editor data flow, drag regions, watcher echo suppression, the
title-bar layout) are documented there with their root causes.
