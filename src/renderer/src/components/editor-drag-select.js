// Selecting across blocks with the mouse.
//
// User report 2026-12-12: pressed above / in a code block and released below
// the table further down, only lines of the code were selected. A code block is
// its own editor (CodeMirror) and a table selects cells (prosemirror-tables):
// each kept the drag to itself however far the pointer went; from outside, a
// drag that ended in a code block left it out, one that ended in a table took
// some of its cells.
//
// Now a drag that leaves a code block or a table, or enters one, selects the
// whole block and everything up to the pointer (Notion, Feishu, Word). Back in
// the block it started in, the drag selects inside it again. A drag that stays
// in one block, or goes from text to text, is untouched.
// What such a selection looks like and what keys do to it: editor-block-range.js.
import { EditorView as CodeMirrorView } from '@codemirror/view'
import { Selection, TextSelection } from '@milkdown/prose/state'
import { tableEditingKey } from '@milkdown/prose/tables'
import { boxOf, isClosed } from './editor-block-gaps.js'
import { endInside, onSelectedBlocks, startInside } from './editor-block-range.js'

const DRAG_PX = 4
// Closer to the page's top / bottom edge than this, the page scrolls.
const SCROLL_EDGE = 28
const WRAPPERS = '.milkdown-code-block, .milkdown-table-block, .milkdown-image-block'
// Controls of a block with their own use for a press.
const CONTROLS = 'button, input, textarea, select, a, [role="button"], .language-picker, .list-wrapper, .hm-frontmatter, .handle, .image-resize-handle, .hm-image-resize-handle, .operation'

// A spot is where the pointer is: { from, to } of a closed block, a { pos } in
// text (`text`), or the boundary { pos } between two blocks. A boundary beside
// text also knows the place in it (`near`, `side` -1 above / 1 below), one
// under a folded section the end of what is visible above it (`above`).
const low = (spot) => spot.from ?? spot.pos
const high = (spot) => spot.to ?? spot.pos
const isBlock = (spot) => spot.from != null

const edgeOf = (doc, spot, starts) => {
  if (isBlock(spot)) return starts ? startInside(doc, spot.from, spot.to) : endInside(doc, spot.from, spot.to)
  if (spot.text) return spot.pos
  if (spot.side === (starts ? 1 : -1)) return spot.near
  const pos = starts ? spot.pos : spot.above ?? spot.pos
  const $pos = doc.resolve(pos)
  const node = starts ? $pos.nodeAfter : $pos.nodeBefore
  if (!node) return Selection.findFrom($pos, starts ? -1 : 1, true)?.head ?? null
  return starts ? startInside(doc, pos, pos + node.nodeSize) : endInside(doc, pos - node.nodeSize, pos)
}

// The selection between two spots, or null.
export function selectionBetween(doc, anchor, head) {
  const down = low(head) >= high(anchor)
  if (!down && high(head) > low(anchor)) return null
  const from = edgeOf(doc, anchor, down)
  const to = edgeOf(doc, head, !down)
  if (from == null || to == null || (down ? to < from : to > from)) return null
  return TextSelection.create(doc, from, to)
}

