// PicGo server upload (#35, #193): the request HorseMD sends to a PicGo
// server (the PicGo app's PicGo-Server, `picgo server`) and how its answer is
// read. Pure: no Electron, no file system (main/index.js writes the temp
// file and sends the request).
//
// PicGo's POST /upload takes `{"list": [...]}` whose entries are FILE PATHS
// on the server's machine (or http(s) URLs it downloads) — what Typora sends.
// HorseMD 0.5–0.14.9 sent a base64 data URI there: PicGo read it as a path,
// found no file and answered 500 "All uploads failed" (#193, PicGo 3.0.5).
// A path means nothing to a server on another machine, so a non-loopback
// endpoint gets the file itself as multipart/form-data, field `files`
// (PicGo-Core 3.x; same answer shape).

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

export function isLoopbackEndpoint(endpoint) {
  let host
  try { host = new URL(endpoint).hostname.toLowerCase() } catch { return false }
  return LOOPBACK.has(host) || /^127(\.\d{1,3}){3}$/.test(host) || host.endsWith('.localhost')
}

export function imageMime(name) {
  const ext = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]
  return ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
    : ext === 'gif' ? 'image/gif'
    : ext === 'webp' ? 'image/webp'
    : ext === 'svg' ? 'image/svg+xml'
    : ext === 'bmp' ? 'image/bmp'
    : ext === 'avif' ? 'image/avif'
    : ext === 'ico' ? 'image/x-icon'
    : ext === 'tif' || ext === 'tiff' ? 'image/tiff'
    : 'image/png'
}

// A file name PicGo can keep (its rename settings start from it).
export function safeUploadName(name) {
  const base = String(name || '').split(/[\\/]/).pop()
  return base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'image.png'
}

// The request for one image. `filePath`: the image written to a temp file
// (loopback only). Returns { kind, headers, body } — body a string or Buffer.
export function picgoUploadRequest({ endpoint, filePath, name, bytes, boundary }) {
  if (isLoopbackEndpoint(endpoint)) {
    return {
      kind: 'paths',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ list: [filePath] })
    }
  }
  const file = safeUploadName(name)
  const mark = boundary || `----HorseMD${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`
  const quoted = file.replace(/"/g, '%22')
  const head = Buffer.from(
    `--${mark}\r\n` +
    `Content-Disposition: form-data; name="files"; filename="${quoted}"\r\n` +
    `Content-Type: ${imageMime(file)}\r\n\r\n`,
    'utf8'
  )
  const tail = Buffer.from(`\r\n--${mark}--\r\n`, 'utf8')
  return {
    kind: 'form',
    headers: { 'Content-Type': `multipart/form-data; boundary=${mark}` },
    body: Buffer.concat([head, Buffer.from(bytes), tail])
  }
}

// Any http(s) URL in a body that is not PicGo's JSON (other compatible
// servers print the URL).
export function firstUrl(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const exact = lines.filter((l) => /^https?:\/\/\S+$/i.test(l))
  if (exact.length) return exact[exact.length - 1]
  const m = String(text || '').match(/https?:\/\/\S+/i)
  return m ? m[0].replace(/[)\]>"',.]+$/, '') : null
}

// The uploaded URL, or an Error naming PicGo's own reason.
export function picgoUploadResult(status, text) {
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  if (json && typeof json === 'object') {
    if (json.success && Array.isArray(json.result) && json.result[0]) return String(json.result[0])
    if (json.success === false || status >= 400) {
      const reason = typeof json.message === 'string' && json.message.trim() ? json.message.trim() : 'upload failed'
      const hint = /all uploads failed/i.test(reason) ? ' — check the uploader (图床) set in PicGo and its log' : ''
      return new Error(`PicGo: ${reason}${hint} (HTTP ${status})`)
    }
  }
  if (status >= 400) return new Error(`PicGo server HTTP ${status}: ${String(text || '').slice(0, 200)}`)
  return firstUrl(text) || new Error('No URL in PicGo server response.')
}
