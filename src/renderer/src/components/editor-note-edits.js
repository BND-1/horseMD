// The new text of a note, from AI 对话, in the place of the passage it is
// about (lib/assistant/note-edits.js). Any number at once is one undo step.
// What was put in is remembered while the document is open, moved along with
// every edit, so that 撤销 in the conversation gives one passage back with its
// note, whatever was done elsewhere since. View-only: nothing of it reaches
// the Markdown.
import { Fragment } from '@milkdown/prose/model'
import { closeHistory } from '@milkdown/prose/history'
import { Plugin, PluginKey } from '@milkdown/prose/state'
import { Decoration, DecorationSet } from '@milkdown/prose/view'
import { reviewBlockText } from './editor-review-model.js'
import { revealBox } from './insert-spot.js'

const key = new PluginKey('hmNoteEdits')
const FRESH_MS = 4200

export const noteEditsPlugin = () => new Plugin({
  key,
  state: {
    init: () => ({ put: [], fresh: null }),
    apply(tr, value) {
      let { put, fresh } = value
      if (tr.docChanged && put.length) {
        put = put.flatMap((entry) => {
          const from = tr.mapping.mapResult(entry.from, 1)
          const to = tr.mapping.mapResult(entry.to, -1)
          const gone = entry.from === entry.to ? from.deleted || to.deleted : to.pos <= from.pos
          return gone ? [] : [{ ...entry, from: Math.min(from.pos, to.pos), to: to.pos }]
        })
      }
      const meta = tr.getMeta(key)
      if (meta?.put) {
        const keys = new Set(meta.put.map((entry) => entry.key))
        put = [...put.filter((entry) => !keys.has(entry.key)), ...meta.put]
        fresh = keys
      }
      if (meta?.drop) put = put.filter((entry) => !meta.drop.has(entry.key))
      if (meta?.calm) fresh = null
      return put === value.put && fresh === value.fresh ? value : { put, fresh }
    }
  },
  props: {
    decorations(state) {
      const { put, fresh } = key.getState(state)
      if (!fresh) return null
      return DecorationSet.create(state.doc, put.filter((entry) => fresh.has(entry.key) && entry.to > entry.from).map((entry) => Decoration.inline(entry.from, entry.to, { class: 'hm-note-fresh' })))
    }
  }
})

const isHighlight = (mark) => mark.type.name === 'highlight'

// Every note of the document in its order, as the list of notes read from the
// Markdown has them: { from, to, comment }. A note on a passage stands there as
// written (`{==text==}{>>note<<}`) or with the passage read as a highlight
// (`{` + highlighted text + `}{>>note<<}`).
export function noteRanges(doc) {
  const ranges = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    if (node.type.spec.code || !node.textContent.includes('{>>')) return false
    const text = reviewBlockText(node)
    const lit = [] // positions with highlighted text
    node.forEach((child, offset) => { if (child.marks.some(isHighlight)) lit.push([offset, offset + child.nodeSize]) })
    const isLit = (at) => lit.some(([from, to]) => at >= from && at < to)
    const pattern = /\{>>([^]*?)<<\}/g
    let last = 0
    let match
    while ((match = pattern.exec(text))) {
      const end = match.index + match[0].length
      let from = match.index
      if (text.slice(last, from).endsWith('==}')) {
        const open = text.slice(last, from - 3).lastIndexOf('{==')
        if (open >= 0) from = last + open
      } else if (text[from - 1] === '}' && from - 1 > last) {
        let at = from - 2
        while (at > last && /[ \t]/.test(text[at]) && !isLit(at)) at -= 1
        const lastLit = at
        while (at >= last && isLit(at)) at -= 1
        if (at >= last && at < lastLit && text[at] === '{') from = at
      }
      ranges.push({ from: pos + 1 + from, to: pos + 1 + end, comment: match[1] })
      last = end
    }
    return false
  })
  return ranges
}

const inlineNodes = (fragment) => { const nodes = []; fragment.forEach((node) => nodes.push(node)); return nodes }

