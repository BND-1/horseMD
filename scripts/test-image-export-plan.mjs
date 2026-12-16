// 导出图片 (#134), the pure part: options, where a long page is cut into
// images, file names, the job limits, and the PNG encoder (decoded back here
// byte for byte: chunks, CRCs, the zlib stream and all four row filters).
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  checkImageJob,
  DEFAULT_IMAGE_SCALE,
  imageBaseName,
  imageBreakPoints,
  imageFileNames,
  imageLayoutWidth,
  IMAGE_SCALES,
  IMAGE_WIDTHS,
  MAX_IMAGE_COUNT,
  MAX_IMAGE_HEIGHT,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_WIDTH,
  maxImageHeight,
  maxLayoutWidth,
  normalizeImageHtmlOptions,
  normalizeImageScale,
  normalizeImageWidth,
  pageBackground,
  planImageSlices
} from '../src/shared/export/image-export-plan.js'
import { bitmapRowsToRgb, createPngEncoder } from '../src/main/png-encoder.js'
import { decodePng } from './lib/png-decode.mjs'

// ---------------------------------------------------------------- options
assert.deepEqual(IMAGE_SCALES, [1, 2, 3])
assert.equal(DEFAULT_IMAGE_SCALE, 2)
assert.equal(normalizeImageScale(3), 3)
assert.equal(normalizeImageScale('1'), 1)
assert.equal(normalizeImageScale(4), 2)
assert.equal(normalizeImageScale(undefined), 2)
assert.deepEqual(IMAGE_WIDTHS, ['compact', 'standard', 'wide'])
assert.equal(normalizeImageWidth('full'), 'standard', 'an image has no window to fill')
assert.equal(normalizeImageWidth('wide'), 'wide')
{
  const options = normalizeImageHtmlOptions({ contentWidth: 'full', includeToc: true, tocPosition: 'side', theme: 'paper', fontSizePx: 20 })
  assert.equal(options.contentWidth, 'standard')
  assert.equal(options.tocPosition, 'top', 'the sidebar contents follow scrolling: before the document in an image')
  assert.equal(options.includeToc, true)
  assert.equal(options.theme, 'paper')
  assert.equal(options.fontSizePx, 20)
  assert.equal(normalizeImageHtmlOptions({ theme: 'current' }).theme, 'clean', 'current needs a theme file')
  assert.equal(normalizeImageHtmlOptions({ theme: 'current', customTheme: 'night-owl.css' }).theme, 'current')
}
// The page at its HTML width + the template's 32 px on both sides; never
// at or below 720 px, where the template's narrow layout begins.
assert.equal(imageLayoutWidth({ contentWidth: 'compact' }), 744)
assert.equal(imageLayoutWidth({ contentWidth: 'standard' }), 884)
assert.equal(imageLayoutWidth({ contentWidth: 'wide' }), 1104)
assert.equal(imageLayoutWidth({ contentWidth: 'full' }), 884)
for (const width of IMAGE_WIDTHS) assert.ok(imageLayoutWidth({ contentWidth: width }) > 720)
assert.equal(maxLayoutWidth(2), 8192)
assert.equal(maxLayoutWidth(3), 5461)

// ---------------------------------------------------------------- limits
assert.equal(maxImageHeight(1768), MAX_IMAGE_HEIGHT)
assert.equal(maxImageHeight(3312), Math.floor(MAX_IMAGE_PIXELS / 3312), 'a wide 3× image stays within the pixel budget')
assert.ok(maxImageHeight(MAX_IMAGE_WIDTH) * MAX_IMAGE_WIDTH <= MAX_IMAGE_PIXELS)
assert.deepEqual(checkImageJob({ width: 1768, slices: [{ top: 0, height: 100 }] }), { ok: true })
assert.equal(checkImageJob({ width: MAX_IMAGE_WIDTH + 1, slices: [{ top: 0, height: 1 }] }).code, 'too-wide')
assert.equal(checkImageJob({ width: 1768, slices: Array.from({ length: MAX_IMAGE_COUNT + 1 }, (_, i) => ({ top: i, height: 1 })) }).code, 'too-many')
assert.equal(checkImageJob({ width: 3312, slices: [{ top: 0, height: 30000 }] }).code, 'too-tall')

