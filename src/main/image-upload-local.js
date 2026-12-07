// Upload an image the document already holds (#196, Typora: right-click an
// image › Upload Image; Format › Image › Upload All Local Images). The
// renderer sends the src AS WRITTEN in the document plus the document's
// path; main reads only that one file, and only when it is an image:
//   data:image/…            → its bytes;
//   file:…                  → that file;
//   /abs, C:\abs, \\server  → that file;
//   anything else           → relative to the document's folder (as typed,
//                             then URL-decoded; ?query / #hash dropped).
// Web images (http:, https:, //host) are not local. The file on disk is
// never changed or removed (Typora keeps it too).
import { fileURLToPath } from 'node:url'
import { basename, dirname, isAbsolute, resolve } from 'node:path'
import fs from 'node:fs/promises'

// data:[<mime>][;base64],<payload> (as image-actions.js; kept here so this
// module has no Electron import and runs in plain-Node tests).
function decodeDataUrl(url) {
  const match = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/s.exec(String(url || ''))
  if (!match) return null
  const mime = (match[1] || 'text/plain').toLowerCase()
  try {
    const bytes = /;base64/i.test(match[2]) ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8')
    return { mime, bytes }
  } catch {
    return null
  }
}

export const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|ico|tiff?|heic|heif|jxl)$/i
export const MAX_UPLOAD_BYTES = 64 * 1024 * 1024

const MIME_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/x-icon': 'ico',
  'image/tiff': 'tiff'
}

export function isRemoteImageSrc(src) {
  return /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(String(src || '').trim()) && !/^file:/i.test(String(src || '').trim())
}

const winAbsolute = (s) => /^[A-Za-z]:[\\/]/.test(s) || /^\\\\/.test(s)

// The file paths to try for `src`, most likely first.
export function candidatePaths(src, docPath) {
  const raw = String(src || '').trim()
  if (/^file:/i.test(raw)) {
    try { return [fileURLToPath(raw)] } catch { return [] }
  }
  const variants = []
  const add = (value) => { if (value && !variants.includes(value)) variants.push(value) }
  add(raw)
  try { add(decodeURI(raw)) } catch {}
  const bare = raw.replace(/[?#].*$/, '')
  add(bare)
  try { add(decodeURI(bare)) } catch {}
  const out = []
  for (const v of variants) {
    if (isAbsolute(v) || winAbsolute(v)) out.push(v)
    else if (docPath) out.push(resolve(dirname(docPath), v))
  }
  return [...new Set(out)]
}

// { ok, name, bytes } or { ok: false, error: 'remote' | 'no-document' |
// 'missing' | 'not-image' | 'too-large' | 'empty', path }.
export async function readLocalImage({ src, docPath }) {
  const raw = String(src || '').trim()
  if (!raw) return { ok: false, error: 'empty' }
  if (/^data:/i.test(raw)) {
    const data = decodeDataUrl(raw)
    if (!data || !/^image\//.test(data.mime)) return { ok: false, error: 'not-image' }
    if (data.bytes.length > MAX_UPLOAD_BYTES) return { ok: false, error: 'too-large' }
    return { ok: true, name: `image.${MIME_EXT[data.mime] || 'png'}`, bytes: data.bytes }
  }
  if (isRemoteImageSrc(raw) || /^(?:blob|https?):/i.test(raw)) return { ok: false, error: 'remote' }
  const paths = candidatePaths(raw, docPath)
  if (!paths.length) return { ok: false, error: docPath ? 'missing' : 'no-document' }
  for (const path of paths) {
    let stat
    try { stat = await fs.stat(path) } catch { continue }
    if (!stat.isFile()) continue
    if (!IMAGE_EXT_RE.test(path)) return { ok: false, error: 'not-image', path }
    if (stat.size > MAX_UPLOAD_BYTES) return { ok: false, error: 'too-large', path }
    return { ok: true, name: basename(path), bytes: await fs.readFile(path), path }
  }
  return { ok: false, error: 'missing', path: paths[paths.length - 1] }
}


