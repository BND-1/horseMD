// Prints one page file through the system's print dialog (#209). The page is the
// print preview's own document (pdf-export.js): Electron cannot print a PDF it
// shows (34: the job never ends, the output is empty), and the page keeps its
// text as text.
import { BrowserWindow } from 'electron'

const PAPERS = [['A4', 210, 297], ['A3', 297, 420], ['Letter', 215.9, 279.4]]

// The paper is always given upright, `landscape` turns it.
export function printSettings({ width, height }) {
  const landscape = width > height
  const [w, h] = landscape ? [height, width] : [width, height]
  const paper = PAPERS.find(([, a, b]) => Math.abs(a - w) < 0.5 && Math.abs(b - h) < 0.5)
  return {
    silent: false,
    printBackground: true,
    landscape,
    pageSize: paper ? paper[0] : { width: Math.round(w * 1000), height: Math.round(h * 1000) },
    // The document's own @page margins.
    margins: { marginType: 'none' }
  }
}

// Electron's reasons: "Print job canceled", "Print job failed",
// "Invalid printer settings", "No printers available on the network".
export function printResult(ok, reason) {
  const text = String(reason || '')
  if (ok) return { ok: true, printed: true }
  if (/cancel/i.test(text)) return { ok: false, canceled: true }
  return { ok: false, error: text || 'Print job failed', noPrinter: /no printers/i.test(text) }
}

// Test runs never open the system's dialog: the settings are recorded, or
// printed without asking to the printer named in HORSEMD_TEST_PRINTER.
const testSettings = (settings) => {
  if (process.env.HORSEMD_TEST_RUN !== '1') return settings
  const deviceName = process.env.HORSEMD_TEST_PRINTER
  if (deviceName) return { ...settings, silent: true, deviceName }
  ;(globalThis.__hmTestPrintCalls ||= []).push(settings)
  return null
}

export async function printPage(page, { parent, loadPage, resourcesScript }) {
  const settings = testSettings(printSettings(page))
  if (!settings) return globalThis.__hmTestPrintResult || { ok: true, printed: true }
  // The dialog belongs to the window that prints. On Windows that is this
  // hidden one: as a child of HorseMD's window, over it, its dialog opens there
  // and stays in front. (macOS: the panel is the app's.)
  const over = process.platform !== 'darwin' && parent && !parent.isDestroyed() ? parent : null
  const window = new BrowserWindow({
    show: false,
    ...(over ? { parent: over, ...over.getBounds() } : {}),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  try {
    return await new Promise((resolve, reject) => {
      const gone = (_event, details) => reject(new Error(`Print page stopped (${details?.reason || 'gone'})`))
      window.webContents.once('render-process-gone', gone)
      loadPage(window, page.file)
        .then(() => window.webContents.executeJavaScript(resourcesScript, true))
        .then(() => window.webContents.print(settings, (ok, reason) => resolve(printResult(ok, reason))))
        .catch(reject)
    })
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  } finally {
    if (!window.isDestroyed()) window.destroy()
  }
}
