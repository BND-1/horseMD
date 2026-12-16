// Paragraph / heading alignment (user request 2026-12-15): right-click ›
// 段落对齐 › 左对齐 / 居中 / 右对齐. Written as `<p align="center">…</p>` /
// `<h2 align="right">…</h2>` (lib/aligned-block.js: the spelling, the
// reading, the writing). Here:
//   - the remark plugin that reads it (registered LAST, after every other
//     parse step: the text inside is literal, no `==` / `~` / CriticMarkup
//     reading may touch it);
//   - paragraph / heading attr `align` ('' | left | center | right), shown
//     with `align` + an inline text-align (beats a custom theme's `p {}`),
//     read back from the editor's own DOM (`data-hm-align`; a web page's
//     alignment is not taken on paste);
//   - the writer (the block becomes one `html` node; an empty block writes
//     Markdown as before, it has no spelling);
//   - a join rule: an HTML block runs to the next blank line, so whatever
//     follows one gets a blank line (a tight list item wrote its sublist
//     right under it — inside the HTML);
//   - the plugin that keeps an aligned block what reading its HTML gives
//     (the editor's parse of the written block is the reference: `<strong>`
//     typed as HTML becomes bold, a formula / footnote cannot stay: the
//     alignment goes, with a toast), and Enter at the end of an aligned
//     block aligns the new line too (Word, Google Docs, Feishu);
//   - the commands for the menu.
import { Plugin, PluginKey, TextSelection } from '@milkdown/prose/state'
import { closeHistory } from '@milkdown/prose/history'
import { $remark } from '@milkdown/utils'
import { headingSchema, paragraphSchema } from '@milkdown/kit/preset/commonmark'
import { alignedBlockHtml, BLOCK_ALIGNS, convertAlignedBlocks, unspellableInAlignedBlock } from '../lib/aligned-block.js'
import { remarkMergeInlineHtml } from './editor-html.js'
import { touchedBlocks } from './editor-one-line-blocks.js'

const ALIGNABLE = new Set(['paragraph', 'heading'])
const ALIGNED_HTML = /^<(?:p|h[1-6])\s+align\s*=/i
const key = new PluginKey('hm-block-align')
const mergeInlineHtml = remarkMergeInlineHtml()

const domAlign = (dom) => {
  const value = dom?.getAttribute?.('data-hm-align')
  return BLOCK_ALIGNS.includes(value) ? value : ''
}
const withAlignDom = (spec, node) => {
  const align = node.attrs.align
  if (!BLOCK_ALIGNS.includes(align) || !Array.isArray(spec)) return spec
  const attrs = { ...(spec[1] && typeof spec[1] === 'object' && !Array.isArray(spec[1]) ? spec[1] : {}) }
  attrs.align = align
  attrs['data-hm-align'] = align
  attrs.style = `${attrs.style ? `${attrs.style};` : ''}text-align: ${align}`
  return spec[1] && typeof spec[1] === 'object' && !Array.isArray(spec[1])
    ? [spec[0], attrs, ...spec.slice(2)]
    : [spec[0], attrs, ...spec.slice(1)]
}

// remark: `<p align>` / `<hN align>` HTML blocks → aligned paragraphs /
// headings; their inline HTML is merged as in any paragraph (<u>, <kbd>…
// become the editable html_span).
export const blockAlignRemark = $remark('blockAlignParse', () => () => (tree) => {
  convertAlignedBlocks(tree, (node) => mergeInlineHtml({ type: 'root', children: [node] }))
  return tree
})

const alignedSchema = ({ heading }) => (prev) => (ctx) => {
  const spec = prev(ctx)
  const runner = spec.toMarkdown.runner
  return {
    ...spec,
    attrs: { ...(spec.attrs || {}), align: { default: '' } },
    parseDOM: (spec.parseDOM || []).map((rule) => ({
      ...rule,
      getAttrs: (dom) => {
        const base = rule.getAttrs ? rule.getAttrs(dom) : {}
        if (base === false) return false
        return { ...(base || {}), align: domAlign(dom) }
      }
    })),
    toDOM: (node) => withAlignDom(spec.toDOM(node), node),
    parseMarkdown: {
      ...spec.parseMarkdown,
      runner: (state, node, type) => {
        const align = BLOCK_ALIGNS.includes(node.data?.hmAlign) ? node.data.hmAlign : ''
        if (!align) return spec.parseMarkdown.runner(state, node, type)
        state.openNode(type, heading ? { level: node.depth, align } : { align })
        if (node.children) state.next(node.children)
        state.closeNode()
      }
    },
    toMarkdown: {
      ...spec.toMarkdown,
      runner: (state, node) => {
        const html = node.attrs.align ? alignedBlockHtml(node) : null
        if (html) {
          state.addNode('html', undefined, html)
          return
        }
        runner(state, node)
      }
    }
  }
}

