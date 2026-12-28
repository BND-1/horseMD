import { app, BrowserWindow, ipcMain, Menu, shell, net, safeStorage, session, clipboard, Tray, nativeImage, globalShortcut, powerMonitor, dialog, utilityProcess } from 'electron'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, basename, extname, resolve } from 'node:path'
import fs from 'node:fs/promises'
import { existsSync, statSync, realpathSync, renameSync, appendFileSync, constants as fsConstants } from 'node:fs'
import { exec } from 'node:child_process'
import { tmpdir } from 'node:os'
import { canGrantLocalFonts, createLocalFontGrant, getAllowedExternalUrl } from './security.js'
import { registerDocumentIpc } from './documents.js'
import { registerFileSystemIpc } from './filesystem.js'
import { registerSyncWorkspaceIpc } from './sync-workspaces.js'
import { registerSyncServiceIpc, SyncService } from './sync-service.js'
import { historyStore, initHistory, registerHistoryIpc, syncHistory } from './history/history-service.js'
import { createElectronRequest } from './sync/electron-request.js'
import { registerUpdater } from './updater.js'
import { registerDefaultApp } from './default-app.js'
import { registerWatcherIpc } from './watchers.js'
import { createSharePlaces, registerSharePlacesIpc, testMountReader } from './share-places.js'
import { networkVolumes } from './network-volume.js'
import { registerPictureVersionsIpc } from './picture-versions.js'
import { createWatchHost } from './workspace-watch-host.js'
import { terminalHostModulePath, watchHostModulePath } from './workspace-watcher.js'
import { registerGlobalSearchIpc } from './globalsearch.js'
import { createAiService, registerAiIpc } from './ai/ai-service.js'
import { createChatStore } from './ai/chat-store.js'
import { collectAttachments } from './ai/attachments.js'
import { createMediaFiles } from './ai/media-files.js'
import { createPictureStore } from './ai/picture-store.js'
import { createTerminalService, registerTerminalIpc } from './terminal/terminal-service.js'
import { registerImageActionIpc } from './image-actions.js'
import { registerEditCommandIpc } from './edit-commands.js'
import { createUiZoom } from './ui-zoom.js'
import { defaultMenuAcceleratorFor, menuAcceleratorFor, normalizeMenuKeybindingPayload } from './menu-keybindings.js'
import { loadThemeCss, resolveThemeFile } from './theme-css.js'
import { userCommandEnv, userCommandPath } from './shell-path.js'
import { createWindowManager } from './windows.js'
import { createMainWindowState } from './window-state.js'
import { ALWAYS_ON_TOP_MENU_ID, createAlwaysOnTop } from './always-on-top.js'
import { importPastedImages } from './pasted-images.js'
import { imageDirFor, isInside, linkForFile, markdownDestination } from './image-folder.js'
import { isLoopbackEndpoint, picgoUploadRequest, picgoUploadResult, safeUploadName } from './picgo-upload.js'
import { listThemeFiles } from './theme-list.js'
import { readLocalImage } from './image-upload-local.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

// Supported Markdown file types — single source for the open-dialog filter and
// the extension test used while scanning folders / launch args.
const MD_EXTS = ['md', 'markdown', 'mdx', 'txt']
const MD_RE = new RegExp(`\\.(${MD_EXTS.join('|')})$`, 'i')
// Pre-sync default for the global show/hide accelerator. The renderer owns the
// real default (command-definitions.js → 'window.toggleVisibility') and pushes
// the user's effective binding as soon as it mounts; this only covers the gap.
const DEFAULT_TOGGLE_WINDOW_SHORTCUT = 'Alt+M'
// OS-level shortcuts must be registered here (globalShortcut), but the binding
// itself is user-configurable in the renderer. The renderer may only bind
// commands in this whitelist — anything else in the payload is ignored, so a
// compromised renderer cannot hook arbitrary system-wide keys.
const GLOBAL_COMMANDS = {
  'window.toggleVisibility': () => toggleMainWindow()
}
const backgroundTestMode = process.argv.includes('--horsemd-test-background')
// Test runs never hand anything to the system: the rich/source fuzzer clicks
// at random, and since a plain click opens a link (2026-11-03) it opened
// https://example.com in the user's browser. Under --horsemd-test-background
// or HORSEMD_TEST_RUN=1 (every scripts/lib/electron-test-app.mjs launch)
// shell calls are only recorded in `globalThis.__hmTestShellCalls`; tests
// that check an open replace these functions with their own recorders.
if (backgroundTestMode || process.env.HORSEMD_TEST_RUN === '1') {
  globalThis.__hmTestShellCalls = []
  const record = (kind, result) => async (target) => {
    globalThis.__hmTestShellCalls.push(`${kind}:${target}`)
    return result
  }
  shell.openExternal = record('url', undefined)
  shell.openPath = record('path', '')
  shell.showItemInFolder = (target) => { globalThis.__hmTestShellCalls.push(`reveal:${target}`) }
  // Nor the user's keychain: sync credentials (safeStorage) go to Chromium's
  // mock keychain. With Electron 45 the login keychain's「Electron Safe
  // Storage」item answered errSecInteractionNotAllowed to the new binary (a
  // test cannot answer the access prompt), and every sync test failed.
  if (process.platform === 'darwin') app.commandLine.appendSwitch('use-mock-keychain')
}
const inputTraceEnabled = process.argv.includes('--horsemd-input-trace')

let mainWindow = null
// When true, the window is allowed to close without re-prompting (the renderer
// has confirmed there are no unsaved changes, or the user chose to discard).
let allowClose = false
// True once a real app quit is underway (Cmd/Ctrl+Q, menu Quit). Lets the close
// handler tell "quit the app" apart from "just close the window" (macOS keeps the
// app running on window close, but Cmd+Q must fully quit).
let isQuitting = false
let localFontGrant = null
let rendererReady = false
// The main window's renderer process is gone (render-process-gone): nothing
// can answer app-close-request until the window is reloaded.
let mainRendererGone = false
// Default-app IPC (#170); assigned once the IPC modules register.
let defaultApp = null
// Tray icon that keeps the app reachable while the window is hidden. Held in a
// module variable so it isn't garbage-collected (which would remove the icon).
let tray = null
// Settings › General "close to tray". The renderer owns the persisted value and
// pushes it here on mount. Default OFF on both sides: "close quits" stays the
// long-standing behavior; the tray is opt-in from Settings › General.
let closeToTray = false
// Registered OS-level accelerators: command id -> accelerator. Rebuilt whenever
// the renderer pushes the user's effective keybindings.
let globalShortcuts = new Map()

const inputTracePath = () => join(app.getPath('temp'), `horsemd-input-trace-${process.pid}.jsonl`)
// The file is named by process id, and Windows reuses ids: a file left by an
// earlier process got this run's events appended, and a reader took its old
// warnings for this run's (Windows 2026-11-08). It is moved aside before the
// first write; its events are kept.
if (inputTraceEnabled) {
  try {
    const tracePath = inputTracePath()
    renameSync(tracePath, tracePath.replace(/\.jsonl$/, `-${Math.round(statSync(tracePath).mtimeMs)}.jsonl`))
  } catch { /* no earlier file */ }
}
let inputTraceQueue = Promise.resolve()
// The quit flow (before-quit → window close → the renderer's answer →
// will-quit), written at once: a quit that never finished left no trace of
// where it stopped (mini 2026-11-10: Cmd+Q and SIGTERM ignored).
const traceKind = (kind, step, extra = {}) => {
  if (!inputTraceEnabled) return
  try { appendFileSync(inputTracePath(), JSON.stringify({ pid: process.pid, t: Date.now(), kind, step, ...extra }) + '\n', 'utf8') } catch { /* trace only */ }
}
const traceQuit = (step, extra = {}) => traceKind('quit', step, extra)

// Multi-window (tab tear-off): the registry of app windows, secondary
// windows, tab transfer, their sessions and the quit preparation
// (windows.js). `mainWindow` below stays the main window; it registers itself
// in createWindow. Only webContents of registered app windows are trusted.
const windows = createWindowManager({
  ipcMain,
  getMainWindow: () => mainWindow,
  isMainReady: () => rendererReady,
  focusMain: () => focusMainWindow(),
  windowOptions: (extra) => appWindowOptions(extra),
  installGuards: (win) => installWindowGuards(win),
  loadRenderer: (win, query) => loadAppRenderer(win, query),
  getUserDataPath: () => app.getPath('userData'),
  isQuitting: () => isQuitting,
  traceQuit,
  trace: (step, extra) => traceKind('window', step, extra),
  backgroundTestMode,
  onSessionEnd: () => updater.markSessionEnding(),
  onWindowCreated: (entry, options) => alwaysOnTop.attach(entry, options)
})
const isAppSender = (event) => windows.isAppWindowSender(event)
// 窗口置顶 (Always on Top) per document window: IPC window:setAlwaysOnTop /
// window:isAlwaysOnTop, the View menu checkbox, the settings window floating
// with a pinned document window (always-on-top.js).
const alwaysOnTop = createAlwaysOnTop({
  ipcMain,
  windows,
  trace: (step, extra) => traceKind('window', step, extra)
})
// The main window's position / size / maximized state across launches.
const mainWindowState = createMainWindowState({
  getUserDataPath: () => app.getPath('userData'),
  trace: (step, extra) => traceKind('window', step, extra),
  backgroundTestMode
})

