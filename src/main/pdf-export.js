import { BrowserWindow, app, dialog, net, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  buildPdfDocument,
  buildPdfHeaderFooter,
  resolvePdfPage
} from './pdf-document.js'
import { stagePdfImages } from './pdf-images.js'
import { printableResourcesScript } from '../shared/export/pdf-resources-script.js'
import { createLatestTaskRunner } from './latest-task-runner.js'
import { getSaveDirFor, recordSaveDir } from './export-prefs.js'
import { printPage } from './print-page.js'

const RESOURCE_WAIT_MS = 12000
const FONT_WAIT_MS = 1500
const MAX_SOURCE_HTML = 50 * 1024 * 1024

// `did-finish-load` (what loadFile waits for) comes after the last picture,
// however long its server takes. The document itself is there at dom-ready:
// from then on pictures get RESOURCE_WAIT_MS, the rest is given up. Also
// the image export's page (image-export.js).
export async function loadPage(window, file) {
  let timer = null
  let gaveUp = false
  window.webContents.once('dom-ready', () => {
    timer = setTimeout(() => {
      if (window.isDestroyed()) return
      gaveUp = true
      window.webContents.stop()
    }, RESOURCE_WAIT_MS)
  })
  try {
    await window.loadFile(file)
  } catch (error) {
    if (!gaveUp || window.isDestroyed()) throw error
  } finally {
    clearTimeout(timer)
  }
}

const removeDir = (dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})

function validateSource(source) {
  const html = typeof source === 'string' ? source : source?.html
  if (typeof html !== 'string' || !html.trim()) throw new Error('PDF source is empty')
  if (html.length > MAX_SOURCE_HTML) throw new Error('PDF source is too large')
}

