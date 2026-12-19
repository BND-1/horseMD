// Selections that take in whole code blocks and tables.
//
// A text selection can only start and end where a caret can: inside a code
// block's code, in a table's cell. So one from a code block to a table starts
// in the code and ends in the last cell, and taken literally Backspace emptied
// them and left an empty code block behind, letters went into it, and a copy
// was made from what CodeMirror happens to have drawn.
//
// `blockRange` is what such a selection means: the blocks themselves.
// Backspace / Delete / Enter, typing (IME too), cut and paste replace that
// range; copy writes it (editor-dom-content.js). With nothing left of the
// text on either side, an empty line takes its place (Notion, Feishu, Word).
//
// The blocks wholly inside a selection are tinted (`hm-in-range`), however it
// was made: the browser paints only the text of a table and nothing between
// the lines of a code block. The drag itself: editor-drag-select.js.
import { AllSelection, NodeSelection, Plugin, Selection, TextSelection } from '@milkdown/prose/state'
import { dropPoint } from '@milkdown/prose/transform'
import { isClosed } from './editor-block-gaps.js'
import { frontmatterEnd } from '../lib/frontmatter-place.js'

// Keys that type something, by their place on the keyboard.
const TYPING_KEY = /^(Key[A-Z]|Digit\d|Space|Backquote|Minus|Equal|Bracket(Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash|Intl\w+|Numpad(\d|Decimal|Divide|Multiply|Subtract|Add))$/
const TINTED = new Set(['code_block', 'table', 'image-block'])

// The first / last place for a caret in [from, to]. A block without any (an
// image, a divider) is reached from the text before / after it.
export const startInside = (doc, from, to) => {
  const found = Selection.findFrom(doc.resolve(from), 1, true)
  if (found && found.from < to) return found.from
  return (Selection.findFrom(doc.resolve(from), -1, true) || found)?.from ?? null
}
export const endInside = (doc, from, to) => {
  const found = Selection.findFrom(doc.resolve(to), -1, true)
  if (found && found.to > from) return found.to
  return (Selection.findFrom(doc.resolve(to), 1, true) || found)?.to ?? null
}

// The closed block (code, table, a paragraph that is raw HTML) around a
// position.
const closedAround = ($pos) => {
  for (let depth = 1; depth <= $pos.depth; depth += 1) {
    if (isClosed($pos.node(depth))) return { from: $pos.before(depth), to: $pos.after(depth) }
  }
  return null
}

// The closed block right after (`side` 1) / before (-1) the text a position is
// at the end / start of: its boundary that faces the text.
const closedBeside = ($pos, side) => {
  if ($pos.parentOffset !== (side > 0 ? $pos.parent.content.size : 0)) return null
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const sibling = $pos.index(depth - 1) + side
    if (sibling < 0 || sibling >= $pos.node(depth - 1).childCount) continue
    if (!isClosed($pos.node(depth - 1).child(sibling))) return null
    return side > 0 ? $pos.after(depth) : $pos.before(depth)
  }
  return null
}

// { from, to } when the selection takes in whole blocks at one of its ends,
// else null.
export function blockRange({ doc, selection }) {
  if (!(selection instanceof TextSelection) || selection.empty) return null
  const { $from, $to } = selection
  let { from, to } = selection
  const first = closedAround($from)
  const last = closedAround($to)
  if (first && last && first.from === last.from) return null
  from = first && from <= startInside(doc, first.from, first.to) ? first.from : closedBeside($from, 1) ?? from
  to = last && to >= endInside(doc, last.from, last.to) ? last.to : closedBeside($to, -1) ?? to
  if (from === selection.from && to === selection.to) return null
  if (from >= to) return null
  // All of a quote or a list, not only what is in it.
  for (let $pos = doc.resolve(from); !$pos.parent.isTextblock && $pos.depth && $pos.parentOffset === 0 && $pos.after() <= to; $pos = doc.resolve(from)) from = $pos.before()
  for (let $pos = doc.resolve(to); !$pos.parent.isTextblock && $pos.depth && $pos.parentOffset === $pos.parent.content.size && $pos.before() >= from; $pos = doc.resolve(to)) to = $pos.after()
  return { from, to }
}

