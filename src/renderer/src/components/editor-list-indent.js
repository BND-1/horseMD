// Indent and outdent in lists: Mod+] / Mod+[, Tab / Shift+Tab, and 列表缩进 in
// the right-click menu (Typora: Paragraph › List Indentation).
//
// User report 2026-12-12 (Windows): a numbered list could not be put inside a
// bullet list or the other way round, and the keys did nothing in most places.
// ProseMirror's sinkListItem only nests an item under the item before it in
// the SAME list, and Markdown keeps two kinds of list apart: under
//     - features:
//
//     1. CPU
//     2. tracing
// "1. CPU" is the first item of its own list, so the keys did nothing. A
// paragraph, a table or an image after a list could not go into the item
// either, in a table the keys moved between cells, and outdenting the second
// paragraph of an item took the whole item out of the list.
//
// The rules are Typora's (its moreIndent / lessIndent), one level per press:
//   in  · an item goes under the item before it, into the list already there
//         (whatever its kind), else a new one of its own kind;
//       · the first item of a list goes under the last item of the list right
//         above, also when that list is of the other kind;
//       · any other block (paragraph, heading, table, image, code, quote…)
//         right after a list goes into that list's last item;
//   out · an item goes one level up, with everything after it in its parent
//         item as its children (the text keeps its order); a top-level item
//         becomes plain blocks;
//       · a block inside an item (not its first line) leaves the item, with
//         the blocks after it;
//       · a block in a quote leaves the quote.
// Every selected item / block moves; an item takes its children along.
//
// Also here: `1. ` / `- ` typed at the start of an item of the other kind
// changes that item (Notion, Feishu) — it stayed text (`- 1\. x`), so a
// numbered list inside a bullet list could not be typed either.
import { closeHistory } from '@milkdown/prose/history'
import { keymap } from '@milkdown/prose/keymap'
import { Fragment, Slice } from '@milkdown/prose/model'
import { NodeSelection, Plugin, PluginKey } from '@milkdown/prose/state'
import { ReplaceAroundStep, canJoin, liftTarget } from '@milkdown/prose/transform'
import { convertListAtSelection } from './editor-list-conversion.js'

const isList = (node) => node?.type.name === 'bullet_list' || node?.type.name === 'ordered_list'
const isItem = (node) => node?.type.name === 'list_item'
const isQuote = (node) => node?.type.name === 'blockquote'

// --- what is selected -------------------------------------------------------

// An end at the very start of a block selects nothing in it.
const selectionEnd = ({ $from, $to, empty }) => {
  if (empty || $to.parentOffset > 0 || $from.sameParent($to) || !$to.parent.isTextblock) return $to.pos
  let depth = $to.depth
  while (depth > 1 && $to.index(depth - 1) === 0) depth -= 1
  return $to.before(depth)
}

// Positions of the selected items and blocks, outermost only: an item counts
// when its first line is selected (its children come with it), otherwise the
// selected blocks inside it do.
function selectedUnits(selection) {
  const { $from } = selection
  const from = $from.pos
  const to = selectionEnd(selection)
  let depth = selection instanceof NodeSelection ? $from.depth : $from.blockRange(selection.$to)?.depth
  if (depth == null) return []
  while (depth > 0 && $from.node(depth).type.spec.tableRole) depth -= 1
  if (isItem($from.node(depth)) && $from.index(depth) === 0) depth -= 1
  const units = []
  const collect = (container, start) => container.forEach((child, offset) => {
    const pos = start + offset
    const end = pos + child.nodeSize
    if (from === to ? from <= pos || from >= end : to <= pos || from >= end) return
    if (isList(child)) collect(child, pos + 1)
    else if (isItem(child) && from >= pos + 1 + child.firstChild.nodeSize) collect(child, pos + 1)
    else units.push(pos)
  })
  collect($from.node(depth), $from.start(depth))
  return units
}

// --- steps ------------------------------------------------------------------
// ReplaceAroundSteps that move the list's own tokens past the content: the
// content keeps its nodes, positions and selection.

const around = (tr, from, to, gapFrom, gapTo, nodes, openStart, openEnd, insert) =>
  tr.step(new ReplaceAroundStep(from, to, gapFrom, gapTo, new Slice(Fragment.from(nodes), openStart, openEnd), insert, true))

const shell = (node, content = null, attrs = null) => node.type.create({ ...node.attrs, ...attrs }, content, node.marks)

