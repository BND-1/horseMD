// A raw HTML block (`<div>…</div>`, `<table>`, `<!-- … -->`) is alone in its
// paragraph. Markdown has no other spelling: a line that starts with such a
// tag is HTML to the next blank line, text typed on it included, and a block
// of several lines cannot stand inside a line of text, a heading or bold.
// Milkdown holds the block as an inline `html` atom in a paragraph, so an
// edit could put text beside it: typing (or an input method) after it,
// Shift+Enter, Backspace below, Delete above, a deleted selection. The
// document then had no Markdown and the source sync stopped with
// 「检测到富文本与源码不一致」 every time (0.14.8 and before).
//
//   - After every transaction, such a block gets its paragraph back: the text
//     around it becomes paragraphs of its own (it already showed on its own
//     line). The caret goes with the text; undo takes both back. While an
//     input method composes nothing is touched — the split follows its end.
//   - Backspace at the start of the paragraph below, Delete at the end of the
//     one above: the block is selected, as an image or a table is; a second
//     press deletes it. They used to pull the text into the block's line.
//     Delete right after the block, Backspace right before it: the caret goes
//     on to the neighbour.
//
// HTML that can sit in a line (`<img>`, `<span>`, `<ruby>`) is left alone.
// Whether it can is what the parser says, not a list of tags. A table cell is
// one line of Markdown: a block pasted into one is written on one line.
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from '@milkdown/prose/state'
import { parseInline } from './editor-html-input.js'
import { hasMarkdownForm } from '../lib/source-sync/projection.js'

const key = new PluginKey('hm-html-block')
const BLANK = /^[\s\u200B]*$/
const EDGE_BLANK = /[ \t\n\u200B]/
const isBreak = (node) => /^hard_?break$/.test(node.type.name)
const isVisible = (node) => (node.isText ? !BLANK.test(node.text) : !isBreak(node))
const isHtml = (node) => node.type.name === 'html'

// Where this HTML can stand, asked of the parser (remark, with the editor's
// extensions): text on its last line / on the next line after it when it
// starts a paragraph, and a place inside a line.
const PLACES_MAX = 500
export function createHtmlPlaces(getRemark) {
  const cache = new Map()
  const isParagraph = (markdown) => {
    const { children } = getRemark().parse(markdown)
    return children.length === 1 && children[0].type === 'paragraph'
  }
  return (value) => {
    let places = cache.get(value)
    if (places) return places
    places = {
      textAfter: isParagraph(`${value}a`),
      breakAfter: isParagraph(`${value}\na`),
      inLine: isParagraph(`a${value}a`)
    }
    if (cache.size >= PLACES_MAX) cache.delete(cache.keys().next().value)
    cache.set(value, places)
    return places
  }
}

// Indexes of the children of a paragraph / heading that must be alone.
export function htmlToIsolate(block, placesOf) {
  const heading = block.type.name === 'heading'
  const kids = block.content.content
  const found = []
  let before = false // visible content before, on this paragraph
  kids.forEach((child, index) => {
    if (!isHtml(child)) {
      if (isVisible(child)) before = true
      return
    }
    const value = child.attrs.value || ''
    const places = placesOf(value)
    const rest = kids.slice(index + 1)
    const after = rest.some(isVisible)
    let alone = false
    if (heading ? /[\r\n]/.test(value) : !places.inLine) {
      alone = heading || before || after || child.marks.length > 0
    } else if (!heading && !before && after && !child.marks.length) {
      const next = rest.find((node) => isVisible(node) || isBreak(node))
      alone = isBreak(next) ? !places.breakAfter : !places.textAfter
    }
    if (alone) found.push(index)
    before = !alone
  })
  return found
}

