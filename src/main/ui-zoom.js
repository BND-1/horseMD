// 界面缩放 — the size of the whole interface (user report 2026-12-18: on a
// 32-inch 4K screen every menu, the sidebar and Settings were too small; VS
// Code / Obsidian "Zoom level"). One setting (settings.uiZoom, percent) for
// every app window; each window's preload asks for it before the first paint
// and its renderer again on every change. ⌘ / Ctrl + plus / minus / 0 (View
// menu) change that setting, so the keys, Settings and all windows agree —
// the Electron zoom roles changed one window only and Settings knew nothing.
//
// What the page zoom does not move by itself: macOS's traffic lights (native,
// in the zoomed top bar) and points the page sends to main, which are CSS px
// (image-actions.js copyAt; lib/tab-transfer.js converts its own).
import { BrowserWindow } from 'electron'
import { DEFAULT_UI_ZOOM, UI_ZOOM_MAX, UI_ZOOM_MIN } from '../shared/ui-zoom.js'

const TOP_BAR_HEIGHT = 40
const LIGHTS = { x: 14, height: 12 }

export function createUiZoom({ ipcMain, isTrustedSender, getMainWindow, platform = process.platform }) {
  const percentOf = (contents) => {
    try { return Math.round(contents.getZoomFactor() * 100) } catch { return DEFAULT_UI_ZOOM }
  }
  function apply(contents, percent) {
    if (Number.isInteger(percent) && percent >= UI_ZOOM_MIN && percent <= UI_ZOOM_MAX) {
      if (percentOf(contents) !== percent) contents.setZoomFactor(percent / 100)
      const win = BrowserWindow.fromWebContents(contents)
      if (platform === 'darwin' && win && !win.isDestroyed()) {
        win.setWindowButtonPosition({ x: LIGHTS.x, y: Math.round((TOP_BAR_HEIGHT * percent / 100 - LIGHTS.height) / 2) })
      }
    }
    return percentOf(contents)
  }
  // sendSync: the preload sets it while the page loads, before anything is
  // drawn. Without a percent it only answers the zoom in use (Chromium keeps
  // one per page address: a zoom made with the keys before this setting).
  ipcMain.on('window:uiZoom', (event, percent) => {
    // Assigned once: the assignment itself sends the answer.
    event.returnValue = isTrustedSender(event) ? apply(event.sender, percent) : DEFAULT_UI_ZOOM
  })
  return {
    // View menu: the window it was chosen in changes the shared setting.
    step(focusedWindow, direction) {
      const win = focusedWindow && !focusedWindow.isDestroyed() ? focusedWindow : getMainWindow()
      if (win && !win.isDestroyed()) win.webContents.send('window:uiZoomStep', direction)
    }
  }
}
