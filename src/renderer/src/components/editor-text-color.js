// Text colour (#210): selected text in a chosen colour. The spelling and the
// palette are in lib/text-color.js.
//
// A mark of its own, not an `html_span` (editor-html-span.js): one text holds
// one html_span, so a colour there could not stand on underlined text, a key
// or a Yuque run with a background. The parse is the span one
// (convertHtmlSpans): a pair whose tag only colours becomes an `hmHtmlSpan`
// node with `color`, so everything that reads such a pair's source (reprint,
// alignment, text statistics) knows it already.
//
// One text has one colour. The parse keeps that (a colour inside a colour
// stays raw HTML, as before) and so does the command: the new colour replaces
// the old one, also one set by a tag that does more (`<font style="color:…;
// background-color:…">` keeps its background).
import { $markSchema } from '@milkdown/utils'
import { COLOR_CLOSE_TAG, colorOfOpenTag, colorOpenTag, isTextColor, paletteColor, setsTextColor, withoutTextColor } from '../lib/text-color.js'

const CLOSE_RE = /^<\/(?:span|font)\s*>$/i
const tagOfOpen = (open) => (/^<font/i.test(open) ? 'font' : 'span')

export const textColorSchema = $markSchema('text_color', () => ({
  attrs: {
    open: { default: colorOpenTag('#c62828') },
    close: { default: COLOR_CLOSE_TAG }
  },
  // Typing at the end goes on in the colour (Word, Feishu).
  inclusive: true,
  // Only the editor's own copies; colours of a pasted web page are not taken.
  parseDOM: [{
    tag: 'span[data-hm-html-open], font[data-hm-html-open]',
    priority: 60, // before html_span, which takes the other such tags
    getAttrs: (dom) => {
      const open = dom.getAttribute('data-hm-html-open')
      return colorOfOpenTag(open) ? { open, close: `</${tagOfOpen(open)}>` } : false
    }
  }],
  toDOM: (mark) => {
    const color = colorOfOpenTag(mark.attrs.open)
    const named = paletteColor(color)
    return [tagOfOpen(mark.attrs.open), {
      class: 'hm-html-span hm-text-color',
      // `<font color="d32f2f">` without its # is the same colour to a browser.
      style: `color: ${/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) && /\d/.test(color) ? `#${color}` : color}`,
      'data-hm-html-open': mark.attrs.open,
      ...(named ? { 'data-hm-text-color': named.id } : {})
    }]
  },
  parseMarkdown: {
    match: (node) => node.type === 'hmHtmlSpan' && node.color === true,
    runner: (state, node, markType) => {
      state.openMark(markType, { open: node.open, close: node.close })
      state.next(node.children)
      state.closeMark(markType)
    }
  },
  toMarkdown: {
    match: (mark) => mark.type.name === 'text_color',
    runner: (state, mark) => {
      state.withMark(mark, 'hmHtmlSpan', undefined, {
        tag: tagOfOpen(mark.attrs.open),
        open: mark.attrs.open,
        close: CLOSE_RE.test(mark.attrs.close) ? mark.attrs.close : COLOR_CLOSE_TAG,
        color: true
      })
    }
  }
}))

export const textColorFeatures = [textColorSchema]

const spanWithColor = (node, type) => node.marks.find((mark) => mark.type === type && setsTextColor(mark.attrs.open)) || null

/**
 * A transaction giving the selected text `color` (#rrggbb), or no colour of
 * its own with null. null when the selection holds nothing to change.
 */
export function textColorTransaction(state, color) {
  const type = state.schema.marks.text_color
  const spanType = state.schema.marks.html_span
  if (!type || (color != null && !isTextColor(color))) return null
  const mark = color == null ? null : type.create({ open: colorOpenTag(color), close: COLOR_CLOSE_TAG })
  const tr = state.tr
  for (const { $from, $to } of state.selection.ranges) {
    const from = $from.pos
    const to = $to.pos
    if (from === to) continue
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isInline) return true
      const span = spanType && spanWithColor(node, spanType)
      if (!span) return false
      const start = Math.max(from, pos)
      const end = Math.min(to, pos + node.nodeSize)
      const open = withoutTextColor(span.attrs.open)
      tr.removeMark(start, end, span)
      if (open) tr.addMark(start, end, spanType.create({ ...span.attrs, open }))
      return false
    })
    tr.removeMark(from, to, type)
    if (mark) tr.addMark(from, to, mark)
  }
  return tr.docChanged ? tr : null
}