// Preload asks synchronously so normal builds do not install per-event input
// listeners or send IPC traffic. The actual trace writer is also gated here,
// making the feature unavailable unless the process was explicitly launched
// with --horsemd-input-trace.
ipcMain.on('debug:inputTraceEnabled', (event) => {
  event.returnValue = inputTraceEnabled
})
ipcMain.handle('debug:inputTraceInfo', () => ({
  enabled: inputTraceEnabled,
  path: inputTraceEnabled ? inputTracePath() : null
}))
ipcMain.handle('debug:inputTrace', (event, entry) => {
  if (!inputTraceEnabled || !isAppSender(event)) return false
  let line
  try {
    const payload = entry && typeof entry === 'object' ? entry : { value: String(entry ?? '') }
    line = JSON.stringify({ pid: process.pid, ...payload }) + '\n'
  } catch {
    return false
  }
  // Avoid turning a malformed renderer payload into an unbounded log file.
  if (line.length > 2 * 1024 * 1024) return false
  inputTraceQueue = inputTraceQueue
    .catch(() => {})
    .then(() => fs.appendFile(inputTracePath(), line, 'utf8'))
  return inputTraceQueue.then(() => true).catch(() => false)
})

// ---- Safety net: never let a stray async error abort the whole app ----
// chokidar (and other fs/network async work) can reject with EACCES/EPERM when
// it touches a path we can't read — e.g. watching a folder whose subtree
// includes restricted system files. With Node's default unhandled-rejection
// behaviour an unhandled one of these would crash (SIGABRT) the main process on
// launch. Log and swallow instead; the watcher's own error handler does the rest.
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection (ignored):', reason?.message || reason)
})
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception (ignored):', err?.message || err)
})

// ---- Single instance: route any second launch into the existing window ----
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    const { files, folders } = extractArgs(argv)
    // macOS keeps the process alive after its final window closes. A new launch
    // reaches this handler before a replacement renderer is ready, so queue its
    // paths instead of sending them into a missing (or still loading) window.
    if (!rendererReady) {
      focusMainWindow()
      enqueueLaunch(files, folders)
      return
    }
    // A file already open in a secondary window goes there (focused); the
    // rest, and folders, go to the main window.
    const { forMain, groups } = windows.planOpenPaths(files)
    if (folders.length || forMain.length || !groups.length) focusMainWindow()
    windows.deliverOpenPaths(groups)
    if (folders.length) sendToRenderer('open-folder', folders[0])
    if (forMain.length) sendToRenderer('open-paths', forMain)
  })
}

// ---- First-launch open queue (#36): argv files (Win/Linux) and open-file
// events (macOS) arrive before the renderer has registered its open-paths
// listener. Hold them until the renderer signals 'app-ready', then deliver —
// otherwise the launched file is lost and the restored session shows instead.
let pendingLaunch = { files: [], folders: [] }
ipcMain.on('app-ready', (event) => {
  // A secondary window's renderer: its own listeners are up (it gets no
  // launch queue; its tabs come from window:initialTabs).
  const entry = windows.entryOf(event)
  if (entry?.role === 'secondary') {
    windows.markReady(event)
    return
  }
  // The settings window: ready for section requests (settings:section).
  if (entry?.role === 'settings') {
    windows.markSettingsReady(event)
    return
  }
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id) return
  rendererReady = true
  const { files, folders } = pendingLaunch
  pendingLaunch = { files: [], folders: [] }
  const { forMain, groups } = windows.planOpenPaths(files)
  windows.deliverOpenPaths(groups)
  if (folders.length) sendToRenderer('open-folder', folders[0])
  if (forMain.length) sendToRenderer('open-paths', forMain)
  windows.onMainReady()
  // Secondary windows of the last run come back once the main one is up.
  windows.restoreSaved({ skipPaths: files })
})

function enqueueLaunch(files = [], folders = []) {
  for (const file of files) {
    if (!pendingLaunch.files.includes(file)) pendingLaunch.files.push(file)
  }
  for (const folder of folders) {
    if (!pendingLaunch.folders.includes(folder)) pendingLaunch.folders.push(folder)
  }
}

// Split launch args into markdown files and folders. A folder argument (from
// the Explorer "Open with HorseMD" folder menu) opens as a workspace; markdown
// files open as tabs. Non-existent paths and flags are ignored.
function extractArgs(argv) {
  const files = []
  const folders = []
  // The app's own directory (in dev, argv includes "." / the project path). Never
  // open it as a workspace — that's how a bogus relative/CWD workspace slipped in.
  let appDir = null
  try {
    appDir = resolve(app.getAppPath())
  } catch {
    /* not ready yet */
  }
  for (const a of argv.slice(1)) {
    if (a.startsWith('-')) continue
    // Resolve to an absolute path so a relative arg (e.g. ".") never becomes a
    // workspace that later resolves against the process CWD.
    const abs = resolve(a)
    if (appDir && abs === appDir) continue
    // Windows "set as default": the probe file the Open-with dialog opened.
    if (defaultApp?.isProbeFile(abs)) continue
    if (!existsSync(abs)) continue
    let st
    try {
      st = statSync(abs)
    } catch {
      continue
    }
    if (st.isDirectory()) folders.push(abs)
    else if (MD_RE.test(abs)) files.push(abs)
  }
  return { files, folders }
}

// ---- Tray / show-hide window ---------------------------------------------
// "Close to tray" keeps the app running when the window is closed: the window is
// hidden instead, and the tray icon (or the global Alt+M shortcut) brings it
// back. A real quit still goes through the renderer's unsaved-changes confirm.
function trayIconPath() {
  // Packaged: electron-builder copies build/icons/32x32.png -> <resources>/icons.
  const packaged = join(process.resourcesPath, 'icons', '32x32.png')
  if (existsSync(packaged)) return packaged
  // Dev: app.getAppPath() is the project root.
  return join(app.getAppPath(), 'build', 'icons', '32x32.png')
}

// The native application menu is English-only, but the tray is the one surface
// a user sees while the window is hidden — follow the OS locale there.
function trayLabels() {
  const zh = String(app.getLocale?.() || '').toLowerCase().startsWith('zh')
  return zh
    ? { toggle: '显示 / 隐藏 HorseMD', quit: '退出 HorseMD' }
    : { toggle: 'Show / Hide HorseMD', quit: 'Quit HorseMD' }
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) createWindow()
    return
  }
  // Secondary windows hidden with it (close to tray / show-hide) come back.
  windows.showHiddenSecondaries()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

// Hiding HorseMD hides every window; showing the main one brings them back.
function hideMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide()
  windows.hideSecondaries()
}

function toggleMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) createWindow()
    return
  }
  // Visible AND focused -> hide. Anything else (hidden, minimized, or behind
  // another window) -> bring it to the front.
  if (!mainWindow.isMinimized() && mainWindow.isVisible() && (mainWindow.isFocused() || windows.anyFocused())) {
    hideMainWindow()
  } else {
    showMainWindow()
  }
}

// Tray "Quit". The window is shown first so the renderer's unsaved-changes
// confirm (a page dialog) is visible; isQuitting makes the window 'close'
// handler treat it as a quit instead of another hide-to-tray.
function quitApp() {
  isQuitting = true
  if (!mainWindow || mainWindow.isDestroyed()) {
    app.quit()
    return
  }
  showMainWindow()
  mainWindow.close()
}

// The tray menu mirrors the current global accelerator, so it stays correct
// after the user rebinds (or clears) the show/hide shortcut.
function rebuildTrayMenu() {
  if (!tray) return
  const labels = trayLabels()
  const accelerator = globalShortcuts.get('window.toggleVisibility') || ''
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: labels.toggle, accelerator: accelerator || undefined, click: () => toggleMainWindow() },
    { type: 'separator' },
    { label: labels.quit, click: () => quitApp() }
  ]))
}

