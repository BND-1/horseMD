const MIRROR_STYLES = [
  'direction', 'unicode-bidi', 'font-family', 'font-size', 'font-weight', 'font-style',
  'letter-spacing', 'line-height', 'padding-top', 'padding-right',
  'padding-bottom', 'padding-left', 'border-top-width', 'border-right-width',
  'border-bottom-width', 'border-left-width', 'box-sizing', 'white-space',
  'word-wrap', 'word-break', 'overflow-wrap', 'tab-size', 'text-indent', 'width'
]

export const syncTextareaMirrorStyle = (textarea, mirror) => {
  const cs = textarea.ownerDocument.defaultView.getComputedStyle(textarea)
  let css = ''
  for (const name of MIRROR_STYLES) css += `${name}:${cs.getPropertyValue(name)};`
  mirror.style.cssText = `${css}position:absolute;visibility:hidden;white-space:pre-wrap;top:0;left:0;`
  // Computed width includes the textarea's vertical scrollbar, while the
  // mirror has no scrollbar. Match the real client box explicitly or a ~10px
  // width error compounds into many wrapped-line errors in long documents.
  const px = (name) => parseFloat(cs.getPropertyValue(name)) || 0
  mirror.style.width = cs.boxSizing === 'border-box'
    ? `${textarea.clientWidth + px('border-left-width') + px('border-right-width')}px`
    : `${Math.max(0, textarea.clientWidth - px('padding-left') - px('padding-right'))}px`
  return cs
}

// The box of the character at `offset` in a mirror's text node (which ends in
// a U+200B, so there is one at the end of the text too). Its left edge is
// where the browser draws the caret for that offset. A COLLAPSED range must
// not be used for this: Chromium answers with the end of the previous line
// for an empty line and for the start of a soft-wrapped row (2026-12-12: the
// drawn source caret stayed put on the first Enter at a paragraph's end).
export const mirrorCharRect = (range, text, offset) => {
  const data = text.data
  let start = Math.max(0, Math.min(offset, data.length - 1))
  const isLow = (index) => { const c = data.charCodeAt(index); return c >= 0xdc00 && c <= 0xdfff }
  if (start > 0 && isLow(start)) start -= 1
  range.setStart(text, start)
  range.setEnd(text, Math.min(data.length, start + (isLow(start + 1) ? 2 : 1)))
  return range.getClientRects()[0] || range.getBoundingClientRect()
}

const createMirror = (textarea) => {
  const doc = textarea.ownerDocument
  const mirror = doc.createElement('div')
  syncTextareaMirrorStyle(textarea, mirror)
  doc.body.appendChild(mirror)
  return mirror
}

export const textareaOffsetY = (textarea, offset) => {
  const mirror = createMirror(textarea)
  try {
    const value = textarea.value || ''
    const text = textarea.ownerDocument.createTextNode(value + '\u200b')
    mirror.appendChild(text)
    const range = textarea.ownerDocument.createRange()
    return mirrorCharRect(range, text, Math.min(offset, value.length)).top - mirror.getBoundingClientRect().top
  } finally {
    mirror.remove()
  }
}

export const textareaOffsetAtScrollTop = (textarea) => {
  if (!textarea) return 0
  const value = textarea.value || ''
  const targetY = Math.max(0, textarea.scrollTop)
  if (!value || targetY <= 0) return 0
  const mirror = createMirror(textarea)
  try {
    const text = textarea.ownerDocument.createTextNode(value + '\u200b')
    mirror.appendChild(text)
    const range = textarea.ownerDocument.createRange()
    const baseTop = mirror.getBoundingClientRect().top
    const yAt = (offset) => mirrorCharRect(range, text, offset).top - baseTop
    let low = 0
    let high = value.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (yAt(mid) < targetY) low = mid + 1
      else high = mid
    }
    return low
  } finally {
    mirror.remove()
  }
}

// The y of many offsets in one mirror layout (offsets in textarea order).
export const textareaOffsetsY = (textarea, offsets) => {
  const mirror = createMirror(textarea)
  try {
    const value = textarea.value || ''
    const text = textarea.ownerDocument.createTextNode(value + '​')
    mirror.appendChild(text)
    const range = textarea.ownerDocument.createRange()
    const baseTop = mirror.getBoundingClientRect().top
    return offsets.map((offset) => mirrorCharRect(range, text, Math.min(offset, value.length)).top - baseTop)
  } finally {
    mirror.remove()
  }
}

// The boxes of the text from one offset to another (a caret's line when they
// are the same), from the corner of the textarea's content.
export const textareaRangeRects = (textarea, from, to) => {
  const mirror = createMirror(textarea)
  try {
    const value = textarea.value || ''
    const text = textarea.ownerDocument.createTextNode(value + '\u200b')
    mirror.appendChild(text)
    const range = textarea.ownerDocument.createRange()
    const base = mirror.getBoundingClientRect()
    let rects
    if (to > from) {
      range.setStart(text, from)
      range.setEnd(text, Math.min(to, value.length))
      rects = [...range.getClientRects()]
    } else {
      const { top, bottom, left } = mirrorCharRect(range, text, Math.min(from, value.length))
      rects = [{ top, bottom, left, right: left }]
    }
    return rects.map(({ top, bottom, left, right }) => ({ top: top - base.top, bottom: bottom - base.top, left: left - base.left, right: right - base.left }))
  } finally {
    mirror.remove()
  }
}
