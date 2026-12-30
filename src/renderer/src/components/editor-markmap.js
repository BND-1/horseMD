// ```markmap code blocks: the map is Crepe's code-block preview (an inline SVG,
// lib/markmap.js) with the 图 | 代码 switch (editor-svg-codeblock.js). A click on
// a node closes or opens what is below it, a double click on the map enlarges
// it. View-only: the Markdown never changes; what is closed is forgotten with
// the tab.
import { isPageDark, onAppearanceChange, pageBackground } from './editor-mermaid.js'
import { drawMarkmap } from '../lib/markmap.js'

const TYPING_MS = 150
// The page's own colours; the open circles are filled with its background.
const lookOf = () => { const paper = pageBackground(); return { key: paper, dark: isPageDark(), page: { 'mm-text': 'var(--page-text)', 'mm-bg': paper, 'mm-toggle-bg': paper } } }

// Each map on screen, by the id of its SVG.
const maps = new Map()
let nextId = 0

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
const shown = () => document.querySelectorAll('.milkdown-code-block .preview svg.hm-markmap')

// Draws a map again in its place.
async function redraw(svg, change = {}) {
  const map = maps.get(svg.id)
  if (!map) return
  const turn = (map.turn = (map.turn || 0) + 1)
  const look = lookOf()
  const drawn = await drawMarkmap(map.text, { id: svg.id, folded: change.folded || map.folded, ...look }).catch(() => null)
  const now = document.getElementById(svg.id)
  if (!drawn || !now || map.turn !== turn) return
  Object.assign(map, { look: look.key, folded: drawn.folded })
  const holder = document.createElement('template')
  holder.innerHTML = drawn.svg
  now.replaceWith(holder.content.firstElementChild)
}

let refreshTimer = null
function refreshSoon() {
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    const alive = new Set()
    const { key } = lookOf()
    for (const svg of shown()) {
      alive.add(svg.id)
      if (maps.has(svg.id) && maps.get(svg.id).look !== key) redraw(svg)
    }
    // Maps that are gone (typed over, a closed tab).
    for (const id of maps.keys()) if (!alive.has(id) && maps.get(id).at < nextId - 50) maps.delete(id)
  }, 60)
}

let typingTimer = null

/** renderPreview for a markmap block: null = nothing to show, undefined = later. */
export function markmapPreview(text, setPreview, t) {
  if (!String(text || '').trim() || typeof setPreview !== 'function') return null
  onAppearanceChange(refreshSoon)
  // Typing in a block keeps what was closed in it.
  const typedIn = document.activeElement?.closest?.('.milkdown-code-block')
  const show = async () => {
    const before = maps.get(typedIn?.querySelector('.preview svg.hm-markmap')?.id)
    const id = `hm-markmap-${++nextId}`
    const look = lookOf()
    let html
    try {
      const drawn = await drawMarkmap(text, { id, folded: before?.touched ? before.folded : null, ...look })
      if (drawn) {
        maps.set(id, { text, look: look.key, folded: drawn.folded, touched: before?.touched, at: nextId })
        html = drawn.svg
      } else html = `<div class="hm-svg-code-error">${escapeHtml(t('markmap.empty'))}</div>`
    } catch {
      html = `<div class="hm-svg-code-error">${escapeHtml(t('markmap.failed'))}</div>`
    }
    setPreview(html)
    // A document opens before its theme is in place now and then.
    refreshSoon()
  }
  clearTimeout(typingTimer)
  typingTimer = null
  if (typedIn?.querySelector('.cm-editor')?.contains(document.activeElement)) typingTimer = setTimeout(show, TYPING_MS)
  else void show()
  return undefined
}

/** A click on a map; true when it was one (the caller's own work ends then). */
export function clickMarkmap(event, enlarge) {
  const svg = event.target.closest?.('.preview svg.hm-markmap')
  const map = svg && maps.get(svg.id)
  if (!map) return Boolean(svg)
  if (event.button !== 0 || event.defaultPrevented) return true
  const node = event.target.closest('.hm-markmap-branch')
  if (node) {
    const folded = new Set(map.folded)
    if (!folded.delete(node.dataset.nodeId)) folded.add(node.dataset.nodeId)
    map.touched = true
    redraw(svg, { folded })
  } else if (event.detail === 2) enlarge(map.text)
  return true
}
