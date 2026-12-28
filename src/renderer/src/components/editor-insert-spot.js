// 插入文档 of a chat answer in the rich editor: where it goes, the mark that
// says so beforehand, the insert itself (one undo step) and the tint on what
// was inserted (insert-spot.js). User 2026-12-26: an answer went to the
// document's first line because nobody had put the caret anywhere, off screen
// and without a word. View-only state: nothing of this reaches the Markdown.
import { closeHistory, undo, undoDepth } from '@milkdown/prose/history'
import { Plugin, PluginKey, Selection } from '@milkdown/prose/state'
import { parseBelowTop } from '../lib/frontmatter-place.js'
import { createSpotLayer, lineBoxes, revealBox } from './insert-spot.js'

const key = new PluginKey('hmInsertSpot')
const inserted = new WeakMap() // view → undo depth right after the insert

const isEmptyLine = (node) => (node?.type.name === 'paragraph' || node?.type.name === 'heading') && !node.content.size

// A caret with text on both sides, with what stands right around it (blanks,
// line breaks) taken along: a paragraph's halves neither end nor begin with it.
function splitRange($pos) {
  const text = $pos.parent
  const start = $pos.start()
  const blank = (at) => { const char = text.textBetween(at, at + 1, '', (leaf) => (leaf.type.name === 'hardbreak' ? '\n' : 'x')); return /\s/.test(char) }
  let from = $pos.parentOffset
  let to = from
  while (from > 0 && blank(from - 1)) from -= 1
  while (to < text.content.size && blank(to)) to += 1
  return { from: start + from, to: start + to, before: from > 0, after: to < text.content.size }
}

const BLOCK_NAMES = { heading: 'heading', table: 'table', code_block: 'code' }

// → { where, inline, split, from, to, block }: the range the answer takes (an
// empty line gives way; no text ever does). `where`:
//   caret — where the caret is: one paragraph goes into its text, several
//           blocks between two blocks (a caret at a paragraph's end / start);
//   split — there too, the paragraph around it comes apart (user 2026-12-27:
//           an answer of several paragraphs went below the paragraph, while
//           the words said "at the cursor");
//   after — a heading, a table, code cannot take it: right below `block`;
//   end   — `touched` is false (the user has not clicked or typed in this
//           document): a caret nobody placed is no place, the end is.
function planInsert(state, parsed, touched) {
  const { doc, selection } = state
  const size = doc.content.size
  if (!touched && selection.head <= Selection.atStart(doc).head) {
    let blank = true
    doc.forEach((node) => { if (!isEmptyLine(node)) blank = false })
    const from = blank ? 0 : isEmptyLine(doc.lastChild) ? size - doc.lastChild.nodeSize : size
    return { where: 'end', from, to: size }
  }
  let { $to } = selection
  if (!selection.empty && $to.parentOffset === 0 && $to.depth && !$to.sameParent(selection.$from)) {
    // A triple click ends at the start of the next block.
    const before = Selection.findFrom(doc.resolve($to.before()), -1, true)
    if (before && before.to > selection.from) $to = before.$to
  }
  const text = $to.parent
  const at = (pos, more) => ({ where: 'caret', from: pos, to: pos, ...more })
  const heading = text.type.name === 'heading'
  const sentence = parsed.childCount === 1 && parsed.firstChild.type.name === 'paragraph'
  // At the end of a heading it starts below: a title is not continued by an answer.
  if (sentence && text.isTextblock && !text.type.spec.code && text.content.size && !(heading && $to.parentOffset === text.content.size)) return at($to.pos, { inline: true })
  const takes = (depth, from, to = from) => $to.node(depth).canReplace(from, to, parsed.content)
  if (!text.isTextblock) { if (takes($to.depth, $to.index())) return at($to.pos) } else if (text.type.name === 'paragraph') {
    const depth = $to.depth - 1
    const index = $to.index(depth)
    if (!text.content.size) {
      if (takes(depth, index, index + 1)) return { where: 'caret', from: $to.before(), to: $to.after() }
    } else {
      const { from, to, before, after } = splitRange($to)
      if (before && after && takes(depth, index + 1)) return { where: 'split', split: true, from, to }
      if (!before && takes(depth, index)) return at($to.before())
      if (!after) {
        // The last words of a list or a quote: below the whole of it.
        let out = $to.depth
        while (out > 1 && $to.indexAfter(out - 1) === $to.node(out - 1).childCount) out -= 1
        if (out === 1) return at($to.after(1))
        if (takes(depth, index + 1)) return at($to.after())
      }
    }
  }
  for (let depth = $to.depth; depth >= 1; depth -= 1) {
    if (takes(depth - 1, $to.indexAfter(depth - 1))) return at($to.after(depth), { where: 'after', block: BLOCK_NAMES[$to.node(depth).type.name] || 'other' })
  }
  return at(size, { where: 'end' })
}

