// A PDF for a question (docs/ai-and-agent-prd.md §5.7): its text page by page,
// and the pages that are only a picture (a scan) drawn as pictures.
import { loadPdfJs } from '../../components/pdf-export/pdf-js.js'
import { canvasBytes, MAX_PICTURES } from './pictures.js'
import { MATERIAL_MAX } from './ai-client.js'

const PAGE_EDGE = 1600
const fail = (code) => { throw Object.assign(new Error(code), { code }) }
const kept = new Map() // path → { state, result }: every question reads the file again

export const isPdf = (name) => /\.pdf$/i.test(name || '')

class CMaps {
  async fetch({ name }) {
    const result = await window.api.aiCMap(name)
    if (!result?.ok) throw new Error(`No character map ${name}`)
    return { cMapData: new Uint8Array(result.bytes), isCompressed: true }
  }
}

async function drawPage(page) {
  const { width, height } = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: PAGE_EDGE / Math.max(width, height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: '#fff' }).promise
  return canvasBytes(canvas, 'image/jpeg', 0.82)
}

async function read(bytes) {
  const pdfjs = await loadPdfJs()
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, CMapReaderFactory: CMaps, useWorkerFetch: false, verbosity: 0 })
  try {
    const pdf = await task.promise.catch((error) => fail(error?.name === 'PasswordException' ? 'locked' : 'unreadable'))
    const parts = []
    const pictures = [] // [{ page, bytes }]
    let chars = 0
    let textless = 0
    let n = 0
    while (n < pdf.numPages && chars < MATERIAL_MAX) {
      n += 1
      const page = await pdf.getPage(n)
      const { items } = await page.getTextContent()
      const text = items.map((item) => (item.str || '') + (item.hasEOL ? '\n' : '')).join('').trim()
      if (text.length > 8) { parts.push(`[第 ${n} 页]\n${text}`); chars += text.length } else {
        textless += 1
        if (pictures.length < MAX_PICTURES) pictures.push({ page: n, bytes: await drawPage(page) })
      }
      page.cleanup()
    }
    return { text: parts.join('\n\n'), chars, pages: pdf.numPages, read: n, scanned: textless > n / 2, textless, pictures }
  } finally { task.destroy() }
}

// → { text, chars, pages, read, scanned, textless, pictures }; throws with
// code 'missing' | 'too-big' | 'locked' | 'unreadable'.
export async function readPdf(path) {
  const before = kept.get(path)
  const file = await window.api.aiReadMedia(path, before?.state)
  if (!file?.ok) fail(file?.code || 'unreadable')
  if (!file.bytes) return before.result
  const result = read(file.bytes)
  kept.delete(path)
  kept.set(path, { state: file.state, result })
  if (kept.size > 4) kept.delete(kept.keys().next().value)
  result.catch(() => kept.delete(path))
  return result
}
