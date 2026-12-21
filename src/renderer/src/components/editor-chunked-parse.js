// Progressive opening of huge documents (Typora-style progressive render).
//
// Drawing a whole huge document at once (the EditorView building the DOM of
// every block) freezes the main thread; parsing it does not (measured
// 2026-12-20: 390 000 characters parse in ~0.3 s). So for docs above
// CHUNK_THRESHOLD the editor is created with only the first part (fast first
// paint), then the WHOLE document is parsed once and its blocks are added part
// by part in the background (loadWholeDocument). The editor is read-only
// while it loads.
//
// `appending` (the onChange-suppression flag) is NOT managed here — the caller
// owns it, so it can be read by the editor's markdownUpdated handler.

import { afterNextPaint } from '../lib/after-paint.js'
import { latexDelimitersEnabled, LATEX_BLOCK_CLOSE_LINE, LATEX_BLOCK_OPEN_LINE } from '../lib/latex-delimiters.js'

export const CHUNK_THRESHOLD = 120000 // above this, parse incrementally
export const CHUNK_SIZE = 40000 // chars per chunk (first chunk renders in ~one frame)

// Split markdown into chunks at blank-line boundaries, never inside a fenced
// code block. Only the first one is parsed alone (the first paint); what it
// shows differently from the whole document is replaced once the whole
// document is parsed (loadWholeDocument).
export function splitMarkdown(md, target) {
  if (!md) return []
  const lines = md.split('\n')
  const chunks = []
  let cur = []
  let len = 0
  let inFence = false
  let fence = null
  // A `\[ … \]` math block (LaTeX delimiters on, #124) may hold blank lines.
  const latex = latexDelimitersEnabled()
  let inLatex = false
  for (const line of lines) {
    const m = line.match(/^\s*(```|~~~)/)
    if (m && !inLatex) {
      if (!inFence) { inFence = true; fence = m[1] }
      else if (fence && line.includes(fence)) { inFence = false; fence = null }
    }
    if (latex && !inFence) {
      const bare = line.replace(/^(?:[ \t]*>)*/, '').replace(/\r$/, '')
      if (!inLatex && LATEX_BLOCK_OPEN_LINE.test(bare)) inLatex = true
      else if (inLatex && LATEX_BLOCK_CLOSE_LINE.test(bare)) inLatex = false
    }
    cur.push(line)
    len += line.length + 1
    if (!inFence && !inLatex && len >= target && /^\s*$/.test(line)) {
      chunks.push(cur.join('\n'))
      cur = []
      len = 0
    }
  }
  if (cur.length) chunks.push(cur.join('\n'))
  return chunks
}

// The whole document, after its first part is on screen (Typora-style
// progressive render). The first part was parsed alone, for a fast first
// paint; everything else comes from ONE parse of the whole document, as a
// small file is parsed: a part parsed alone could not see the rest of the
// document, so a reference link or footnote whose definition stood in another
// part was text (and an edit there saved it escaped, `\[a]\[ref]`), and a
// loose list across a cut became two lists (2026-12-20). The parse itself is
// fast (390 000 characters: ~0.3 s); drawing is what takes the time, so the
// nodes go in part by part, with a yield between parts. Blocks of the first
// part that the whole parse reads differently are replaced; the ones it
// reads the same stay as drawn. The editor is read-only while this runs.
//
//   markdown          — the whole document, as written
//   view              — the ProseMirror EditorView to dispatch into
//   getParser         — () => parser fn (or null); parserCtx is caller-owned
//   isDestroyed       — () => boolean; aborts the loop when the editor unmounts
//   getEditable       — () => bool; keeps an external reading lock after loading
//   onLoadingChange   — (bool) optional; outline shows a skeleton while loading
//   onStructureChange — () optional; host refreshes outline/scrollspy after load
export async function loadWholeDocument({ markdown, view, getParser, isDestroyed, getEditable, onLoadingChange, onStructureChange, partSize = CHUNK_SIZE }) {
  onLoadingChange?.(true) // outline shows a skeleton while the doc loads
  const setEditable = (on) => {
    try { view.setProps({ editable: () => on }) } catch { /* view tearing down */ }
    try { view.dom.contentEditable = on ? 'true' : 'false' } catch { /* */ }
  }
  setEditable(false)
  const config = view.state.config
  skipWhileLoading(view.state.plugins)
  if (config) loading.add(config)
  try {
    // The first part goes on screen before the whole document is parsed.
    await new Promise((resolve) => afterNextPaint(resolve, { timeoutMs: 100 }))
    if (isDestroyed()) return
    const parser = getParser()
    let whole = null
    try { whole = parser ? parser(markdown) : null } catch (error) { console.error('[horsemd] whole-document parse failed', error) }
    if (!whole || isDestroyed()) return
    const live = view.state.doc
    let kept = 0
    while (kept < live.childCount && kept < whole.childCount && sameBlock(live.child(kept), whole.child(kept))) kept += 1
    // For tests and diagnosis: how many of the first part's blocks stayed.
    try { view.dom.dataset.hmLoadKept = `${kept}/${live.childCount}` } catch { /* view tearing down */ }
    let next = kept
    let first = true
    while (next < whole.childCount || first) {
      if (isDestroyed()) return
      const nodes = []
      let size = 0
      while (next < whole.childCount && (size < partSize || !nodes.length)) {
        const node = whole.child(next)
        nodes.push(node)
        size += node.nodeSize
        next += 1
      }
      const doc = view.state.doc
      const at = positionAfter(doc, kept)
      // The first step also takes away what the first part showed beyond the
      // blocks kept (its last blocks, cut by the part boundary, and anything
      // the editor appended after them).
      const to = first ? doc.content.size : at
      if (nodes.length || to > at) {
        // Parsed source, not an edit: no plugin tidies it, and undo does not
        // take it out.
        view.dispatch(view.state.tr.replaceWith(at, to, nodes)
          .setMeta(LOADING_SOURCE, true)
          .setMeta('hm-programmatic', true)
          .setMeta('addToHistory', false))
      }
      kept += nodes.length
      first = false
      // Yield to the event loop so paint/input happen between parts (setTimeout
      // fires even when occluded; rAF/idle don't).
      await new Promise((r) => setTimeout(r, 0))
    }
  } finally {
    if (config) loading.delete(config)
    setEditable(getEditable ? getEditable() : true)
    onLoadingChange?.(false)
    // The full doc is now in the DOM — tell the host to refresh the outline
    // heading list + scrollspy (they couldn't track it during load because
    // onChange was suppressed).
    if (!isDestroyed()) onStructureChange?.()
  }
}

// While a document comes in part by part, no plugin's appendTransaction runs:
// they tidy what an edit made (a footnote reference whose definition is gone
// becomes text, adjacent lists join, …), and here they saw half of the
// document — the definitions of the first part's footnotes were still to
// come, so every reference became the text `[^1]` (on the parts' own steps,
// and on the editor's own steps between them: heading ids). A small file is
// created whole and none of them ever sees it either. Keyed by the editor's
// state configuration, which every state of one editor shares.
export const LOADING_SOURCE = 'hm-loading-source'
const loading = new WeakSet()
const guarded = new WeakSet()
export function skipWhileLoading (plugins) {
  for (const plugin of plugins || []) {
    const spec = plugin?.spec
    if (!spec || typeof spec.appendTransaction !== 'function' || guarded.has(plugin)) continue
    guarded.add(plugin)
    const own = spec.appendTransaction
    spec.appendTransaction = function appendUnlessLoading (transactions, oldState, newState) {
      if (loading.has(newState?.config) || transactions.some((tr) => tr.getMeta(LOADING_SOURCE))) return null
      return own.call(this, transactions, oldState, newState)
    }
  }
}

// The position after the first `count` top-level blocks of `doc`.
const positionAfter = (doc, count) => {
  let pos = 0
  for (let i = 0; i < count && i < doc.childCount; i += 1) pos += doc.child(i).nodeSize
  return pos
}

// Attributes the editor sets on a block after it is drawn and no Markdown
// spells (a heading's id, an ordered item's label): a block of the first part
// that differs from the whole parse only there is the same block.
const EDITOR_ONLY_ATTRS = new Set(['id', 'label'])
export function sameBlock(a, b) {
  if (a === b || a.eq(b)) return true
  if (a.type !== b.type || a.childCount !== b.childCount || a.isText || b.isText) return false
  if (!a.sameMarkup(b)) {
    for (const key of Object.keys({ ...a.attrs, ...b.attrs })) {
      if (EDITOR_ONLY_ATTRS.has(key)) continue
      if (JSON.stringify(a.attrs[key]) !== JSON.stringify(b.attrs[key])) return false
    }
    if (a.marks.length !== b.marks.length || a.marks.some((mark, i) => !mark.eq(b.marks[i]))) return false
  }
  for (let i = 0; i < a.childCount; i += 1) if (!sameBlock(a.child(i), b.child(i))) return false
  return true
}
