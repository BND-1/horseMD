// Scrolling a program that takes the mouse (herdr, Claude Code, vim), as fast
// as in Ghostty. xterm counts a trackpad's distance at 0.3 and sends ONE wheel
// report per event however far it went: a swipe moved a fraction of what the
// fingers did and a fast one no further than a slow one. Ghostty counts it
// twice and reports every row.
const TRACKPAD = 2
const NOTCH_ROWS = 3
// macOS speeds a mouse wheel up itself: a single slow notch arrives as 0.1 of
// one, which Chromium makes this many pixels.
const SLOW_NOTCH = 4.000244140625

// Pixels in, whole rows out; the rest is kept for the next event.
export function wheelRows() {
  let rest = 0
  return (deltaY, cellHeight, zoom = 1) => {
    if (!deltaY || !(cellHeight > 0)) return 0
    if (Math.abs(Math.abs(deltaY * zoom) - SLOW_NOTCH) < 1e-4) { rest = 0; return Math.sign(deltaY) * NOTCH_ROWS }
    rest += deltaY * TRACKPAD / cellHeight
    const rows = Math.trunc(rest)
    rest -= rows
    return rows
  }
}

// macOS only: elsewhere a notch is one report, as in Windows Terminal.
export function attachTerminalWheel(term, { cellHeight, zoom }) {
  const count = wheelRows()
  const ours = new WeakSet()
  // What xterm's own scrollback makes of a trackpad, brought to the same speed.
  term.options.scrollSensitivity = 1.6
  term.attachCustomWheelEventHandler((event) => {
    if (ours.has(event) || event.ctrlKey || event.shiftKey || event.deltaMode || !event.deltaY) return true
    const toProgram = !['none', 'x10'].includes(term.modes.mouseTrackingMode)
    if (!toProgram && term.buffer.active.type === 'normal') return true
    const rows = Math.max(-term.rows, Math.min(term.rows, count(event.deltaY, cellHeight(), zoom())))
    const { clientX, clientY, altKey, metaKey } = event
    // One event of one line each: xterm writes them the way the program asked.
    for (let i = Math.abs(rows); i > 0; i -= 1) {
      const row = new WheelEvent('wheel', { deltaY: Math.sign(rows), deltaMode: 1, clientX, clientY, altKey, metaKey, cancelable: true })
      ours.add(row)
      term.element.dispatchEvent(row)
    }
    event.preventDefault()
    event.stopPropagation()
    return false
  })
}