const setItemKind = (tr, pos, list) => {
  const item = tr.doc.nodeAt(pos)
  const listType = list.type.name === 'ordered_list' ? 'ordered' : 'bullet'
  if (!isItem(item) || item.attrs.listType === listType) return
  tr.setNodeMarkup(pos, undefined, { ...item.attrs, listType, label: listType === 'ordered' ? '1.' : '•' })
}

// Blocks [start, end) right after a list → the end of its last item.
function blocksIntoItemBefore(tr, start, end) {
  const list = tr.doc.resolve(start).nodeBefore
  around(tr, start - 2, end, start, end, shell(list, shell(list.lastChild)), 2, 0, 0)
}

// The item at `pos`, not the first of its list → under the item before it.
function itemUnderPrevious(tr, pos) {
  const $pos = tr.doc.resolve(pos)
  const end = pos + $pos.nodeAfter.nodeSize
  const previous = $pos.nodeBefore
  const nested = previous.lastChild
  if (isList(nested)) {
    around(tr, pos - 2, end, pos, end, shell(previous, shell(nested)), 2, 0, 0)
    setItemKind(tr, pos - 2, nested)
  } else {
    around(tr, pos - 1, end, pos, end, shell(previous, shell($pos.parent, null, $pos.parent.attrs.order == null ? null : { order: 1 })), 1, 0, 1)
  }
}

// The first item of a list that follows another list → under that list's last item.
function firstItemIntoListAbove(tr, pos) {
  const $pos = tr.doc.resolve(pos)
  const list = $pos.parent
  const above = tr.doc.resolve(pos - 1).nodeBefore
  const end = pos + $pos.nodeAfter.nodeSize
  const rest = list.childCount > 1 ? [shell(list)] : []
  const to = rest.length ? end : end + 1
  const nested = above.lastChild.lastChild
  if (isList(nested)) {
    around(tr, pos - 4, to, pos, end, [shell(above, shell(above.lastChild, shell(nested))), ...rest], 3, rest.length, 0)
    setItemKind(tr, pos - 4, nested)
  } else {
    around(tr, pos - 3, to, pos, end, [shell(above, shell(above.lastChild, shell(list))), ...rest], 2, rest.length, 1)
  }
}

// The item at `pos` of a list inside another item → the outer list, after that item.
function itemToOuterList(tr, pos) {
  let $pos = tr.doc.resolve(pos)
  const inner = $pos.parent
  const outer = $pos.node(-1)
  const outerList = $pos.node(-2)
  let end = pos + $pos.nodeAfter.nodeSize
  const listEnd = $pos.end()
  // The items after it become its children…
  if (end < listEnd) {
    const item = $pos.nodeAfter
    const nested = item.lastChild
    if (nested.type === inner.type) around(tr, end - 2, listEnd, end, listEnd, shell(item, shell(nested)), 2, 0, 0)
    else around(tr, end - 1, listEnd, end, listEnd, shell(item, shell(inner, null, inner.attrs.order == null ? null : { order: 1 })), 1, 0, 1)
  }
  // …and so do the blocks after the list in the outer item.
  $pos = tr.doc.resolve(pos)
  const afterList = $pos.after()
  const outerEnd = $pos.end(-1)
  if (afterList < outerEnd) blocksIntoItemBefore(tr, afterList, outerEnd)
  end = pos + tr.doc.nodeAt(pos).nodeSize
  if ($pos.index() === 0) around(tr, pos - 1, end + 2, pos, end, shell(outer), 1, 0, 1)
  else around(tr, pos, end + 2, pos, end, shell(outer, shell(inner)), 2, 0, 2)
  const moved = $pos.index() === 0 ? pos : pos + 2
  setItemKind(tr, moved, outerList)
}

// An item of a top-level list → plain blocks, the list split around them.
function itemOutOfList(tr, pos) {
  const $pos = tr.doc.resolve(pos)
  const list = $pos.parent
  const end = pos + $pos.nodeAfter.nodeSize
  const before = $pos.index() > 0 ? 1 : 0
  const after = $pos.index() < list.childCount - 1 ? 1 : 0
  around(
    tr, pos - (before ? 0 : 1), end + (after ? 0 : 1), pos + 1, end - 1,
    [...(before ? [shell(list)] : []), ...(after ? [shell(list)] : [])], before, after, before
  )
}

// The block at `pos` in an item (not its first) and the blocks after it → after
// the item, the list split there. The items below keep their numbers.
function blocksOutOfItem(tr, pos) {
  const $pos = tr.doc.resolve(pos)
  const item = $pos.parent
  const list = $pos.node(-1)
  const index = $pos.index(-1)
  const end = $pos.end()
  const after = index < list.childCount - 1
  const rest = after ? [shell(list, null, list.attrs.order == null ? null : { order: (Number(list.attrs.order) || 1) + index + 1 })] : []
  around(tr, pos, end + (after ? 1 : 2), pos, end, [shell(list, shell(item)), ...rest], 2, rest.length, 2)
  return [pos + 2, end + 2]
}