const read = (parse, markdown) => {
  const parsed = parseBelowTop(parse, markdown.trim())
  return parsed?.content.size ? parsed : null
}
const show = (view, spot) => view.dispatch(view.state.tr.setMeta(key, spot).setMeta('addToHistory', false))

export const insertSpotPlugin = () => new Plugin({
  key,
  state: {
    init: () => null,
    apply(tr, spot) {
      const meta = tr.getMeta(key)
      if (meta !== undefined) return meta
      if (!spot || !tr.docChanged) return spot
      const done = spot.mode === 'done'
      const from = tr.mapping.map(spot.from, done ? 1 : -1)
      const to = tr.mapping.map(spot.to, done ? -1 : 1)
      if (done && to <= from) return null
      // The same object otherwise: the layer knows it by that.
      return from === spot.from && to === spot.to ? spot : { ...spot, from, to }
    }
  },
  view(view) {
    const layer = createSpotLayer()
    view.dom.parentElement?.appendChild(layer.el)
    let frame = 0
    let look = null // what the layer shows, whatever its place in the text
    const resize = new ResizeObserver(() => later())
    const render = () => {
      frame = 0
      const spot = view.isDestroyed ? null : key.getState(view.state)
      const shape = spot && shapeOf(view, spot)
      if (!shape) { layer.hide(); return }
      if (look?.id !== spot.id) look = { id: spot.id, mode: spot.mode, ...spot.look, onEnd: () => clearInsertSpot(view) }
      layer.el.hidden = false
      const origin = layer.el.getBoundingClientRect()
      const move = ({ top, left, right = left, bottom = top }) => ({ top: top - origin.top, left: left - origin.left, width: right - left, height: bottom - top })
      layer.draw(look, shape.rects
        ? { kind: 'text', rects: shape.rects.map(move), right: shape.edge - origin.left }
        : { kind: shape.kind, ...move(shape), right: shape.edge - origin.left })
    }
    const later = () => { frame ||= requestAnimationFrame(render) }
    return {
      update(_view, before) {
        const spot = key.getState(view.state)
        const was = key.getState(before)
        if (spot === was) return
        if (spot && !was) resize.observe(view.dom)
        if (!spot) { resize.disconnect(); cancelAnimationFrame(frame); frame = 0; layer.hide(); return }
        render()
      },
      destroy() { cancelAnimationFrame(frame); resize.disconnect(); layer.remove() }
    }
  }
})

const boxAt = (view, pos) => {
  const node = view.nodeDOM(pos)
  const box = node instanceof HTMLElement ? node.getBoundingClientRect() : null
  return box?.height ? box : null
}