// ---------------------------------------------------------------- page background
assert.deepEqual(pageBackground(['rgb(250, 248, 243)', 'rgb(0, 0, 0)']), [250, 248, 243], 'html first')
assert.deepEqual(pageBackground(['rgba(0, 0, 0, 0)', 'rgb(16, 20, 24)']), [16, 20, 24], 'transparent html: body')
assert.deepEqual(pageBackground(['rgba(0, 0, 0, 0.5)']), [128, 128, 128], 'translucent: over white')
assert.deepEqual(pageBackground(['rgb(10 20 30 / 50%)']), [133, 138, 143])
assert.deepEqual(pageBackground(['', 'transparent']), [255, 255, 255], 'nothing paints: white')

// ---------------------------------------------------------------- where to cut
// Midway between blocks, device px; overlapping blocks leave no gap; any order.
assert.deepEqual(imageBreakPoints([[50, 60], [0, 10], [25, 40], [20, 30]], { scale: 2 }), [30, 90])
assert.deepEqual(imageBreakPoints([[0, 10], [10, 20]], { scale: 3 }), [30], 'touching blocks: the cut is the line between')
assert.deepEqual(imageBreakPoints([[0, 10], [5, 8], [12, 20]], { scale: 1 }), [11], 'a box inside another does not end it')
assert.deepEqual(imageBreakPoints([[0, 10], [20, 30]], { scale: 1, height: 15 }), [], 'only inside the page')
assert.deepEqual(imageBreakPoints(null), [])

const checkSlices = (slices, { height, maxHeight, breaks }) => {
  let at = 0
  for (const slice of slices) {
    assert.equal(slice.top, at, 'contiguous')
    assert.ok(slice.height > 0 && slice.height <= maxHeight, `within the limit: ${slice.height}`)
    at += slice.height
    if (at < height) assert.ok(breaks.includes(at) || slice.height === maxHeight, `cut at a block boundary or at the limit: ${at}`)
  }
  assert.equal(at, height, 'the whole page')
}
assert.deepEqual(planImageSlices({ height: 500, breaks: [100], maxHeight: 1000 }), [{ top: 0, height: 500 }], 'short: one image')
assert.deepEqual(planImageSlices({ height: 1000, breaks: [], maxHeight: 1000 }), [{ top: 0, height: 1000 }], 'exactly the limit: one image')
{
  // Even shares: 33 000 → two of about 16 500, at a block boundary.
  const breaks = Array.from({ length: 329 }, (_, i) => (i + 1) * 100)
  const slices = planImageSlices({ height: 33000, breaks, maxHeight: 32000 })
  assert.equal(slices.length, 2)
  assert.equal(slices[0].height, 16500)
  checkSlices(slices, { height: 33000, maxHeight: 32000, breaks })
}
{
  // No boundary at all: cut at the limit.
  const slices = planImageSlices({ height: 70000, breaks: [], maxHeight: 32000 })
  assert.deepEqual(slices.map((slice) => slice.height), [32000, 32000, 6000])
}
{
  // A block taller than an image, just after a boundary: no 10 px sliver,
  // the block is cut at the limit.
  const slices = planImageSlices({ height: 60000, breaks: [10, 50000], maxHeight: 32000 })
  assert.deepEqual(slices.map((slice) => slice.height), [32000, 28000])
}
{
  // Random pages: always contiguous, within the limit, at a boundary or the limit.
  let seed = 7
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  for (let round = 0; round < 400; round += 1) {
    const maxHeight = 200 + Math.floor(random() * 5000)
    const height = 1 + Math.floor(random() * maxHeight * 12)
    const breaks = []
    for (let y = Math.floor(random() * 300); y < height; y += 1 + Math.floor(random() * maxHeight * (random() < 0.1 ? 3 : 0.4))) breaks.push(y)
    checkSlices(planImageSlices({ height, breaks, maxHeight }), { height, maxHeight, breaks })
  }
}
assert.throws(() => planImageSlices({ height: 0 }), /no height/)

// ---------------------------------------------------------------- names
assert.equal(imageBaseName('说明.png'), '说明')
assert.equal(imageBaseName('a.PNG'), 'a')
assert.equal(imageBaseName('a.b'), 'a.b')
assert.deepEqual(imageFileNames('doc.png', 1, ['doc.png']), ['doc.png'], 'one image: the save dialog asked about this name')
assert.deepEqual(imageFileNames('doc.png', 3), ['doc-1.png', 'doc-2.png', 'doc-3.png'])
assert.deepEqual(imageFileNames('doc.png', 2, ['DOC-2.png']), ['doc (2)-1.png', 'doc (2)-2.png'], 'never over an existing image, any case')
assert.deepEqual(imageFileNames('doc.png', 2, ['doc-1.png', 'doc (2)-2.png', 'other.png']), ['doc (3)-1.png', 'doc (3)-2.png'])
assert.deepEqual(imageFileNames('doc.png', 2, ['doc-3.png']), ['doc-1.png', 'doc-2.png'], 'only the names this job writes count')

