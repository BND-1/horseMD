// ```plantuml code blocks (#217): the diagram is Crepe's code-block preview,
// shown as an <img> like an ```svg block and with the same 图 | 代码 switch
// (editor-svg-codeblock.js). lib/plantuml.js draws it.
//
// On a dark page the engine's own dark colours are used; a diagram that
// chooses colours itself (a theme, skinparam colours, `#pink`) is drawn as
// written, on white paper. View-only: the Markdown never changes.
import { isPageDark, onAppearanceChange } from './editor-mermaid.js'
import { svgCodeImage } from './editor-html.js'
import { plantumlHasColors, renderPlantuml } from '../lib/plantuml.js'

const IMAGE = 'hm-plantuml-image'
const TYPING_MS = 150

// The source of each picture on screen, by the id it carries: a theme change
// draws it again, a double click opens it in the colours for white.
const sources = new Map()
let nextId = 0

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))

const lookFor = (text) => {
  if (!isPageDark()) return 'light'
  return plantumlHasColors(text) ? 'paper' : 'dark'
}

const pictureFor = async (text, look) => {
  const { svg, problem } = await renderPlantuml(text, { dark: look === 'dark' })
  const image = svg ? svgCodeImage(svg) : null
  return image ? { image } : { problem: problem || { line: 0, message: '' } }
}

const classFor = (image, look) =>
  `hm-svg-code-image ${IMAGE}${image.width ? '' : ' hm-svg-code-fluid'}${look === 'paper' ? ' hm-plantuml-paper' : ''}`

const problemText = ({ line, message }, t) => {
  const reason = message || t('plantuml.failed')
  return line ? `${t('plantuml.line').replace('{line}', line)}${reason}` : reason
}

async function previewHtml(text, t) {
  const look = lookFor(text)
  const { image, problem } = await pictureFor(text, look)
  if (problem) return `<div class="hm-svg-code-error">${escapeHtml(problemText(problem, t))}</div>`
  const id = String(++nextId)
  sources.set(id, text)
  const width = image.width ? ` width="${Math.round(image.width)}"` : ''
  return `<img class="${classFor(image, look)}" data-hm-plantuml="${id}" data-hm-look="${look}" src="${image.src}" alt=""${width}>`
}

const pictures = () => document.querySelectorAll(`img.${IMAGE}`)

async function refreshPictures() {
  const shown = new Set()
  for (const img of pictures()) {
    const id = img.dataset.hmPlantuml
    shown.add(id)
    const text = sources.get(id)
    if (text === undefined) continue
    const look = lookFor(text)
    if (look === img.dataset.hmLook) continue
    const { image } = await pictureFor(text, look)
    if (!image || !img.isConnected || lookFor(text) !== look) continue
    img.dataset.hmLook = look
    img.className = classFor(image, look)
    img.src = image.src
  }
  // Pictures that are gone (typed over, a closed tab).
  for (const id of sources.keys()) if (!shown.has(id) && Number(id) <= nextId - 50) sources.delete(id)
}
let refreshTimer = null
const refreshSoon = () => {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(refreshPictures, 60)
}

let typingTimer = null

/** renderPreview for a plantuml block: null = nothing to show, undefined = later. */
export function plantumlPreview(text, setPreview, t) {
  if (!String(text || '').trim()) return null
  if (typeof setPreview !== 'function') return null
  onAppearanceChange(refreshSoon)
  const show = async () => {
    setPreview(await previewHtml(text, t))
    // A document opens before its theme is in place now and then.
    refreshSoon()
  }
  clearTimeout(typingTimer)
  typingTimer = null
  // Only one block is typed in at a time, so its last text is the one to draw.
  if (document.activeElement?.closest?.('.milkdown-code-block .cm-editor')) typingTimer = setTimeout(show, TYPING_MS)
  else void show()
  return undefined
}

/** The source of a diagram's picture, or '' (the lightbox). */
export const plantumlSourceOf = (img) => sources.get(img?.dataset?.hmPlantuml) || ''
