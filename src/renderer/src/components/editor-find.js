// The matches of find (lib/document-find.js) on the page: painted, and the
// current one brought into view. Text through the CSS Highlight API (nothing
// changes in the page); in a code block through CodeMirror's own marks, which
// it draws with the lines as they come into view; a formula, a picture or a
// diagram whose code is not shown gets a frame.
import { Plugin, PluginKey } from '@milkdown/prose/state'
import { Decoration as Frame, DecorationSet as Frames } from '@milkdown/prose/view'
import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import { findInDocument } from '../lib/document-find.js'
import { clearFindHighlights, createFindHighlight, findRangesInEl, revealFoldedContent, scrollRangeIntoView } from '../find.js'

// ---- in a code block
const setMarks = StateEffect.define()
const mark = Decoration.mark({ class: 'hm-find-mark' })
const markNow = Decoration.mark({ class: 'hm-find-mark current' })
export const codeFindExtension = StateField.define({
  create: () => Decoration.none,
  update(marks, tr) {
    for (const effect of tr.effects) if (effect.is(setMarks)) return effect.value
    return tr.docChanged ? marks.map(tr.changes) : marks
  },
  provide: (field) => EditorView.decorations.from(field)
})

// ---- frames, and what became of the current match while the text changed
const key = new PluginKey('hm-find')
export const FIND_DOC_CHANGED = 'hm-find-doc-changed'
export const findPlugin = () => new Plugin({
  key,
  state: {
    init: () => ({ frames: Frames.empty, at: -1 }),
    apply(tr, value) {
      const next = tr.getMeta(key)
      if (next) return { frames: next.frames ? Frames.create(tr.doc, next.frames) : value.frames, at: next.at }
      if (!tr.docChanged) return value
      return { frames: value.frames.map(tr.mapping, tr.doc), at: value.at < 0 ? -1 : tr.mapping.map(value.at) }
    }
  },
  props: { decorations: (state) => key.getState(state).frames },
  view: () => ({
    update(view, before) {
      if (view.state.doc !== before.doc) view.dom.dispatchEvent(new CustomEvent(FIND_DOC_CHANGED))
    }
  })
})
export const currentFindPos = (view) => key.getState(view.state)?.at ?? -1

const codeOf = (view, block) => {
  const dom = view.nodeDOM(block)
  const editor = dom?.querySelector?.('.cm-editor')
  // Only the picture of it is shown (a formula, a diagram).
  const shown = Boolean(editor?.getClientRects().length && editor.offsetHeight > 0)
  return { dom, cm: editor ? EditorView.findFromDOM(editor) : null, shown }
}

export function findInView(view, query) {
  return findInDocument(view.state.doc, query, (pos, node) => {
    const dom = view.nodeDOM(pos)
    if (!dom || dom.nodeType !== 1) return []
    return findRangesInEl(node.type.name === 'footnote_definition' ? dom.querySelector(':scope > dt') : dom, query)
  })
}

