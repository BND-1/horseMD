import fs from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const MAX_PDF_IMAGE_BYTES = 32 * 1024 * 1024
export const MAX_PDF_IMAGE_TOTAL_BYTES = 256 * 1024 * 1024
// A picture is given up when its server sends nothing for this long. After
// that its server's next pictures get a quarter of it, and after three in a
// row that never came the rest are not asked for (a dead image host costs
// 18 s, not 12 s a picture); one that comes starts the count again.
export const IMAGE_STALL_MS = 12000
const MAX_STALLS_IN_A_ROW = 3

const MIME_EXTENSIONS = Object.freeze({
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'image/gif': '.gif',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/svg+xml': '.svg',
  'image/webp': '.webp'
})

const URL_EXTENSIONS = new Set(Object.values(MIME_EXTENSIONS))

const imageExtension = (src, contentType = '') => {
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase()
  if (MIME_EXTENSIONS[mime]) return MIME_EXTENSIONS[mime]
  try {
    const extension = extname(new URL(src).pathname).toLowerCase()
    if (URL_EXTENSIONS.has(extension)) return extension
  } catch {
    const extension = extname(String(src || '')).toLowerCase()
    if (URL_EXTENSIONS.has(extension)) return extension
  }
  return '.img'
}

const escapeHtmlAttribute = (value) => String(value || '')
  .replace(/&/g, '&amp;')
  .replace(/"/g, '&quot;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')

const localImagePath = (src) => {
  if (/^file:/i.test(src)) return fileURLToPath(src)
  if (/^[a-zA-Z]:[\\/]/.test(src) || src.startsWith('/')) return src
  return null
}

const stageLocalImage = async (src, target, maximumBytes) => {
  const sourcePath = localImagePath(src)
  if (!sourcePath) return null
  const info = await fs.stat(sourcePath)
  if (!info.isFile() || info.size > maximumBytes) return null
  await fs.copyFile(sourcePath, target)
  return info.size
}

const originOf = (src) => {
  if (!/^https?:/i.test(src)) return ''
  try { return new URL(src).origin } catch { return '' }
}

// Runs `work(signal, progress)`; aborts it when `progress` was not called for
// `stallMs` (a server that accepts the connection and never answers would
// hold the export for ever). The caller's own signal still cancels.
const withStallLimit = async (work, { signal, stallMs }) => {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  let timer = null
  let stalled = false
  let giveUp = null
  const given = new Promise((_resolve, reject) => { giveUp = reject })
  given.catch(() => {})
  const progress = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      stalled = true
      controller.abort()
      giveUp(new Error('Image server does not answer'))
    }, stallMs)
  }
  if (signal?.aborted) cancel()
  signal?.addEventListener?.('abort', cancel, { once: true })
  progress()
  try {
    return { value: await Promise.race([work(controller.signal, progress), given]) }
  } catch (error) {
    if (!stalled) throw error
    return { stalled: true }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener?.('abort', cancel)
  }
}

const readResponseBytes = async (response, maximumBytes, progress = () => {}) => {
  const reader = response.body?.getReader?.()
  if (!reader) {
    const bytes = Buffer.from(await response.arrayBuffer())
    return bytes.length <= maximumBytes ? bytes : null
  }

  const chunks = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    progress()
    size += value.byteLength
    if (size > maximumBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(Buffer.from(value))
  }
  return size ? Buffer.concat(chunks, size) : null
}

const stageRemoteImage = async (src, assetsDir, basename, fetchImpl, signal, maximumBytes, progress) => {
  if (!/^https?:/i.test(src) || typeof fetchImpl !== 'function') return null
  const response = await fetchImpl(src, {
    signal,
    headers: {
      Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
    }
  })
  progress?.()
  if (!response?.ok) return null
  const declaredSize = Number(response.headers?.get?.('content-length') || 0)
  if (declaredSize > maximumBytes) return null
  const bytes = await readResponseBytes(response, maximumBytes, progress)
  if (!bytes?.length) return null
  const extension = imageExtension(src, response.headers?.get?.('content-type'))
  const filename = `${basename}${extension}`
  const target = join(assetsDir, filename)
  await fs.writeFile(target, bytes)
  return { size: bytes.length, filename }
}

export async function stagePdfImages(source, {
  assetsDir,
  fetchImpl,
  signal,
  maximumBytes = MAX_PDF_IMAGE_BYTES,
  maximumTotalBytes = MAX_PDF_IMAGE_TOTAL_BYTES,
  stallMs = IMAGE_STALL_MS,
  // What a picture whose server never answered gets as its src (null: its own
  // URL, as any other picture that could not be fetched).
  stalledSrc = null
} = {}) {
  if (!source || typeof source === 'string' || !Array.isArray(source.images) || !source.images.length) {
    return {
      source,
      stagedImages: 0,
      unresolvedImages: 0,
      stagedBytes: 0
    }
  }

  let html = String(source.html || '')
  let stagedImages = 0
  let unresolvedImages = 0
  let stagedBytes = 0
  const stallsInARow = new Map()
  await fs.mkdir(assetsDir, { recursive: true })

  for (let index = 0; index < source.images.length; index += 1) {
    if (signal?.aborted) throw new Error('PDF preview canceled')
    const image = source.images[index]
    const placeholder = String(image?.placeholder || '')
    const src = String(image?.src || '')
    if (!placeholder || !src || !html.includes(placeholder)) continue

    let replacement = src
    let staged = null
    let silent = false
    const available = Math.max(0, Math.min(maximumBytes, maximumTotalBytes - stagedBytes))
    if (available > 0) {
      const basename = `image-${String(index + 1).padStart(4, '0')}`
      try {
        if (localImagePath(src)) {
          const filename = `${basename}${imageExtension(src)}`
          const size = await stageLocalImage(src, join(assetsDir, filename), available)
          if (size != null) staged = { size, filename }
        } else {
          const origin = originOf(src)
          const stalls = stallsInARow.get(origin) || 0
          silent = stalls >= MAX_STALLS_IN_A_ROW
          if (!silent) {
            const fetched = await withStallLimit((stallSignal, progress) =>
              stageRemoteImage(src, assetsDir, basename, fetchImpl, stallSignal, available, progress),
            { signal, stallMs: stalls ? stallMs / 4 : stallMs })
            silent = !!fetched.stalled
            stallsInARow.set(origin, silent ? stalls + 1 : 0)
            staged = fetched.value || null
          }
        }
        if (staged) replacement = `./${staged.filename}`
      } catch {
        staged = null
      }
    }

    if (silent && stalledSrc != null) replacement = stalledSrc

    if (!staged) {
      unresolvedImages += 1
    } else {
      stagedImages += 1
      stagedBytes += staged.size
    }
    html = html.split(placeholder).join(escapeHtmlAttribute(replacement))
  }

  return {
    source: {
      ...source,
      html,
      images: undefined
    },
    stagedImages,
    unresolvedImages,
    stagedBytes
  }
}
