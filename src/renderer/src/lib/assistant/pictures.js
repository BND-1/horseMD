// A picture for a question (docs/ai-and-agent-prd.md §5.7): made small enough
// for every service, drawn anew — so the way up is right and what a phone wrote
// into the file (the place it was taken) stays here — and a small one to show.
import { IMAGE_RE } from './terminal-images.js'

const EDGE = 2000
const THUMB = 320
const MAX_PNG = 1.5 * 1024 * 1024
export const MAX_PICTURES = 20
export const isPictureName = (name) => IMAGE_RE.test(name || '')

async function decode(blob, name) {
  if (blob.type !== 'image/svg+xml' && !/\.svg$/i.test(name)) return createImageBitmap(blob)
  const image = new Image()
  image.src = URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' }))
  try { await image.decode() } finally { URL.revokeObjectURL(image.src) }
  return image
}

const draw = (source, width, height, edge) => {
  const scale = Math.min(1, edge / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  // JPEG has no transparency, and dark text on black cannot be read.
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}
export const canvasBytes = (canvas, type, quality) => new Promise((done, failed) => canvas.toBlob((blob) => (blob ? blob.arrayBuffer().then((buffer) => done(new Uint8Array(buffer)), failed) : failed(new Error('Not drawn.'))), type, quality))

// → { bytes, type, w, h, thumb }
export async function preparePicture(blob, name = '') {
  const source = await decode(blob, name)
  const [w, h] = [source.naturalWidth || source.width || 1000, source.naturalHeight || source.height || 1000]
  const canvas = draw(source, w, h, EDGE)
  // Sharp text stays sharp in a PNG; a photo would be many times larger.
  const png = /jpe?g/i.test(blob.type) || /\.(jpe?g|heic|heif)$/i.test(name) ? null : await canvasBytes(canvas, 'image/png')
  const small = png && png.length <= MAX_PNG
  return {
    bytes: small ? png : await canvasBytes(canvas, 'image/jpeg', 0.88),
    type: small ? 'image/png' : 'image/jpeg',
    w: canvas.width,
    h: canvas.height,
    thumb: draw(source, w, h, THUMB).toDataURL('image/jpeg', 0.8)
  }
}