// Not `extendSchema`: that registers the node again, at the END of the
// schema, and the first text block of the schema is what Enter makes — every
// Enter made a code block. The original schema slots are changed in place,
// in this plugin's setup (after the preset's, before any schema is built).
export const blockAlignSchemas = (ctx) => {
  ctx.update(paragraphSchema.key, alignedSchema({ heading: false }))
  ctx.update(headingSchema.key, alignedSchema({ heading: true }))
  return async () => {}
}

// remark-stringify join: an HTML block ends only at a blank line.
export const alignedBlockJoin = (left, right) => {
  if (left?.type === 'html' && right && ALIGNED_HTML.test(String(left.value || ''))) return 1
  return undefined
}

// --- Where alignment can stand ----------------------------------------------

// Why the text block at `pos` cannot be aligned, or null.
export function alignBlocker(doc, pos, node = doc.nodeAt(pos)) {
  if (!node || !ALIGNABLE.has(node.type.name)) return 'type'
  const $pos = doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const name = $pos.node(depth).type.name
    if (name === 'table_cell' || name === 'table_header') return 'cell'
  }
  // `- [ ] <p align…>` is no HTML block: the checkbox needs a paragraph.
  const parent = $pos.parent
  if (parent.type.name === 'list_item' && parent.attrs.checked != null && $pos.index() === 0) return 'task'
  const bad = unspellableInAlignedBlock(node)
  if (bad === 'math_inline') return 'math'
  if (bad === 'footnote_reference') return 'footnote'
  return bad ? 'content' : null
}

// The text blocks a menu action would align: { blocks: [{ pos, node, blocker }], current }.
// `current`: the alignment every alignable block has ('left' for none), or null.
export function alignTargets(state) {
  const { from, to, $from } = state.selection
  const blocks = []
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (ALIGNABLE.has(node.type.name)) {
      blocks.push({ pos, node, blocker: alignBlocker(state.doc, pos, node) })
      return false
    }
    return !node.isTextblock && !node.isAtom
  })
  if (!blocks.length && ALIGNABLE.has($from.parent.type.name) && $from.depth > 0) {
    const pos = $from.before()
    blocks.push({ pos, node: $from.parent, blocker: alignBlocker(state.doc, pos) })
  }
  if (!blocks.length) return null
  const alignable = blocks.filter((block) => !block.blocker)
  const values = new Set(alignable.map((block) => block.node.attrs.align || 'left'))
  return {
    blocks,
    enabled: alignable.length > 0,
    blocker: alignable.length ? null : blocks[0].blocker,
    current: values.size === 1 ? [...values][0] : null
  }
}

// Align the selected text blocks ('left' writes no HTML: it is Markdown's
// own). One undo step. False when nothing could be aligned.
export function setBlockAlign(view, align) {
  const targets = alignTargets(view.state)
  if (!targets?.enabled || !BLOCK_ALIGNS.includes(align)) return false
  const value = align === 'left' ? '' : align
  const tr = view.state.tr
  for (const { pos, node, blocker } of targets.blocks) {
    if (blocker || (node.attrs.align || '') === value) continue
    tr.setNodeMarkup(pos, null, { ...node.attrs, align: value })
  }
  if (!tr.docChanged) return true
  closeHistory(tr)
  tr.setMeta(key, 'set')
  view.dispatch(tr)
  return true
}

// --- Keeping aligned blocks what their HTML reads as ------------------------

const EDITOR_ONLY = { heading: ['id'] }
const MARK_EDITOR_ONLY = ['marker']
const comparable = (json) => {
  if (!json || typeof json !== 'object') return json
  const out = { ...json }
  if (out.attrs) {
    const attrs = { ...out.attrs }
    for (const name of EDITOR_ONLY[out.type] || []) delete attrs[name]
    if (attrs.title === '') attrs.title = null
    out.attrs = attrs
  }
  if (Array.isArray(out.marks)) {
    out.marks = out.marks.map((mark) => {
      if (!mark.attrs) return mark
      const attrs = { ...mark.attrs }
      for (const name of MARK_EDITOR_ONLY) delete attrs[name]
      if (attrs.title === '') attrs.title = null
      return { ...mark, attrs }
    })
  }
  if (Array.isArray(out.content)) out.content = out.content.map(comparable)
  return out
}
const sameBlock = (left, right) => JSON.stringify(comparable(left.toJSON())) === JSON.stringify(comparable(right.toJSON()))

/**
 * Enter at the end of an aligned block aligns the new line; an aligned block
 * that cannot be written (a formula, a footnote, something HTML cannot hold)
 * loses its alignment (`notify('math' | 'footnote' | 'content')`); one whose
 * HTML reads back differently (`<strong>` typed as HTML, a `<code>` tag) is
 * made what it reads as.
 * `parse(markdown)` → a ProseMirror document (the editor's parser).
 */