// Blanks and line breaks next to `at`, inside its text block: they have no
// Markdown at a paragraph's edge.
const blankRun = (doc, at, dir) => {
  const $at = doc.resolve(at)
  const { parent } = $at
  let offset = $at.parentOffset
  for (;;) {
    const node = dir > 0 ? parent.childAfter(offset).node : parent.childBefore(offset).node
    if (!node) break
    if (isBreak(node)) { offset += dir * node.nodeSize; continue }
    if (!node.isText) break
    const start = dir > 0 ? parent.childAfter(offset).offset : parent.childBefore(offset).offset
    const char = node.text[offset - start - (dir > 0 ? 0 : 1)]
    if (!char || !EDGE_BLANK.test(char)) break
    offset += dir
  }
  return $at.start() + offset
}

// Give the html atoms `indexes` of the text block at `pos` their paragraphs.
function isolate(tr, pos, indexes) {
  const { paragraph } = tr.doc.type.schema.nodes
  for (const index of [...indexes].sort((a, b) => b - a)) {
    const block = tr.doc.nodeAt(pos)
    let at = pos + 1
    for (let i = 0; i < index; i += 1) at += block.child(i).nodeSize
    const end = at + block.child(index).nodeSize
    const kids = block.content.content
    if (block.child(index).marks.length) tr.removeMark(at, end)
    if (kids.slice(index + 1).some(isVisible)) {
      const to = blankRun(tr.doc, end, 1)
      if (to > end) tr.delete(end, to)
      tr.split(end, 1, [{ type: paragraph }])
    }
    if (kids.slice(0, index).some(isVisible)) {
      const from = blankRun(tr.doc, at, -1)
      if (from < at) tr.delete(from, at)
      tr.split(from, 1, [{ type: paragraph }])
    } else if (block.type !== paragraph) {
      tr.setNodeMarkup(pos, paragraph, null)
    }
  }
}

// The part of `state.doc` the transactions changed (marks included).
const changedRange = (transactions) => {
  let from = Infinity
  let to = -Infinity
  transactions.forEach((tr, index) => {
    const onward = (pos, assoc) => transactions.slice(index + 1).reduce((at, later) => later.mapping.map(at, assoc), pos)
    const add = (start, end) => {
      from = Math.min(from, onward(start, -1))
      to = Math.max(to, onward(end, 1))
    }
    tr.mapping.maps.forEach((map, at) => {
      const rest = tr.mapping.slice(at + 1)
      map.forEach((_a, _b, start, end) => add(rest.map(start, -1), rest.map(end, 1)))
    })
    tr.steps.forEach((step, at) => {
      if (!step.mark || step.from == null) return
      const rest = tr.mapping.slice(at + 1)
      add(rest.map(step.from, -1), rest.map(step.to, 1))
    })
  })
  return to >= from ? { from, to } : null
}
const joinRanges = (a, b) => (a && b ? { from: Math.min(a.from, b.from), to: Math.max(a.to, b.to) } : a || b || null)

const isCell = (node) => /^table_(cell|header)$/.test(node.type.name)
const inCell = ($pos) => {
  for (let depth = $pos.depth; depth > 0; depth -= 1) if (isCell($pos.node(depth))) return true
  return false
}

// The HTML block a paragraph is: its only visible content is one html atom
// that text cannot follow on the same line. → its position, or null.
const htmlBlockAt = (paragraph, pos, placesOf) => {
  if (paragraph?.type.name !== 'paragraph') return null
  let found = null
  let count = 0
  paragraph.forEach((child, offset) => {
    if (!isVisible(child)) return
    count += 1
    if (isHtml(child)) found = pos + 1 + offset
  })
  if (count !== 1 || found == null) return null
  const value = paragraph.nodeAt(found - pos - 1).attrs.value || ''
  return placesOf(value).textAfter ? null : found
}

const plainKey = (event, name) => event.key === name && !event.shiftKey && !event.altKey &&
  !event.ctrlKey && !event.metaKey && !event.isComposing && event.keyCode !== 229

