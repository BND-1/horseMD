// Writing between two blocks that hold no caret of their own.
//
// User report 2026-12-12: between a code block and the table under it there
// was no way to put a caret — only source mode could add the line. The gap
// between two such blocks (code, table, image, formula, Mermaid, SVG, raw
// HTML, divider…) belongs to neither, so the browser put the caret into the
// table's first cell or, between two code blocks or two images, at the very
// START of the document, where the next letters went.
//
// A click in such a gap now opens an empty line there with the caret in it
// (what the click below the last block has always done); a thin line shows
// the place while the pointer rests there. When one side is a paragraph or a
// heading, the caret goes to that text (Enter there makes the line). The text
// of a quote or a list does not count: it is inside its block, and nothing
// typed there comes to stand between the two (user report 2026-12-14: a click
// between a code block and a quote went into the quote; CKEditor's Magic Line
// takes quotes and lists for such blocks too). A drag from a gap selects
// (editor-drag-select.js). The empty line has no Markdown, so the click alone
// never dirties the document.
//
// Also here: 插入 › 空行（上方）/ 空行（下方）in the right-click menu (Typora:
// Insert Paragraph Before / After), Enter at the very start of a table, which
// moves the table down a line (Word, Google Docs), and Enter on a selected raw
// HTML block.
import { Selection, TextSelection } from '@milkdown/prose/state'

const CLOSED_TYPES = new Set(['code_block', 'table', 'image-block', 'hr', 'frontmatter'])
// The pointer rests this long before the line shows (it crosses gaps all the
// time on its way elsewhere).
const HINT_DELAY_MS = 110

// Takes no caret: the named blocks, any other atom, and a paragraph that is
// one raw HTML block (editor-html-block.js: nothing can stand beside it).
export const isClosed = (node) =>
  CLOSED_TYPES.has(node.type.name) ||
  (node.isBlock && node.isAtom) ||
  (node.isTextblock && node.childCount === 1 && node.firstChild.type.name === 'html')

// What a block shows to the gap under it ('end') or above it ('start'): a
// quote that ends with a code block is closed at its end.
const closedAt = (node, side) => {
  let current = node
  while (current && !isClosed(current)) {
    if (current.isTextblock) return false
    current = side === 'end' ? current.lastChild : current.firstChild
  }
  return true
}

// A paragraph or a heading: a caret in it can make a line beside it.
const isOpenText = (node) => Boolean(node?.isTextblock) && !isClosed(node)

const canInsertAt = (state, pos) => {
  const $pos = state.doc.resolve(pos)
  // Front matter is the first thing in a file or it is not front matter.
  if ($pos.depth === 0 && $pos.nodeAfter?.type.name === 'frontmatter') return false
  return $pos.parent.canReplaceWith($pos.index(), $pos.index(), state.schema.nodes.paragraph)
}

// An empty paragraph at `pos` (between two blocks) with the caret in it.
export function insertEmptyLineAt(view, pos) {
  if (!view.editable || !canInsertAt(view.state, pos)) return false
  const beside = Selection.near(view.state.doc.resolve(pos), -1)
  // The caret beside the new line first, as its own transaction: undo goes
  // back to the selection from before the insert, and the caret was often a
  // page away (see editor-table-insert-buttons.js).
  if (!view.state.selection.eq(beside)) view.dispatch(view.state.tr.setSelection(beside))
  const tr = view.state.tr.insert(pos, view.state.schema.nodes.paragraph.create())
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView())
  view.focus()
  return true
}

// The block a new line goes above / below, for the selection in `state`: the
// closed block around it (a table in a list item), else the top-level block.
export function emptyLineTargets(state) {
  const { $from, $to, node } = state.selection
  let from = null
  let to = null
  if (node?.isBlock) {
    from = $from.pos
    to = $to.pos
  } else {
    for (let depth = $from.sharedDepth($to.pos); depth > 0; depth -= 1) {
      if (!isClosed($from.node(depth)) && depth > 1) continue
      from = $from.before(depth)
      to = $from.after(depth)
      break
    }
  }
  if (from == null) return null
  return { above: canInsertAt(state, from) ? from : null, below: canInsertAt(state, to) ? to : null }
}

export function insertEmptyLine(view, side) {
  const pos = emptyLineTargets(view.state)?.[side]
  return pos == null ? false : insertEmptyLineAt(view, pos)
}

// Enter with the caret at the very start of a table (before the first
// character of its first cell): the table moves down a line and the caret is
// on the new line above it. Everywhere else in a table Enter breaks the line
// in the cell; Shift+Enter does so here too.
export function lineAboveTable(state, dispatch) {
  const { $from, empty } = state.selection
  if (!empty || $from.parentOffset !== 0) return false
  for (let depth = $from.depth - 1; depth >= 0; depth -= 1) {
    if ($from.index(depth) !== 0) return false
    if ($from.node(depth).type.name !== 'table') continue
    const pos = $from.before(depth)
    if (!canInsertAt(state, pos)) return false
    if (dispatch) {
      const tr = state.tr.insert(pos, state.schema.nodes.paragraph.create())
      dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView())
    }
    return true
  }
  return false
}

