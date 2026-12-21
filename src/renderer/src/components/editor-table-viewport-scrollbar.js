// A viewport-pinned horizontal scrollbar for wide tables.
//
// Crepe renders every Markdown table inside its own `.table-wrapper` with
// `overflow-x: auto`. That wrapper is as tall as the whole table, so the native
// horizontal scrollbar sits below the LAST row. In a tall table that bar can be
// thousands of pixels away from the rows on screen: the reader can only reach it
// by scrolling all the way to the bottom of the table, which loses the row they
// wanted to read. Narrow/medium/wide page widths make it worse because less of
// a wide table fits into the writing column (full width only hides the symptom
// by showing a few more columns).
//
// While the native bar is outside the editor viewport, mirror it into a small
// floating bar pinned to the bottom of the visible editor area. Dragging the
// mirror writes `scrollLeft` back to the real wrapper, so selections, column
// resizing, and the existing scroll-restoration logic are untouched. When the
// table's last row (and therefore its native bar) scrolls into view the mirror
// steps aside, so there is never a duplicate scrollbar.

const MIN_THUMB_WIDTH = 40
const MIN_TRACK_WIDTH = 120
const BAR_HEIGHT = 12
const BOTTOM_GAP = 6

const clamp = (value, min, max) => Math.min(Math.max(value, min), max)

// Phones have none: a finger pans a table from any row, and a bar pinned to
// the bottom of the screen would only cover the text above the keyboard (the
// image resize handles are left out there for the same reason). The phone
// layout (`.app.is-mobile`) hides it too.
const onPhone = () => {
  const platform = window.api?.platform
  return platform === 'ios' || platform === 'android'
}