// The coloured run around the caret: { from, to, color } or null.
function colorRunAt(state, pos) {
  const type = state.schema.marks.text_color
  const $pos = state.doc.resolve(pos)
  const parent = $pos.parent
  if (!type || !parent.inlineContent) return null
  const markOf = (index) => type.isInSet(parent.maybeChild(index)?.marks || [])
  let first = $pos.index()
  let mark = markOf(first)
  if (!mark && first > 0) mark = markOf(first -= 1)
  if (!mark) return null
  let last = first
  while (first > 0 && markOf(first - 1)?.eq(mark)) first -= 1
  while (last < parent.childCount - 1 && markOf(last + 1)?.eq(mark)) last += 1
  let from = $pos.start()
  for (let index = 0; index < first; index += 1) from += parent.child(index).nodeSize
  let to = from
  for (let index = first; index <= last; index += 1) to += parent.child(index).nodeSize
  return { from, to, color: colorOfOpenTag(mark.attrs.open) }
}

/**
 * What the menus show for the selection: `color` = the one colour all of its
 * text has (null: none, or several), `any` = something there has a colour.
 */
export function textColorContext(state) {
  const { selection } = state
  if (selection.empty) {
    const run = colorRunAt(state, selection.head)
    return { color: run?.color || null, any: Boolean(run) }
  }
  const type = state.schema.marks.text_color
  const spanType = state.schema.marks.html_span
  const colors = new Set()
  let any = false
  for (const { $from, $to } of selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (node) => {
      if (!node.isInline) return true
      const mark = type?.isInSet(node.marks)
      if (mark || (spanType && spanWithColor(node, spanType))) any = true
      if (!node.isText || node.text.trim()) colors.add(mark ? colorOfOpenTag(mark.attrs.open).toLowerCase() : '')
      return false
    })
  }
  return { color: colors.size === 1 ? [...colors][0] || null : null, any }
}

/** Colour the selection; with a caret, `null` takes the colour off its run. */
export function applyTextColorInView(view, color) {
  if (!view) return false
  const { state } = view
  let tr = null
  if (state.selection.empty) {
    const run = color == null ? colorRunAt(state, state.selection.head) : null
    if (run) tr = state.tr.removeMark(run.from, run.to, state.schema.marks.text_color).setStoredMarks(null)
  } else tr = textColorTransaction(state, color)
  if (!tr) return false
  view.dispatch(tr)
  view.focus()
  return true
}

// --- A colour of one's own ---------------------------------------------------

const RECENT_KEY = 'horsemd.textColor.recent'
/** The last custom colour picked (#rrggbb), or null. */
export function recentTextColor() {
  try {
    const value = localStorage.getItem(RECENT_KEY)
    return isTextColor(value) && !paletteColor(value) ? value.toLowerCase() : null
  } catch {
    return null
  }
}

/**
 * The system's / Chromium's colour chooser at a place in the window. The menu
 * it was opened from is gone by then, so its input lives in <body>. `onPick`
 * runs once, when the chooser closes with a colour (one undo step).
 */
export function pickCustomTextColor({ x, y, initial, onPick }) {
  document.querySelector('input.hm-text-color-input')?.remove()
  const input = document.createElement('input')
  input.type = 'color'
  input.className = 'hm-text-color-input'
  input.tabIndex = -1
  input.value = isTextColor(initial) ? initial : recentTextColor() || '#c62828'
  input.style.left = `${Math.round(x)}px`
  input.style.top = `${Math.round(y)}px`
  input.addEventListener('change', () => {
    const color = input.value
    input.remove()
    try { localStorage.setItem(RECENT_KEY, color) } catch { /* private mode */ }
    onPick(color)
  }, { once: true })
  document.body.appendChild(input)
  // Chromium places the chooser by where the input was last drawn: opened in
  // the same task it came up at the window's corner.
  let opened = false
  const open = () => {
    if (opened || !input.isConnected) return
    opened = true
    input.click()
  }
  requestAnimationFrame(() => requestAnimationFrame(open))
  setTimeout(open, 150)
}
