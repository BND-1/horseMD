// 导出图片 (#134; Typora: File › Export › Image): the HTML Studio's preview —
// the same bytes, built for an image (image-export-plan.js) — drawn in an
// offscreen window at 1× / 2× / 3× and written as one long PNG, or as
// several when one would be too large, cut between top-level blocks.
//
// How a picture is taken (docs/png-export-plan.md): the window is offscreen
// (it draws whether shown or not) and every frame it draws arrives as a
// 'paint' event — that frame, at the window's own device scale, is the
// picture; nothing is scaled again. capturePage() would copy the frame
// scaled to the SCREEN's scale (a 1× frame blown up on a Retina screen), and
// the DevTools protocol's Page.captureScreenshot can wait for ever on a
// window that is not shown; both stay the fallback notes. The page is zoomed
// so that one CSS px is `scale` device px and scrolled a window height at a
// time; the rows go straight into a streaming PNG encoder (png-encoder.js).
// A square in the bottom-left corner, outside the rows that are kept,
// changes colour every step: a frame drawn before the scroll cannot pass
// for the next one, and the first one tells the byte order and the scale.
import { BrowserWindow, app, dialog, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { printableResourcesScript } from '../shared/export/pdf-resources-script.js'
import {
  checkImageJob,
  imageBreakPoints,
  imageFileNames,
  imageLayoutWidth,
  maxImageHeight,
  maxLayoutWidth,
  MAX_IMAGE_TOTAL_BYTES,
  normalizeImageScale,
  pageBackground,
  planImageSlices
} from '../shared/export/image-export-plan.js'
import { bitmapRowsToRgb, createPngEncoder } from './png-encoder.js'
import { loadPage } from './pdf-export.js'
import { getSaveDirFor, recordSaveDir } from './export-prefs.js'

const RESOURCE_WAIT_MS = 12000
const FONT_WAIT_MS = 1500
// One script, resize or encoder step; a frame after invalidate().
const STEP_MS = 20000
const FRAME_MS = 4000
const FRAME_ATTEMPTS = 8
// The window shows this much of the page at a time (CSS px), at most
// MAX_VIEW_DIP tall on screen terms.
const VIEW_CSS_HEIGHT = 1000
const MAX_VIEW_DIP = 3000
// The square that marks each step's frame (CSS px) and the rows kept clear
// of it.
const MARKER = 8
const MARKER_CLEARANCE = MARKER + 2
const MARKER_ID = '__hm_image_export_marker'
const MARKER_COLOURS = { red: 'rgb(255,0,0)', blue: 'rgb(0,0,255)' }

// Applied to the capture window only (user origin + !important: above any
// theme or custom CSS). The page is as tall as its content (the window is
// one step high, not the document), no scrollbar, no smooth scrolling, no
// animation half way, no caret.
const CAPTURE_CSS = [
  'html{scroll-behavior:auto!important;scrollbar-width:none!important}',
  'html::-webkit-scrollbar,body::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}',
  '.hm-html-shell,body{min-height:0!important}',
  '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'
].join('\n')

const MEASURE = `(() => {
  const root = document.documentElement
  const boxes = []
  for (const node of document.querySelectorAll('.hm-html-shell > :not(#write), #write > *')) {
    const rect = node.getBoundingClientRect()
    if (!rect.width && !rect.height) continue
    boxes.push([rect.top + scrollY, rect.bottom + scrollY])
  }
  const paint = (node) => node ? getComputedStyle(node).backgroundColor : ''
  return {
    innerWidth, innerHeight, dpr: devicePixelRatio,
    // A page shorter than the window: scrollHeight is the window's height
    // (the picture had a blank band under a short document); the page's
    // own box is its height then.
    scrollWidth: root.scrollWidth,
    scrollHeight: root.scrollHeight > innerHeight + 1 ? root.scrollHeight : Math.ceil(root.getBoundingClientRect().height),
    boxes, background: [paint(root), paint(document.body)]
  }
})()`
// After the next two frames — or 250 ms, should the page run no animation
// frames (a hidden page may not): reading the layout forces it anyway, and
// every captured frame is checked by the marker.
const afterFrames = (expression) => `new Promise((resolve) => {
  let done = false
  const finish = () => { if (done) return; done = true; resolve(${expression}) }
  requestAnimationFrame(() => requestAnimationFrame(finish))
  setTimeout(finish, 250)
})`

export class ImageExportError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.code = code
    this.details = details
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A frame's bitmap at its own pixel size. A paint event's image is one
// bitmap labelled 1×; capturePage's may carry the screen's scale, and
// getSize() then answers in DIP — the pixel size is whichever of the two
// the bitmap's length agrees with.
function readFrame(image) {
  if (!image || image.isEmpty?.()) throw new ImageExportError('failed', 'The image page drew an empty frame')
  const factors = typeof image.getScaleFactors === 'function' ? image.getScaleFactors() : []
  const factor = factors.length ? Math.max(...factors) : 1
  const size = image.getSize(factor)
  const bitmap = image.toBitmap({ scaleFactor: factor })
  for (const [width, height] of [[size.width, size.height], [Math.round(size.width * factor), Math.round(size.height * factor)]]) {
    if (width > 0 && height > 0 && bitmap.length === width * height * 4) return { bitmap, width, height }
  }
  throw new ImageExportError('failed', `Unreadable frame (${size.width}×${size.height} at ${factor}, ${bitmap.length} bytes)`)
}

const pixelAt = (frame, x, y) => {
  const at = (y * frame.width + x) * 4
  return [frame.bitmap[at], frame.bitmap[at + 1], frame.bitmap[at + 2], frame.bitmap[at + 3]]
}
const strong = (value) => value >= 200
const weak = (value) => value <= 60
// Which marker colour the pixel is (null: neither — a frame from before the
// square changed, or not drawn yet).
const markerColour = (pixel, order) => {
  const [first, green, third] = pixel
  const red = order === 'rgba' ? first : third
  const blue = order === 'rgba' ? third : first
  if (!weak(green)) return null
  if (strong(red) && weak(blue)) return 'red'
  if (strong(blue) && weak(red)) return 'blue'
  return null
}

/**
 * Draw `html` (a complete page) and write it as PNG files next to `target`.
 * Returns { files, width, height, heights, count, layoutWidth, scale,
 * warnings }. Throws ImageExportError; `signal` stops it at the next step.
 * Nothing is left behind on failure: the window, the temp folder and every
 * file of this job are removed — the images appear only once all are done.
 */
export async function renderImageFiles({ html, options, scale, target, signal }) {
  const imageScale = normalizeImageScale(scale)
  const tempDir = join(app.getPath('temp'), `horsemd-image-export-${randomUUID()}`)
  const tempHtml = join(tempDir, 'index.html')
  const jobId = randomUUID().slice(0, 8)
  let win = null
  let encoder = null
  const parts = []
  const finished = []
  let stop = null
  const stopped = new Promise((_resolve, reject) => { stop = reject })
  stopped.catch(() => {})
  // Every step ends: done, stopped (cancel, the page's renderer gone), or
  // out of time. executeJavaScript never settles once its window is gone.
  const step = (work, ms = STEP_MS, what = 'step') => {
    let timer = null
    const late = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new ImageExportError('failed', `The image page did not answer (${what})`)), ms)
    })
    return Promise.race([work, stopped, late]).finally(() => clearTimeout(timer))
  }
  const abort = () => stop(new ImageExportError('canceled', 'Image export canceled'))
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort, { once: true })
  try {
    await fs.mkdir(tempDir, { recursive: true })
    await fs.writeFile(tempHtml, String(html || ''), 'utf8')
    const layoutWidth = imageLayoutWidth(options)
    win = new BrowserWindow({
      show: false,
      width: layoutWidth,
      height: 800,
      useContentSize: true,
      enableLargerThanScreen: true,
      frame: false,
      webPreferences: {
        offscreen: true,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        spellcheck: false
      }
    })
    const contents = win.webContents
    // The page only shows itself: no navigation, no new windows.
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event) => event.preventDefault())
    contents.once('render-process-gone', (_event, details) => {
      stop(new ImageExportError('failed', `The image page stopped (${details?.reason || 'gone'})`))
    })
    const run = (expression, ms, what) => step(contents.executeJavaScript(expression, true), ms, what)

    await step(loadPage(win, tempHtml), RESOURCE_WAIT_MS + STEP_MS, 'load')
    const resources = await run(
      printableResourcesScript({ resourceWaitMs: RESOURCE_WAIT_MS, fontWaitMs: FONT_WAIT_MS }),
      RESOURCE_WAIT_MS + STEP_MS,
      'images and fonts'
    )
    await step(contents.insertCSS(CAPTURE_CSS, { cssOrigin: 'user' }), STEP_MS, 'capture styles')

    // Device px per CSS px = the frame's own scale × the page zoom. The
    // page's URL is a file in our temp folder, so this zoom (Chromium keeps
    // it per URL for file:) touches no other window.
    const frameScale = Number(await run('devicePixelRatio', STEP_MS, 'scale')) || 1
    const zoom = imageScale / frameScale
    contents.setZoomFactor(zoom)
    const settle = async (widthCss) => {
      const dipWidth = Math.max(1, Math.round(widthCss * zoom))
      const dipHeight = Math.max(200, Math.min(MAX_VIEW_DIP, Math.round(VIEW_CSS_HEIGHT * zoom)))
      win.setContentSize(dipWidth, dipHeight)
      let last = null
      for (let attempt = 0; attempt < 60; attempt += 1) {
        last = await run(afterFrames(MEASURE), STEP_MS, 'layout')
        const [actualWidth] = win.getContentSize()
        // Window sizes are whole DIP (and whole screen pixels): one step is
        // 1 / zoom page px, more at a fractional screen scale (Windows 125 %:
        // the page was 747 px for 744 at 1×, measured 2026-12-16). Near is
        // the size asked for; the page's own width is what is drawn.
        const tolerance = Math.max(2, Math.ceil(2 / zoom) + 1)
        if (Math.abs(last.innerWidth - widthCss) <= tolerance && Math.abs(last.dpr - imageScale) < 0.01) return { ...last, dipWidth: actualWidth }
        await step(delay(50))
      }
      throw new ImageExportError('failed', `The image page did not take its size (${JSON.stringify({ widthCss, zoom, last: last && { innerWidth: last.innerWidth, dpr: last.dpr } })})`)
    }
    let layout = await settle(layoutWidth)
    // Something wider than the page (a theme's fixed width): the window
    // grows to show all of it, as far as an image can be wide.
    if (layout.scrollWidth > layout.innerWidth + 1) {
      layout = await settle(Math.min(Math.ceil(layout.scrollWidth), maxLayoutWidth(imageScale)))
    }
    const background = pageBackground(layout.background)
    // The window's pixel width as computed; the frame's own width (read from
    // the first frame) is what the images are: at a fractional screen scale
    // (Windows 125 %) the offscreen frame rounds its size its own way
    // (measured: 1772 px for 1770).
    let deviceWidth = Math.round(layout.innerWidth * imageScale)
    // Room below the page, so every step scrolls exactly where it is told
    // (never held back at the end), and the marker in the corner.
    const viewCss = Math.floor(layout.innerHeight)
    const keep = viewCss - MARKER_CLEARANCE
    if (keep < 40) throw new ImageExportError('failed', `The image window is too low (${viewCss} px)`)
    await step(contents.insertCSS(`html{padding-bottom:${viewCss + 16}px!important}`, { cssOrigin: 'user' }), STEP_MS, 'room')
    await run(`(() => {
      const marker = document.createElement('div')
      marker.id = ${JSON.stringify(MARKER_ID)}
      marker.style.cssText = 'all:initial;position:fixed;left:0;bottom:0;width:${MARKER}px;height:${MARKER}px;z-index:2147483647;pointer-events:none;background:${MARKER_COLOURS.red}'
      document.documentElement.appendChild(marker)
      return true
    })()`, STEP_MS, 'marker')

    if (typeof contents.isPainting === 'function' && !contents.isPainting()) contents.startPainting()
    let order = null
    const markerPx = MARKER * imageScale
    // Frames come from the paint event. Should a hidden window send none
    // (never seen; the fallback for an Electron that stops painting hidden
    // offscreen windows), capturePage() — as pandoc-figures.js uses — takes
    // over; its scale is checked against the marker like any frame's.
    let painted = false
    let useCapture = false
    let scaleChecked = false
    // The red square tells the byte order once: which byte is red.
    const learnOrder = (probe) => {
      if (weak(probe[1]) && strong(probe[2]) && weak(probe[0])) order = 'bgra'
      else if (weak(probe[1]) && strong(probe[0]) && weak(probe[2])) order = 'rgba'
      return order
    }
    const probeOf = (frame) => pixelAt(frame, Math.floor(markerPx / 2), frame.height - Math.ceil(markerPx / 2))
    const isWanted = (probe, colour) => {
      if (!order && !(colour === 'red' && learnOrder(probe))) return false
      return markerColour(probe, order) === colour
    }
    // Wait for the frame that shows `colour`. A paint event right after
    // invalidate() hands back the frame already drawn (the square still the
    // last tile's colour); the new one comes a frame or more later — so every
    // paint is looked at until the square changed (measured: a hidden
    // offscreen window resent the old frame 8 times in a row when each try
    // took the first paint). Only the square is read per paint; the whole
    // frame once it matches.
    const paintFrame = (colour) => {
      let onPaint = null
      let nudge = null
      return step(new Promise((resolve, reject) => {
        onPaint = (_event, _dirty, image) => {
          painted = true
          try {
            if (!image || image.isEmpty?.()) return
            const size = image.getSize()
            if (size.height < markerPx || size.width < markerPx) return
            const square = image.crop({ x: 0, y: size.height - markerPx, width: markerPx, height: markerPx }).toBitmap()
            const mid = (Math.floor(markerPx / 2) * markerPx + Math.floor(markerPx / 2)) * 4
            if (!isWanted([square[mid], square[mid + 1], square[mid + 2], square[mid + 3]], colour)) return
            contents.off('paint', onPaint)
            resolve(readFrame(image))
          } catch (error) {
            reject(error)
          }
        }
        contents.on('paint', onPaint)
        contents.invalidate()
        nudge = setInterval(() => { try { contents.invalidate() } catch { /* destroyed */ } }, 200)
      }), FRAME_MS, 'frame').finally(() => {
        contents.off('paint', onPaint)
        clearInterval(nudge)
      })
    }
    // capturePage() — as pandoc-figures.js uses — only should a hidden window
    // send no paint event at all (never seen); tried a few times, a moment
    // apart, for the same reason.
    const captureWanted = async (colour) => {
      for (let attempt = 0; attempt < FRAME_ATTEMPTS; attempt += 1) {
        const frame = readFrame(await step(contents.capturePage(), STEP_MS, 'capture'))
        if (isWanted(probeOf(frame), colour)) return frame
        await step(delay(120))
      }
      throw new ImageExportError('failed', 'The image page did not draw the expected frame')
    }
    const captureFrame = async (colour) => {
      let frame = null
      if (!useCapture) {
        try {
          frame = await paintFrame(colour)
        } catch (error) {
          if (painted && error?.code === 'failed' && /did not answer \(frame\)/.test(error.message)) {
            throw new ImageExportError('failed', 'The image page did not draw the expected frame')
          }
          if (painted || error?.code !== 'failed' || signal?.aborted) throw error
          useCapture = true
        }
      }
      if (!frame) frame = await captureWanted(colour)
      if (!scaleChecked) {
        // One CSS px must be `scale` pixels of the frame.
        let span = 0
        const row = frame.height - Math.ceil(markerPx / 2)
        while (span < frame.width && markerColour(pixelAt(frame, span, row), order) === colour) span += 1
        if (Math.abs(span - markerPx) > 1 || Math.abs(frame.width - deviceWidth) > Math.max(4, Math.ceil(imageScale * 2))) {
          throw new ImageExportError('failed', `Unexpected frame scale (marker ${span} px of ${markerPx}, frame ${frame.width} px of ${deviceWidth})`)
        }
        deviceWidth = frame.width
        scaleChecked = true
      }
      return frame
    }

    // The first frame (the top, red square): byte order and the real width.
    await run(`(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
      return ${afterFrames('scrollY')}
    })()`, STEP_MS, 'scroll')
    await captureFrame('red')

    const height = Math.round(layout.scrollHeight * imageScale)
    const breaks = imageBreakPoints(layout.boxes, { scale: imageScale, height })
    const slices = planImageSlices({ height, breaks, maxHeight: maxImageHeight(deviceWidth) })
    const fits = checkImageJob({ width: deviceWidth, slices })
    if (!fits.ok) throw new ImageExportError('too-large', `The document needs ${slices.length} images of ${deviceWidth} px`, { ...fits, count: slices.length })

    const dir = dirname(target)
    const existing = slices.length > 1 ? await fs.readdir(dir).catch(() => []) : []
    const files = imageFileNames(basename(target), slices.length, existing).map((name) => join(dir, name))

    let sliceIndex = 0
    let totalBytes = 0
    encoder = createPngEncoder({ width: deviceWidth, height: slices[0].height, dpi: 96 * imageScale })
    for (let tile = 0, top = 0; top * imageScale < height; tile += 1, top += keep) {
      const colour = tile % 2 ? 'blue' : 'red'
      const scrolled = Number(await run(`(() => {
        window.scrollTo({ top: ${top}, left: 0, behavior: 'instant' })
        document.getElementById(${JSON.stringify(MARKER_ID)}).style.background = ${JSON.stringify(MARKER_COLOURS[colour])}
        return ${afterFrames('scrollY')}
      })()`, STEP_MS, 'scroll'))
      const frame = await captureFrame(colour)
      if (frame.width !== deviceWidth) throw new ImageExportError('failed', `The frame changed width (${frame.width} px of ${deviceWidth})`)
      const frameTop = Math.round(scrolled * imageScale)
      const from = top * imageScale
      const to = Math.min(height, (top + keep) * imageScale)
      if (from < frameTop || to - frameTop > frame.height - MARKER_CLEARANCE * imageScale) {
        throw new ImageExportError('failed', `The page did not scroll where it was told (${scrolled} of ${top})`)
      }
      for (let row = from; row < to;) {
        const slice = slices[sliceIndex]
        const end = slice.top + slice.height
        const count = Math.min(to, end) - row
        const rgb = bitmapRowsToRgb(frame.bitmap, { width: frame.width, rowStart: row - frameTop, rowCount: count, order, background })
        await step(encoder.writeRows(rgb), STEP_MS, 'encode')
        row += count
        if (row < end) continue
        const png = await step(encoder.finish(), STEP_MS * 6, 'compress')
        encoder = null
        totalBytes += png.length
        if (totalBytes > MAX_IMAGE_TOTAL_BYTES) {
          throw new ImageExportError('too-large', 'The images would be larger than 512 MB', { code: 'too-many-bytes', limit: MAX_IMAGE_TOTAL_BYTES })
        }
        const part = `${files[sliceIndex]}.${jobId}.horsemd-part`
        parts.push(part)
        await fs.writeFile(part, png)
        sliceIndex += 1
        if (sliceIndex < slices.length) encoder = createPngEncoder({ width: deviceWidth, height: slices[sliceIndex].height, dpi: 96 * imageScale })
      }
    }
    if (sliceIndex !== slices.length) throw new ImageExportError('failed', `Only ${sliceIndex} of ${slices.length} images were drawn`)

    // All drawn: only now do the images take their names (a single one
    // replaces the file the save dialog asked about).
    for (let index = 0; index < parts.length; index += 1) {
      await fs.rename(parts[index], files[index])
      finished.push(files[index])
    }
    parts.length = 0
    return {
      files,
      dir,
      width: deviceWidth,
      height,
      heights: slices.map((slice) => slice.height),
      count: files.length,
      layoutWidth: Math.round(layout.innerWidth),
      scale: imageScale,
      warnings: {
        failedImages: Number(resources?.failedImages || 0),
        pendingImages: Number(resources?.pendingImages || 0)
      }
    }
  } catch (error) {
    // A job that did not finish leaves nothing that looks finished.
    for (const file of finished) await fs.rm(file, { force: true }).catch(() => {})
    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
    encoder?.abort()
    for (const part of parts) await fs.rm(part, { force: true }).catch(() => {})
    if (win && !win.isDestroyed()) {
      // Forget this page's zoom (kept per URL), then the window.
      try { win.webContents.setZoomFactor(1) } catch { /* destroyed */ }
      win.destroy()
    }
    fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}

