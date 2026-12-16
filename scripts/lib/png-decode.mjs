// Reads a PNG back for the image export tests (#134): every chunk's CRC,
// the 8-bit RGB IHDR our encoder writes, the zlib stream and all five row
// filters. Returns { width, height, pixels (RGB rows), chunks, filters }.
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import { crc32 } from '../../src/main/png-encoder.js'

export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

export function readPngChunks(png) {
  assert.deepEqual([...png.subarray(0, 8)], PNG_SIGNATURE, 'PNG signature')
  const chunks = []
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    const data = png.subarray(at + 8, at + 8 + length)
    assert.equal(png.readUInt32BE(at + 8 + length), crc32(Buffer.from(type, 'latin1'), data), `${type} CRC`)
    chunks.push({ type, data })
    at += 12 + length
  }
  assert.equal(chunks[0].type, 'IHDR')
  assert.equal(chunks.at(-1).type, 'IEND')
  return chunks
}

export function pngSize(png) {
  const [header] = readPngChunks(png)
  return { width: header.data.readUInt32BE(0), height: header.data.readUInt32BE(4) }
}

export function decodePng(png) {
  const chunks = readPngChunks(png)
  const width = chunks[0].data.readUInt32BE(0)
  const height = chunks[0].data.readUInt32BE(4)
  assert.deepEqual([...chunks[0].data.subarray(8)], [8, 2, 0, 0, 0], '8-bit RGB, no interlace')
  const raw = zlib.inflateSync(Buffer.concat(chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data)))
  const stride = width * 3
  assert.equal(raw.length, height * (stride + 1))
  const pixels = Buffer.alloc(height * stride)
  const filters = new Set()
  for (let y = 0; y < height; y += 1) {
    const type = raw[y * (stride + 1)]
    filters.add(type)
    const line = y * stride
    const input = y * (stride + 1) + 1
    for (let x = 0; x < stride; x += 1) {
      const value = raw[input + x]
      const a = x >= 3 ? pixels[line + x - 3] : 0
      const b = y ? pixels[line - stride + x] : 0
      const c = x >= 3 && y ? pixels[line - stride + x - 3] : 0
      let predictor = 0
      if (type === 1) predictor = a
      else if (type === 2) predictor = b
      else if (type === 3) predictor = (a + b) >> 1
      else if (type === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      } else assert.equal(type, 0, 'filter type')
      pixels[line + x] = (value + predictor) & 0xff
    }
  }
  return { width, height, pixels, chunks, filters }
}
