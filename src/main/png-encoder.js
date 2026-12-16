// A streaming PNG encoder for the image export (#134): rows go in as they
// are captured, one zlib stream compresses them, and only the compressed
// bytes are kept — a 64 MP image never sits in memory as one bitmap, which
// nativeImage.createFromBitmap → toPNG would need. Node only (no Electron);
// locked by scripts/test-image-export-plan.mjs, which decodes what it writes.
import zlib from 'node:zlib'
import { once } from 'node:events'

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const IDAT_PIECE = 256 * 1024
const MAX_SIDE = 0x7fffffff

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(...parts) {
  let c = 0xffffffff
  for (const bytes of parts) {
    for (let index = 0; index < bytes.length; index += 1) c = CRC_TABLE[(c ^ bytes[index]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

export function pngChunk(type, data = Buffer.alloc(0)) {
  const name = Buffer.from(type, 'latin1')
  const chunk = Buffer.alloc(12 + data.length)
  chunk.writeUInt32BE(data.length, 0)
  name.copy(chunk, 4)
  data.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(name, data), 8 + data.length)
  return chunk
}

// Each row gets the filter that leaves the smallest sum of signed bytes
// (libpng's heuristic) among None, Sub, Up and Paeth: Up for the flat page
// background, Sub / Paeth for text and pictures.
function filterRow(cur, prev, out, at, scratch) {
  const length = cur.length
  const { sub, up, paeth } = scratch
  let sumNone = 0
  let sumSub = 0
  let sumUp = 0
  let sumPaeth = 0
  for (let index = 0; index < length; index += 1) {
    const x = cur[index]
    const a = index >= 3 ? cur[index - 3] : 0
    const b = prev[index]
    const c = index >= 3 ? prev[index - 3] : 0
    const vSub = (x - a) & 0xff
    const vUp = (x - b) & 0xff
    const p = a + b - c
    const pa = p > a ? p - a : a - p
    const pb = p > b ? p - b : b - p
    const pc = p > c ? p - c : c - p
    const vPaeth = (x - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff
    sub[index] = vSub
    up[index] = vUp
    paeth[index] = vPaeth
    sumNone += x < 128 ? x : 256 - x
    sumSub += vSub < 128 ? vSub : 256 - vSub
    sumUp += vUp < 128 ? vUp : 256 - vUp
    sumPaeth += vPaeth < 128 ? vPaeth : 256 - vPaeth
  }
  let type = 0
  let best = sumNone
  let bytes = cur
  if (sumSub < best) { type = 1; best = sumSub; bytes = sub }
  if (sumUp < best) { type = 2; best = sumUp; bytes = up }
  if (sumPaeth < best) { type = 4; bytes = paeth }
  out[at] = type
  bytes.copy(out, at + 1, 0, length)
}

/**
 * An RGB (8 bit, opaque) PNG of `width` × `height`, written row by row:
 * `await writeRows(rgb)` any number of whole rows at a time (backpressure
 * is honoured), then `await finish()` → the PNG bytes. `dpi` > 0 adds a
 * pHYs chunk (96 × scale: viewers that read it show a 2× image at the
 * page's own size).
 */
export function createPngEncoder({ width, height, dpi = 0, level = 6 }) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) {
    throw new Error(`Bad PNG size ${width}×${height}`)
  }
  const stride = width * 3
  const scratch = { sub: Buffer.alloc(stride), up: Buffer.alloc(stride), paeth: Buffer.alloc(stride) }
  let prev = Buffer.alloc(stride)
  let rows = 0
  let failed = null
  const deflate = zlib.createDeflate({ level, memLevel: 9 })
  const parts = []
  deflate.on('data', (chunk) => parts.push(chunk))
  deflate.on('error', (error) => { failed = error })
  const ended = once(deflate, 'end')
  ended.catch(() => {})

  const writeRows = async (rgb) => {
    if (failed) throw failed
    if (!Buffer.isBuffer(rgb) || rgb.length % stride) throw new Error('PNG rows must be whole RGB rows')
    const count = rgb.length / stride
    if (rows + count > height) throw new Error('More PNG rows than the image has')
    if (!count) return
    const out = Buffer.allocUnsafe(count * (stride + 1))
    for (let row = 0; row < count; row += 1) {
      const cur = rgb.subarray(row * stride, (row + 1) * stride)
      filterRow(cur, prev, out, row * (stride + 1), scratch)
      prev = cur
    }
    // The caller may reuse its buffer: keep a copy of the last row.
    prev = Buffer.from(prev)
    rows += count
    if (!deflate.write(out)) await once(deflate, 'drain')
  }

  const finish = async () => {
    if (failed) throw failed
    if (rows !== height) throw new Error(`PNG has ${rows} of ${height} rows`)
    deflate.end()
    await ended
    const compressed = Buffer.concat(parts)
    const header = Buffer.alloc(13)
    header.writeUInt32BE(width, 0)
    header.writeUInt32BE(height, 4)
    header[8] = 8 // bit depth
    header[9] = 2 // RGB
    header[10] = 0 // deflate
    header[11] = 0 // adaptive filtering
    header[12] = 0 // no interlace
    const chunks = [SIGNATURE, pngChunk('IHDR', header)]
    if (dpi > 0) {
      const ppm = Math.round(dpi / 0.0254)
      const phys = Buffer.alloc(9)
      phys.writeUInt32BE(ppm, 0)
      phys.writeUInt32BE(ppm, 4)
      phys[8] = 1 // per metre
      chunks.push(pngChunk('pHYs', phys))
    }
    for (let at = 0; at < compressed.length; at += IDAT_PIECE) chunks.push(pngChunk('IDAT', compressed.subarray(at, at + IDAT_PIECE)))
    if (!compressed.length) chunks.push(pngChunk('IDAT'))
    chunks.push(pngChunk('IEND'))
    return Buffer.concat(chunks)
  }

  // Drops a half-written image (an export that stopped).
  const abort = () => {
    if (!deflate.destroyed) deflate.destroy()
  }

  return { writeRows, finish, abort, get rows() { return rows } }
}

/**
 * `rowCount` rows from `rowStart` of a captured frame (Electron's 32-bit
 * bitmap, premultiplied; `order` 'bgra' or 'rgba' as measured) → opaque RGB,
 * anything not fully opaque laid on `background` [r, g, b].
 */
export function bitmapRowsToRgb(bitmap, { width, rowStart, rowCount, order = 'bgra', background = [255, 255, 255] }) {
  const out = Buffer.allocUnsafe(width * rowCount * 3)
  const [bgR, bgG, bgB] = background
  const red = order === 'rgba' ? 0 : 2
  const blue = order === 'rgba' ? 2 : 0
  let source = rowStart * width * 4
  let target = 0
  const end = source + rowCount * width * 4
  if (end > bitmap.length) throw new Error('Rows outside the captured frame')
  for (; source < end; source += 4, target += 3) {
    const alpha = bitmap[source + 3]
    if (alpha === 255) {
      out[target] = bitmap[source + red]
      out[target + 1] = bitmap[source + 1]
      out[target + 2] = bitmap[source + blue]
    } else {
      const rest = 255 - alpha
      out[target] = Math.min(255, bitmap[source + red] + Math.round((bgR * rest) / 255))
      out[target + 1] = Math.min(255, bitmap[source + 1] + Math.round((bgG * rest) / 255))
      out[target + 2] = Math.min(255, bitmap[source + blue] + Math.round((bgB * rest) / 255))
    }
  }
  return out
}