// Takes the range out. Returns whether an empty line took its place: no text
// is left on either side of the caret.
export function deleteBlockRange(tr, { from, to }) {
  const $end = tr.doc.resolve(to)
  const rest = $end.parent.isTextblock && $end.parentOffset < $end.parent.content.size
  tr.delete(from, to)
  const $pos = tr.doc.resolve(Math.min(tr.mapping.map(from, -1), tr.doc.content.size))
  if ($pos.parent.isTextblock) {
    tr.setSelection(TextSelection.create(tr.doc, $pos.pos))
    return false
  }
  if (!rest && !($pos.nodeAfter?.isTextblock && !$pos.nodeAfter.content.size)) {
    const { paragraph } = tr.doc.type.schema.nodes
    if ($pos.parent.canReplaceWith($pos.index(), $pos.index(), paragraph)) tr.insert($pos.pos, paragraph.create())
  }
  tr.setSelection(Selection.near(tr.doc.resolve($pos.pos), 1))
  return !rest
}

// Where a drop goes: nothing goes above the front matter.
export const dropPlace = ({ doc }, pos, slice) => {
  const top = frontmatterEnd(doc)
  return pos < top ? top : dropPoint(doc, pos, slice) ?? pos
}

// Such a range dragged somewhere else; also a dragged picture: Chromium adds
// its file to the drag, and Milkdown's upload plugin (like our own drop
// handler before) took it for a new picture — a second copy in the image
// folder instead of a move.
const moveDragged = (view, event, dropped, moved) => {
  const { dragging, state } = view
  // A folded section moves by its own rule (editor-heading-fold.js).
  if (!view.editable || dragging?.section) return false
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
  if (!at) return false
  const top = frontmatterEnd(state.doc)
  if (!dragging) {
    // From another window or app, let go over the front matter.
    if (at.pos >= top || !dropped?.size) return false
    event.preventDefault()
    view.dispatch(state.tr.replaceRange(top, top, dropped).setMeta('uiEvent', 'drop').scrollIntoView())
    return true
  }
  const range = dragging.node ? null : blockRange(state)
  const source = range || dragging.node || state.selection
  if (!range && !(dragging.node && event.dataTransfer?.files.length) && at.pos >= top && source.from >= top) return false
  // The front matter stays where it is, also when all is selected.
  const from = Math.max(source.from, top)
  const { to } = source
  const slice = range || from > source.from ? state.doc.slice(from, to) : dragging.slice
  const target = dropPlace(state, at.pos, slice)
  event.preventDefault()
  if (moved && target >= from && target <= to) return true // onto itself
  const tr = state.tr
  // The last item of a list takes the list with it.
  if (moved) range ? tr.delete(from, to) : tr.deleteRange(from, to)
  const pos = tr.mapping.map(target)
  const single = !slice.openStart && !slice.openEnd && slice.content.childCount === 1 ? slice.content.firstChild : null
  if (single) tr.replaceRangeWith(pos, pos, single)
  else tr.replaceRange(pos, pos, slice)
  let end = pos
  tr.mapping.maps.at(-1).forEach((_from, _to, _newFrom, newTo) => { end = newTo })
  const node = single && tr.doc.nodeAt(pos)
  tr.setSelection(node && node.sameMarkup(single) && NodeSelection.isSelectable(node) ? NodeSelection.create(tr.doc, pos) : TextSelection.between(tr.doc.resolve(pos), tr.doc.resolve(end)))
  view.focus()
  view.dispatch(tr.setMeta('uiEvent', 'drop').scrollIntoView())
  return true
}

