import { useEffect, useRef } from 'react'
import { applyFontSize, normalizeFontSize } from '../settings.js'

// Ctrl + mouse wheel over a document changes its font size (#155; VS Code's
// editor.mouseWheelZoom, Typora): wheel up = 1 px bigger, down = smaller,
// within the 排版 range (12–24 px), the same setting the slider writes. On
// macOS ⌘ works too (VS Code). A small badge shows the size for a moment.
//
// A trackpad pinch also reaches the page as a wheel event with ctrlKey set
// (Chromium), and stays the visual zoom of #180: only a wheel while Control /
// ⌘ is REALLY held (seen as a keydown) changes the font. The image lightbox
// zooms its own picture first (capture phase, preventDefault).
//
// The point under the pointer stays where it is: the scroll position is
// moved by the change in height above it.

const STEP_DELTA = 50 // px of wheel travel per step (a mouse notch is 100+)

function scrollerAt(target) {
  const textarea = target.closest?.('textarea')
  if (textarea) return textarea
  return target.closest?.('.editor-scroll') || null
}

export function useWheelFontSize({ enabled, fontSize, onCommit, isMac }) {
  const sizeRef = useRef(fontSize)
  sizeRef.current = fontSize
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit

  useEffect(() => {
    if (!enabled) return undefined
    const held = { Control: false, Meta: false }
    let live = null // size shown but not yet saved
    let commitTimer = 0
    let travel = 0
    let badge = null
    let badgeTimer = 0

    const onKey = (event) => {
      if (event.key === 'Control' || event.key === 'Meta') held[event.key] = event.type === 'keydown'
      else if (event.type === 'keydown') {
        // A key pressed with the modifier but whose keyup went elsewhere.
        held.Control = event.ctrlKey
        held.Meta = event.metaKey
      }
    }
    const release = () => { held.Control = false; held.Meta = false; travel = 0 }

    const showBadge = (size, area) => {
      if (!badge) {
        badge = document.createElement('div')
        badge.className = 'hm-font-size-badge'
        badge.setAttribute('role', 'status')
        badge.setAttribute('data-font-size-badge', '')
        document.body.appendChild(badge)
      }
      const rect = area.getBoundingClientRect()
      badge.textContent = `${size} px`
      badge.style.left = `${Math.round(rect.left + rect.width / 2)}px`
      badge.style.top = `${Math.round(rect.top + 16)}px`
      badge.classList.add('is-visible')
      clearTimeout(badgeTimer)
      badgeTimer = setTimeout(() => badge?.classList.remove('is-visible'), 900)
    }

    const onWheel = (event) => {
      if (event.defaultPrevented || event.shiftKey || event.altKey) return
      const ctrl = event.ctrlKey && held.Control
      const meta = isMac && event.metaKey && held.Meta
      if (!ctrl && !meta) return
      const area = event.target?.closest?.('.editor-area')
      if (!area) return
      event.preventDefault()
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY
      if (Math.sign(delta) !== Math.sign(travel)) travel = 0
      travel += delta
      if (Math.abs(travel) < STEP_DELTA && Math.abs(delta) < STEP_DELTA) return
      travel = 0
      const current = live ?? sizeRef.current
      const next = normalizeFontSize(current + (delta < 0 ? 1 : -1))
      showBadge(next, area)
      if (next === current) return

      // Keep the line under the pointer in place: the block under it (rich)
      // keeps the same fraction of itself at the pointer; a textarea's text
      // all grows alike, so its scroll ratio is kept.
      const scroller = scrollerAt(event.target)
      const anchor = scroller && scroller.tagName !== 'TEXTAREA'
        ? document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.ProseMirror > *')
        : null
      const anchorRect = anchor?.getBoundingClientRect()
      const fraction = anchorRect?.height ? (event.clientY - anchorRect.top) / anchorRect.height : null
      const before = scroller ? { top: scroller.scrollTop, height: scroller.scrollHeight, y: event.clientY - scroller.getBoundingClientRect().top } : null
      live = next
      applyFontSize(next)
      if (anchor && fraction != null && anchor.isConnected) {
        const rect = anchor.getBoundingClientRect()
        scroller.scrollTop += rect.top + fraction * rect.height - event.clientY
      } else if (scroller && before && before.height > 0) {
        const ratio = (before.top + before.y) / before.height
        scroller.scrollTop = Math.max(0, ratio * scroller.scrollHeight - before.y)
      }
      clearTimeout(commitTimer)
      commitTimer = setTimeout(() => {
        const size = live
        live = null
        if (size != null) commitRef.current?.(size)
      }, 300)
    }

    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    window.addEventListener('blur', release)
    window.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      window.removeEventListener('blur', release)
      window.removeEventListener('wheel', onWheel)
      clearTimeout(badgeTimer)
      if (live != null) commitRef.current?.(live)
      clearTimeout(commitTimer)
      badge?.remove()
    }
  }, [enabled, isMac])
}