function createTray() {
  if (tray) return
  let image = null
  try {
    const iconPath = trayIconPath()
    if (existsSync(iconPath)) image = nativeImage.createFromPath(iconPath)
  } catch {
    /* fall through — no usable icon means no tray */
  }
  if (!image || image.isEmpty()) return
  // Linux without a system tray (headless / some Wayland sessions) makes the
  // Tray constructor itself throw — the app must still start (the watcher
  // EACCES lesson: environment variance can never abort launch).
  try {
    tray = new Tray(image)
  } catch {
    tray = null
    return
  }
  tray.setToolTip('HorseMD')
  rebuildTrayMenu()
  // Windows/Linux: a plain left click toggles the window (right click still
  // opens the context menu). macOS shows the menu on click, per platform norms.
  if (process.platform !== 'darwin') tray.on('click', () => toggleMainWindow())
}

function destroyTray() {
  if (!tray) return
  try {
    tray.destroy()
  } catch {
    /* already gone */
  }
  tray = null
}

// Replace the whole set of app-owned global accelerators. Called once at startup
// with the default and again whenever the renderer's effective keybindings
// change. Returns the accelerators that actually registered plus the command ids
// the OS/another app already owns (the settings UI warns about those).
function applyGlobalShortcuts(payload) {
  for (const accelerator of globalShortcuts.values()) {
    try {
      globalShortcut.unregister(accelerator)
    } catch {
      /* already released (e.g. a later registration failed) — ignore */
    }
  }
  globalShortcuts = new Map()
  const unregistered = []
  for (const [commandId, accelerator] of Object.entries(payload || {})) {
    const action = GLOBAL_COMMANDS[commandId]
    if (!action) continue
    if (typeof accelerator !== 'string' || !accelerator.trim() || accelerator.length > 80) continue
    let registered = false
    try {
      registered = globalShortcut.register(accelerator, action)
    } catch {
      /* invalid accelerator string — leave the command unbound */
      registered = false
    }
    if (registered) globalShortcuts.set(commandId, accelerator)
    else unregistered.push(commandId)
  }
  rebuildTrayMenu()
  return {
    ok: true,
    accelerators: Object.fromEntries(globalShortcuts),
    unregistered
  }
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (app.isReady()) createWindow()
    return false
  }
  if (backgroundTestMode) return true
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  return true
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed() && rendererReady) {
    mainWindow.webContents.send(channel, payload)
  }
}

async function openExternalUrl(url) {
  const allowedUrl = getAllowedExternalUrl(url)
  if (!allowedUrl) return { ok: false, error: 'Unsupported external URL.' }
  await shell.openExternal(allowedUrl)
  return { ok: true }
}

// The BrowserWindow options of every app window (main and secondary): same
// title bar per platform, same preload and webPreferences. `extra` carries a
// secondary window's bounds.
function appWindowOptions(extra = {}) {
  return {
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: '#1a1b20',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    // macOS: place the traffic lights at a fixed spot so the renderer can
    // reserve a matching gap (see `.app.is-mac` rules in app.css). y centers the
    // ~12px buttons within the 40px top bar.
    trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined,
    // Windows/Linux: no native caption-button overlay — the renderer draws its
    // own minimize / maximize / close controls (so they can have custom hover
    // states). macOS keeps its native traffic lights via hiddenInset above.
    titleBarOverlay: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      // Security: keep the renderer isolated from Node. These are Electron's
      // defaults, but we set them explicitly so the posture is obvious and
      // robust against future default changes. sandbox stays off because the
      // preload is an ES module (the sandbox requires a CommonJS preload).
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      backgroundThrottling: !backgroundTestMode
    },
    ...extra
  }
}

// Security: never let a window navigate away from our own app content (e.g. a
// malicious link in a Markdown file), nor open new windows. External URLs open
// in the user's browser instead. Installed on every app window.
function installWindowGuards(win) {
  // A trackpad pinch magnifies the page, as in Typora and the browsers (#180:
  // looking at the details of a wide diagram). Electron turns it off by
  // default; it is visual only (no reflow) and the lightbox, which zooms on
  // Ctrl+wheel itself, keeps its own pinch (preventDefault). Set after every
  // load: a navigation resets it.
  win.webContents.on('did-finish-load', () => {
    win.webContents.setVisualZoomLevelLimits(1, 4).catch(() => {})
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    void openExternalUrl(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl && url.startsWith(devUrl)) return
    event.preventDefault()
    void openExternalUrl(url)
  })
}

// The renderer of a secondary window: the same page with
// ?hmWindow=secondary&wid=<n> (read by the preload).
function loadAppRenderer(win, query) {
  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL)
    for (const [key, value] of Object.entries(query || {})) url.searchParams.set(key, value)
    win.loadURL(url.href)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { query: query || {} })
  }
}

function createWindow() {
  rendererReady = false
  mainWindow = new BrowserWindow(appWindowOptions(mainWindowState.initialOptions()))
  // Before every other ready-to-show listener: a saved maximized window is
  // maximized before it is first shown.
  mainWindowState.attach(mainWindow)
  windows.registerMain(mainWindow)

  mainWindow.once('ready-to-show', () => {
    if (!backgroundTestMode) focusMainWindow()
    // Launch files/folders are delivered on the renderer's 'app-ready' signal
    // (see pendingLaunch below) — sending here races the renderer's IPC listener
    // registration, and the double-clicked file is lost to the restored session
    // (issue #36).
  })

  installWindowGuards(mainWindow)

  // Keep the renderer's maximize/restore button icon in sync with the real
  // window state (e.g. double-click drag-to-maximize, OS shortcuts).
  const emitMaxState = () => sendToRenderer('window:maximized', mainWindow?.isMaximized() ?? false)
  mainWindow.on('maximize', emitMaxState)
  mainWindow.on('unmaximize', emitMaxState)


  // Warn about unsaved changes before the window closes (macOS traffic light,
  // the custom Windows close button, Cmd/Ctrl+Q). The dirty state lives in the
  // renderer, so defer the close and ask it; it calls back via 'app:confirm-close'
  // (proceed) or 'app:cancel-close' (abort).
  allowClose = false
  mainRendererGone = false
  // Windows log off / shut down (see powerMonitor 'shutdown' in whenReady).
  mainWindow.on('session-end', () => updater.markSessionEnding())
  // The renderer died (crash, OOM, killed): its page is blank and nothing
  // will ever answer app-close-request, so quit and SIGTERM waited forever
  // (mini 2026-11-12: a 0.14.0 window without a renderer had to be
  // SIGKILLed). Like VS Code: say so and offer to reopen the window; a close
  // or quit no longer waits for an answer that cannot come.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    const win = mainWindow
    traceQuit('renderer-gone', { reason: details?.reason, exitCode: details?.exitCode, isQuitting })
    if (!win || win.isDestroyed() || details?.reason === 'clean-exit') return
    mainRendererGone = true
    rendererReady = false
    if (isQuitting) {
      allowClose = true
      win.close()
      return
    }
    if (backgroundTestMode) return
    const zh = String(app.getLocale?.() || '').toLowerCase().startsWith('zh')
    dialog.showMessageBox(win, {
      type: 'warning',
      buttons: zh ? ['重新打开窗口', '退出 HorseMD'] : ['Reopen Window', 'Quit HorseMD'],
      defaultId: 0,
      cancelId: 1,
      message: zh ? 'HorseMD 的窗口意外终止了' : 'The HorseMD window terminated unexpectedly',
      detail: zh
        ? `原因：${details?.reason || '未知'}。重新打开会恢复上次打开的文档；最后一次保存之后的修改可能没有保留。`
        : `Reason: ${details?.reason || 'unknown'}. Reopening restores the documents that were open; changes after the last save may be lost.`
    }).then(({ response }) => {
      if (!mainWindow || mainWindow.isDestroyed() || !mainRendererGone) return
      traceQuit('renderer-gone-choice', { reopen: response === 0 })
      if (response === 0) {
        mainRendererGone = false
        mainWindow.webContents.reload()
      } else {
        isQuitting = true
        allowClose = true
        app.quit()
      }
    }).catch(() => {})
  })

  mainWindow.on('close', (e) => {
    traceQuit('window-close', { allowClose, isQuitting, rendererReady, rendererGone: mainRendererGone })
    if (allowClose) return
    if (mainRendererGone || mainWindow?.webContents?.isCrashed?.()) {
      traceQuit('window-close-renderer-gone')
      allowClose = true
      return
    }
    e.preventDefault()
    // Closing to the tray keeps the app (and every open tab) alive, so the
    // renderer only has to flush pending edits — no unsaved-changes confirm.
    const toTray = closeToTray && !isQuitting
    if (toTray || !windows.hasSecondaries()) {
      sendToRenderer('app-close-request', { closeToTray: toTray, scope: 'app', extraDirty: 0 })
      return
    }
    // Closing the main window quits HorseMD. Secondary windows are asked
    // first (they flush and report their unsaved count); the main renderer's
    // one confirm then counts every window's unsaved documents.
    if (windows.isPreparingQuit()) return
    windows.prepareQuit().then(({ dirty }) => {
      sendToRenderer('app-close-request', { closeToTray: false, scope: 'app', extraDirty: dirty })
    })
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
    rendererReady = false
  })
}