// --- one unit ---------------------------------------------------------------

// Empty lines between a list and the block at `pos` have no Markdown (the file
// says the block follows the list): they go. The block's new position.
function closeGapToList(tr, pos) {
  const $pos = tr.doc.resolve(pos)
  const blocks = $pos.parent
  let index = $pos.index()
  let start = pos
  while (index > 0 && blocks.child(index - 1).type.name === 'paragraph' && !blocks.child(index - 1).content.size) {
    index -= 1
    start -= blocks.child(index).nodeSize
  }
  if (start === pos || !index || !isList(blocks.child(index - 1))) return pos
  tr.delete(start, pos)
  return start
}

// Each returns the range that has moved, or null when there is nowhere to go.
function indentUnit(tr, start) {
  for (let pos = start; ;) {
    if (!isItem(tr.doc.nodeAt(pos))) pos = closeGapToList(tr, pos)
    else if (tr.doc.resolve(pos).index() === 0) pos = closeGapToList(tr, pos - 1) + 1
    const $pos = tr.doc.resolve(pos)
    const node = $pos.nodeAfter
    const mark = tr.mapping.maps.length
    const moved = () => {
      const map = tr.mapping.slice(mark)
      return [map.map(pos, 1), map.map(pos + node.nodeSize, -1)]
    }
    if (isItem(node)) {
      if ($pos.index() > 0) itemUnderPrevious(tr, pos)
      else if (isList(tr.doc.resolve(pos - 1).nodeBefore)) firstItemIntoListAbove(tr, pos)
      else return null
      return moved()
    }
    if (isList($pos.nodeBefore)) {
      blocksIntoItemBefore(tr, pos, pos + node.nodeSize)
      return moved()
    }
    if (!$pos.depth) return null
    pos = $pos.before()
  }
}

function outdentUnit(tr, pos) {
  const $pos = tr.doc.resolve(pos)
  const node = $pos.nodeAfter
  if (isItem(node)) {
    if ($pos.depth > 1 && isItem($pos.node(-1))) itemToOuterList(tr, pos)
    else itemOutOfList(tr, pos)
    // The items after it may be inside it now; a selected one still moves.
    return []
  }
  if (isItem($pos.parent)) return $pos.index() === 0 ? outdentUnit(tr, $pos.before()) : blocksOutOfItem(tr, pos)
  if (isQuote($pos.parent)) {
    const range = $pos.blockRange(tr.doc.resolve(pos + node.nodeSize))
    const target = range && liftTarget(range)
    if (target == null) return null
    tr.lift(range, target)
    return []
  }
  return null
}

// The transaction of one press, or null when nothing can move. `probe`: only
// whether something can (the menu), so the first move answers.
export function listIndentTransaction(state, direction, { probe = false } = {}) {
  const units = selectedUnits(state.selection)
  const tr = state.tr
  const moved = []
  for (const unit of units) {
    const pos = tr.mapping.map(unit, 1)
    // Moved along with a block before it.
    if (moved.some(([from, to]) => pos >= from && pos < to)) continue
    const mark = tr.mapping.maps.length
    let range = null
    try { range = direction === 'in' ? indentUnit(tr, pos) : outdentUnit(tr, pos) } catch { return null }
    if (!range) continue
    if (probe) return tr
    const map = tr.mapping.slice(mark)
    for (const entry of moved) {
      entry[0] = map.map(entry[0], 1)
      entry[1] = map.map(entry[1], -1)
    }
    if (range.length) moved.push(range)
  }
  return tr.docChanged ? tr : null
}

export const canListIndent = (state) => ({
  in: !!listIndentTransaction(state, 'in', { probe: true }),
  out: !!listIndentTransaction(state, 'out', { probe: true })
})

export function runListIndent(view, direction) {
  const tr = view.editable ? listIndentTransaction(view.state, direction) : null
  if (!tr) return false
  view.dispatch(tr.scrollIntoView())
  return true
}

// --- keys -------------------------------------------------------------------

const inside = (state, test) => {
  const { $from } = state.selection
  for (let depth = $from.depth; depth > 0; depth -= 1) if (test($from.node(depth))) return true
  return false
}
const inTable = (state) => inside(state, (node) => !!node.type.spec.tableRole)
const inList = (state) => inside(state, isList)

