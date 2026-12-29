// 替换原句 / 撤销 of a note's new text in a textarea (source mode, plain text);
// the rich editor: components/editor-note-edits.js.
import { textareaRangeRects } from '../../textarea-metrics.js'

// What stands in a table line, a list item or a quote stays one line there.
function fitted(value, start, text) {
  if (!text.includes('\n')) return text
  const line = value.slice(value.lastIndexOf('\n', start - 1) + 1, start)
  if (/^\s*\|/.test(line)) return text.replace(/\s*\n\s*/g, '<br>')
  return /^\s*(?:>|[-*+]\s|\d+[.)]\s|#{1,6}\s)|^\s+$/.test(line) ? text.replace(/\s*\n\s*/g, ' ') : text
}

// One step for all of it, so that one ⌘Z takes it back.
// `edits`: [{ start, end, text }], in any order. → the ranges written.
export function replaceInSource(textarea, edits) {
  const sorted = [...edits].sort((a, b) => a.start - b.start)
  const { value } = textarea
  const from = sorted[0].start
  const to = sorted.at(-1).end
  let text = ''
  let at = from
  const ranges = []
  for (const edit of sorted) {
    text += value.slice(at, edit.start)
    const put = fitted(value, edit.start, edit.text)
    ranges.push({ ...edit, start: from + text.length, end: from + text.length + put.length })
    text += put
    at = edit.end
  }
  textarea.focus({ preventScroll: true })
  textarea.setSelectionRange(from, to)
  if (!document.execCommand(text ? 'insertText' : 'delete', false, text)) return null
  const [first] = ranges
  textarea.setSelectionRange(first.end, first.end)
  const [rect] = textareaRangeRects(textarea, first.start, first.end)
  if (rect && (rect.top < textarea.scrollTop + 24 || rect.bottom > textarea.scrollTop + textarea.clientHeight - 40)) textarea.scrollTop = rect.top - textarea.clientHeight / 3
  return ranges
}