// Enter on a selected raw HTML block: a line under it, as for a selected image
// or divider (ProseMirror's createParagraphNear). The block is an inline node
// alone in its paragraph, so Enter used to replace it — the HTML was gone.
export function lineBelowSelectedHtml(state, dispatch) {
  const { node, $from } = state.selection
  if (node?.type.name !== 'html' || !isClosed($from.parent)) return false
  const pos = $from.after()
  if (!canInsertAt(state, pos)) return false
  if (dispatch) {
    const tr = state.tr.insert(pos, state.schema.nodes.paragraph.create())
    dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView())
  }
  return true
}

export const boxOf = (element) => {
  const rect = element?.getBoundingClientRect()
  return rect && rect.height > 0 ? rect : null
}

// Where a block visibly starts and ends. Crepe's wrappers are transparent and
// padded: two images stand ~70 px apart on screen and 4 px apart in the DOM.
function visibleEdges(element) {
  let parts = [element]
  if (element.classList.contains('milkdown-image-block')) {
    const caption = element.querySelector('.caption-input')
    parts = [element.querySelector('img'), caption?.value ? caption : null]
  } else if (element.classList.contains('milkdown-code-block')) {
    parts = [...element.children]
  } else if (element.firstElementChild?.classList.contains('hm-html-block')) {
    parts = [element.firstElementChild]
  }
  const boxes = parts.map(boxOf).filter(Boolean)
  const own = boxOf(element)
  if (!boxes.length) return own
  return {
    top: Math.min(...boxes.map((box) => box.top)),
    bottom: Math.max(...boxes.map((box) => box.bottom))
  }
}

// Parts of a block with their own use for a click.
const INTERACTIVE = [
  'button', 'input', 'textarea', 'select', 'a', 'img', 'svg', 'table', 'video', 'audio', 'iframe',
  '.codemirror-host', '.preview-panel', '.tools', '.hm-code-fold-bar', '.hm-html-block',
  '.operation', '.image-resize-handle', '.hm-image-resize-handle', '.handle', '.milkdown-block-handle', '.hm-frontmatter'
].join(',')
const WRAPPERS = '.milkdown-code-block, .milkdown-image-block, .milkdown-table-block'