// Backspace (dir -1) / Delete (dir 1) at the edge of a text block.
function deleteTowardsHtmlBlock(view, dir, placesOf) {
  const { state } = view
  const { selection } = state
  if (!(selection instanceof TextSelection) || !selection.empty) return false
  const { $from } = selection
  if (!$from.parent.isTextblock || $from.parent.type.spec.code || $from.depth < 1 || inCell($from)) return false
  const own = htmlBlockAt($from.parent, $from.before(), placesOf)
  const edge = dir < 0 ? $from.parentOffset === 0 : $from.parentOffset === $from.parent.content.size
  if (!edge) return false
  const index = $from.index(-1)
  const container = $from.node(-1)
  const neighbour = index + dir >= 0 && index + dir < container.childCount ? container.child(index + dir) : null
  if (!neighbour) return false
  const at = dir < 0 ? $from.before() - neighbour.nodeSize : $from.after()
  // Out of an HTML block's own paragraph: an empty neighbour goes (the
  // default), else there is nothing to delete — the caret moves on.
  if (own != null) {
    if (neighbour.isTextblock && !neighbour.content.size) return false
    const next = Selection.findFrom(state.doc.resolve(dir < 0 ? $from.before() : $from.after()), dir)
    if (!next) return false
    view.dispatch(state.tr.setSelection(next).scrollIntoView())
    return true
  }
  const block = htmlBlockAt(neighbour, at, placesOf)
  if (block == null) return false
  // An empty line below / above the block is just removed.
  const tr = state.tr
  if (!$from.parent.content.size) {
    tr.delete($from.before(), $from.after())
    const html = tr.mapping.map(block, dir > 0 ? -1 : 1)
    tr.setSelection(dir < 0 ? TextSelection.create(tr.doc, html + 1) : NodeSelection.create(tr.doc, html))
  } else {
    tr.setSelection(NodeSelection.create(tr.doc, block))
  }
  view.dispatch(tr.scrollIntoView())
  return true
}

// ← from a selected HTML block goes to the line above. The place between (in
// the block's paragraph, before it) has no caret of its own: the browser puts
// what is typed there at the end of the paragraph above, an input method's
// letters included. The first block of a document keeps it (Enter there makes
// a line above).
function leaveHtmlBlockLeft(view, placesOf) {
  const { state } = view
  const { selection } = state
  if (!(selection instanceof NodeSelection) || !isHtml(selection.node) || !selection.$from.depth) return false
  const { $from } = selection
  if (htmlBlockAt($from.parent, $from.before(), placesOf) !== selection.from) return false
  const previous = Selection.findFrom(state.doc.resolve($from.before()), -1)
  if (!previous) return false
  view.dispatch(state.tr.setSelection(previous).scrollIntoView())
  return true
}

/**
 * Look now at what was edited while an input method composed: the source
 * sync asks before it reads the document. `force` (a save): composing or not.
 * Returns whether the document changed.
 */
export function settleHtmlBlocks(view, { force = false } = {}) {
  if (!view || view.isDestroyed || !key.getState(view.state) || (view.composing && !force)) return false
  const { doc } = view.state
  view.dispatch(view.state.tr.setMeta(key, 'now'))
  return view.state.doc !== doc
}

/**
 * Raw ProseMirror plugin (prosePluginsCtx). `getRemark` reads the editor's
 * ctx; `isProgrammaticChange`: source mode, a reload, chunked loading — their
 * documents come from the parser as they are.
 */
