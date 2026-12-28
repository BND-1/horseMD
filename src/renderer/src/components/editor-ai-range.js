// The part of the document an AI rewrite is about (docs/ai-and-agent-prd.md
// §5.1): taken from the selection, marked while the card is open, mapped
// through every edit, and replaced in ONE step — nothing changes before the
// user accepts. View-only state: the mark is a decoration.
import { Fragment } from '@milkdown/kit/prose/model'
import { Plugin, PluginKey, Selection, TextSelection } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'

const key = new PluginKey('hmAiRange')

// What a model can be handed as Markdown text and what comes back can take
// the place of. Pictures, formulas, tables, code, HTML and footnotes cannot
// be judged from a text comparison: the menu says so.
const TEXT_NODES = new Set(['paragraph', 'heading', 'bullet_list', 'ordered_list', 'list_item', 'blockquote', 'text', 'hardbreak'])
const LISTS = new Set(['bullet_list', 'ordered_list'])

export const aiRangePlugin = () => new Plugin({
  key,
  state: {
    init: () => null,
    apply(tr, value) {
      const meta = tr.getMeta(key)
      if (meta !== undefined) return meta
      if (!value || !tr.docChanged) return value
      return { ...value, from: tr.mapping.map(value.from, 1), to: tr.mapping.map(value.to, -1) }
    }
  },
  props: {
    decorations(state) {
      const range = key.getState(state)
      return range && range.to > range.from
        ? DecorationSet.create(state.doc, [Decoration.inline(range.from, range.to, { class: 'hm-ai-range' })])
        : null
    }
  }
})

// → { from, to, doc, wrap } or { error: 'empty' | 'unsupported' }. `doc` is
// what the model reads; `wrap` how its answer goes back: 'inline' (inside one
// text block), 'blocks', or the list whose items were selected.
function rangeOf(state) {
  let { $from, $to } = state.selection
  if (state.selection.empty) {
    // No selection: the paragraph the caret is in.
    if (!$from.parent.isTextblock || !$from.parent.content.size) return { error: 'empty' }
    $to = state.doc.resolve($from.end())
    $from = state.doc.resolve($from.start())
  } else if ($to.pos > $from.pos && $to.parentOffset === 0 && !$to.sameParent($from)) {
    // A triple click ends at the start of the next block.
    const before = Selection.findFrom(state.doc.resolve($to.before()), -1, true)
    if (before && before.to > $from.pos) $to = before.$to
  }
  let ok = $from.parent.isTextblock && $to.parent.isTextblock
  state.doc.nodesBetween($from.pos, $to.pos, (node) => { if (!TEXT_NODES.has(node.type.name)) ok = false })
  for (let depth = $from.sharedDepth($to.pos); depth > 0; depth -= 1) if (!TEXT_NODES.has($from.node(depth).type.name)) ok = false
  if (!ok) return { error: 'unsupported' }
  const { schema } = state
  if ($from.sameParent($to)) {
    const content = $from.parent.content.cut($from.parentOffset, $to.parentOffset)
    if (!content.textBetween(0, content.size).trim()) return { error: 'empty' }
    return { from: $from.pos, to: $to.pos, wrap: 'inline', doc: schema.topNodeType.create(null, schema.nodes.paragraph.create(null, content)) }
  }
  const range = $from.blockRange($to)
  if (!range) return { error: 'unsupported' }
  const nodes = []
  for (let index = range.startIndex; index < range.endIndex; index += 1) nodes.push(range.parent.child(index))
  const list = LISTS.has(range.parent.type.name) ? range.parent : null
  const content = Fragment.from(nodes)
  return {
    from: range.start,
    to: range.end,
    wrap: list ? list.type.name : 'blocks',
    doc: schema.topNodeType.create(null, list ? list.copy(content) : content)
  }
}

export function startAiRange(view, serialize) {
  const range = rangeOf(view.state)
  if (range.error) return range
  const markdown = serialize(range.doc).replace(/\n+$/, '')
  const slice = view.state.doc.slice(range.from, range.to)
  view.dispatch(view.state.tr.setMeta(key, { from: range.from, to: range.to, wrap: range.wrap, slice }).setMeta('addToHistory', false))
  return { markdown }
}

export function clearAiRange(view) {
  if (key.getState(view.state)) view.dispatch(view.state.tr.setMeta(key, null).setMeta('addToHistory', false))
}

// Where the card goes: under the end of the range, in the scroller's own
// coordinates, so it moves with the text.
export function aiRangeAnchor(view) {
  const range = key.getState(view.state)
  const scroller = view.dom.closest('.editor-scroll')
  if (!range || !scroller) return null
  const box = scroller.getBoundingClientRect()
  const text = view.dom.getBoundingClientRect()
  const style = getComputedStyle(view.dom)
  const $end = view.state.doc.resolve(range.to)
  const end = view.coordsAtPos($end.parent.isTextblock ? range.to : Selection.near($end, -1).to, -1)
  const left = text.left + (parseFloat(style.paddingLeft) || 0)
  return {
    scroller,
    top: end.bottom - box.top + scroller.scrollTop,
    left: left - box.left,
    width: text.right - (parseFloat(style.paddingRight) || 0) - left
  }
}

// → 'ok' | 'changed' (the text was edited meanwhile) | 'shape' (list items
// were asked for and something else came back) | 'empty'.
export function replaceAiRange(view, markdown, parse) {
  const { state } = view
  const range = key.getState(state)
  if (!range || !state.doc.slice(range.from, range.to).eq(range.slice)) return 'changed'
  const parsed = parse(markdown.trim())
  if (!parsed?.content.size || !parsed.textContent.trim()) return 'empty'
  let tr = state.tr.setMeta(key, null)
  if (range.wrap === 'inline') {
    const single = parsed.childCount === 1 && parsed.firstChild.isTextblock && parsed.firstChild.type.name !== 'code_block'
    if (single) tr = tr.replaceWith(range.from, range.to, parsed.firstChild.content)
    else tr = tr.setSelection(TextSelection.create(tr.doc, range.from, range.to)).replaceSelection(parsed.slice(0, parsed.content.size, true))
  } else if (range.wrap === 'blocks') {
    tr = tr.replaceWith(range.from, range.to, parsed.content)
  } else {
    if (parsed.childCount !== 1 || parsed.firstChild.type.name !== range.wrap) return 'shape'
    tr = tr.replaceWith(range.from, range.to, parsed.firstChild.content)
  }
  const end = Math.min(tr.doc.content.size, tr.mapping.map(range.to, -1))
  view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(end), -1)).scrollIntoView())
  return 'ok'
}