export function mountBlockGaps({ view, host, scrollEl, cleanups, markUserEdit, reportActiveBlock, followDrag }) {
  const area = scrollEl || host
  const doc = view.dom.ownerDocument
  const win = doc.defaultView

  // The gap at a point: { insert: pos } when neither side is a paragraph or a
  // heading, { text: { pos, side, y } } next to one, null = no gap (or text on
  // both sides: the browser's own placement is right there).
  const gapAt = (event) => {
    let target = event.target
    if (!target?.closest) return null
    if (!view.dom.contains(target)) {
      // The page's own margin above the first block.
      const box = view.dom.getBoundingClientRect()
      const above = target.contains(view.dom) && event.clientY <= box.top + 1 && event.clientX >= box.left && event.clientX <= box.right
      if (!above) return null
      target = view.dom
    }
    const interactive = target.closest(INTERACTIVE)
    if (interactive && interactive !== view.dom && view.dom.contains(interactive)) return null
    const wrapper = target.closest(WRAPPERS)
    const raw = !wrapper && target.matches('p') && target.firstElementChild?.classList.contains('hm-html-block') ? target : null
    const container = (wrapper || raw)?.parentElement || target
    const y = event.clientY
    // The first child that ends below the pointer (hidden ones — folded
    // sections — have no box: the next one with a box decides).
    const children = container.children
    let low = 0
    let high = children.length
    while (low < high) {
      const middle = (low + high) >> 1
      let probe = middle
      while (probe < high && !boxOf(children[probe])) probe += 1
      if (probe === high || visibleEdges(children[probe]).bottom >= y) high = middle
      else low = probe + 1
    }
    let next = low
    while (next < children.length && !boxOf(children[next])) next += 1
    if (next >= children.length || visibleEdges(children[next]).top <= y) return null
    let pos
    try { pos = view.posAtDOM(container, next) } catch { return null }
    const $pos = view.state.doc.resolve(pos)
    if ($pos.parent.inlineContent || !$pos.nodeAfter || view.nodeDOM(pos) !== children[next]) return null
    const before = $pos.nodeBefore
    // Above the first block of a quote / list item there is its own edge.
    if (!before && $pos.depth > 0) return null
    let previous = next - 1
    while (previous >= 0 && view.nodeDOM(pos - (before?.nodeSize || 0)) !== children[previous]) previous -= 1
    const previousElement = before ? children[previous] : null
    // A folded section lies in between.
    if (before && (!previousElement || !boxOf(previousElement))) return null
    if (!isOpenText(before) && !isOpenText($pos.nodeAfter) && canInsertAt(view.state, pos)) {
      // The line is drawn in the middle of what is seen between them.
      const below = visibleEdges(children[next]).top
      const above = previousElement ? visibleEdges(previousElement).bottom : below - 24
      return { insert: pos, line: (above + below) / 2, box: children[next].getBoundingClientRect() }
    }
    // Between two list items there is no place for a paragraph either.
    const closedBefore = !before || closedAt(before, 'end')
    if (closedBefore === closedAt($pos.nodeAfter, 'start')) return null
    return closedBefore
      ? { text: { pos, side: 1, y: visibleEdges(children[next]).top + 12 } }
      : { text: { pos, side: -1, y: visibleEdges(previousElement).bottom - 12 } }
  }

  // The place in the text beside a gap: under / over the pointer, else the
  // text's end / start.
  const textSelectionFor = ({ pos, side, y }, x) => {
    const { doc: document } = view.state
    const $pos = document.resolve(pos)
    const from = side < 0 ? pos - $pos.nodeBefore.nodeSize : pos
    const to = side < 0 ? pos : pos + $pos.nodeAfter.nodeSize
    const hit = view.posAtCoords({ left: x, top: y })
    if (hit && hit.pos > from && hit.pos < to) {
      const near = Selection.near(document.resolve(hit.pos), side)
      if (near instanceof TextSelection && near.from > from && near.to < to) return near
    }
    return Selection.near($pos, side)
  }

  // --- the line that shows where a click writes ---
  const layer = doc.createElement('div')
  layer.className = 'hm-block-gap-layer'
  const hint = doc.createElement('div')
  hint.className = 'hm-block-gap-line'
  hint.dataset.show = 'false'
  layer.appendChild(hint)
  view.dom.parentElement?.appendChild(layer)
  let hintTimer = 0
  const hideHint = () => {
    win.clearTimeout(hintTimer)
    hintTimer = 0
    hint.dataset.show = 'false'
    view.dom.classList.remove('hm-in-block-gap')
  }
  const showHint = (gap) => {
    const base = layer.getBoundingClientRect()
    Object.assign(hint.style, {
      left: `${Math.round(gap.box.left - base.left)}px`,
      top: `${Math.round(gap.line - 1 - base.top)}px`,
      width: `${Math.round(gap.box.width)}px`
    })
    hint.dataset.show = 'true'
  }
  const onPointerMove = (event) => {
    if (event.pointerType !== 'mouse' || event.buttons || !view.editable) return hideHint()
    const gap = gapAt(event)
    // The table's own「+」is at this spot.
    const tableButton = view.dom.parentElement?.querySelector('.hm-table-insert[data-show="true"]')
    if (gap?.insert == null || tableButton) return hideHint()
    view.dom.classList.add('hm-in-block-gap')
    if (hint.dataset.show === 'true') return showHint(gap)
    win.clearTimeout(hintTimer)
    hintTimer = win.setTimeout(() => { if (!view.isDestroyed) showHint(gap) }, HINT_DELAY_MS)
  }

  // --- the click ---
  const onMouseDown = (event) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    if (view.composing || event.defaultPrevented) return
    const gap = gapAt(event)
    if (!gap) return
    // Prevented, the press is no longer ProseMirror's nor the browser's
    // (either would put the caret in the table or at the document's start);
    // it still bubbles, so open menus close.
    event.preventDefault()
    hideHint()
    if (gap.text) {
      view.dispatch(view.state.tr.setSelection(textSelectionFor(gap.text, event.clientX)))
      view.focus()
      reportActiveBlock?.()
    }
    followDrag(event, {
      anchor: gap.text ? { pos: gap.text.pos, side: gap.text.side, near: view.state.selection.anchor } : { pos: gap.insert },
      owned: true,
      onClick: () => {
        if (gap.insert == null || !view.editable) return
        markUserEdit?.()
        if (insertEmptyLineAt(view, gap.insert)) reportActiveBlock?.()
      }
    })
  }

  // Capture: before ProseMirror's and the node views' own handlers.
  area.addEventListener('mousedown', onMouseDown, true)
  area.addEventListener('pointermove', onPointerMove, { passive: true })
  area.addEventListener('pointerleave', hideHint)
  area.addEventListener('scroll', hideHint, { passive: true })
  area.addEventListener('keydown', hideHint, true)
  cleanups.push(() => {
    hideHint()
    area.removeEventListener('mousedown', onMouseDown, true)
    area.removeEventListener('pointermove', onPointerMove)
    area.removeEventListener('pointerleave', hideHint)
    area.removeEventListener('scroll', hideHint)
    area.removeEventListener('keydown', hideHint, true)
    layer.remove()
  })
}
