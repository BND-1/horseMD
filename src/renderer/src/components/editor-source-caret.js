import { mirrorCharRect, syncTextareaMirrorStyle } from '../textarea-metrics.js'

// A thicker, taller caret for the source-mode textarea.
//
// Native textarea carets can't be thickened via CSS (`caret-color` only sets
// color), so we hide the native caret (caret-color: transparent on .source-editor
// while this is active) and draw our own: a 3px-wide blinking bar positioned at
// the caret's pixel coordinates.
//
// Position is computed with the classic "mirror div" technique: an invisible
// clone of the textarea (same font/padding/client width/wrapping) contains one
// text node, and the caret is the left edge of the character after it
// (mirrorCharRect) — exactly where Chromium draws its own. At a soft wrap one
// offset is two places (the end of a row and the start of the next), and a
// textarea does not say which one its caret is at; what the user did last
// decides (see `preferEnd`).
//
// Robustness: any sync error hides the bar for that frame (the user briefly sees
// no caret, never a misplaced one). On detach the native caret is restored.
const CARET_WIDTH = 3 // px (native is ~1px)

export function attachSourceCaret(textarea) {
  if (!textarea) return () => {}
  const doc = textarea.ownerDocument

  const bar = doc.createElement('div')
  bar.className = 'hm-source-caret'
  bar.style.display = 'none'
  doc.body.appendChild(bar)

  const mirror = doc.createElement('div')
  mirror.className = 'hm-source-caret-mirror'
  const mirrorText = doc.createTextNode('\u200b')
  mirror.appendChild(mirrorText)
  doc.body.appendChild(mirror)
  const range = doc.createRange()

  let mirroredValue = null

  const syncMirrorText = () => {
    const val = textarea.value
    if (val !== mirroredValue) {
      mirrorText.data = val + '\u200b'
      mirroredValue = val
    }
    return val
  }

  // Which side of a soft wrap the caret is on. `intent` is the last thing the
  // user did; the answer is kept while the caret stays at that offset.
  let intent = null
  let drawn = null
  let side = null
  const preferEnd = (offset, val, previousTop, nextTop, height) => {
    if (side && side.offset === offset && side.val === val && side.intent === intent) return side.end
    let end = false
    if (intent?.type === 'end') end = true
    else if (intent?.type === 'row') {
      // A click, or ↑ / ↓: the row nearest to where that went.
      const middle = intent.middle - textarea.scrollTop
      end = Math.abs(previousTop + height / 2 - middle) < Math.abs(nextTop + height / 2 - middle)
    }
    side = { offset, val, intent, end }
    return end
  }
  const onPointer = (event) => {
    intent = { type: 'row', middle: event.clientY + textarea.scrollTop }
  }
  const onKeyIntent = (event) => {
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
    const toEnd = event.key === 'End' || (event.key === 'ArrowRight' && event.metaKey) ||
      (event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'e')
    const vertical = (event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.metaKey && !event.ctrlKey && !event.altKey
    if (toEnd) intent = { type: 'end' }
    else if (vertical && drawn) {
      const line = parseFloat(doc.defaultView.getComputedStyle(textarea).lineHeight) || drawn.line
      intent = { type: 'row', middle: drawn.middle + (event.key === 'ArrowUp' ? -line : line) }
    } else intent = null
  }

  let raf = 0
  let fallbackTimer = 0
  let browserCaret = false
  const hide = () => { bar.style.display = 'none' }

  const sync = () => {
    if (fallbackTimer) doc.defaultView.clearTimeout(fallbackTimer)
    fallbackTimer = 0
    raf = 0
    try {
      // Text from right to left (#218): where a caret goes between the two
      // directions only the browser knows, so it draws its own.
      const native = textarea.hasAttribute('dir') && textarea.dir !== 'ltr'
      if (native !== browserCaret) {
        browserCaret = native
        textarea.classList.toggle('hm-source-caret-on', !native)
      }
      if (native || doc.activeElement !== textarea) return hide()
      const start = textarea.selectionStart
      const end = textarea.selectionEnd
      // Only show for a collapsed caret (a selection range has no blinking caret).
      if (start !== end) return hide()
      const cs = syncTextareaMirrorStyle(textarea, mirror)
      const val = syncMirrorText()
      const offset = Math.max(0, Math.min(start, val.length))
      const baseRect = mirror.getBoundingClientRect()
      const taRect = textarea.getBoundingClientRect()
      // Mirror → screen, accounting for the textarea's own scroll.
      const dx = taRect.left - baseRect.left - textarea.scrollLeft
      const dy = taRect.top - baseRect.top - textarea.scrollTop
      const next = mirrorCharRect(range, mirrorText, offset)
      let x = next.left
      let y = next.top
      if (offset > 0 && val[offset - 1] !== '\n') {
        const previous = mirrorCharRect(range, mirrorText, offset - 1)
        if (next.top - previous.top > 1 && preferEnd(offset, val, previous.top + dy, next.top + dy, next.height)) {
          x = previous.right
          y = previous.top
        }
      }
      // A space at a wrap hangs outside the text box; the caret does not.
      const right = baseRect.left + mirror.clientLeft + mirror.clientWidth - (parseFloat(cs.paddingRight) || 0)
      const screenX = Math.min(x, right) + dx
      const screenY = y + dy
      drawn = { middle: screenY + textarea.scrollTop + next.height / 2, line: next.height }
      const fontPx = parseFloat(cs.fontSize) || 14
      const linePx = parseFloat(cs.lineHeight) || fontPx * 1.75
      const halfLead = Math.max(0, (linePx - fontPx) / 2)
      const caretHeight = linePx + 4
      const caretTop = screenY - halfLead - 2
      const inset = 2
      if (screenX < taRect.left + inset || screenX > taRect.right + CARET_WIDTH ||
          caretTop + caretHeight < taRect.top + inset || caretTop > taRect.bottom - inset) {
        return hide()
      }
      // A wide custom caret must sit wholly *before* the character boundary.
      // Centering a 3px bar on the boundary paints over the first glyph (most
      // noticeable at the beginning of a non-empty line) and makes a real
      // offset-0 selection look as though it is after the first character.
      const left = Math.round(screenX - CARET_WIDTH) + 'px'
      const top = Math.round(caretTop) + 'px'
      // A caret that moved is visible at once (as the native one), not only
      // when the blink comes round.
      if (bar.style.display === 'none' || bar.style.left !== left || bar.style.top !== top) {
        for (const animation of bar.getAnimations?.() || []) animation.currentTime = 0
      }
      bar.style.left = left
      bar.style.top = top
      bar.style.width = `${CARET_WIDTH}px`
      bar.style.height = Math.round(caretHeight) + 'px'
      bar.style.display = ''
    } catch {
      hide()
    }
  }

  const schedule = () => {
    if (!raf) raf = doc.defaultView.requestAnimationFrame(sync)
    // Electron throttles rAF when a test/background window is occluded. Do not
    // let a pending frame permanently block later click/scroll synchronization.
    if (!fallbackTimer) {
      fallbackTimer = doc.defaultView.setTimeout(() => {
        fallbackTimer = 0
        if (raf) doc.defaultView.cancelAnimationFrame(raf)
        raf = 0
        sync()
      }, 80)
    }
  }

  const events = ['input', 'click', 'keydown', 'keyup', 'select', 'scroll', 'focus', 'blur', 'hm-direction']
  events.forEach((e) => textarea.addEventListener(e, schedule, { passive: true }))
  textarea.addEventListener('mousedown', onPointer)
  textarea.addEventListener('mouseup', onPointer)
  textarea.addEventListener('keydown', onKeyIntent)
  doc.defaultView.addEventListener('resize', schedule)
  const resizeObserver = new doc.defaultView.ResizeObserver(schedule)
  resizeObserver.observe(textarea)
  // Also re-sync on any selectionchange (covers arrow-key moves without a dedicated event).
  doc.addEventListener('selectionchange', schedule)

  // Hide the native caret while we're drawing ours.
  textarea.classList.add('hm-source-caret-on')
  schedule()
  // The vertical scrollbar can claim width after the textarea's first layout.
  // Re-measure across settling frames so a restored caret is correct before the
  // user clicks or types.
  const settleTimers = [0, 100, 400].map((delay) => doc.defaultView.setTimeout(schedule, delay))

  return () => {
    if (raf) doc.defaultView.cancelAnimationFrame(raf)
    if (fallbackTimer) doc.defaultView.clearTimeout(fallbackTimer)
    settleTimers.forEach((timer) => doc.defaultView.clearTimeout(timer))
    events.forEach((e) => textarea.removeEventListener(e, schedule))
    textarea.removeEventListener('mousedown', onPointer)
    textarea.removeEventListener('mouseup', onPointer)
    textarea.removeEventListener('keydown', onKeyIntent)
    doc.defaultView.removeEventListener('resize', schedule)
    resizeObserver.disconnect()
    doc.removeEventListener('selectionchange', schedule)
    textarea.classList.remove('hm-source-caret-on')
    bar.remove()
    mirror.remove()
  }
}
