// 插入文档 of a chat answer in a textarea (source mode, plain text): the same
// marks as in the rich editor (components/editor-insert-spot.js). The answer
// goes exactly where the caret is; an answer of several lines or a block gets
// the blank lines Markdown needs around it.
import { createSpotLayer, lineBoxes } from '../../components/insert-spot.js'
import { textareaRangeRects } from '../../textarea-metrics.js'

const BLOCK = /\n|^(?:#{1,6} |[-*+] |\d+[.)] |>|```|~~~|\||\$\$)/
const START = /^(?:---\n[^]*?\n---[ \t]*(?=\n|$))?\s*(?:#{1,6}|[-*+>]|\d+[.)])?\s*$/

// → { where: 'caret' | 'end', at, text, from, to }: `text` goes in at `at`,
// the answer itself is `from` … `to` afterwards. A caret at either end that
// nobody put there (`touched`) is no place: the end of the text is. The start
// counts up to the first line's text, where a switch from rich mode leaves it.
export function planSourceInsert({ value, selectionEnd }, markdown, touched) {
  const answer = markdown.trim()
  const placed = touched || (selectionEnd < value.length && !START.test(value.slice(0, selectionEnd)))
  const at = placed ? selectionEnd : value.length
  const before = value.slice(0, at)
  const after = value.slice(at)
  const breaks = (text) => (text.match(/\n/g) || []).length
  let lead = ''
  let tail = ''
  if (!placed || BLOCK.test(answer)) {
    if (before.trim()) lead = '\n'.repeat(Math.max(0, 2 - breaks(before.match(/\s*$/)[0])))
    if (after.trim()) tail = '\n'.repeat(Math.max(0, 2 - breaks(after.match(/^\s*/)[0])))
    else if (!after && value.endsWith('\n')) tail = '\n'
  }
  const from = at + lead.length
  return { where: placed ? 'caret' : 'end', at, text: lead + answer + tail, from, to: from + answer.length }
}

let current = null

function mark(textarea, look, from, to, stays) {
  current?.close()
  const frame = document.createElement('div')
  frame.className = 'hm-spot-frame'
  const layer = createSpotLayer()
  frame.append(layer.el)
  document.body.append(frame)
  let rects = null
  let width = 0
  const place = () => {
    if (!textarea.isConnected || !stays()) { close(); return }
    const box = textarea.getBoundingClientRect()
    if (!rects || width !== textarea.clientWidth) { rects = lineBoxes(textareaRangeRects(textarea, from, to)); width = textarea.clientWidth }
    Object.assign(frame.style, { top: `${box.top}px`, left: `${box.left}px`, width: `${textarea.clientWidth}px`, height: `${textarea.clientHeight}px` })
    layer.el.style.transform = `translateY(${-textarea.scrollTop}px)`
    const boxes = rects.map(({ top, bottom, left, right }) => ({ top, left, width: right - left, height: bottom - top }))
    const right = textarea.clientWidth - 12
    if (look.mode === 'preview') layer.draw(look, { kind: 'caret', ...boxes[0], right })
    else if (boxes.length > 1) {
      const pad = parseFloat(getComputedStyle(textarea).paddingLeft) || 0
      const top = boxes[0].top - 2
      layer.draw(look, { kind: 'block', top, left: Math.max(4, pad - 12), width: textarea.clientWidth - 2 * Math.max(4, pad - 12), height: boxes.at(-1).top + boxes.at(-1).height + 2 - top })
    } else layer.draw(look, { kind: 'text', rects: boxes, right })
  }
  const resize = new ResizeObserver(place)
  const close = () => {
    if (current?.close === close) current = null
    resize.disconnect()
    textarea.removeEventListener('scroll', place)
    textarea.removeEventListener('input', place)
    layer.remove()
    frame.remove()
  }
  look.onEnd = close
  current = { mode: look.mode, close, place }
  textarea.addEventListener('scroll', place)
  textarea.addEventListener('input', place)
  resize.observe(textarea)
  place()
  return rects
}

const sideOf = (textarea, rects) => (rects.at(-1).bottom < textarea.scrollTop ? 'above' : rects[0].top > textarea.scrollTop + textarea.clientHeight ? 'below' : '')

export function previewSourceInsert(textarea, markdown, { touched, label }) {
  const { where, at } = planSourceInsert(textarea, markdown, touched)
  const { value } = textarea
  return { where, side: sideOf(textarea, mark(textarea, { mode: 'preview', label }, at, at, () => textarea.value === value)) }
}

export function clearSourcePreview() {
  if (current?.mode === 'preview') current.close()
}

export function insertIntoSource(textarea, markdown, { touched, label, undoLabel, onStale }) {
  const { at, text, from, to } = planSourceInsert(textarea, markdown, touched)
  textarea.focus({ preventScroll: true })
  textarea.setSelectionRange(at, at)
  if (!document.execCommand('insertText', false, text)) return false
  textarea.setSelectionRange(to, to)
  const { value } = textarea
  const same = () => textarea.value === value
  const onUndo = () => {
    if (!same()) { onStale?.(); return }
    current?.close()
    textarea.focus({ preventScroll: true })
    document.execCommand('undo')
  }
  const rects = mark(textarea, { mode: 'done', label, undoLabel, onUndo }, from, to, same)
  const top = rects[0].top
  const height = rects.at(-1).bottom - top
  const room = textarea.clientHeight
  const fits = height <= room - 96
  // After the browser has brought its caret (the answer's end) into view.
  const reveal = () => {
    const y = top - textarea.scrollTop
    if (y >= 24 && (fits ? y + height <= room - 40 : y <= room * 0.4)) return
    textarea.scrollTop = top - (fits ? (room - height) / 2 : 72)
    current?.place() // with the page, not a frame after it
  }
  reveal()
  setTimeout(() => { if (same()) reveal() }, 60)
  return true
}