const command = (direction) => (state, dispatch) => {
  const tr = listIndentTransaction(state, direction)
  if (tr) dispatch?.(tr.scrollIntoView())
  return !!tr
}
const indent = command('in')
const outdent = command('out')

// Only from an item's first line: a later paragraph of the item becomes a
// list inside it, as before (test:list-join-ui).
const convertTo = (type) => (state, _dispatch, view) => {
  const { $from } = state.selection
  if (!view || !$from.parent.isTextblock || !isItem($from.node(-1)) || $from.index(-1) !== 0) return false
  convertListAtSelection(view, type)
  return true
}

export function listIndentKeymap() {
  return keymap({
    // Always ours: in a table Milkdown took them for the next / previous cell
    // (Tab and Shift+Tab do that), so a table could not be indented.
    'Mod-]': (state, dispatch) => { indent(state, dispatch); return true },
    'Mod-[': (state, dispatch) => { outdent(state, dispatch); return true },
    // Tab in a paragraph writes spaces, as before; only in a list does it
    // indent.
    Tab: (state, dispatch) => inList(state) && !inTable(state) && indent(state, dispatch),
    // With nowhere to go Shift+Tab took the focus out of the document, and
    // the next letters went nowhere.
    'Shift-Tab': (state, dispatch) => {
      if (inTable(state)) return false
      outdent(state, dispatch)
      return true
    },
    // Milkdown's list shortcuts wrap a paragraph; in a list they did nothing.
    'Mod-Alt-7': convertTo('ordered_list'),
    'Mod-Alt-8': convertTo('bullet_list')
  })
}

// --- a marker typed in an item ----------------------------------------------

// The item becomes a list of `type`, its list split around it. Next to a list
// of that kind it joins it, whatever number was typed: side by side they are
// one list in Markdown.
function changeItemKind(tr, pos, type, order) {
  const $pos = tr.doc.resolve(pos)
  const list = $pos.parent
  const item = $pos.nodeAfter
  const end = pos + item.nodeSize
  const before = $pos.index() > 0 ? 1 : 0
  const after = $pos.index() < list.childCount - 1 ? 1 : 0
  const ordered = type.name === 'ordered_list'
  const own = type.create({ ...(ordered ? { order } : null), spread: list.attrs.spread })
  around(
    tr, pos - (before ? 0 : 1), end + (after ? 0 : 1), pos, end,
    [...(before ? [shell(list)] : []), own, ...(after ? [shell(list)] : [])], before, after, before + 1
  )
  const listPos = before ? pos + 1 : pos - 1
  tr.setNodeMarkup(listPos + 1, undefined, {
    ...item.attrs, checked: null, listType: ordered ? 'ordered' : 'bullet', label: ordered ? `${order}.` : '•'
  })
  for (const edge of [listPos + tr.doc.nodeAt(listPos).nodeSize, listPos]) {
    const $edge = tr.doc.resolve(edge)
    if ($edge.nodeBefore?.type === type && $edge.nodeAfter?.type === type && canJoin(tr.doc, edge)) tr.join(edge)
  }
}

export function listMarkerInItemPlugin() {
  return new Plugin({
    key: new PluginKey('hm-list-marker-in-item'),
    props: {
      handleTextInput(view, from, to, text) {
        if (text !== ' ' || from !== to || view.composing) return false
        const { state } = view
        const $from = state.doc.resolve(from)
        if ($from.parent.type.name !== 'paragraph' || $from.depth < 2) return false
        const item = $from.node(-1)
        const list = $from.node(-2)
        if (!isItem(item) || $from.index(-1) !== 0) return false
        const typed = $from.parent.textBetween(0, $from.parentOffset, '\n', '\n')
        const number = /^(\d{1,9})\.$/.exec(typed)
        const type = number ? state.schema.nodes.ordered_list : /^[-+*]$/.test(typed) ? state.schema.nodes.bullet_list : null
        if (!type || list.type === type) return false
        const change = (current) => {
          const tr = current.tr.delete($from.start(), $from.start() + typed.length + current.doc.content.size - state.doc.content.size)
          changeItemKind(tr, $from.before(-1), type, number ? Number(number[1]) : 1)
          return closeHistory(tr).scrollIntoView()
        }
        try { change(state) } catch { return false }
        // The space is typed first and the change is its own undo step: one
        // undo gives `1. ` back as text.
        view.dispatch(state.tr.insertText(' ', from))
        view.dispatch(change(view.state))
        return true
      }
    }
  })
}