// On screen. null: nothing there to draw at (a folded section).
function shapeOf(view, spot) {
  try {
    const { doc } = view.state
    const page = view.dom.getBoundingClientRect()
    const style = getComputedStyle(view.dom)
    const left = page.left + (parseFloat(style.paddingLeft) || 0)
    const edge = page.right - (parseFloat(style.paddingRight) || 0)
    if (spot.mode !== 'done' && (spot.inline || spot.split)) {
      const at = view.coordsAtPos(spot.from, -1)
      return { kind: 'caret', top: at.top, bottom: at.bottom, left: at.left, edge }
    }
    if (spot.inline) {
      const range = document.createRange()
      const start = view.domAtPos(spot.from, 1)
      const end = view.domAtPos(spot.to, -1)
      range.setStart(start.node, start.offset)
      range.setEnd(end.node, end.offset)
      const rects = lineBoxes(range.getClientRects())
      return rects.length ? { rects, edge } : null
    }
    if (spot.mode === 'done') {
      const last = doc.resolve(spot.to).nodeBefore
      const top = (boxAt(view, spot.from) || view.coordsAtPos(spot.from, 1)).top
      const bottom = ((last && boxAt(view, spot.to - last.nodeSize)) || view.coordsAtPos(spot.to, -1)).bottom
      return { kind: 'block', top: top - 4, bottom: Math.max(bottom, top) + 4, left: left - 12, right: edge + 12, edge }
    }
    // Between two blocks, or on the empty line that gives way.
    const line = (y) => ({ kind: 'line', top: y, left, right: edge, edge })
    if (spot.to > spot.from) { const box = boxAt(view, spot.from); if (box) return line((box.top + box.bottom) / 2) }
    let above = null
    for (let at = spot.from; at > 0 && !above;) { const node = doc.resolve(at).nodeBefore; if (!node) break; at -= node.nodeSize; above = boxAt(view, at) }
    const below = spot.to < doc.content.size ? boxAt(view, spot.to) : null
    if (!above) return line((below?.top ?? page.top) - 6)
    return line(below ? (above.bottom + below.top) / 2 : above.bottom + 8)
  } catch {
    return null
  }
}

const onScreen = (shape) => (shape.rects ? { top: shape.rects[0].top, bottom: shape.rects.at(-1).bottom } : { top: shape.top, bottom: shape.bottom ?? shape.top })

let ids = 0

// Shows where `markdown` would go. → { where, block, side: '' | 'above' | 'below' }.
export function previewInsert(view, markdown, parse, { touched, label }) {
  const parsed = read(parse, markdown)
  if (!parsed) return null
  const { where, block, inline, split, from, to } = planInsert(view.state, parsed, touched)
  const spot = { id: ids += 1, mode: 'preview', inline, split, from, to, look: { label } }
  show(view, spot)
  const shape = shapeOf(view, spot)
  const box = view.dom.closest('.editor-scroll')?.getBoundingClientRect()
  if (!shape || !box) return { where, block, side: '' }
  const { top, bottom } = onScreen(shape)
  return { where, block, side: bottom < box.top ? 'above' : top > box.bottom ? 'below' : '' }
}

export function clearInsertSpot(view, mode = null) {
  const spot = view.isDestroyed ? null : key.getState(view.state)
  if (spot && (!mode || spot.mode === mode)) show(view, null)
}

export function insertAnswer(view, markdown, parse, { touched, label, undoLabel, onUndo }) {
  const parsed = read(parse, markdown)
  if (!parsed) return false
  const { inline, split, ...place } = planInsert(view.state, parsed, touched)
  let { from, to } = place
  const tr = view.state.tr
  if (split) { tr.delete(from, to).split(from); from += 1; to = from }
  tr.replaceWith(from, to, inline ? parsed.firstChild.content : parsed.content)
  const end = from + (inline ? parsed.firstChild.content : parsed.content).size
  tr.setSelection(Selection.near(tr.doc.resolve(end), -1))
  tr.setMeta(key, { id: ids += 1, mode: 'done', inline, from, to: end, look: { label, undoLabel, onUndo } })
  view.dispatch(closeHistory(tr))
  // What is typed next is not part of this step.
  view.dispatch(closeHistory(view.state.tr))
  inserted.set(view, undoDepth(view.state))
  return true
}

export function revealInserted(view) {
  const scroller = view.dom.closest('.editor-scroll')
  if (!scroller) return
  revealBox(scroller, () => {
    const spot = view.isDestroyed ? null : key.getState(view.state)
    const shape = spot && shapeOf(view, spot)
    return shape && onScreen(shape)
  }, { steady: !scroller.classList.contains('hm-cv') })
}

// 撤销 beside the inserted text. False: something was edited since, and undo
// would take that back instead.
export function undoInserted(view) {
  if (inserted.get(view) !== undoDepth(view.state)) return false
  inserted.delete(view)
  return undo(view.state, (tr) => view.dispatch(tr.setMeta(key, null)))
}