// ---------------------------------------------------------------- PNG
{
  // A small random image, written in uneven pieces from one reused buffer.
  const width = 7
  const height = 5
  const pixels = randomBytes(width * height * 3)
  const encoder = createPngEncoder({ width, height, dpi: 192 })
  const reused = Buffer.alloc(width * 3 * 3)
  for (const [from, count] of [[0, 2], [2, 0], [2, 3]]) {
    pixels.copy(reused, 0, from * width * 3, (from + count) * width * 3)
    await encoder.writeRows(reused.subarray(0, count * width * 3))
  }
  const decoded = decodePng(await encoder.finish())
  assert.equal(decoded.width, width)
  assert.equal(decoded.height, height)
  assert.ok(decoded.pixels.equals(pixels), 'every pixel back')
  const phys = decoded.chunks.find((chunk) => chunk.type === 'pHYs')
  assert.ok(phys, 'pHYs')
  assert.equal(phys.data.readUInt32BE(0), Math.round(192 / 0.0254), '192 dpi (2×)')
  assert.equal(phys.data[8], 1)
}
{
  // A page-like image: background, text-like dots, a gradient picture —
  // the heuristic picks several filters — and noise long enough for many
  // IDAT chunks.
  const width = 300
  const height = 1200
  const pixels = Buffer.alloc(width * height * 3, 0xf4)
  for (let y = 100; y < 300; y += 1) for (let x = 20; x < 280; x += 1) if ((x * 7 + y * 3) % 11 < 3) pixels.fill(0x22, (y * width + x) * 3, (y * width + x) * 3 + 3)
  for (let y = 400; y < 600; y += 1) for (let x = 0; x < width; x += 1) { const at = (y * width + x) * 3; pixels[at] = x % 256; pixels[at + 1] = y % 256; pixels[at + 2] = (x + y) % 256 }
  randomBytes(width * 600 * 3).copy(pixels, width * 600 * 3)
  const encoder = createPngEncoder({ width, height })
  for (let y = 0; y < height; y += 250) await encoder.writeRows(pixels.subarray(y * width * 3, Math.min(height, y + 250) * width * 3))
  const png = await encoder.finish()
  const decoded = decodePng(png)
  assert.ok(decoded.pixels.equals(pixels), 'every pixel back (large)')
  assert.ok(decoded.chunks.filter((chunk) => chunk.type === 'IDAT').length > 1, 'split into several IDAT chunks')
  assert.ok(!decoded.chunks.some((chunk) => chunk.type === 'pHYs'), 'no pHYs without dpi')
  assert.ok(decoded.filters.size >= 2, `several row filters: ${[...decoded.filters]}`)
}
{
  const encoder = createPngEncoder({ width: 2, height: 2 })
  await assert.rejects(() => encoder.writeRows(Buffer.alloc(5)), /whole RGB rows/)
  await assert.rejects(() => encoder.writeRows(Buffer.alloc(18)), /More PNG rows/)
  await encoder.writeRows(Buffer.alloc(6))
  await assert.rejects(() => encoder.finish(), /1 of 2 rows/)
  assert.throws(() => createPngEncoder({ width: 0, height: 1 }), /Bad PNG size/)
}

// ---------------------------------------------------------------- frames
{
  // BGRA (Electron's bitmap on every desktop) and RGBA; premultiplied
  // pixels that are not opaque go on the page background.
  const bitmap = Buffer.from([
    10, 20, 30, 255, /**/ 0, 0, 0, 0,
    40, 50, 60, 255, /**/ 0, 64, 0, 128
  ])
  assert.deepEqual([...bitmapRowsToRgb(bitmap, { width: 2, rowStart: 1, rowCount: 1, order: 'bgra', background: [200, 100, 0] })], [60, 50, 40, 100, 114, 0])
  assert.deepEqual([...bitmapRowsToRgb(bitmap, { width: 2, rowStart: 0, rowCount: 1, order: 'rgba', background: [255, 255, 255] })], [10, 20, 30, 255, 255, 255])
  assert.throws(() => bitmapRowsToRgb(bitmap, { width: 2, rowStart: 1, rowCount: 2 }), /outside the captured frame/)
}

console.log('PASS image export plan: options, page background, cut points, even slices within the limits, free file names, job limits, PNG encoder (decoded back), frame rows')
