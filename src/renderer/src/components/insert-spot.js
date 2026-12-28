// Where an AI answer goes in the document, and where it went (user
// 2026-12-26: "I don't know where it was inserted"): while the pointer is on
// 插入文档 a line (between blocks) or a caret (inside a text) says "here"; what
// was inserted is tinted for a few seconds, with 撤销 beside it. Drawn over the
// page, never part of the document. The rich editor (editor-insert-spot.js)
// and the source textarea (lib/assistant/source-insert.js) both use it.
const SHOWN_MS = 5000 // a test on a slow machine sets __hmInsertShownMs
const FADE_MS = 500

// `shape`, in pixels from the layer's own corner:
//   { kind: 'line', top, left, width } | { kind: 'caret', top, left, height }
//   { kind: 'block', top, left, width, height } | { kind: 'text', rects: [] }
export function createSpotLayer() {
  const el = document.createElement('div')
  el.className = 'hm-spot-layer'
  el.hidden = true
  let shown = null
  let marks = []
  let chip = null
  let timer = 0

  const hide = () => {
    clearTimeout(timer)
    shown = null
    el.hidden = true
    el.replaceChildren()
  }
  const wait = (ms) => {
    clearTimeout(timer)
    const { onEnd } = shown
    timer = setTimeout(() => {
      el.dataset.fading = 'true'
      timer = setTimeout(onEnd, FADE_MS)
    }, ms)
  }
  const build = (spot) => {
    clearTimeout(timer)
    shown = spot
    delete el.dataset.fading
    el.dataset.mode = spot.mode
    el.replaceChildren()
    marks = []
    chip = document.createElement('div')
    chip.className = 'hm-spot-chip'
    chip.setAttribute('role', 'status')
    chip.append(spot.label)
    if (spot.onUndo) {
      const undo = document.createElement('button')
      undo.type = 'button'
      undo.textContent = spot.undoLabel
      undo.dataset.insertUndo = ''
      // The focus stays in the text.
      undo.addEventListener('mousedown', (event) => { event.preventDefault(); event.stopPropagation() })
      undo.addEventListener('click', (event) => { event.stopPropagation(); spot.onUndo() })
      chip.append(undo)
    }
    if (spot.mode === 'done') {
      chip.addEventListener('pointerenter', () => { clearTimeout(timer); delete el.dataset.fading })
      chip.addEventListener('pointerleave', () => wait(1200))
      wait(globalThis.__hmInsertShownMs || SHOWN_MS)
    }
    el.append(chip)
  }
  const px = (node, box) => { for (const [name, value] of Object.entries(box)) node.style[name] = `${Math.round(value)}px` }

  return {
    el,
    hide,
    draw(spot, shape) {
      if (shown !== spot) build(spot)
      el.hidden = false
      el.dataset.kind = shape.kind
      const boxes = shape.kind === 'text' ? shape.rects : [shape]
      while (marks.length > boxes.length) marks.pop().remove()
      while (marks.length < boxes.length) {
        const mark = document.createElement('i')
        mark.className = 'hm-spot-mark'
        el.insertBefore(mark, chip)
        marks.push(mark)
      }
      boxes.forEach(({ top, left, width = 0, height = 0 }, index) => px(marks[index], { top, left, width, height }))
      const first = boxes[0]
      const last = boxes[boxes.length - 1]
      if (shape.kind === 'text') px(chip, { top: last.top + last.height + 4, left: Math.max(0, Math.min(last.left + last.width, shape.right) - chip.offsetWidth) })
      else if (shape.kind === 'block') px(chip, { top: first.top - 12, left: first.left + first.width - chip.offsetWidth - 8 })
      else if (shape.kind === 'caret') px(chip, { top: first.top + first.height + 4, left: Math.max(0, Math.min(first.left - 10, shape.right - chip.offsetWidth)) })
      else px(chip, { top: first.top - chip.offsetHeight / 2, left: first.left })
    },
    remove() { hide(); el.remove() }
  }
}

// One box per line of text out of the boxes a range answers with.
export function lineBoxes(rects) {
  const lines = []
  for (const { top, bottom, left, right } of rects) {
    if (bottom <= top) continue
    const line = lines.at(-1)
    if (line && top < line.bottom - (line.bottom - line.top) / 2 && bottom > line.top) {
      line.top = Math.min(line.top, top); line.bottom = Math.max(line.bottom, bottom)
      line.left = Math.min(line.left, left); line.right = Math.max(line.right, right)
    } else lines.push({ top, bottom, left, right })
  }
  return lines
}

// Brings what `measure()` answers ({ top, bottom } on screen) into the
// scroller's view: not at all when it is there, its start in the upper part
// when it is longer than the page. `steady`: heights are exact, so it can
// glide; else (parts not laid out yet) it jumps and measures again.
export function revealBox(scroller, measure, { steady = true } = {}) {
  let left = 8
  const step = () => {
    const spot = scroller.isConnected && measure()
    if (!spot) return
    const box = scroller.getBoundingClientRect()
    const height = spot.bottom - spot.top
    const fits = height <= box.height - 96
    if (spot.top >= box.top + 32 && (fits ? spot.bottom <= box.bottom - 40 : spot.top <= box.top + box.height * 0.4)) return
    const by = spot.top - box.top - (fits ? (box.height - height) / 2 : 72)
    const before = scroller.scrollTop
    const glide = steady && Math.abs(by) < box.height * 3 && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches
    scroller.scrollTo({ top: before + by, behavior: glide ? 'smooth' : 'instant' })
    if (!glide && (left -= 1) > 0 && Math.abs(scroller.scrollTop - before) > 1) setTimeout(step, 40)
  }
  step()
}