export function blockAlignPlugin({ parse, notify = () => {}, isProgrammaticChange = () => false } = {}) {
  let view = null
  let enter = null // { pos, align } of the aligned block an Enter was pressed at the end of
  const checked = new WeakSet() // aligned blocks that read back as they are
  const noteEnter = (editorView, event) => {
    enter = null
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.isComposing || event.keyCode === 229) return false
    const { selection } = editorView.state
    if (!(selection instanceof TextSelection) || !selection.empty) return false
    const { $from } = selection
    const block = $from.parent
    if (!ALIGNABLE.has(block.type.name) || !block.attrs.align || $from.parentOffset !== block.content.size) return false
    enter = { pos: $from.before(), align: block.attrs.align }
    return false
  }
  const reading = (node) => {
    const html = alignedBlockHtml(node)
    if (!html) return null
    try {
      const doc = parse(html)
      return doc?.childCount === 1 ? doc.firstChild : doc?.firstChild || null
    } catch {
      return null
    }
  }
  return new Plugin({
    key,
    appendTransaction(transactions, _oldState, state) {
      const carry = enter
      enter = null
      if (!transactions.some((tr) => tr.docChanged)) return null
      if (isProgrammaticChange() || transactions.some((tr) => tr.getMeta('addToHistory') === false || tr.getMeta('hm-programmatic'))) return null
      const tr = state.tr
      // Enter at the end of an aligned block: the new line below is aligned too.
      if (carry) {
        let pos = carry.pos
        for (const one of transactions) pos = one.mapping.map(pos, -1)
        const block = tr.doc.nodeAt(pos)
        const { $head } = state.selection
        // The new line: the empty text block the caret is in, the first one
        // after the aligned block (also in a new list item).
        if (block && ALIGNABLE.has(block.type.name) && $head.depth > 0 && ALIGNABLE.has($head.parent.type.name) &&
          !$head.parent.attrs.align && $head.parent.content.size === 0) {
          const next = pos + block.nodeSize
          const target = $head.before()
          let between = false
          if (target >= next) {
            tr.doc.nodesBetween(next, target, (node) => {
              if (node.isTextblock || node.isAtom) between = true
              return !between
            })
          }
          if (target >= next && !between && !alignBlocker(tr.doc, target)) {
            tr.setNodeMarkup(target, null, { ...$head.parent.attrs, align: carry.align })
          }
        }
      }
      if (view?.composing) return tr.docChanged ? tr : null
      const dropped = new Set()
      const fixes = []
      for (const [from, to] of touchedBlocks(transactions, tr.doc)) {
        tr.doc.nodesBetween(from, to, (node, pos) => {
          if (!ALIGNABLE.has(node.type.name)) return !node.isTextblock && !node.isAtom
          if (!node.attrs.align || checked.has(node)) return false
          const blocker = alignBlocker(tr.doc, pos, node)
          if (blocker) {
            fixes.push({ pos, drop: true })
            if (blocker !== 'cell' && blocker !== 'task') dropped.add(blocker)
            return false
          }
          const read = reading(node)
          if (!read) {
            // Nothing to write (empty, only blanks): Markdown as before.
            checked.add(node)
            return false
          }
          if (read.type !== node.type || read.attrs.align !== node.attrs.align || read.textContent !== node.textContent) {
            fixes.push({ pos, drop: true })
            dropped.add('content')
            return false
          }
          if (sameBlock(read, node)) checked.add(node)
          else fixes.push({ pos, content: read.content })
          return false
        })
      }
      for (const fix of fixes.reverse()) {
        const node = tr.doc.nodeAt(fix.pos)
        if (!node) continue
        if (fix.drop) {
          tr.setNodeMarkup(fix.pos, null, { ...node.attrs, align: '' })
          continue
        }
        // Only the part that differs, so the caret outside it stays.
        const start = node.content.findDiffStart(fix.content)
        if (start == null) continue
        let { a: endA, b: endB } = node.content.findDiffEnd(fix.content)
        const overlap = start - Math.min(endA, endB)
        if (overlap > 0) { endA += overlap; endB += overlap }
        const inside = fix.pos + 1
        tr.replaceWith(inside + start, inside + endA, fix.content.cut(start, endB))
      }
      if (dropped.size) {
        const reason = dropped.has('math') ? 'math' : dropped.has('footnote') ? 'footnote' : 'content'
        setTimeout(() => notify(reason), 0)
      }
      return tr.docChanged ? tr : null
    },
    view(editorView) {
      view = editorView
      return { destroy() { view = null } }
    },
    props: {
      // Before Milkdown's keymaps (they handle Enter); handleKeyDown for
      // Android's synthetic Enter.
      handleDOMEvents: { keydown: (editorView, event) => noteEnter(editorView, event) },
      handleKeyDown: (editorView, event) => {
        if (!enter) noteEnter(editorView, event)
        return false
      }
    }
  })
}