// What takes the place of [from, to): { from, to, content }, or null.
function planReplace(doc, { from, to }, parsed, schema) {
  const $from = doc.resolve(from)
  const block = $from.parent
  // Bold text or a link around the whole note goes on over the new text.
  const [first, last] = [$from.nodeAfter, doc.resolve(to).nodeBefore]
  const around = first && last ? first.marks.filter((mark) => !isHighlight(mark) && mark.isInSet(last.marks)) : []
  const within = (fragment) => Fragment.from(inlineNodes(fragment).map((node) => node.mark(around.reduce((marks, mark) => mark.addToSet(marks), node.marks))))
  const blocks = inlineNodes(parsed.content)
  const lines = blocks.every((node) => node.isTextblock && !node.type.spec.code)
  if (blocks.length <= 1 && lines) return { from, to, content: blocks.length ? within(blocks[0].content) : Fragment.empty }
  // Several blocks for a whole paragraph take its place.
  const whole = block.type.name === 'paragraph' && $from.parentOffset === 0 && to === $from.end()
  if (whole && $from.node(-1).canReplace($from.index(-1), $from.index(-1) + 1, parsed.content)) return { from: $from.before(), to: $from.after(), content: parsed.content }
  if (!lines) return null
  // In the middle of a text (a cell, a heading): one line after the other.
  const nodes = blocks.flatMap((node, index) => [
    ...(index ? [block.type.name === 'heading' ? schema.text(' ') : schema.nodes.hardbreak.create()] : []),
    ...inlineNodes(within(node.content))
  ])
  return { from, to, content: Fragment.from(nodes) }
}

const tracked = (state) => (key.getState(state)?.put || []).filter((entry) => state.doc.slice(entry.from, entry.to).content.eq(entry.content))
// What 撤销 can still give back: put in and not touched since.
export const restorableNotes = (view) => tracked(view.state).map((entry) => entry.key)

function run(view, changes, meta) {
  const tr = view.state.tr
  // From the end: the places before stay what they are.
  for (const { from, to, content } of [...changes].sort((a, b) => b.from - a.from)) tr.replaceWith(from, to, content)
  view.dispatch(closeHistory(tr.setMeta(key, meta(tr))))
  // What is typed next is not part of this step.
  view.dispatch(closeHistory(view.state.tr))
  clearTimeout(view.__hmNoteCalm)
  view.__hmNoteCalm = setTimeout(() => { if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, { calm: true }).setMeta('addToHistory', false)) }, FRESH_MS)
}

// `edits`: [{ key, index, comment, markdown }]; `index`: which note of the
// document's `total` it is, null: replaced before, to be replaced again.
// → { done: [key], failed: [key] }.
export function applyNoteEdits(view, edits, total, parse) {
  const { state } = view
  const { doc, schema } = state
  const ranges = noteRanges(doc)
  const known = new Map(tracked(state).map((entry) => [entry.key, entry]))
  const flat = (text) => String(text).replace(/\\(?=[!-/:-@[-`{-~])/g, '').replace(/[ \t]*\n[ \t>]*/g, ' ').trim()
  const done = []
  const failed = []
  for (const edit of edits) {
    const before = edit.index === null ? known.get(edit.key) : null
    const range = before || (ranges.length === total ? ranges[edit.index] : ranges.filter((each) => flat(each.comment) === flat(edit.comment)).length === 1 && ranges.find((each) => flat(each.comment) === flat(edit.comment)))
    const parsed = range && (edit.markdown.trim() ? parse(edit.markdown.trim()) : schema.topNodeType.create())
    const plan = parsed && planReplace(doc, range, parsed, schema)
    if (!plan) { failed.push(edit.key); continue }
    done.push({ ...plan, key: edit.key, original: before && before.from === plan.from && before.to === plan.to ? before.original : doc.slice(plan.from, plan.to).content })
  }
  if (done.length) {
    run(view, done, (tr) => ({
      put: done.map(({ key: id, from, content, original }) => {
        // Its start, after what changed before it.
        const at = tr.mapping.map(from, -1)
        return { key: id, from: at, to: at + content.size, content: tr.doc.slice(at, at + content.size).content, original }
      })
    }))
  }
  return { done: done.map((entry) => entry.key), failed }
}

export function restoreNoteEdits(view, keys) {
  const entries = tracked(view.state).filter((entry) => keys.includes(entry.key))
  if (!entries.length) return []
  run(view, entries.map(({ from, to, original }) => ({ from, to, content: original })), () => ({ drop: new Set(entries.map((entry) => entry.key)), calm: true }))
  return entries.map((entry) => entry.key)
}

// The first of them in view.
export function revealNoteEdit(view, keys) {
  const scroller = view.dom.closest('.editor-scroll')
  if (!scroller) return
  revealBox(scroller, () => {
    const entry = view.isDestroyed ? null : key.getState(view.state).put.filter((each) => keys.includes(each.key)).sort((a, b) => a.from - b.from)[0]
    if (!entry) return null
    try { return { top: view.coordsAtPos(entry.from, 1).top, bottom: view.coordsAtPos(entry.to, -1).bottom } } catch { return null }
  }, { steady: !scroller.classList.contains('hm-cv') })
}
