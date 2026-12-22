// Inline Markdown looks the same however it was typed (user report
// 2026-12-12: both backticks first, then `perf` between them, stayed text,
// while the same characters typed in order became inline code).
//
// ProseMirror's input rules look at the text before the caret when the
// CLOSING delimiter is typed. A pair completed any other way — filled in
// between, the opening delimiter typed last, a blank deleted next to one —
// was never looked at; nor were things no rule covers (bold around inline
// code, `**a_b**`, links, images). The save then escaped the characters.
//
// Here every edit in a text block is checked for a pair it completed
// (lib/inline-pairs.js):
//   - the caret is past it: it is converted at once, as an input rule does;
//   - the caret is in it: the delimiters stay while the user works there,
//     with the text already styled (Typora, Obsidian), and it is converted
//     when the caret leaves, or when the document is saved;
//   - inline code is converted at once either way: its backticks show while
//     the caret is inside (editor-html-token-editing.js).
// Nothing is touched while an input method composes. Literal text — escaped
// in the file, or put back by undo — is left alone.
import { closeHistory } from '@milkdown/prose/history'
import { NodeSelection, Plugin, PluginKey } from '@milkdown/prose/state'
import { Decoration, DecorationSet } from '@milkdown/prose/view'
import { HTML_SPAN_TAGS } from '../lib/html-span-tags.js'
import { ATOM, CODE, completedPair, pairEndingAt } from '../lib/inline-pairs.js'
import { parseInline } from './editor-html-input.js'
import { enterToken, leaveToken } from './editor-html-token-editing.js'

const key = new PluginKey('hm-inline-pairs')
const SPAN_TAGS = new Set(HTML_SPAN_TAGS)

// One character per position of the block's content.
const textOf = (block) => {
  let text = ''
  block.forEach((node) => {
    if (!node.isText) text += ATOM.repeat(node.nodeSize)
    else text += node.marks.some((mark) => mark.type.spec.code) ? CODE.repeat(node.nodeSize) : node.text
  })
  return text
}