export function htmlBlockPlugin({ getRemark, isProgrammaticChange = () => false }) {
  const placesOf = createHtmlPlaces(getRemark)
  let view = null

  const onKey = (event, target) => {
    if (!target.editable || target.composing) return false
    let handled = false
    try {
      if (plainKey(event, 'Backspace')) handled = deleteTowardsHtmlBlock(target, -1, placesOf)
      else if (plainKey(event, 'Delete')) handled = deleteTowardsHtmlBlock(target, 1, placesOf)
      else if (plainKey(event, 'ArrowLeft')) handled = leaveHtmlBlockLeft(target, placesOf)
    } catch { handled = false }
    if (handled) event.preventDefault?.()
    return handled
  }

  return new Plugin({
    key,
    state: {
      init: () => null,
      // What was edited while an input method composed, until it is looked at.
      apply(tr, pending) {
        if (tr.getMeta(key) === 'done') return null
        const kept = pending && tr.docChanged ? { from: tr.mapping.map(pending.from, -1), to: tr.mapping.map(pending.to, 1) } : pending
        return view?.composing && tr.docChanged ? joinRanges(kept, changedRange([tr])) : kept
      }
    },
    appendTransaction(transactions, _oldState, state) {
      if (view?.composing && !transactions.some((tr) => tr.getMeta(key) === 'now')) return null
      const pending = key.getState(state)
      const changed = transactions.some((tr) => tr.docChanged)
      if (!changed && !pending) return null
      if (isProgrammaticChange() || transactions.some((tr) => tr.getMeta('addToHistory') === false || tr.getMeta('hm-programmatic'))) return null
      const range = joinRanges(pending, changed ? changedRange(transactions) : null)
      if (!range) return null
      const size = state.doc.content.size
      const blocks = []
      state.doc.nodesBetween(Math.max(0, Math.min(size, range.from)), Math.max(0, Math.min(size, range.to)), (node, pos, parent) => {
        if (!node.isTextblock) return true
        if (node.type.name !== 'paragraph' && node.type.name !== 'heading') return false
        const html = []
        node.forEach((child, offset) => { if (isHtml(child)) html.push(pos + 1 + offset) })
        if (!html.length) return false
        if (isCell(parent)) {
          const lines = html.filter((at) => /[\r\n]/.test(state.doc.nodeAt(at).attrs.value))
          if (lines.length) blocks.push({ lines })
          return false
        }
        const indexes = htmlToIsolate(node, placesOf)
        // The parser's word on the paragraph as a whole: authored lines that
        // do read back (`<img>\` + a next line) stay as they are.
        if (indexes.length && !hasMarkdownForm(node)) blocks.push({ pos, indexes })
        return false
      })
      const tr = state.tr
      for (const { pos, indexes, lines } of blocks.reverse()) {
        if (!lines) { isolate(tr, pos, indexes); continue }
        for (const at of lines.reverse()) {
          const html = tr.doc.nodeAt(at)
          const value = html.attrs.value.replace(/\s*[\r\n]\s*/g, ' ')
          // As that line reads back: `<details> <summary>s</summary>` is two.
          const content = parseInline(value, getRemark(), state.schema) || html.type.create({ ...html.attrs, value })
          tr.replaceWith(at, at + 1, content)
        }
      }
      if (!tr.docChanged) return pending ? tr.setMeta(key, 'done') : null
      const { selection } = state
      if (selection instanceof TextSelection && selection.empty) {
        // In the text before an HTML block: stay there (the default is to go
        // on into the block's paragraph).
        const $caret = state.doc.resolve(selection.from)
        const next = $caret.nodeAfter
        const stays = next && (isHtml(next) || !isVisible(next)) && $caret.nodeBefore && isVisible($caret.nodeBefore) && !isHtml($caret.nodeBefore)
        tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map(selection.from, stays ? -1 : 1)), stays ? -1 : 1))
      }
      return tr.setMeta(key, 'done')
    },
    view(editorView) {
      view = editorView
      // ProseMirror closes a composition 20 ms after its end; the next word
      // may already be composing then, and on Android it also gives one up
      // without an event — so while something waits, look again.
      let timer = 0
      const settle = (delay) => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          timer = 0
          if (editorView.isDestroyed || !key.getState(editorView.state)) return
          if (editorView.composing) settle(100)
          else settleHtmlBlocks(editorView)
        }, delay)
      }
      const onCompositionEnd = () => settle(30)
      editorView.dom.addEventListener('compositionend', onCompositionEnd, true)
      return {
        update() {
          if (!timer && key.getState(editorView.state)) settle(100)
        },
        destroy() {
          clearTimeout(timer)
          editorView.dom.removeEventListener('compositionend', onCompositionEnd, true)
          view = null
        }
      }
    },
    props: {
      // Before Milkdown's keymaps; handleKeyDown for Android's synthetic keys.
      handleDOMEvents: { keydown: (target, event) => onKey(event, target) },
      handleKeyDown: (target, event) => onKey(event, target)
    }
  })
}