// macOS: opening a file from Finder
app.on('open-file', (event, path) => {
  event.preventDefault()
  // Already open in a secondary window: that window shows it.
  if (rendererReady) {
    const { groups } = windows.planOpenPaths([path])
    if (groups.length) {
      windows.deliverOpenPaths(groups)
      return
    }
  }
  if (rendererReady && focusMainWindow()) {
    sendToRenderer('open-paths', [path])
  } else {
    // First launch: queue for the renderer's app-ready handshake (#36).
    enqueueLaunch([path])
    focusMainWindow()
  }
})

app.whenReady().then(() => {
  // Shut down / log off: an automatic update must not start installing
  // then (it could be killed half way). Windows: the window's session-end.
  powerMonitor.on('shutdown', () => updater.markSessionEnding())
  // Resolve the login-shell PATH in the background, so the first pasted image
  // does not wait for it (issue #160).
  userCommandPath().catch(() => {})
  // Win/Linux: argv carries the launched file/folder. Merge into the launch
  // queue (macOS open-file events already pushed above). Delivered on the
  // renderer's app-ready signal (#36).
  const launched = extractArgs(process.argv)
  enqueueLaunch(launched.files, launched.folders)
  ensureThemesDir()
  buildMenu()
  const allowLocalFonts = (webContents, permission, requestingUrl, isMainFrame) =>
    canGrantLocalFonts({
      permission,
      webContentsId: webContents?.id,
      // Every app window (main and secondary) may enumerate fonts; preview
      // workers and anything else may not.
      trustedWebContentsId: windows.isAppWebContents(webContents) ? webContents.id : -1,
      requestingUrl,
      currentUrl: webContents?.getURL() || '',
      devRendererUrl: process.env.ELECTRON_RENDERER_URL,
      isMainFrame,
      grant: localFontGrant
    })

  // Electron 34 reports Local Font Access as either `local-fonts` or `unknown`,
  // depending on the Chromium path. Only grant it briefly after the settings UI
  // explicitly requests font enumeration; every other permission stays denied.
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(allowLocalFonts(webContents, permission, details?.requestingUrl || '', details?.isMainFrame))
  })
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) =>
    allowLocalFonts(webContents, permission, details?.requestingUrl || requestingOrigin, details?.isMainFrame)
  )
  createWindow()
  // The tray icon exists only while "close to tray" is enabled — the renderer
  // pushes the preference on mount, which (re)creates or destroys it below.
  // Default off: no tray icon for users who never opt in.
  // Pre-sync default; the renderer replaces it with the user's effective binding
  // ('window:setGlobalShortcuts') as soon as it has loaded the keybinding store.
  applyGlobalShortcuts({ 'window.toggleVisibility': DEFAULT_TOGGLE_WINDOW_SHORTCUT })
  if (inputTraceEnabled) {
    console.log(`HorseMD input trace: ${inputTracePath()}`)
  }
  app.on('activate', () => {
    // macOS dock click: also restores a window that was hidden to the tray (the
    // window still exists, it's just not visible), and recreates a closed one.
    showMainWindow()
  })
})

ipcMain.handle('permissions:allowLocalFonts', (event) => {
  if (!isAppSender(event)) return false
  localFontGrant = createLocalFontGrant(event.sender.id)
  return true
})

// A real quit is starting (Cmd/Ctrl+Q, menu Quit, app.quit()). Mark it so the
// window 'close' handler quits the app rather than just closing the window.
app.on('before-quit', () => {
  traceQuit('before-quit')
  isQuitting = true
})

// Global accelerators are process-wide; release them on the way out so a
// relaunch (or another app) can register the same combination again.
app.on('will-quit', () => {
  traceQuit('will-quit')
  terminalService.stop()
  // Secondary windows closed by this quit come back on the next launch.
  windows.persistNow()
  globalShortcut.unregisterAll()
  // A downloaded update the user chose to install starts now (detached).
  updater.runPendingInstall()
})

app.on('window-all-closed', () => {
  // With close-to-tray on, the window is hidden rather than closed, so this
  // only fires for a real quit — or when the user turned close-to-tray off.
  if (process.platform !== 'darwin' && !closeToTray) app.quit()
})

// ----------------------------- IPC: file system -----------------------------

registerDocumentIpc(ipcMain, {
  getMainWindow: () => mainWindow,
  getUserDataPath: () => app.getPath('userData'),
  // The HTML export's current-theme style reads the theme itself (#198).
  getThemesDir: () => themesDir(),
  markdownExtensions: MD_EXTS,
  isTrustedSender: isAppSender
})

registerFileSystemIpc(ipcMain, { shell, markdownPattern: MD_RE })

// Local version history (docs/cloud-sync-review.md P1): userData/history.
initHistory(() => join(app.getPath('userData'), 'history'))
registerHistoryIpc(ipcMain)

// Workspace-wide content search (issue #120) — same markdownPattern so the
// search scope is exactly what the sidebar tree shows.
registerGlobalSearchIpc(ipcMain, { markdownPattern: MD_RE })

// The editor's image context menu (copy / path / reveal / save as).
registerImageActionIpc(ipcMain, { isTrustedSender: isAppSender, getMainWindow: () => mainWindow })
registerEditCommandIpc(ipcMain, { isTrustedSender: isAppSender })
const uiZoom = createUiZoom({ ipcMain, isTrustedSender: isAppSender, getMainWindow: () => mainWindow })

const syncService = new SyncService({
    getUserDataPath: () => app.getPath('userData'),
    safeStorage,
    // net.request, not net.fetch: 七牛 sends non-ASCII header bytes that make
    // net.fetch hang (sync/electron-request.js).
    request: createElectronRequest(net),
    // Files the sync replaces or deletes are kept in the local history.
    history: syncHistory,
    // Sync requests in the input trace (#161): method, URL, status, timing.
    traceLog: inputTraceEnabled
      ? (entry) => {
        const line = JSON.stringify({ pid: process.pid, t: Date.now(), ...entry }) + '\n'
        inputTraceQueue = inputTraceQueue.catch(() => {}).then(() => fs.appendFile(inputTracePath(), line, 'utf8'))
      }
      : null
})
registerSyncWorkspaceIpc(ipcMain, {
  getUserDataPath: () => app.getPath('userData'),
  isTrustedSender: isAppSender,
  // Stop syncing a folder: an encrypted folder's key leaves this device.
  beforeRemove: (rootPath) => syncService.forgetWorkspaceKey(rootPath)
})
registerSyncServiceIpc(ipcMain, {
  syncService,
  isTrustedSender: isAppSender,
  sendToRenderer,
  broadcast: (channel, payload) => windows.broadcast(channel, payload),
  collectDirtyPaths: () => windows.collectDirtyPaths()
})

// Folder watches run in their own process (workspace-watch-host.js): a
// native crash there (Air 2026-12-05, libuv abort() in a kqueue watch) ends
// that process, not HorseMD, and it is started again. Traced as kind 'watch'.
const folderWatchHost = createWatchHost({
  fork: (modulePath) => utilityProcess.fork(modulePath, [], { serviceName: 'HorseMD Folder Watcher' }),
  modulePath: watchHostModulePath(),
  trace: (step, extra) => traceKind('watch', step, extra)
})
// The share behind a workspace folder's address (share-places.js).
const sharePlaces = createSharePlaces({
  file: () => join(app.getPath('userData'), 'shares.json'),
  // The versions kept of the files there follow to the new address.
  onMoved: (from, to) => {
    traceKind('watch', 'share-moved', { from, to })
    return historyStore()?.movePath(from, to)
  },
  onMountsChanged: () => networkVolumes.forget(),
  ...testMountReader()
})
registerSharePlacesIpc(ipcMain, { places: sharePlaces, shell, isTrustedSender: isAppSender })
registerWatcherIpc(ipcMain, {
  sendToRenderer,
  markdownExtensions: MD_EXTS,
  isVolumeAway: (path) => sharePlaces.fileAway(path),
  folderWatcher: (dir, extensions) => folderWatchHost.watch(dir, extensions)
})

registerPictureVersionsIpc(ipcMain)

