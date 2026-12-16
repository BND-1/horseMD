// 导出图片 (#134; Typora: File › Export › Image): the document as one long
// PNG in the look of the HTML export, cut into several images only where one
// would be too large. Pure (no Node, no Electron): the renderer reads the
// options from here, the main process plans the images with it, and
// scripts/test-image-export-plan.mjs locks it.
import { HTML_WIDTHS, normalizeHtmlOptions } from '../html-options.js'

// 清晰度: device pixels per CSS pixel of the page.
export const IMAGE_SCALES = Object.freeze([1, 2, 3])
export const DEFAULT_IMAGE_SCALE = 2
// The HTML widths minus 全宽: an image has no window to fill.
export const IMAGE_WIDTHS = Object.freeze(HTML_WIDTHS.filter((width) => width !== 'full'))
export const DEFAULT_IMAGE_WIDTH = 'standard'
// The page (`.hm-html-shell`) at its HTML export width, CSS px.
export const IMAGE_PAGE_WIDTH_PX = Object.freeze({ compact: 680, standard: 820, wide: 1040 })
// What the HTML template puts around the page (`margin: 32px auto`): the
// image shows the page on its background with that much on every side. The
// window is never narrower than 720 px, where the template drops it.
export const IMAGE_PAGE_MARGIN_PX = 32

// One image at most this many device pixels wide / tall, and this many in
// all (a 64 MP RGB bitmap is 192 MB in memory while it is encoded). Image
// viewers and chat apps open a 32 000 px tall picture; Typora gives up at
// about 38 000 (its export.captureImage loop).
export const MAX_IMAGE_WIDTH = 16384
export const MAX_IMAGE_HEIGHT = 32000
export const MAX_IMAGE_PIXELS = 64000000
// The whole job: a document that needs more is refused with an explanation.
export const MAX_IMAGE_COUNT = 200
export const MAX_IMAGE_TOTAL_BYTES = 512 * 1024 * 1024

export function normalizeImageScale(value) {
  const scale = Number(value)
  return IMAGE_SCALES.includes(scale) ? scale : DEFAULT_IMAGE_SCALE
}

export function normalizeImageWidth(value) {
  return IMAGE_WIDTHS.includes(value) ? value : DEFAULT_IMAGE_WIDTH
}

// The HTML export options an image is built with: a width the page has (not
// 全宽) and the contents, if any, before the document — the sidebar follows
// the scrolling, which an image does not have.
export function normalizeImageHtmlOptions(options = {}) {
  return normalizeHtmlOptions({
    ...options,
    contentWidth: normalizeImageWidth(options?.contentWidth),
    tocPosition: 'top'
  })
}

// The width of the window the page is laid out in, CSS px: the page and the
// template's margin on both sides.
export function imageLayoutWidth(options = {}) {
  return IMAGE_PAGE_WIDTH_PX[normalizeImageWidth(options?.contentWidth)] + 2 * IMAGE_PAGE_MARGIN_PX
}

// The widest page (CSS px) an image of this scale can hold.
export function maxLayoutWidth(scale) {
  return Math.floor(MAX_IMAGE_WIDTH / normalizeImageScale(scale))
}

// The tallest image (device px) for this width.
export function maxImageHeight(deviceWidth) {
  const width = Math.max(1, Math.floor(Number(deviceWidth) || 1))
  return Math.max(1, Math.min(MAX_IMAGE_HEIGHT, Math.floor(MAX_IMAGE_PIXELS / width)))
}

/**
 * Where the document may be cut: between two top-level blocks, in the middle
 * of the space between them (each image keeps half of it). `boxes` are the
 * blocks' [top, bottom] in CSS px from the top of the page, in any order;
 * the result is device px, ascending, strictly inside (0, height).
 */
export function imageBreakPoints(boxes, { scale = 1, height = Infinity } = {}) {
  const sorted = (Array.isArray(boxes) ? boxes : [])
    .map((box) => [Number(box?.[0]), Number(box?.[1])])
    .filter(([top, bottom]) => Number.isFinite(top) && Number.isFinite(bottom) && bottom >= top)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const points = new Set()
  let reach = -Infinity
  for (const [top, bottom] of sorted) {
    // Nothing above this block reaches into it: a cut fits between.
    if (reach > -Infinity && top >= reach) {
      const point = Math.round(((reach + top) / 2) * scale)
      if (point > 0 && point < height) points.add(point)
    }
    reach = Math.max(reach, bottom)
  }
  return [...points].sort((a, b) => a - b)
}