// What `tr` changed, when it is inside one text block: the block's text
// before and after, and the changed range in it.
function changeOf(tr) {
  let from = Infinity
  let oldTo = -1
  let to = -1
  tr.mapping.maps.forEach((map, index) => {
    const back = tr.mapping.slice(0, index).invert()
    const on = tr.mapping.slice(index + 1)
    map.forEach((oldStart, oldEnd, newStart, newEnd) => {
      from = Math.min(from, back.map(oldStart, -1))
      oldTo = Math.max(oldTo, back.map(oldEnd, 1))
      to = Math.max(to, on.map(newEnd, 1))
      from = Math.min(from, on.map(newStart, -1))
    })
  })
  if (oldTo < 0) return null
  const $from = tr.before.resolve(from)
  const $to = tr.doc.resolve(Math.min(to, tr.doc.content.size))
  const block = $from.parent
  if (!block.isTextblock || block.type.spec.code || oldTo > $from.end()) return null
  const start = $from.start()
  if ($to.start() !== start || $to.parent.type.spec.code || !$to.parent.isTextblock || from > $to.end()) return null
  const after = textOf($to.parent)
  if (!/[`)>*_~=^$]/.test(after)) return null
  return { start, before: textOf(block), after, from: from - start, oldTo: oldTo - start, to: to - start }
}

const at = (pair, start) => ({ ...pair, from: pair.from + start, contentFrom: pair.contentFrom + start, contentTo: pair.contentTo + start, to: pair.to + start })

// The pair at [from, to) of the document, if it still is one.
function pairAt(doc, { from, to }, options) {
  if (from < 0 || to > doc.content.size || from >= to) return null
  const $to = doc.resolve(to)
  if (!$to.parent.isTextblock || $to.parent.type.spec.code || from < $to.start()) return null
  const pair = pairEndingAt(textOf($to.parent), $to.parentOffset, options)
  return pair && pair.from + $to.start() === from ? at(pair, $to.start()) : null
}

// A completed pair the caret is still in.
const waiting = (state) => Boolean(key.getState(state)?.to)

const STYLED = new Set(['strong', 'emphasis', 'strong-emphasis', 'strike_through', 'highlight', 'link', 'subscript', 'superscript'])
const decorate = (doc, pair) => {
  if (!STYLED.has(pair.kind)) return DecorationSet.empty
  return DecorationSet.create(doc, [
    Decoration.inline(pair.from, pair.contentFrom, { class: 'hm-pair-delimiter' }),
    Decoration.inline(pair.contentFrom, pair.contentTo, { class: `hm-pair-${pair.kind}` }),
    Decoration.inline(pair.contentTo, pair.to, { class: 'hm-pair-delimiter' })
  ])
}

export function inlinePairsPlugin({ getRemark, parse, getSyntax = () => ({}), isProgrammaticChange = () => false, onConverted } = {}) {
  let view = null

  const marksFor = (schema, pair, doc) => {
    const marker = pair.delimiter === '_' ? '_' : '*'
    const create = (name, attrs) => schema.marks[name]?.create(attrs)
    if (pair.kind === 'code') return [create('inlineCode')]
    if (pair.kind === 'strong') return [create('strong', { marker })]
    if (pair.kind === 'emphasis') return [create('emphasis', { marker })]
    if (pair.kind === 'strong-emphasis') return [create('strong', { marker }), create('emphasis', { marker })]
    if (pair.kind === 'link') {
      // `](a.md "title")` as the parser reads it.
      const text = parse(`[x${doc.textBetween(pair.contentTo, pair.to)}`).firstChild
      const node = text?.childCount === 1 ? text.firstChild : null
      return node?.text === 'x' && node.marks.length === 1 && node.marks[0].type.name === 'link' ? [node.marks[0]] : [null]
    }
    if (pair.kind === 'autolink') {
      // `<https://…>` as the parser reads it: the URL as text, linked.
      const line = parse(doc.textBetween(pair.from, pair.to)).firstChild
      const node = line?.childCount === 1 ? line.firstChild : null
      const url = doc.textBetween(pair.contentFrom, pair.contentTo)
      return node?.text === url && node.marks.length === 1 && node.marks[0].type.name === 'link' ? [node.marks[0]] : [null]
    }
    return [create(pair.kind)]
  }

  // The pair's nodes instead of its Markdown (math, images, HTML), or null.
  const nodesFor = (state, pair) => {
    const raw = state.doc.textBetween(pair.from, pair.to)
    if (pair.kind === 'math') return state.schema.nodes.math_inline?.create({ value: state.doc.textBetween(pair.contentFrom, pair.contentTo) }) || null
    if (pair.kind === 'html') return SPAN_TAGS.has(pair.tag) ? parseInline(raw, getRemark(), state.schema) : null
    const line = parse(`a${raw}a`).firstChild
    return line?.childCount === 3 && line.child(1).type.name === 'image' ? line.child(1) : null
  }

  // An image alone in its paragraph is an image block, as the file reads.
  const imageBlock = (state, pair) => {
    if (pair.kind !== 'image') return null
    const $from = state.doc.resolve(pair.from)
    if ($from.parent.type.name !== 'paragraph' || $from.start() !== pair.from || $from.end() !== pair.to || !$from.depth) return null
    const block = parse(state.doc.textBetween(pair.from, pair.to)).firstChild
    const container = $from.node($from.depth - 1)
    const index = $from.index($from.depth - 1)
    if (block?.type.name !== 'image-block' || !container.canReplaceWith(index, index + 1, block.type)) return null
    const start = $from.before()
    const tr = state.tr.replaceWith(start, $from.after(), block)
    if (state.selection.from >= pair.from && state.selection.to <= pair.to) tr.setSelection(NodeSelection.create(tr.doc, start))
    return tr.setMeta(key, { converted: true, block: start })
  }

  const convert = (state, pair) => {
    const { selection } = state
    const tr = state.tr
    const caret = selection.empty ? selection.from : -1
    const inside = caret > pair.from && caret < pair.to
    const context = state.doc.nodeAt(pair.from)?.marks || []
    const alone = imageBlock(state, pair)
    if (alone) return alone
    if (['math', 'image', 'html'].includes(pair.kind)) {
      const nodes = nodesFor(state, pair)
      if (!nodes) return null
      const content = []
      const add = (node) => content.push(node.mark(context.reduce((marks, mark) => mark.addToSet(marks), node.marks)))
      if (nodes.type) add(nodes)
      else nodes.forEach(add)
      tr.replaceWith(pair.from, pair.to, content)
      if (caret >= pair.from && caret <= pair.to) tr.setStoredMarks(context)
      return tr
    }
    const marks = marksFor(state.schema, pair, state.doc)
    if (marks.some((mark) => !mark)) return null
    tr.delete(pair.contentTo, pair.to).delete(pair.from, pair.contentFrom)
    const end = pair.from + pair.contentTo - pair.contentFrom
    for (const mark of marks) tr.addMark(pair.from, end, mark)
    // At an edge the text typed next is outside, as after an input rule;
    // in the pair (inline code, or a save) it goes on inside.
    if (inside && pair.kind === 'code') enterToken(tr, marks[0], context)
    else if (inside) tr.setStoredMarks(marks.reduce((all, mark) => mark.addToSet(all), context))
    else if ((caret === pair.from || caret === pair.to) && pair.kind === 'code') leaveToken(tr, context)
    else if (caret === pair.from || caret === pair.to) tr.setStoredMarks(context)
    return tr
  }

  return new Plugin({
    key,
    state: {
      init: () => null,
      // { from, to, decorations }: a pair the user completed and is still in;
      // { converted, block }: right after a conversion.
      apply(tr, value) {
        const meta = tr.getMeta(key)
        if (meta === 'done') return null
        if (meta?.converted) return meta
        const pending = value?.converted ? null : value
        if (!tr.docChanged) {
          if (meta !== 'look' || !pending) return pending
          const pair = pairAt(tr.doc, pending, getSyntax())
          return pair && { from: pair.from, to: pair.to, decorations: decorate(tr.doc, pair) }
        }
        if (tr.getMeta('history$') || tr.getMeta('hm-programmatic') || isProgrammaticChange()) return null
        let found = null
        try {
          // Not the editor's own bookkeeping (heading ids).
          const change = tr.getMeta('addToHistory') === false ? null : changeOf(tr)
          const pair = change && completedPair(change, getSyntax())
          if (pair && (pair.kind !== 'html' || SPAN_TAGS.has(pair.tag))) found = at(pair, change.start)
        } catch { found = null }
        if (found) {
          return { from: found.from, to: found.to, decorations: view?.composing ? DecorationSet.empty : decorate(tr.doc, found) }
        }
        if (!pending) return null
        const range = { from: tr.mapping.map(pending.from, 1), to: tr.mapping.map(pending.to, -1) }
        if (view?.composing) return { ...range, decorations: pending.decorations.map(tr.mapping, tr.doc) }
        const pair = pairAt(tr.doc, range, getSyntax())
        return pair && { ...range, decorations: decorate(tr.doc, pair) }
      }
    },
    appendTransaction(transactions, _oldState, state) {
      const pending = key.getState(state)
      const now = transactions.some((tr) => tr.getMeta(key) === 'now')
      if (!pending || pending.converted || (view?.composing && !now)) return null
      const pair = pairAt(state.doc, pending, getSyntax())
      if (!pair) return state.tr.setMeta(key, 'done')
      const { from, to } = state.selection
      const left = to <= pair.from || from >= pair.to
      // Inline code and `<https://…>` convert at once, as when typed in order.
      if (!left && !now && pair.kind !== 'code' && pair.kind !== 'autolink') return null
      let tr = null
      try { tr = convert(state, pair) } catch { tr = null }
      if (!tr) return state.tr.setMeta(key, 'done')
      // Leaving is a step of its own: undo gives the characters back first.
      if (!transactions.some((one) => one.docChanged)) closeHistory(tr)
      return tr.getMeta(key) ? tr : tr.setMeta(key, { converted: true })
    },
    props: {
      decorations: (state) => key.getState(state)?.decorations || null
    },
    view(editorView) {
      view = editorView
      // The last word composed into a pair: look again once it is in.
      let timer = 0
      const look = (delay) => {
        clearTimeout(timer)
        timer = setTimeout(() => {
          timer = 0
          if (editorView.isDestroyed || !waiting(editorView.state)) return
          if (editorView.composing) look(100)
          else editorView.dispatch(editorView.state.tr.setMeta(key, 'look'))
        }, delay)
      }
      const onCompositionEnd = () => look(30)
      editorView.dom.addEventListener('compositionend', onCompositionEnd, true)
      return {
        update(_view, previous) {
          if (!timer && editorView.composing && waiting(editorView.state)) look(100)
          // Leaving a pair is no keystroke the source sync waits for: say so.
          const now = key.getState(editorView.state)
          if (now?.converted && now !== key.getState(previous)) {
            queueMicrotask(() => { if (!editorView.isDestroyed) onConverted?.(editorView, now.block ?? null) })
          }
        },
        destroy() {
          clearTimeout(timer)
          editorView.dom.removeEventListener('compositionend', onCompositionEnd, true)
          view = null
        }
      }
    }
  })
}

/** Before the document is read for a save or the source view: convert the pair the caret is in. */
export function settleInlinePairs(view) {
  if (!view || view.isDestroyed || view.composing || !waiting(view.state)) return false
  const { doc } = view.state
  view.dispatch(view.state.tr.setMeta(key, 'now'))
  return view.state.doc !== doc
}