// AI services and the terminal panel (docs/ai-and-agent-prd.md). Both start
// nothing until the user turns them on in Settings and uses them.
const aiService = createAiService({
  getUserDataPath: () => app.getPath('userData'),
  safeStorage,
  request: createElectronRequest(net),
  trace: (step, extra) => traceKind('ai', step, extra)
})
registerAiIpc(ipcMain, {
  service: aiService,
  chats: createChatStore({ getUserDataPath: () => app.getPath('userData') }),
  pictures: createPictureStore({ getUserDataPath: () => app.getPath('userData') }),
  readMedia: createMediaFiles({ thumbnail: async (path) => (await nativeImage.createThumbnailFromPath(path, { width: 2000, height: 2000 })).toPNG() }),
  // The characters of Chinese and Japanese fonts that a PDF only names.
  readCMap: (name) => {
    if (!/^[\w-]{1,60}$/.test(name)) throw new Error('Not a character map.')
    return fs.readFile(join(__dirname, '..', '..', 'node_modules', 'pdfjs-dist', 'cmaps', `${name}.bcmap`))
  },
  collect: (items, { budget, live, exclude, texts } = {}) => collectAttachments(items, { markdownPattern: MD_RE, budget, live, exclude, texts }),
  isTrustedSender: isAppSender,
  broadcast: (channel, payload) => windows.broadcast(channel, payload)
})
const terminalService = createTerminalService({
  fork: (modulePath) => utilityProcess.fork(modulePath, [], { serviceName: 'HorseMD Terminal' }),
  modulePath: terminalHostModulePath(),
  getPath: () => userCommandPath(),
  getLocale: () => app.getLocale(),
  version: __APP_VERSION__,
  shell,
  readMounts: testMountReader().readMounts,
  trace: (step, extra) => traceKind('terminal', step, extra)
})
registerTerminalIpc(ipcMain, {
  service: terminalService,
  clipboardHasImage: async () => {
    const types = (await clipboard.read().catch(() => [])).flatMap((item) => item.types)
    return types.some((type) => type.startsWith('image/')) && !types.includes('text/plain')
  },
  isTrustedSender: isAppSender,
  isMainWindow: (event) => isAppSender(event) && !!mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents
})

ipcMain.handle('shell:openExternal', async (event, url) => {
  if (!isAppSender(event)) {
    return { ok: false, error: 'Untrusted renderer.' }
  }
  return openExternalUrl(url)
})
// options.markdownInApp (a link in a document, Typora parity): an existing
// Markdown file is not opened by the system — the renderer opens it as a tab.
ipcMain.handle('shell:openFileUrl', async (event, url, options = {}) => {
  if (!isAppSender(event)) {
    return { ok: false, error: 'Untrusted renderer.' }
  }
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'file:') return { ok: false, error: 'Only file:// URLs are supported.' }
    const targetPath = fileURLToPath(parsed)
    if (options?.markdownInApp && /\.(md|markdown|mdx)$/i.test(targetPath)) {
      const stat = await fs.stat(targetPath).catch(() => null)
      if (stat?.isFile()) return { ok: true, inApp: true, path: targetPath }
      if (!stat) return { ok: false, error: 'missing' }
    }
    const error = await shell.openPath(targetPath)
    return error ? { ok: false, error } : { ok: true }
  } catch (e) {
    return { ok: false, error: e?.message || 'Invalid file URL.' }
  }
})
ipcMain.handle('shell:showInFolder', async (_e, path) => shell.showItemInFolder(path))
// Electron 44+: the clipboard's methods return promises (W3C Clipboard API).
ipcMain.handle('clipboard:writeText', async (event, text) => {
  if (!isAppSender(event)) return false
  await clipboard.writeText(String(text ?? ''))
  return true
})

// ----------------------------- custom themes -------------------------------
// User-supplied CSS themes (e.g. migrated Typora themes) live in a `themes`
// folder under userData. Users drop a .css file in — OR a whole downloaded theme
// folder (Typora themes often ship as `name/coding/name.css` + assets), so we
// scan subfolders too (theme-list.js). The renderer lists them, reads the CSS,
// and injects it.
const themesDir = () => join(app.getPath('userData'), 'themes')
async function ensureThemesDir() {
  try {
    await fs.mkdir(themesDir(), { recursive: true })
  } catch {
    /* ignore */
  }
}

ipcMain.handle('themes:list', async () => {
  await ensureThemesDir()
  // A theme's support CSS (fonts.css, *.user.css) is not a theme (#195).
  return listThemeFiles(themesDir())
})

ipcMain.handle('themes:read', async (_e, file) => {
  // A .css path inside the themes dir (may be nested). Reject traversal.
  const { root, full } = resolveThemeFile(themesDir(), file)
  // Relative url(...) and local @import resolve against each CSS file (#154).
  return loadThemeCss(full, root)
})

ipcMain.handle('themes:reveal', async () => {
  await ensureThemesDir()
  return shell.openPath(themesDir())
})

// ----------------------------- image host upload ---------------------------
// Typora-style custom uploader: write the image bytes to a temp file, run the
// user's command with the file path appended as an argument, and return the URL
// it prints to stdout. PicGo-Core (`picgo upload`) and most uploaders print the
// final URL on its own line. We parse STDOUT ONLY for the URL — stderr carries
// warnings/errors (e.g. the AWS SDK v2 deprecation notice, whose a.co blog link
// would otherwise be wrongly matched as the upload URL). The PicGo desktop app
// (PicGo.exe) prints nothing useful to stdout but writes `![](url)` to the
// clipboard — the caller falls back to that (see image:upload).
// The command runs with the user's command-line PATH: an app started from
// Finder / the Dock only has /usr/bin:/bin, so `picgo upload` (npm, Homebrew,
// nvm) was "command not found" (issue #160).
async function runUploadCommand(command, file) {
  const env = await userCommandEnv().catch(() => process.env)
  return new Promise((resolve) => {
    const full = `${command} "${file}"`
    exec(
      full,
      { timeout: 60000, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env },
      (err, stdout, stderr) => {
        resolve({
          url: parseUploadedUrl(stdout || ''),
          stdout: stdout || '',
          stderr: stderr || '',
          error: err ? (err.message || String(err)) : '',
        })
      }
    )
  })
}

// "picgo: command not found" / "'picgo' is not recognized…": say what to do.
function commandNotFoundHint(command, output) {
  const text = String(output || '')
  if (!/command not found|not found|is not recognized|No such file or directory|ENOENT/i.test(text)) return ''
  const name = String(command).trim().split(/\s+/)[0]
  return process.platform === 'win32'
    ? `\n找不到命令「${name}」。请在设置里填写它的完整路径（在命令提示符里运行 where ${name} 查看）。`
    : `\n找不到命令「${name}」。请在设置里填写它的完整路径（在终端里运行 which ${name} 查看），或确认它已安装。`
}

// PicGo desktop (and uploaders that don't print to stdout) write the result to
// the clipboard — either as `![](url)` markdown or a bare URL. Extract the first
// http(s) URL from the clipboard text.
function extractClipboardUrl(text) {
  if (!text) return null
  const m = String(text).match(/https?:\/\/[^\s)"'<>]+/i)
  return m ? m[0].replace(/[)\]"'.,]+$/, '') : null
}

// PicGo desktop (PicGo.exe) writes the URL to the clipboard ASYNCHRONOUSLY after
// the upload — the `PicGo.exe upload` command returns to the prompt before the
// upload finishes, and the clipboard is written slightly later. So a single read
// right after the command exits races + misses it. Poll the clipboard for a
// short window until it changes to something with a URL.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitForClipboardUrl(beforeText, timeoutMs = 6000, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const clip = await clipboard.readText().catch(() => '')
    if (clip && clip !== beforeText) {
      const url = extractClipboardUrl(clip)
      if (url) return url
    }
    await sleep(intervalMs)
  }
  return null
}

function parseUploadedUrl(out) {
  const lines = String(out)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  // Prefer a line that is exactly a URL (the uploader's final output line).
  const exact = lines.filter((l) => /^https?:\/\/\S+$/i.test(l))
  if (exact.length) return exact[exact.length - 1]
  // Fallback: the first URL found anywhere, trimmed of trailing punctuation.
  const m = String(out).match(/https?:\/\/\S+/i)
  return m ? m[0].replace(/[)\]>"',.]+$/, '') : null
}