export function createDragSelect({ view, scrollEl, cleanups }) {
  const win = view.dom.ownerDocument.defaultView

  const positionOf = (element) => {
    const parent = element.parentElement
    try {
      const pos = view.posAtDOM(parent, Array.prototype.indexOf.call(parent.childNodes, element))
      return view.nodeDOM(pos) === element ? pos : null
    } catch { return null }
  }

  const spotAt = (x, y) => {
    const children = view.dom.children
    const visible = (index, step, end) => {
      let at = index
      while (at !== end && !boxOf(children[at])) at += step
      return at === end ? -1 : at
    }
    // The first visible block that ends below the pointer.
    let lowIndex = 0
    let highIndex = children.length
    while (lowIndex < highIndex) {
      const middle = (lowIndex + highIndex) >> 1
      const probe = visible(middle, 1, highIndex)
      if (probe < 0 || boxOf(children[probe]).bottom > y) highIndex = middle
      else lowIndex = probe + 1
    }
    const next = visible(lowIndex, 1, children.length)
    // The boundary above a block. What is folded there is not shown, so a
    // selection that ends here ends above it (in it, the fold would open).
    const boundary = (pos, index) => {
      const previous = visible(index - 1, -1, -1)
      const above = previous < 0 || previous === index - 1 ? null : positionOf(children[previous])
      const node = above == null ? null : view.state.doc.nodeAt(above)
      return node ? { pos, above: above + node.nodeSize } : { pos }
    }
    if (next < 0) return boundary(view.state.doc.content.size, children.length)
    const element = children[next]
    const from = positionOf(element)
    if (from == null) return null
    const box = boxOf(element)
    if (box.top > y) return boundary(from, next)
    const node = view.state.doc.nodeAt(from)
    if (!node) return null
    const to = from + node.nodeSize
    if (isClosed(node)) return { from, to }
    if (!node.isTextblock) {
      // A code block / table / image inside a list item or a quote.
      for (const inner of element.querySelectorAll(WRAPPERS)) {
        const innerBox = boxOf(inner)
        if (!innerBox || innerBox.top > y || innerBox.bottom < y) continue
        const pos = positionOf(inner)
        const innerNode = pos == null ? null : view.state.doc.nodeAt(pos)
        if (innerNode) return { from: pos, to: pos + innerNode.nodeSize }
      }
    }
    const hit = view.posAtCoords({
      left: Math.min(Math.max(x, box.left + 1), box.right - 1),
      top: Math.min(Math.max(y, box.top + 1), box.bottom - 1)
    })
    if (!hit) return null
    const inside = Math.min(Math.max(hit.pos, from), to)
    const near = Selection.near(view.state.doc.resolve(inside), inside >= to ? -1 : 1)
    if (!(near instanceof TextSelection)) return null
    return { text: true, pos: Math.min(Math.max(near.head, from), to) }
  }

  let stop = null

  // Follow a press. `anchor`: the spot it was made at (null: found from the
  // pointer). `owned`: the press was prevented (a gap between blocks, the space
  // below the document), nobody else selects. `onClick`: released in place.
  const follow = (event, { anchor = null, owned = false, onClick } = {}) => {
    stop?.()
    const start = { x: event.clientX, y: event.clientY }
    const pressed = event.target
    const word = event.detail > 1
    // The browser scrolls the page for a press it drags itself.
    const native = !owned && !pressed.closest?.('.milkdown-code-block')
    const codeBlock = pressed.closest?.('.milkdown-code-block')
    const cell = pressed.closest?.('td, th')
    let cellAnchor = null
    // A press on the selection drags it; only when the browser starts a new
    // one instead (macOS, a quick move) is there something to follow.
    let grabbed = !owned && onSelectedBlocks(view, event) ? view.state.selection : null
    let last = start
    let dragging = false
    let taken = false
    let selecting = false // ours at some point of this press
    let frame = 0

    const sameBlock = (spot) => isBlock(anchor) && isBlock(spot) && anchor.from === spot.from

    // While the drag is ours. Once a press on text has started, Chromium sets
    // its own selection to the text under the pointer on every frame until the
    // release, whatever becomes of the mousemove events. So the document does
    // not read the page's selection meanwhile, and ours is put back before
    // each frame is painted.
    const hold = () => {
      frame = 0
      if (view.isDestroyed || !taken) return
      if (!native && scrollEl) scrollEl.scrollTop += scrollStep()
      update()
      if (!taken) return
      view.domObserver.suppressingSelectionUpdates = true
      view.focus()
      frame = win.requestAnimationFrame(hold)
    }
    const take = () => {
      if (taken) return
      taken = true
      selecting = true
      // ProseMirror's own press ends here: it would hold the selection in the
      // page back until the release, and take the release for a click.
      view.input.mouseDown?.done()
      view.domObserver.suppressingSelectionUpdates = true
      frame = win.requestAnimationFrame(hold)
    }
    const giveBack = () => {
      if (!taken) return
      taken = false
      win.cancelAnimationFrame(frame)
      view.domObserver.suppressingSelectionUpdates = false
    }
    const apply = (selection) => {
      // The selection first: focusing the document while its selection is
      // still the code's gives the focus straight back to the code.
      if (!selection.eq(view.state.selection)) view.dispatch(view.state.tr.setSelection(selection))
      if (!view.hasFocus()) view.focus()
      const code = codeBlock && CodeMirrorView.findFromDOM(codeBlock)
      // The code's own selection would stay painted under ours. It no longer
      // has the focus, so nothing is sent back to the document.
      if (code && !code.hasFocus && !code.state.selection.main.empty) code.dispatch({ selection: { anchor: code.state.selection.main.anchor } })
    }

    // True: the drag is ours here, nobody else may act on this move.
    const update = () => {
      const { state } = view
      const head = spotAt(last.x, last.y)
      if (!head || high(anchor) > state.doc.content.size) return taken
      if (sameBlock(head)) {
        if (!taken) return false
        // Back in the block it started in.
        if (cell && tableEditingKey.getState(state) == null) {
          const hit = view.posAtCoords({ left: last.x, top: last.y })
          if (cellAnchor != null && hit) apply(TextSelection.between(state.doc.resolve(cellAnchor), state.doc.resolve(hit.pos)))
          return true
        }
        giveBack()
        if (codeBlock) CodeMirrorView.findFromDOM(codeBlock)?.focus()
        return false
      }
      if (!taken && !owned && !isBlock(anchor)) {
        // From text: the browser's own selection, until a block is reached.
        const beside = isBlock(head) || head.text ? [] : [state.doc.resolve(head.above ?? head.pos).nodeBefore, state.doc.resolve(head.pos).nodeAfter]
        if (!isBlock(head) && !beside.some((node) => node && isClosed(node))) return false
      }
      let from = anchor
      if (word && anchor.text && !taken) {
        // A double / triple click selected a word / paragraph: it stays in.
        const { selection } = state
        if (selection.from <= anchor.pos && selection.to >= anchor.pos) anchor.word = { from: selection.from, to: selection.to }
      }
      if (anchor.word) from = { text: true, pos: low(head) >= anchor.pos ? anchor.word.from : anchor.word.to }
      const selection = selectionBetween(state.doc, from, head)
      if (!selection) return taken
      take()
      apply(selection)
      return true
    }

    const scrollStep = () => {
      const box = scrollEl.getBoundingClientRect()
      const above = box.top + SCROLL_EDGE - last.y
      const below = last.y - (box.bottom - SCROLL_EDGE)
      const distance = above > 0 ? -above : below > 0 ? below : 0
      return Math.sign(distance) * Math.min(24, Math.ceil(Math.abs(distance) / 4))
    }
    const onMove = (move) => {
      if (view.isDestroyed || !(move.buttons & 1)) return stop?.()
      last = { x: move.clientX, y: move.clientY }
      if (grabbed && view.state.selection.eq(grabbed)) return
      grabbed = null
      if (!dragging) {
        if (Math.hypot(last.x - start.x, last.y - start.y) < DRAG_PX) return
        dragging = true
      }
      if (!update()) return
      move.preventDefault()
      move.stopImmediatePropagation()
    }
    const onUp = () => {
      const clicked = !dragging
      const ours = taken
      stop?.()
      if (view.isDestroyed) return
      if (clicked) onClick?.()
      // The browser's last step comes with the release.
      if (ours) {
        view.domObserver.suppressSelectionUpdates()
        view.focus()
      }
    }
    // A press on the selection, a picture…: the browser drags it, nothing to
    // follow. But our selection covers the place of the press too, and Chromium
    // then began to drag the text just selected (at once on Windows, on macOS
    // when the button was down for a moment before the first move): not that.
    const onDragStart = (drag) => {
      if (!selecting || pressed.closest?.('img, [draggable="true"]')) {
        // Unless it is cancelled further down (a drag across table cells).
        const mine = stop
        win.setTimeout(() => { if (!drag.defaultPrevented && stop === mine) stop?.() })
        return
      }
      drag.preventDefault()
      drag.stopImmediatePropagation()
    }
    stop = () => {
      giveBack()
      win.removeEventListener('mousemove', onMove, true)
      win.removeEventListener('mouseup', onUp, true)
      win.removeEventListener('dragstart', onDragStart, true)
      stop = null
    }

    if (!anchor) {
      anchor = spotAt(start.x, start.y)
      if (!anchor) { stop = null; return }
    }
    if (cell) cellAnchor = view.posAtCoords({ left: start.x, top: start.y })?.pos ?? null
    win.addEventListener('mousemove', onMove, true)
    win.addEventListener('mouseup', onUp, true)
    win.addEventListener('dragstart', onDragStart, true)
  }

  const onMouseDown = (event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.defaultPrevented) return
    if (view.composing || !view.dom.contains(event.target) || event.target.closest?.(CONTROLS)) return
    follow(event)
  }
  view.dom.addEventListener('mousedown', onMouseDown, true)
  cleanups.push(() => {
    stop?.()
    view.dom.removeEventListener('mousedown', onMouseDown, true)
  })
  return { follow }
}