// All of a code block's own text is a selection in it, not of it.
const blocksInside = ({ doc, selection }) => {
  const found = []
  // One selected block and selected cells are drawn by their own rules.
  if (selection.empty || !(selection instanceof TextSelection || selection instanceof AllSelection)) return found
  const { from, to } = selection
  doc.nodesBetween(from, to, (node, pos) => {
    if (!TINTED.has(node.type.name)) return !node.isTextblock
    const end = pos + node.nodeSize
    if ((from < pos || to > end) && (node.isLeaf || (from <= startInside(doc, pos, end) && to >= endInside(doc, pos, end)))) found.push(pos)
    return false
  })
  return found
}

// Whether the pointer is on a selection that takes in whole blocks: a
// right-click there keeps it.
export function onSelectedBlocks(view, event) {
  const { state } = view
  const { from, to } = blockRange(state) || state.selection
  if (!blocksInside(state).length) return false
  if (event.target.closest?.('.hm-in-range')) return true
  const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
  return Boolean(at) && at.pos >= from && at.pos <= to
}

// `onEdit`: the document is about to change by the user's hand.
export function blockRangePlugin({ onEdit } = {}) {
  const remove = (view, typed = '') => {
    const range = view.editable && !view.composing ? blockRange(view.state) : null
    if (!range) return null
    onEdit?.()
    const tr = view.state.tr
    const emptied = deleteBlockRange(tr, range)
    if (typed) tr.insertText(typed)
    view.dispatch(tr.scrollIntoView())
    // The caret may have been in the code's own editor.
    if (!view.hasFocus()) view.focus()
    return { emptied }
  }
  return new Plugin({
    props: {
      handleKeyDown(view, event) {
        if (event.isComposing) return false
        // The first letter of a word in an IME. Such a selection can start in
        // the frame of a code block, where nothing can be edited: Chromium
        // then starts no composition at all.
        if (event.keyCode === 229) {
          if (TYPING_KEY.test(event.code) && !event.ctrlKey && !event.metaKey && !event.altKey) remove(view)
          return false
        }
        if (event.key === 'Backspace' || event.key === 'Delete') return Boolean(remove(view))
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) return Boolean(remove(view)?.emptied)
        return false
      },
      handleDrop(view, event, slice, moved) {
        if (!moveDragged(view, event, slice, moved)) return false
        onEdit?.()
        return true
      },
      handleTextInput: (view, _from, _to, text) => Boolean(remove(view, text)),
      handleDOMEvents: {
        // Before ProseMirror looks at the selection: the word is composed on
        // the line that is left.
        compositionstart(view) { remove(view); return false }
      }
    },
    view(view) {
      let tinted = new Set()
      // Before any paste handler reads the selection.
      const root = view.dom.parentNode
      const onPaste = (event) => {
        if (view.dom.contains(event.target) && view.hasFocus()) remove(view)
      }
      // The press of a right-click would give the code or cell under it the
      // focus, or select a word there.
      const onPress = (event) => {
        const menu = event.button === 2 || (event.button === 0 && event.ctrlKey && globalThis.window?.api?.platform === 'darwin')
        if (menu && view.dom.contains(event.target) && onSelectedBlocks(view, event)) event.preventDefault()
      }
      root?.addEventListener('paste', onPaste, true)
      root?.addEventListener('mousedown', onPress, true)
      return {
        update(current, previous) {
          if (previous.selection.eq(current.state.selection) && previous.doc === current.state.doc) return
          const now = new Set(blocksInside(current.state).map((pos) => current.nodeDOM(pos)).filter((element) => element?.classList))
          for (const element of tinted) if (!now.has(element)) element.classList.remove('hm-in-range')
          for (const element of now) if (!tinted.has(element)) element.classList.add('hm-in-range')
          tinted = now
        },
        destroy() {
          root?.removeEventListener('paste', onPaste, true)
          root?.removeEventListener('mousedown', onPress, true)
        }
      }
    }
  })
}