// PicGo app server upload (Typora-compatible, #35 / #193): the image goes to
// a temp file and PicGo gets its path (a server on another machine gets the
// file as form data) — the request and the answer are in ./picgo-upload.js.
// Uses net.fetch (Chromium stack) like the update check.
async function uploadViaServer(endpoint, name, bytes) {
  let dir
  try {
    let filePath = null
    if (isLoopbackEndpoint(endpoint)) {
      dir = await fs.mkdtemp(join(tmpdir(), 'horsemd-picgo-'))
      filePath = join(dir, safeUploadName(name))
      await fs.writeFile(filePath, Buffer.from(bytes))
    }
    const request = picgoUploadRequest({ endpoint, filePath, name, bytes })
    const res = await net.fetch(endpoint, { method: 'POST', headers: request.headers, body: request.body })
    const result = picgoUploadResult(res.status, await res.text())
    if (result instanceof Error) throw result
    return result
  } finally {
    // PicGo has read the file by the time it answers.
    if (dir) fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

ipcMain.handle('image:upload', (_e, command, name, bytes) => uploadImageBytes(command, name, bytes))

// An image the document already holds (#196, Typora's Upload Image / Upload
// All Local Images): main reads it (image-upload-local.js: data:, file:,
// absolute or relative to the document; image files only) and uploads it
// like a pasted one. The file stays where it is.
ipcMain.handle('image:uploadLocal', async (_e, command, src, docPath) => {
  if (!command || !String(command).trim()) return { ok: false, error: 'no-command' }
  const local = await readLocalImage({ src, docPath: typeof docPath === 'string' ? docPath : '' })
  if (!local.ok) return { ok: false, error: local.error, path: local.path }
  const res = await uploadImageBytes(command, local.name, local.bytes)
  return res.ok ? res : { ...res, error: 'upload', detail: res.error }
})

async function uploadImageBytes(command, name, bytes) {
  if (!command || !String(command).trim()) return { ok: false, error: 'No upload command configured.' }
  const cmd = String(command).trim()
  // PicGo app server (Typora-compatible, #35): "picgo" → default server, or any
  // http(s) URL → that endpoint. The PicGo GUI has no CLI; this is how Typora
  // talks to it. Otherwise fall through to the shell-command uploader below.
  let endpoint = cmd
  if (cmd.toLowerCase() === 'picgo') endpoint = 'http://127.0.0.1:36677/upload'
  if (/^https?:\/\//i.test(endpoint)) {
    try {
      const url = await uploadViaServer(endpoint, name, bytes)
      return url ? { ok: true, url } : { ok: false, error: 'No URL in PicGo server response.' }
    } catch (e) {
      return { ok: false, error: e?.message || String(e) }
    }
  }
  // Snapshot the clipboard BEFORE the upload — the PicGo desktop app (PicGo.exe)
  // writes `![](url)` to the clipboard instead of stdout, so if stdout has no URL
  // we read the clipboard + only trust it if it CHANGED during the upload (avoids
  // returning stale clipboard content for uploaders that don't touch it).
  const beforeClip = await clipboard.readText().catch(() => '')
  let dir
  try {
    dir = await fs.mkdtemp(join(tmpdir(), 'horsemd-img-'))
    const safe = (name || 'image.png').replace(/[\\/:*?"<>|]/g, '_') || 'image.png'
    const file = join(dir, safe)
    await fs.writeFile(file, Buffer.from(bytes))
    const res = await runUploadCommand(String(command).trim(), file)
    let url = res.url
    // PicGo.exe writes the URL to the clipboard async (after the command
    // returns), so poll for it instead of a single read (which races).
    if (!url) url = await waitForClipboardUrl(beforeClip)
    if (url) return { ok: true, url }
    const output = (res.stderr || res.stdout || res.error || '').slice(-500)
    return { ok: false, error: (output || 'No URL in command output or clipboard.') + commandNotFoundHint(cmd, output) }
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  } finally {
    if (dir) fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

// Pick a non-clobbering filename for `name` inside `dir`.
const uniqueImageFile = (dir, name) => {
  const safe = (name || 'image.png').replace(/[\\/:*?"<>|]/g, '_') || 'image.png'
  const ext = extname(safe) || '.png'
  const stem = basename(safe, ext) || 'image'
  let file = join(dir, `${stem}${ext}`)
  let n = 1
  while (existsSync(file)) file = join(dir, `${stem}-${n++}${ext}`)
  return file
}

const uniqueAssetFile = (dir, name) => {
  const safe = (name || 'attachment').replace(/[\\/:*?"<>|]/g, '_') || 'attachment'
  const ext = extname(safe)
  const stem = ext ? basename(safe, ext) : safe
  let file = join(dir, safe)
  let n = 1
  while (existsSync(file)) file = join(dir, `${stem}-${n++}${ext}`)
  return file
}

// `folder`: where inserted images / attachments go (main/image-folder.js;
// Settings › 文件与图片 or the document's `typora-copy-images-to`).
ipcMain.handle('attachment:save', async (_e, docPath, sourcePath, folder) => {
  try {
    if (!docPath) return { ok: false, error: 'Save the document before attaching files.' }
    if (!sourcePath) return { ok: false, error: 'No attachment selected.' }
    const st = await fs.stat(sourcePath)
    if (!st.isFile()) return { ok: false, error: 'Only files can be attached.' }
    const assetsDir = imageDirFor(docPath, folder)
    await fs.mkdir(assetsDir, { recursive: true })

    const sourceReal = realpathSync(sourcePath)
    let assetsReal = assetsDir
    try {
      assetsReal = realpathSync(assetsDir)
    } catch {
      /* just created; resolve() fallback below is enough */
    }
    const inAssets = isInside(resolve(assetsReal), sourceReal)
    if (inAssets) return { ok: true, path: linkForFile(docPath, join(assetsDir, basename(sourcePath))), name: basename(sourcePath) }

    const file = uniqueAssetFile(assetsDir, basename(sourcePath))
    await fs.copyFile(sourcePath, file, fsConstants.COPYFILE_EXCL)
    return { ok: true, path: linkForFile(docPath, file), name: basename(sourcePath) }
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
})

// The app-global folder where images pasted into an UNSAVED doc are parked (we
// don't know a document folder yet). Mirrors Typora's global image folder; on
// the doc's first save they're moved into its ./assets (see image:inlineForSave).
const pasteImagesDir = () => join(app.getPath('userData'), 'paste-images')

// Save a pasted/dropped image for a SAVED document into its image folder
// (`folder`, default ./assets — main/image-folder.js) and return the path to
// insert into the Markdown (Typora-style). Without it, pasted images become
// in-memory blob: URLs that vanish on reload.
ipcMain.handle('image:save', async (_e, docPath, name, bytes, folder) => {
  try {
    if (!docPath) return { ok: false, error: 'No document path.' }
    const dir = imageDirFor(docPath, folder)
    await fs.mkdir(dir, { recursive: true })
    const file = uniqueImageFile(dir, name)
    await fs.writeFile(file, Buffer.from(bytes))
    // POSIX-relative link so it round-trips in Markdown on every OS.
    return { ok: true, path: linkForFile(docPath, file) }
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
})

// Save an image pasted into an UNSAVED doc to the global paste folder and return
// a file:// URL — so it shows immediately as a real path (not a base64 blob),
// like Typora. It's relocated into ./assets when the doc is first saved.
ipcMain.handle('image:savePaste', async (_e, name, bytes) => {
  try {
    const dir = pasteImagesDir()
    await fs.mkdir(dir, { recursive: true })
    const file = uniqueImageFile(dir, name)
    await fs.writeFile(file, Buffer.from(bytes))
    return { ok: true, url: pathToFileURL(file).href }
  } catch (e) {
    return { ok: false, error: e?.message || String(e) }
  }
})

// Images in content pasted from another document (main/pasted-images.js):
// relative urls of the source document → paths valid for the target.
ipcMain.handle('image:importPasted', async (_e, sourceDocPath, targetDocPath, urls, folder) => {
  try {
    return { ok: true, results: await importPastedImages({ sourceDocPath, targetDocPath: targetDocPath || null, urls, pasteDir: pasteImagesDir(), folder }) }
  } catch (e) {
    return { ok: false, results: {}, error: e?.message || String(e) }
  }
})

// At save time, rewrite a doc's Markdown so no image link is a giant base64 blob
// or an absolute paste-folder path: base64 data URLs and file:// links in the
// global paste folder are written/moved into the doc's image folder (`folder`,
// default ./assets) and rewritten to short relative paths (the Typora
// end-state). Other links are left untouched.
ipcMain.handle('image:inlineForSave', async (_e, content, targetPath, folder) => {
  try {
    if (!content || !targetPath) return { content, changed: false }
    // `![…](…)` and the aligned image's `<p align="…"><img src="…"`
    // (renderer lib/aligned-image.js).
    const matches = [...content.matchAll(/(!\[[^\]]*\]\()([^)\s]+)(\))|(<p align="(?:left|center|right)"><img src=")([^"]+)(")/g)]
    if (!matches.length) return { content, changed: false }
    const assetsDir = imageDirFor(targetPath, folder)
    // Real path so the startsWith test below survives symlinks (e.g. macOS
    // /tmp → /private/tmp), since the link's path and userData may differ.
    let pdir = pasteImagesDir()
    try {
      pdir = realpathSync(pdir)
    } catch {
      /* folder not created yet — nothing to relocate from it */
    }
    let ensured = false
    const ensure = async () => {
      if (!ensured) {
        await fs.mkdir(assetsDir, { recursive: true })
        ensured = true
      }
    }
    let out = ''
    let cursor = 0
    let changed = false
    for (const m of matches) {
      const full = m[0]
      const html = m[4] != null
      const url = html ? m[5].replace(/&amp;/g, '&') : m[2]
      const linkTo = (file) => {
        const link = linkForFile(targetPath, file)
        return html
          ? m[4] + link.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + m[6]
          : m[1] + markdownDestination(link) + ')'
      }
      out += content.slice(cursor, m.index)
      cursor = m.index + full.length
      let replacement = full
      try {
        const dataM = url.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.*)$/i)
        if (dataM) {
          await ensure()
          const ext = dataM[1].toLowerCase() === 'jpeg' ? 'jpg' : dataM[1].toLowerCase().replace(/[^a-z0-9]/g, '') || 'png'
          const file = uniqueImageFile(assetsDir, `image.${ext}`)
          await fs.writeFile(file, Buffer.from(dataM[2], 'base64'))
          replacement = linkTo(file)
          changed = true
        } else if (/^file:\/\//i.test(url)) {
          const fsPath = fileURLToPath(url)
          let realFsPath = fsPath
          try {
            realFsPath = realpathSync(fsPath)
          } catch {
            /* missing file — leave the link as-is */
          }
          if (realFsPath.startsWith(pdir) && existsSync(fsPath)) {
            await ensure()
            const file = uniqueImageFile(assetsDir, basename(fsPath))
            await fs.copyFile(fsPath, file)
            fs.rm(fsPath, { force: true }).catch(() => {})
            replacement = linkTo(file)
            changed = true
          }
        }
      } catch {
        /* keep the original link so the image is never lost */
      }
      out += replacement
    }
    out += content.slice(cursor)
    return { content: out, changed }
  } catch {
    return { content, changed: false }
  }
})

// ----------------------------- window controls -----------------------------
// Custom min/max/close buttons (the native overlay is disabled so the renderer
// can style their hover states). macOS keeps its native traffic lights.
// Each acts on the window that asked (main or secondary).
ipcMain.handle('window:minimize', (event) => windows.windowOfSender(event)?.minimize())
ipcMain.handle('window:toggleMaximize', (event) => {
  const win = windows.windowOfSender(event)
  if (!win) return false
  if (win.isMaximized()) win.unmaximize()
  else win.maximize()
  return win.isMaximized()
})
ipcMain.handle('window:close', (event) => windows.windowOfSender(event)?.close())
ipcMain.handle('window:isMaximized', (event) => windows.windowOfSender(event)?.isMaximized() ?? false)
// Settings › General. The preference itself is persisted by the renderer; main
// only needs the live value.
ipcMain.handle('window:setCloseToTray', (event, value) => {
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id) return { ok: false }
  closeToTray = value === true
  if (closeToTray) createTray()
  else destroyTray()
  return { ok: true, closeToTray }
})
// Command palette ("Show / Hide Window"): the renderer can't hide/show its own
// window, so it asks main — the same toggle the tray icon and global shortcut use.
ipcMain.handle('window:toggleVisibility', (event) => {
  if (!isAppSender(event)) return { ok: false }
  toggleMainWindow()
  return { ok: true }
})
// Custom keybindings › global commands. The renderer resolves the user's
// effective binding and sends { commandId: electronAccelerator }; only the
// whitelisted GLOBAL_COMMANDS are accepted. `unregistered` reports combinations
// the OS/another app already owns so the settings UI can warn about them.
ipcMain.handle('window:setGlobalShortcuts', (event, payload) => {
  if (!mainWindow || event.sender.id !== mainWindow.webContents.id) {
    return { ok: false, accelerators: {}, unregistered: [] }
  }
  return applyGlobalShortcuts(payload)
})
// This is intentionally a narrow bridge to Electron's existing View menu role.
// DevTools remains desktop-only and renderer code never receives Node access.
ipcMain.handle('window:toggleDevTools', (event) => {
  let win = windows.windowOfSender(event)
  if (!win) return false
  // From the settings window (Settings › CSS 片段 › 检查元素): the document
  // to inspect is in the main window.
  if (windows.entryOf(event)?.role === 'settings' && mainWindow && !mainWindow.isDestroyed()) win = mainWindow
  win.webContents.toggleDevTools()
  return true
})

// The renderer confirmed it's safe to close (no unsaved changes, or the user
// chose to discard). A real quit quits the whole app; with close-to-tray on a
// plain close only hides the window (and `allowClose` stays false so the next
// close goes through the same confirm path again).
// Settings live in localStorage, which Chromium writes to disk lazily (and
// rate-limits for a renderer that writes often — the session state does): a
// crash, a forced kill or Windows ending the process at log-off lost a
// setting changed minutes before. The renderer asks for a flush after it
// saves the settings (rare).
ipcMain.on('storage:flush', () => {
  try { session.defaultSession.flushStorageData() } catch { /* best effort */ }
})

ipcMain.on('app:confirm-close', (event) => {
  const entry = windows.entryOf(event)
  // A secondary window's own close confirm: only that window closes.
  if (entry?.role === 'secondary') {
    windows.confirmSecondaryClose(entry)
    return
  }
  // The settings window never asks (it holds no document): never a quit.
  if (!entry || entry.role === 'settings') return
  const multiWindow = windows.hasSecondaries()
  traceQuit('renderer-confirmed', { isQuitting, closeToTray, ...(multiWindow ? { secondaries: true } : {}) })
  if (isQuitting) {
    allowClose = true
    windows.allowAllToClose()
    app.quit()
    return
  }
  if (closeToTray) {
    hideMainWindow()
    return
  }
  allowClose = true
  // Closing the main window with secondary windows open quits HorseMD: they
  // close too (their unsaved documents were in the confirm) and come back on
  // the next launch.
  if (multiWindow) {
    traceQuit('main-close-quits')
    isQuitting = true
    windows.allowAllToClose()
    app.quit()
    return
  }
  mainWindow?.close()
})
// The unsaved-changes confirm is a modal of this window: a quit from the Dock,
// a SIGTERM or Cmd+Q in a minimized / hidden / background window asked it
// where nobody saw it, and the app seemed to ignore the quit (mini
// 2026-11-10). Bring the window forward first, as document apps do.
ipcMain.handle('app:show-for-confirm', (event) => {
  const entry = windows.entryOf(event)
  if (entry?.role === 'secondary') {
    const shown = windows.focusEntry(entry)
    if (shown && !backgroundTestMode && process.platform === 'darwin') app.focus({ steal: true })
    traceQuit('window-shown-for-confirm', { shown, wid: entry.wid })
    return shown
  }
  const shown = focusMainWindow()
  if (shown && !backgroundTestMode && process.platform === 'darwin') app.focus({ steal: true })
  traceQuit('window-shown-for-confirm', { shown })
  return shown
})
// The user cancelled the close. Clear the quit intent so a later window-close
// (e.g. the macOS traffic light) isn't mistaken for a quit.
ipcMain.on('app:cancel-close', (event) => {
  const entry = windows.entryOf(event)
  // A secondary window kept open: nothing app-wide changes.
  if (entry?.role === 'secondary') {
    windows.cancelSecondaryClose(entry)
    return
  }
  if (entry?.role === 'settings') return
  traceQuit('renderer-cancelled')
  isQuitting = false
  updater.cancelPendingInstall()
})

// ----------------------------- update --------------------------------------
// In-app update (#164): check, download (verified) and install on restart —
// see updater.js. "Restart and install" quits through the tray-quit path, so
// the renderer's unsaved-changes confirm still decides.
// Written at once: the install on quit is traced in 'will-quit', and the
// process exits before a queued append runs (a busy machine lost it).
const traceLog = inputTraceEnabled
  ? (entry) => {
    try { appendFileSync(inputTracePath(), JSON.stringify({ pid: process.pid, t: Date.now(), ...entry }) + '\n', 'utf8') } catch { /* trace only */ }
  }
  : null
const updater = registerUpdater({
  app,
  ipcMain,
  net,
  shell,
  sendToRenderer: (channel, payload) => sendToRenderer(channel, payload),
  requestQuit: () => quitApp(),
  log: traceLog
})

// Default Markdown editor (#170): Settings › 通用 › 默认打开方式.
defaultApp = registerDefaultApp({
  app,
  ipcMain,
  sendToRenderer: (channel, payload) => sendToRenderer(channel, payload),
  log: traceLog
})

ipcMain.handle('menu:setKeybindings', async (_event, accelerators) => {
  const normalized = normalizeMenuKeybindingPayload(accelerators)
  if (!normalized.ok) return normalized
  menuKeybindings = normalized.keybindings
  buildMenu()
  return { ok: true, ignoredCommandIds: normalized.ignoredCommandIds }
})

ipcMain.handle('menu:getKeybindings', async () => ({ ...menuKeybindings }))

ipcMain.handle('menu:getSnapshot', async () => getMenuSnapshot())

// Menu actions are forwarded to renderer as commands: to the focused app
// window (main when none); commands for the main window's own surfaces
// (folder, sidebar panes, global search) always go to main (windows.js).
function menuCmd(cmd) {
  return (_item, focusedWindow) => windows.sendMenu(cmd, focusedWindow)
}

let menuKeybindings = {}

function menuAccelerator(commandId) {
  return menuAcceleratorFor(menuKeybindings, commandId, defaultMenuAcceleratorFor(commandId))
}

function serializeMenuItem(item) {
  return {
    label: item.label || '',
    role: item.role || '',
    type: item.type || '',
    accelerator: item.accelerator || '',
    ...(item.type === 'checkbox' ? { checked: item.checked === true, enabled: item.enabled !== false } : {}),
    submenu: item.submenu ? item.submenu.items.map(serializeMenuItem) : []
  }
}

function getMenuSnapshot() {
  const menu = Menu.getApplicationMenu()
  return menu ? menu.items.map(serializeMenuItem) : []
}

function buildMenu() {
  const isMac = process.platform === 'darwin'
  // Settings… (Cmd+, / Ctrl+,): in the app menu on macOS, File elsewhere.
  const settingsItem = { label: 'Settings…', accelerator: menuAccelerator('app.settings'), click: menuCmd('settings') }
  const template = [
    ...(isMac
      ? [{
          role: 'appMenu',
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            settingsItem,
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' }
          ]
        }]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New File', accelerator: menuAccelerator('file.new'), click: menuCmd('new') },
        { label: 'Open File…', accelerator: menuAccelerator('file.open'), click: menuCmd('open') },
        { label: 'Open Folder…', accelerator: menuAccelerator('workspace.openFolder'), click: menuCmd('openFolder') },
        { label: 'Attach File…', click: menuCmd('attachFile') },
        { type: 'separator' },
        { label: 'Save', accelerator: menuAccelerator('file.save'), click: menuCmd('save') },
        { label: 'Save As…', accelerator: menuAccelerator('file.saveAs'), click: menuCmd('saveAs') },
        { label: 'Export as PDF…', accelerator: menuAccelerator('file.exportPdf'), click: menuCmd('exportPdf') },
        { label: 'Export as HTML…', accelerator: menuAccelerator('file.exportHtml'), click: menuCmd('exportHtml') },
        { label: 'Export as Image…', accelerator: menuAccelerator('file.exportImage'), click: menuCmd('exportImage') },
        {
          label: 'Export via Pandoc',
          submenu: [
            { label: 'Word (.docx)…', accelerator: menuAccelerator('file.exportPandocDocx'), click: menuCmd('exportPandocDocx') },
            { label: 'EPUB (.epub)…', accelerator: menuAccelerator('file.exportPandocEpub'), click: menuCmd('exportPandocEpub') },
            { label: 'LaTeX (.tex)…', accelerator: menuAccelerator('file.exportPandocLatex'), click: menuCmd('exportPandocLatex') },
            { label: 'OpenDocument (.odt)…', accelerator: menuAccelerator('file.exportPandocOdt'), click: menuCmd('exportPandocOdt') },
            { label: 'Rich Text (.rtf)…', accelerator: menuAccelerator('file.exportPandocRtf'), click: menuCmd('exportPandocRtf') },
            { label: 'MediaWiki (.wiki)…', accelerator: menuAccelerator('file.exportPandocMediawiki'), click: menuCmd('exportPandocMediawiki') },
            { label: 'Plain Text (.txt)…', accelerator: menuAccelerator('file.exportPandocTxt'), click: menuCmd('exportPandocTxt') }
          ]
        },
        { type: 'separator' },
        { label: 'Print…', accelerator: menuAccelerator('file.print'), click: menuCmd('print') },
        ...(isMac ? [] : [{ type: 'separator' }, settingsItem]),
        { type: 'separator' },
        { label: 'Close Tab', accelerator: menuAccelerator('tab.close'), click: menuCmd('closeTab') },
        // #197: the focused document window's most recently closed tab.
        { label: 'Reopen Closed Tab', accelerator: menuAccelerator('tab.reopenClosed'), click: menuCmd('reopenClosedTab') },
        // macOS: give "Close Window" Shift+Cmd+W so it doesn't fight Close Tab
        // for Cmd+W (role 'close' otherwise defaults to Cmd+W). Windows: Quit.
        isMac ? { role: 'close', accelerator: 'Shift+CmdOrCtrl+W' } : { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        // Paste as Plain Text (#200): the text only, no formatting. Shift+Mod+V
        // as in Typora / Obsidian (the role's default on macOS is ⌥⇧⌘V).
        { role: 'pasteAndMatchStyle', label: 'Paste as Plain Text', accelerator: 'Shift+CmdOrCtrl+V' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find', accelerator: menuAccelerator('editor.find'), click: menuCmd('find') }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Command Palette', accelerator: menuAccelerator('view.commandPalette'), click: menuCmd('palette') },
        // Sidebar toggle is handled in the renderer as Ctrl/Cmd+Shift+B. Plain
        // Ctrl/Cmd+B remains the editor's standard bold shortcut (#67).
        { label: 'Toggle Sidebar', click: menuCmd('toggleSidebar') },
        { label: 'Full Screen Mode', click: menuCmd('toggleImmersive') },
        // 窗口置顶 of the window it is chosen in (main or secondary; disabled
        // in the settings window). No default shortcut (Typora / Obsidian);
        // a user-assigned one is a renderer shortcut (window.alwaysOnTop).
        {
          id: ALWAYS_ON_TOP_MENU_ID,
          label: 'Keep Window on Top',
          type: 'checkbox',
          checked: false,
          click: (_item, focusedWindow) => alwaysOnTop.toggleFromMenu(focusedWindow)
        },
        { label: 'Toggle Outline', accelerator: menuAccelerator('view.showOutline'), click: menuCmd('toggleOutline') },
        { label: 'Global Search', accelerator: menuAccelerator('view.globalSearch'), click: menuCmd('globalSearch') },
        { label: 'Toggle Source Mode', accelerator: menuAccelerator('view.toggleSource'), click: menuCmd('toggleSource') },
        { type: 'separator' },
        { label: 'Toggle Theme', accelerator: menuAccelerator('view.cycleTheme'), click: menuCmd('toggleTheme') },
        { type: 'separator' },
        // 界面缩放: the labels and keys of Electron's zoom roles, but they
        // change the setting every window follows (ui-zoom.js).
        { id: 'view.zoomReset', label: 'Actual Size', accelerator: 'CommandOrControl+0', click: (_item, win) => uiZoom.step(win, 0) },
        { id: 'view.zoomIn', label: 'Zoom In', accelerator: 'CommandOrControl+Plus', click: (_item, win) => uiZoom.step(win, 1) },
        // The same key without Shift (Plus means Shift + =) and the number
        // pad, as in browsers.
        { label: 'Zoom In', accelerator: 'CommandOrControl+=', visible: false, acceleratorWorksWhenHidden: true, click: (_item, win) => uiZoom.step(win, 1) },
        { label: 'Zoom In', accelerator: 'CommandOrControl+numadd', visible: false, acceleratorWorksWhenHidden: true, click: (_item, win) => uiZoom.step(win, 1) },
        { id: 'view.zoomOut', label: 'Zoom Out', accelerator: 'CommandOrControl+-', click: (_item, win) => uiZoom.step(win, -1) },
        { label: 'Zoom Out', accelerator: 'CommandOrControl+numsub', visible: false, acceleratorWorksWhenHidden: true, click: (_item, win) => uiZoom.step(win, -1) },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    },
    // Windows/Linux: the bare 'windowMenu' role injects { role:'close' } whose
    // DEFAULT accelerator is CmdOrCtrl+W — which collides with Close Tab (#30),
    // sometimes closing the whole window/app instead of the tab. Use a custom
    // submenu so Close binds Alt+F4 (the Windows standard), leaving Ctrl+W for
    // Close Tab. macOS keeps the bare role (its windowMenu has no 'close').
    isMac
      ? { role: 'windowMenu' }
      : {
          label: 'Window',
          submenu: [
            { role: 'minimize' },
            { role: 'zoom' },
            { type: 'separator' },
            { role: 'close', accelerator: 'Alt+F4' }
          ]
        }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  // The checkbox follows the focused window (also after a rebuild).
  alwaysOnTop.refreshMenu()
}
