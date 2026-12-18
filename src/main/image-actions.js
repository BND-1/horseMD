// The editor's image context menu (Typora: right-click an image → Copy
// Image / Open Image Location / Save Resources As…; user request 2026-12-01).
// The renderer passes the image's displayed URL (file:, http(s):, data:);
// main reads only that one resource, and only for the action the user
// picked in the menu:
//   image:copyAt   — Chromium's own "Copy image" at a point of the page
//                    (webContents.copyImageAt: any loaded image, remote or
//                    animated included, at its full resolution);
//   image:filePath — a file: URL as a native path (Copy Image Path);
//   image:reveal   — the file selected in Finder / Explorer / the file
//                    manager; `missing` when it is not there;
//   image:saveAs   — a save dialog (Downloads, the image's own name), then
//                    the bytes copied / downloaded / decoded there.
import { app, BrowserWindow, dialog, net, shell } from 'electron'
import { fileURLToPath } from 'node:url'
import { basename, extname, join } from 'node:path'
import fs from 'node:fs/promises'

const MAX_DOWNLOAD = 200 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 60000

const MIME_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
  'image/x-icon': '.ico',
  'image/tiff': '.tiff'
}

export function filePathOfImageUrl(url) {
  try {
    const parsed = new URL(String(url || ''))
    if (parsed.protocol !== 'file:') return null
    return fileURLToPath(parsed)
  } catch {
    return null
  }
}

// data:[<mime>][;base64],<payload>
export function decodeDataUrl(url) {
  const match = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/s.exec(String(url || ''))
  if (!match) return null
  const mime = (match[1] || 'text/plain').toLowerCase()
  const base64 = /;base64/i.test(match[2])
  try {
    const bytes = base64
      ? Buffer.from(match[3], 'base64')
      : Buffer.from(decodeURIComponent(match[3]), 'utf8')
    return { mime, bytes }
  } catch {
    return null
  }
}

// The name the save dialog proposes: the image's own file name, else
// `image` + the extension its type implies.
export function suggestedImageName(url, mime = '') {
  const fallbackExt = MIME_EXT[String(mime).toLowerCase().split(';')[0].trim()] || ''
  let name = ''
  const local = filePathOfImageUrl(url)
  if (local) name = basename(local)
  else if (/^https?:/i.test(String(url))) {
    try {
      const last = new URL(url).pathname.split('/').filter(Boolean).pop() || ''
      name = decodeURIComponent(last)
    } catch {}
  }
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  if (!name) name = 'image'
  if (!extname(name) && fallbackExt) name += fallbackExt
  return name
}

async function fetchImage(url) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)
  try {
    const response = await net.fetch(url, { signal: controller.signal, cache: 'no-store' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const length = Number(response.headers.get('content-length') || 0)
    if (length > MAX_DOWNLOAD) throw new Error('too-large')
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > MAX_DOWNLOAD) throw new Error('too-large')
    return { bytes, mime: response.headers.get('content-type') || '' }
  } finally {
    clearTimeout(timer)
  }
}

export function registerImageActionIpc(ipcMain, { isTrustedSender, getMainWindow }) {
  const trusted = (event) => !isTrustedSender || isTrustedSender(event)
  const parentOf = (event) => {
    const sender = event?.sender
    const win = sender && !sender.isDestroyed?.() ? BrowserWindow.fromWebContents(sender) : null
    return win && !win.isDestroyed() ? win : getMainWindow?.()
  }

  ipcMain.handle('image:copyAt', (event, x, y) => {
    if (!trusted(event)) return false
    // CSS px of the page → window px: they differ by 界面缩放 (ui-zoom.js).
    const zoom = event.sender.getZoomFactor() || 1
    const px = Math.round(Number(x) * zoom)
    const py = Math.round(Number(y) * zoom)
    if (!Number.isFinite(px) || !Number.isFinite(py)) return false
    event.sender.copyImageAt(px, py)
    return true
  })

  ipcMain.handle('image:filePath', (event, url) => {
    if (!trusted(event)) return null
    return filePathOfImageUrl(url)
  })

  ipcMain.handle('image:reveal', async (event, url) => {
    if (!trusted(event)) return { ok: false, error: 'untrusted' }
    const path = filePathOfImageUrl(url)
    if (!path) return { ok: false, error: 'not-local' }
    const stat = await fs.stat(path).catch(() => null)
    if (!stat?.isFile()) return { ok: false, error: 'missing', path }
    shell.showItemInFolder(path)
    return { ok: true, path }
  })

  let lastSaveDir = ''
  ipcMain.handle('image:saveAs', async (event, url) => {
    if (!trusted(event)) return { ok: false, error: 'untrusted' }
    const source = String(url || '')
    const local = filePathOfImageUrl(source)
    const data = local ? null : decodeDataUrl(source)
    const remote = !local && !data && /^https?:/i.test(source)
    if (!local && !data && !remote) return { ok: false, error: 'unsupported' }
    if (local) {
      const stat = await fs.stat(local).catch(() => null)
      if (!stat?.isFile()) return { ok: false, error: 'missing', path: local }
    }
    const name = suggestedImageName(source, data?.mime)
    let dir = lastSaveDir
    if (!dir) {
      try { dir = app.getPath('downloads') } catch { dir = app.getPath('home') }
    }
    const choice = await dialog.showSaveDialog(parentOf(event), { defaultPath: join(dir, name) })
    if (choice.canceled || !choice.filePath) return { ok: false, canceled: true }
    const target = choice.filePath
    try {
      if (local) await fs.copyFile(local, target)
      else if (data) await fs.writeFile(target, data.bytes)
      else await fs.writeFile(target, (await fetchImage(source)).bytes)
    } catch (error) {
      return { ok: false, error: error?.message || String(error) }
    }
    lastSaveDir = join(target, '..')
    return { ok: true, path: target }
  })
}