/**
 * The images of a page `height` device px tall: [{ top, height }], each at
 * most `maxHeight`, together exactly the page. A cut is one of `breaks`
 * where one fits; a block taller than an image is cut at the limit. The
 * images are about the same height (a 33 000 px page is two of 16 500, not
 * 32 000 + 1 000), and none is a sliver: a cut that would leave less than
 * half of the even share is not taken (a block that has to be cut anyway
 * is cut at the limit instead).
 */
export function planImageSlices({ height, breaks = [], maxHeight = MAX_IMAGE_HEIGHT } = {}) {
  const total = Math.floor(Number(height))
  const limit = Math.floor(Number(maxHeight))
  if (!(total > 0)) throw new Error('The page has no height')
  if (!(limit > 0)) throw new Error('No room for an image')
  const points = [...new Set((Array.isArray(breaks) ? breaks : []).map((value) => Math.round(Number(value))))]
    .filter((value) => Number.isFinite(value) && value > 0 && value < total)
    .sort((a, b) => a - b)
  const slices = []
  let start = 0
  while (total - start > limit) {
    const remaining = total - start
    const share = remaining / Math.ceil(remaining / limit)
    const target = start + share
    // The cut nearest the even share that still fits in one image.
    let best = -1
    for (const point of points) {
      if (point < start + share / 2) continue
      if (point > start + limit) break
      if (best < 0 || Math.abs(point - target) < Math.abs(best - target)) best = point
    }
    const end = best > 0 ? best : start + limit
    slices.push({ top: start, height: end - start })
    start = end
  }
  slices.push({ top: start, height: total - start })
  return slices
}

// `name.png` → `name`; anything else is kept whole.
export function imageBaseName(fileName) {
  const name = String(fileName || '').trim() || 'Untitled.png'
  return name.replace(/\.png$/i, '') || 'Untitled'
}

/**
 * The file names of an export that became `count` images, for a document
 * saved as `<base>.png`: `<base>-1.png … <base>-N.png`. When any of them is
 * in the folder already (`existing`: the folder's names, any case — Windows
 * and macOS do not tell `A.png` from `a.png`), the next free base:
 * `<base> (2)-1.png …`. One image keeps the name the save dialog gave it.
 */
export function imageFileNames(fileName, count, existing = []) {
  const n = Math.floor(Number(count))
  if (!(n >= 1)) throw new Error('No image to name')
  const name = String(fileName || 'Untitled.png')
  if (n === 1) return [name]
  const taken = new Set([...existing].map((item) => String(item).toLowerCase()))
  const base = imageBaseName(name)
  for (let copy = 1; copy < 10000; copy += 1) {
    const stem = copy === 1 ? base : `${base} (${copy})`
    const names = Array.from({ length: n }, (_, index) => `${stem}-${index + 1}.png`)
    if (!names.some((item) => taken.has(item.toLowerCase()))) return names
  }
  throw new Error('No free file name')
}

// The colour an image's not-quite-opaque pixels are laid on: the page's
// computed `background-color` (html, else body; `rgb()` / `rgba()`, a
// translucent one over white), white when neither paints.
export function pageBackground(colors) {
  for (const value of Array.isArray(colors) ? colors : []) {
    const match = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(String(value || '').trim())
    if (!match) continue
    const alpha = match[4] === undefined ? 1 : Math.min(1, Number(match[4]) / (match[5] ? 100 : 1))
    if (!(alpha > 0)) continue
    return [match[1], match[2], match[3]].map((channel) => {
      const value = Math.min(255, Math.max(0, Number(channel)))
      return Math.round(value * alpha + 255 * (1 - alpha))
    })
  }
  return [255, 255, 255]
}

// The whole job fits (count, device size); else a reason for the person.
export function checkImageJob({ width, slices }) {
  if (!(width > 0) || width > MAX_IMAGE_WIDTH) return { ok: false, code: 'too-wide', limit: MAX_IMAGE_WIDTH }
  if (!Array.isArray(slices) || !slices.length) return { ok: false, code: 'empty' }
  if (slices.length > MAX_IMAGE_COUNT) return { ok: false, code: 'too-many', count: slices.length, limit: MAX_IMAGE_COUNT }
  const tallest = maxImageHeight(width)
  if (slices.some((slice) => slice.height > tallest)) return { ok: false, code: 'too-tall', limit: tallest }
  return { ok: true }
}