export function mountTableViewportScrollbar({ host, scrollEl, cleanups }) {
  if (!scrollEl || onPhone()) return

  const bar = document.createElement('div')
  bar.className = 'hm-table-viewport-scrollbar'
  bar.dataset.state = 'hidden'
  bar.setAttribute('aria-hidden', 'true')
  const track = document.createElement('div')
  track.className = 'hm-table-viewport-scrollbar-track'
  const thumb = document.createElement('div')
  thumb.className = 'hm-table-viewport-scrollbar-thumb'
  track.appendChild(thumb)
  bar.appendChild(track)
  document.body.appendChild(bar)

  // Live collections: Crepe replaces table node views on structural edits, and
  // these stay current without a whole-document querySelectorAll per frame.
  const tableWrappers = host.getElementsByClassName('table-wrapper')
  const htmlBlocks = host.getElementsByClassName('hm-html-block')

  let active = null
  let dragging = null
  let raf = 0

  const hide = () => {
    if (bar.dataset.state === 'hidden') return
    bar.dataset.state = 'hidden'
    active = null
  }

  const findTarget = () => {
    const sr = scrollEl.getBoundingClientRect()
    if (sr.height < 60) return null
    const centerY = sr.top + sr.height / 2
    let best = null

    const consider = (wrapper) => {
      const maxScroll = wrapper.scrollWidth - wrapper.clientWidth
      if (maxScroll <= 1 || wrapper.offsetParent === null) return
      const wr = wrapper.getBoundingClientRect()
      if (wr.bottom <= sr.top + 2 || wr.top >= sr.bottom - 2) return
      // The native bar belongs to the wrapper's bottom edge. If that edge is
      // on screen the reader can already drag it; do not duplicate it.
      const nativeBarTop = wr.bottom - Math.max(0, wrapper.offsetHeight - wrapper.clientHeight)
      if (nativeBarTop >= sr.top && nativeBarTop <= sr.bottom) return
      const left = Math.max(wr.left, sr.left)
      const right = Math.min(wr.right, sr.right)
      if (right - left < MIN_TRACK_WIDTH) return
      const distance = wr.top <= centerY && wr.bottom >= centerY
        ? 0
        : Math.abs((wr.top + wr.bottom) / 2 - centerY)
      if (!best || distance < best.distance) {
        best = { wrapper, left, right, sr, distance }
      }
    }

    for (const wrapper of tableWrappers) consider(wrapper)
    for (const block of htmlBlocks) consider(block)
    return best
  }

  const syncThumb = () => {
    if (!active) return
    const { wrapper, trackWidth, thumbWidth } = active
    const maxScroll = Math.max(1, wrapper.scrollWidth - wrapper.clientWidth)
    const travel = Math.max(1, trackWidth - thumbWidth)
    const offset = clamp(wrapper.scrollLeft / maxScroll, 0, 1) * travel
    thumb.style.transform = `translateX(${Math.round(offset)}px)`
  }

  const show = (target) => {
    const { wrapper, left, right, sr } = target
    const barWidth = Math.round(right - left)
    // The bar has 2px of horizontal padding; the thumb travels inside the track.
    const trackWidth = Math.max(1, barWidth - 4)
    const thumbWidth = Math.min(
      trackWidth,
      Math.max(MIN_THUMB_WIDTH, Math.round(trackWidth * wrapper.clientWidth / Math.max(1, wrapper.scrollWidth)))
    )
    active = { ...target, trackWidth, thumbWidth }
    thumb.style.width = `${thumbWidth}px`
    bar.style.left = `${Math.round(left)}px`
    bar.style.width = `${barWidth}px`
    bar.style.top = `${Math.round(sr.bottom - BAR_HEIGHT - BOTTOM_GAP)}px`
    bar.dataset.state = 'visible'
    syncThumb()
  }

  const update = () => {
    raf = 0
    if (dragging) return
    if (!host.isConnected || host.offsetParent === null ||
      host.closest('.app')?.classList.contains('is-mobile') ||
      document.body.classList.contains('hm-table-auto-wrap') ||
      (!tableWrappers.length && !htmlBlocks.length)) {
      hide()
      return
    }
    const target = findTarget()
    if (!target) {
      hide()
      return
    }
    show(target)
  }

  const schedule = () => {
    if (raf) return
    raf = requestAnimationFrame(update)
  }

  const onPointerDown = (event) => {
    if (!active || bar.dataset.state !== 'visible' || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const { wrapper } = active
    const maxScroll = Math.max(1, wrapper.scrollWidth - wrapper.clientWidth)
    const trackRect = track.getBoundingClientRect()
    const thumbRect = thumb.getBoundingClientRect()
    const travel = Math.max(1, trackRect.width - thumbRect.width)
    let startScroll = wrapper.scrollLeft
    const onThumb = event.clientX >= thumbRect.left && event.clientX <= thumbRect.right
    if (!onThumb) {
      const next = (event.clientX - trackRect.left - thumbRect.width / 2) / travel * maxScroll
      startScroll = clamp(next, 0, maxScroll)
      wrapper.scrollLeft = startScroll
    }
    dragging = { pointerId: event.pointerId, startX: event.clientX, startScroll, travel, maxScroll, wrapper }
    bar.dataset.state = 'dragging'
    try { bar.setPointerCapture(event.pointerId) } catch { /* pointer already gone */ }
    syncThumb()
  }

  const onPointerMove = (event) => {
    if (!dragging || event.pointerId !== dragging.pointerId) return
    event.preventDefault()
    const next = dragging.startScroll +
      (event.clientX - dragging.startX) / dragging.travel * dragging.maxScroll
    dragging.wrapper.scrollLeft = clamp(next, 0, dragging.maxScroll)
    syncThumb()
  }

  const onPointerEnd = (event) => {
    if (!dragging || event.pointerId !== dragging.pointerId) return
    dragging = null
    try { bar.releasePointerCapture(event.pointerId) } catch { /* pointer already gone */ }
    bar.dataset.state = active ? 'visible' : 'hidden'
    schedule()
  }

  const onWheel = (event) => {
    if (!active) return
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
      ? event.deltaX
      : (event.shiftKey ? event.deltaY : 0)
    if (!horizontal) return
    event.preventDefault()
    active.wrapper.scrollLeft += horizontal
    syncThumb()
  }

  const onScroll = () => {
    syncThumb()
    schedule()
  }

  bar.addEventListener('pointerdown', onPointerDown)
  bar.addEventListener('pointermove', onPointerMove)
  bar.addEventListener('pointerup', onPointerEnd)
  bar.addEventListener('pointercancel', onPointerEnd)
  bar.addEventListener('wheel', onWheel, { passive: false })
  scrollEl.addEventListener('scroll', schedule, { passive: true })
  host.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', schedule)
  // Tab switches and source/rich mode changes hide a pane without firing a
  // scroll or resize on it. A pointerdown or keydown always precedes them.
  document.addEventListener('pointerdown', schedule, true)
  document.addEventListener('keydown', schedule, true)

  let resizeObserver = null
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(schedule)
    resizeObserver.observe(host)
    resizeObserver.observe(scrollEl)
  }
  const observer = new MutationObserver(schedule)
  observer.observe(host, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['style', 'class', 'data-colwidth', 'colspan']
  })

  cleanups.push(() => {
    if (raf) cancelAnimationFrame(raf)
    resizeObserver?.disconnect()
    observer.disconnect()
    bar.removeEventListener('pointerdown', onPointerDown)
    bar.removeEventListener('pointermove', onPointerMove)
    bar.removeEventListener('pointerup', onPointerEnd)
    bar.removeEventListener('pointercancel', onPointerEnd)
    bar.removeEventListener('wheel', onWheel)
    scrollEl.removeEventListener('scroll', schedule)
    host.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', schedule)
    document.removeEventListener('pointerdown', schedule, true)
    document.removeEventListener('keydown', schedule, true)
    bar.remove()
  })

  schedule()
}