// One search: its matches, painted. `paint(index)`, `reveal(index)`, `clear()`.
export function createFindPainter(view, query) {
  const { doc } = view.state
  const matches = findInView(view, query)
  const ranges = [] // by match, for those that are text on the page
  const blocks = new Map() // code block → { cm, dom, shown, list: [index] }
  const framed = [] // [index, position]
  matches.forEach((match, index) => {
    if (match.kind === 'drawn') ranges[index] = match.range
    else if (match.kind === 'code') {
      let block = blocks.get(match.block)
      if (!block) blocks.set(match.block, (block = { ...codeOf(view, match.block), list: [] }))
      block.list.push(index)
      if (!block.shown) framed.push([index, match.block])
    } else if (match.kind !== 'text') framed.push([index, match.block])
  })
  const highlight = createFindHighlight()
  // The same words in a diagram's picture.
  for (const { dom, shown } of blocks.values()) {
    if (!shown) dom?.querySelectorAll('.preview-panel').forEach((panel) => findRangesInEl(panel, query).forEach((range) => highlight?.add(range)))
  }
  // Where a match is on the page takes ProseMirror a moment each: one letter
  // in a large file is tens of thousands. Those around the current one first,
  // the others in short turns.
  const placed = new Set()
  const place = (index) => {
    if (placed.has(index)) return
    placed.add(index)
    const match = matches[index]
    if (match?.kind === 'text') {
      try {
        const range = document.createRange()
        const from = view.domAtPos(match.from, 1)
        const to = view.domAtPos(match.to, -1)
        range.setStart(from.node, from.offset)
        range.setEnd(to.node, to.offset)
        ranges[index] = range
      } catch { /* not on the page (yet) */ }
    }
    if (ranges[index]) highlight?.add(ranges[index])
  }
  let filling = 0
  const fill = (from) => {
    if (view.isDestroyed || view.state.doc !== doc) return
    const end = performance.now() + 6
    let index = from
    while (index < matches.length && performance.now() < end) place(index++)
    filling = index < matches.length ? setTimeout(() => fill(index), 12) : 0
  }

  const markCode = (block, position, current) => {
    if (!block.cm || !block.shown) return
    const size = block.cm.state.doc.length
    const marks = block.list
      .map((index) => ({ index, from: matches[index].from - position - 1, to: matches[index].to - position - 1 }))
      .filter(({ to }) => to <= size)
      .map(({ index, from, to }) => (index === current ? markNow : mark).range(from, to))
    try { block.cm.dispatch({ effects: setMarks.of(Decoration.set(marks)) }) } catch { /* the block is going away */ }
  }
  const tell = (at, frames) => {
    if (view.isDestroyed) return
    view.dispatch(view.state.tr.setMeta(key, { at, frames }).setMeta('addToHistory', false))
  }

  let before = -1
  let first = true
  const paint = (current) => {
    for (let index = Math.max(0, current - 150); index < Math.min(matches.length, current + 350); index += 1) place(index)
    highlight?.show(ranges[current])
    if (first) filling = setTimeout(() => fill(0), 30)
    for (const [position, block] of blocks) if (first || block.list.includes(before) || block.list.includes(current)) markCode(block, position, current)
    // One frame for a thing that matches several times.
    const frames = new Map()
    for (const [index, position] of framed) frames.set(position, frames.get(position) || index === current)
    tell(matches[current]?.from ?? -1, framed.length || first
      ? [...frames].map(([position, now]) => Frame.node(position, position + view.state.doc.nodeAt(position).nodeSize, { class: now ? 'hm-find-frame current' : 'hm-find-frame' }))
      : null)
    before = current
    first = false
  }

  let turn = 0
  const reveal = (current, scroller) => {
    const match = matches[current]
    const mine = ++turn
    if (!match || !scroller) return
    if (ranges[current]) { scrollRangeIntoView(ranges[current], scroller); return }
    const block = blocks.get(match.block)
    const element = block?.dom || view.nodeDOM(match.block)
    if (!element) return
    revealFoldedContent(element)
    if (!block?.shown || !block.cm) { scrollRangeIntoView(element, scroller); return }
    // CodeMirror estimates what it has not drawn: go there, look again.
    const { cm } = block
    const at = match.from - match.block - 1
    const middle = (box) => (box.top + box.bottom) / 2
    const settle = (left) => {
      if (mine !== turn || !cm.dom.isConnected) return
      const page = scroller.getBoundingClientRect()
      const folded = block.dom.classList.contains('hm-code-folded') ? block.dom.querySelector('.codemirror-host') : null
      const spot = cm.coordsAtPos(at)
      const where = () => cm.coordsAtPos(at) || { top: cm.documentTop + cm.lineBlockAt(at).top, bottom: cm.documentTop + cm.lineBlockAt(at).bottom }
      if (folded) {
        const window = folded.getBoundingClientRect()
        const now = where()
        if (now.top < window.top + 4 || now.bottom > window.bottom - 4) folded.scrollTop += middle(now) - middle(window)
      }
      const now = where()
      const away = now.top < page.top + 12 || now.bottom > page.bottom - 12
      if (away) scroller.scrollTop += middle(now) - middle(page)
      const side = cm.scrollDOM.getBoundingClientRect()
      if (spot && (spot.left < side.left || spot.left > side.right - 24)) cm.scrollDOM.scrollLeft += spot.left - (side.left + side.right) / 2
      if (left > 0 && (away || !spot)) {
        cm.requestMeasure()
        setTimeout(() => settle(left - 1), 30)
      }
    }
    // The user's own scrolling ends it.
    scroller.addEventListener('wheel', () => { if (mine === turn) turn += 1 }, { once: true, passive: true })
    settle(20)
  }

  const clear = () => {
    turn += 1
    clearTimeout(filling)
    clearFindHighlights()
    for (const { cm } of blocks.values()) {
      try { cm?.dispatch({ effects: setMarks.of(Decoration.none) }) } catch { /* gone */ }
    }
    tell(-1, [])
  }
  return { view, matches, doc, paint, reveal, clear }
}