const ERROR_CODES = new Set(['busy', 'expired', 'too-large', 'failed'])

export function createImageExportService({ getMainWindow, getParentWindow = () => getMainWindow(), getHtmlPreview }) {
  // One export at a time per window; the last result per window for the
  // dialog's buttons (only files this module wrote can be opened).
  const active = new Map()
  const results = new Map()
  const trackedSenders = new WeakSet()
  const trackSender = (sender) => {
    if (trackedSenders.has(sender)) return
    trackedSenders.add(sender)
    const senderId = sender.id
    sender.once('destroyed', () => {
      active.get(senderId)?.abort()
      results.delete(senderId)
    })
  }

  const exportImage = async (event, { token, scale } = {}) => {
    const sender = event.sender
    trackSender(sender)
    const senderId = sender.id
    const preview = getHtmlPreview?.(senderId, token)
    if (!preview) return { ok: false, code: 'expired', error: 'Image preview expired' }
    if (preview.purpose !== 'image') return { ok: false, code: 'expired', error: 'Not an image preview' }
    if (active.has(senderId)) return { ok: false, code: 'busy', error: 'An image export is running' }
    const controller = new AbortController()
    active.set(senderId, controller)
    try {
      const fileName = `${String(preview.defaultName || 'Untitled.png').replace(/\.png$/i, '')}.png`
      const startDir = await getSaveDirFor(preview.sourcePath)
      const save = await dialog.showSaveDialog(getParentWindow(event), {
        defaultPath: startDir ? join(startDir, fileName) : fileName,
        filters: [{ name: 'PNG', extensions: ['png'] }]
      })
      if (save.canceled || !save.filePath) return { canceled: true }
      if (controller.signal.aborted) return { canceled: true }
      let target = save.filePath
      // A dialog that did not add the extension: never over another file.
      if (extname(target).toLowerCase() !== '.png') {
        const names = await fs.readdir(dirname(target)).catch(() => [])
        const wanted = `${basename(target)}.png`
        const taken = new Set(names.map((name) => name.toLowerCase()))
        let candidate = wanted
        for (let copy = 2; taken.has(candidate.toLowerCase()); copy += 1) candidate = `${basename(target)} (${copy}).png`
        target = join(dirname(target), candidate)
      }
      const result = await renderImageFiles({
        html: preview.html,
        options: preview.options,
        scale,
        target,
        signal: controller.signal
      })
      await recordSaveDir(preview.sourcePath, dirname(target))
      results.set(senderId, result.files)
      return { ok: true, ...result }
    } catch (error) {
      if (controller.signal.aborted || error?.code === 'canceled') return { canceled: true }
      return {
        ok: false,
        code: ERROR_CODES.has(error?.code) ? error.code : 'failed',
        error: error?.message || String(error),
        details: error?.details || {}
      }
    } finally {
      if (active.get(senderId) === controller) active.delete(senderId)
    }
  }

  const cancelExport = (event) => {
    const controller = active.get(event.sender.id)
    if (!controller) return false
    controller.abort()
    return true
  }

  // 打开文件 (one image) / 在文件夹中显示 (the folder, the first image
  // selected; several images open there).
  const openResult = async (kind, event) => {
    const files = results.get(event.sender.id) || []
    if (!files.length) return { ok: false, error: 'No exported image.' }
    try {
      await fs.access(files[0])
    } catch {
      return { ok: false, code: 'missing', error: files[0] }
    }
    if (kind === 'folder' || files.length > 1) {
      shell.showItemInFolder(files[0])
      return { ok: true }
    }
    const error = await shell.openPath(files[0])
    return error ? { ok: false, error } : { ok: true }
  }

  return { exportImage, cancelExport, openResult }
}