export function createPdfExportService({ getMainWindow, getParentWindow = () => getMainWindow() }) {
  const previews = new Map()
  const trackedSenders = new WeakSet()

  // A print preview keeps its document (a temp folder) until it is printed.
  const forget = (senderId) => {
    const preview = previews.get(senderId)
    if (!preview) return
    previews.delete(senderId)
    if (preview.page) removeDir(preview.page.dir)
  }

  const trackSender = (sender) => {
    if (trackedSenders.has(sender)) return
    trackedSenders.add(sender)
    const senderId = sender.id
    sender.once('destroyed', () => {
      forget(senderId)
      previewTasks.cancel(senderId)
    })
  }

  const render = async ({ source, options, print }, signal) => {
    validateSource(source)
    const page = resolvePdfPage(options)
    const tempDir = join(app.getPath('temp'), `horsemd-pdf-preview-${randomUUID()}`)
    const tempHtml = join(tempDir, 'index.html')
    await fs.mkdir(tempDir, { recursive: true })
    let window = null
    let printing = false
    let kept = false
    // webContents.executeJavaScript never settles once its window is destroyed
    // or its renderer has died (loadFile does reject). The next preview waits
    // for this one to end, so one option changed in that moment left every
    // later preview on "generating" until the app was restarted.
    let stop = null
    const stopped = new Promise((_resolve, reject) => { stop = reject })
    stopped.catch(() => {})
    const unlessStopped = (work) => Promise.race([work, stopped])
    const abort = () => {
      // Destroying a BrowserWindow while Chromium is inside printToPDF rejects
      // the promise before the native print backend has actually recovered.
      // A replacement print started immediately afterwards can then fail with
      // "Printing failed". Once printing starts, let it finish and discard its
      // stale result; loading/resource stages remain safe to interrupt.
      if (printing) return
      if (window && !window.isDestroyed()) window.destroy()
      stop(new Error('PDF preview canceled'))
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      const prepared = await stagePdfImages(source, {
        assetsDir: tempDir,
        fetchImpl: (url, init) => net.fetch(url, init),
        signal,
        // The page would wait for the same silent server once more.
        stalledSrc: 'data:,'
      })
      const printDate = print ? new Date().toLocaleString(app.getLocale(), { dateStyle: 'short', timeStyle: 'short' }) : undefined
      await fs.writeFile(tempHtml, buildPdfDocument(prepared.source, page, { printDate }), 'utf8')
      if (signal.aborted) throw new Error('PDF preview canceled')
      window = new BrowserWindow({
        show: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true
        }
      })
      window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      window.webContents.once('render-process-gone', (_event, details) => {
        stop(new Error(`PDF page stopped (${details?.reason || 'gone'})`))
      })
      await unlessStopped(loadPage(window, tempHtml))
      const resources = await unlessStopped(window.webContents.executeJavaScript(
        printableResourcesScript({ resourceWaitMs: RESOURCE_WAIT_MS, fontWaitMs: FONT_WAIT_MS }), true
      ))
      // For printing they are in the document (buildPrintPageCss).
      const headerFooter = print ? {} : buildPdfHeaderFooter(page)
      printing = true
      let pdf
      try {
        pdf = await unlessStopped(window.webContents.printToPDF({
          printBackground: true,
          pageSize: page.printPageSize,
          scale: print ? 1 : page.scale / 100,
          pageRanges: print ? '' : page.pageRanges,
          preferCSSPageSize: true,
          generateTaggedPDF: page.generateOutline,
          generateDocumentOutline: page.generateOutline,
          ...headerFooter
        }))
      } finally {
        printing = false
      }
      kept = Boolean(print) && !signal.aborted
      return {
        pdf,
        page: kept ? { dir: tempDir, file: tempHtml, width: page.width, height: page.height } : null,
        warnings: {
          resourceTimeout: resources?.imageStatus === 'timeout' && Number(resources?.pendingImages || 0) > 0,
          pendingImages: Number(resources?.pendingImages || 0),
          failedImages: Number(resources?.failedImages || 0),
          totalImages: Number(resources?.totalImages || 0),
          wrappedMath: Number(resources?.wrappedMath || 0),
          stagedImages: Number(prepared.stagedImages || 0),
          unresolvedImages: Number(prepared.unresolvedImages || 0)
        }
      }
    } finally {
      signal.removeEventListener('abort', abort)
      if (window && !window.isDestroyed()) window.destroy()
      if (!kept) removeDir(tempDir)
    }
  }

  const previewTasks = createLatestTaskRunner(render)

  const createPreview = async (event, { source, options, defaultName, sourcePath, purpose } = {}) => {
    trackSender(event.sender)
    const senderId = event.sender.id
    const result = await previewTasks.run(senderId, { source, options, print: purpose === 'print' })
    if (result.stale) {
      if (result.value?.page) removeDir(result.value.page.dir)
      return { ok: false, stale: true }
    }
    const { pdf, page, warnings } = result.value
    const token = randomUUID()
    forget(senderId)
    previews.set(senderId, {
      token,
      pdf,
      page,
      defaultName: String(defaultName || 'Untitled.pdf'),
      sourcePath: typeof sourcePath === 'string' ? sourcePath : ''
    })
    return { ok: true, token, data: pdf, warnings }
  }

  const savePreview = async (event, { token } = {}) => {
    const preview = previews.get(event.sender.id)
    if (!preview || preview.token !== token) return { ok: false, error: 'PDF preview expired' }
    const fileName = preview.defaultName || 'Untitled.pdf'
    // Per-file: default to this document's own folder, or the folder it was
    // last saved to. Other files keep their own defaults.
    const startDir = await getSaveDirFor(preview.sourcePath)
    const result = await dialog.showSaveDialog(getParentWindow(event), {
      defaultPath: startDir ? join(startDir, fileName) : fileName,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    await fs.writeFile(result.filePath, preview.pdf)
    await recordSaveDir(preview.sourcePath, dirname(result.filePath))
    shell.openPath(result.filePath)
    return { path: result.filePath }
  }

  // The preview's own document in the system's print dialog.
  const printPreview = async (event, { token } = {}) => {
    const preview = previews.get(event.sender.id)
    if (!preview?.page || preview.token !== token) return { ok: false, error: 'Print preview expired' }
    return printPage(preview.page, {
      parent: getParentWindow(event),
      loadPage,
      resourcesScript: printableResourcesScript({ resourceWaitMs: RESOURCE_WAIT_MS, fontWaitMs: FONT_WAIT_MS })
    })
  }

  const disposePreview = (event, token) => {
    const preview = previews.get(event.sender.id)
    if (!preview || (token && preview.token !== token)) return false
    forget(event.sender.id)
    return true
  }

  return { createPreview, savePreview, printPreview, disposePreview }
}
