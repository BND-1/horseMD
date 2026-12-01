// 窗口置顶 — Always on Top, per document window (user request 2026-11-30;
// Typora View › Always on Top, Obsidian "Toggle window always on top",
// macOS QuickTime / Stickies "Float on Top").
//
// Every document window (role 'main' or 'secondary') can be kept above other
// apps' windows on its own. Not persisted (PowerToys / Obsidian): every
// window starts unpinned — except a window torn / moved out of a pinned one,
// which is pinned too: it opens over (or beside) its source, and unpinned it
// would land behind it. The settings window cannot be pinned itself, but
// while ANY document window is pinned it floats too (one level higher on
// macOS), so it never opens hidden behind a pinned document.
//
// The window's `always-on-top-changed` event is the source of truth (it also
// fires for a window manager's own "Always on top" on Linux); a change made
// here is read back too, deduplicated per window. Each change goes to that
// window's renderer (`window:alwaysOnTop`), the input trace (kind 'window',
// step 'always-on-top'), the settings window and the View menu checkbox.
import { app, BrowserWindow, Menu } from 'electron'

export const ALWAYS_ON_TOP_MENU_ID = 'view.alwaysOnTop'

const alive = (win) => !!win && !win.isDestroyed() && !win.webContents.isDestroyed()
const isDocumentRole = (role) => role === 'main' || role === 'secondary'
const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

export function createAlwaysOnTop({ ipcMain, windows, platform = process.platform, trace = () => {} }) {
  // webContents id → the state last reported (pushed / traced).
  const known = new Map()
  // The window the menu checkbox follows when no app window has focus (a
  // background test run, the app in the background): the last one focused
  // or changed.
  let menuTarget = null

  const entryOfWin = (win) => (alive(win) ? windows.entryOfWebContents(win.webContents) : null)
  const read = (win) => {
    try {
      return alive(win) && win.isAlwaysOnTop() === true
    } catch {
      return false
    }
  }
  const documentWindows = () => windows.allWindows().filter((win) => isDocumentRole(entryOfWin(win)?.role))

  // Floats the settings window while a document window is pinned (macOS: one
  // level above the pinned window); back to normal when none is.
  function updateSettingsWindow({ exclude = null } = {}) {
    const settings = windows.settingsWindow()
    if (!alive(settings)) return
    const wanted = documentWindows().some((win) => win !== exclude && read(win))
    if (read(settings) === wanted) return
    try {
      if (!wanted) settings.setAlwaysOnTop(false)
      else if (platform === 'darwin') settings.setAlwaysOnTop(true, 'floating', 1)
      else settings.setAlwaysOnTop(true)
    } catch { /* closing */ }
    const entry = entryOfWin(settings)
    if (entry) changed(entry, settings, read(settings))
  }

  function menuWindow() {
    const focused = BrowserWindow.getFocusedWindow()
    if (entryOfWin(focused)) return focused
    if (entryOfWin(menuTarget)) return menuTarget
    return windows.mainWin()
  }
  // View › Always on Top follows the focused window (unchecked and disabled
  // in the settings window). Called after every change, focus change and
  // menu rebuild (menu:setKeybindings rebuilds it).
  function refreshMenu() {
    let item = null
    try {
      item = Menu.getApplicationMenu()?.getMenuItemById(ALWAYS_ON_TOP_MENU_ID) || null
    } catch {
      item = null
    }
    if (!item) return
    const win = menuWindow()
    const isDocument = isDocumentRole(entryOfWin(win)?.role)
    item.checked = isDocument && read(win)
    item.enabled = isDocument
  }

  function changed(entry, win, on) {
    if (known.get(entry.wcId) === on) return
    known.set(entry.wcId, on)
    trace('always-on-top', { role: entry.role, wid: entry.wid, on })
    if (isDocumentRole(entry.role)) {
      if (alive(win)) win.webContents.send('window:alwaysOnTop', on)
      menuTarget = win
      updateSettingsWindow()
    }
    refreshMenu()
  }

  function set(entry, on) {
    const win = entry?.win
    if (!entry || !isDocumentRole(entry.role) || !alive(win)) return false
    try {
      if (on && platform === 'darwin') win.setAlwaysOnTop(true, 'floating')
      else win.setAlwaysOnTop(on === true)
    } catch { /* closing */ }
    // The event reports it too; read back here in case it does not fire.
    changed(entry, win, read(win))
    return read(win)
  }

  // Every app window, when created (windows.js onWindowCreated). `from`: the
  // window a secondary was torn / moved out of.
  function attach(entry, { from = null } = {}) {
    const win = entry?.win
    if (!alive(win)) return
    known.set(entry.wcId, read(win))
    if (entry.role === 'secondary' && isDocumentRole(from?.role) && read(from.win)) set(entry, true)
    win.on('always-on-top-changed', (_event, on) => {
      if (!alive(win)) return
      changed(entry, win, typeof on === 'boolean' ? on : read(win))
    })
    win.on('closed', () => {
      const wasPinned = known.get(entry.wcId) === true
      known.delete(entry.wcId)
      if (menuTarget === win) menuTarget = null
      if (wasPinned && isDocumentRole(entry.role)) updateSettingsWindow({ exclude: win })
      refreshMenu()
    })
    // A settings window opened while a document window is pinned floats too.
    if (entry.role === 'settings') updateSettingsWindow()
  }

  // View › Always on Top (checkbox): the window it was clicked for. Clicked
  // with the settings window (or nothing) focused: only the checkbox, which
  // Electron already flipped, is put back.
  function toggleFromMenu(focusedWindow) {
    const win = alive(focusedWindow) ? focusedWindow : BrowserWindow.getFocusedWindow()
    const entry = entryOfWin(win)
    if (entry && isDocumentRole(entry.role)) set(entry, !read(win))
    refreshMenu()
  }

  app.on('browser-window-focus', (_event, win) => {
    if (entryOfWin(win)) menuTarget = win
    refreshMenu()
  })

  // { on } → the window's state afterwards; refused (false) for the settings
  // window and anything that is not an app window.
  ipcMain.handle('window:setAlwaysOnTop', (event, options) => {
    const entry = windows.entryOf(event)
    if (!entry || !isDocumentRole(entry.role)) return false
    return set(entry, (isPlainObject(options) ? options.on : options) === true)
  })
  ipcMain.handle('window:isAlwaysOnTop', (event) => {
    const entry = windows.entryOf(event)
    return !!entry && isDocumentRole(entry.role) && read(entry.win)
  })

  return { attach, refreshMenu, toggleFromMenu, isAlwaysOnTop: read }
}
