// Heading level hint (#140; Bear, MarkText, iA Writer): while the caret is in
// a heading, a small「H1」…「H6」 sits in the leading gutter beside its first
// line. View-only: nothing reaches the Markdown, the document or the history.
//
// The first try (0.1.4 – 0.6.4, removed in 0.6.5) was a position: fixed tag
// placed from React state: it trailed behind every scroll (measured at most
// every 200 ms), sat on top of the block handle, labelled every paragraph
// 「正文」 and forced a layout per keystroke. This one is an overlay after
// the editor DOM, like the heading fold toggles: it scrolls with the text, is
// measured once per frame only when the caret's heading, the document or the
// editor's size changed, never covers the block handle (it steps aside while
// the handle is shown on its line), and draws nothing on a paragraph. Never
// a ::before on the heading itself: Typora themes number and decorate
// headings with exactly those pseudo-elements.
import { isRtl } from './editor-text-direction.js'
import { Plugin, PluginKey } from '@milkdown/prose/state'

export const headingLevelKey = new PluginKey('HM_HEADING_LEVEL')

const LAYER_CLASS = 'hm-level-layer'
const BADGE_CLASS = 'hm-level-badge'
const GAP = 8 // px between the badge and the text

let enabled = true
const views = new Set()

// Settings › 编辑器 › 显示标题级别 (useSharedPrefs keeps it in step).
export function setHeadingLevelHint(value) {
  const next = value !== false
  if (next === enabled) return
  enabled = next
  for (const schedule of views) schedule()
}

// The heading (any depth: a list item or a quote can hold one) holding the
// whole selection, or null. A selection reaching outside it shows nothing.
export function headingAtSelection(state) {
  const { $from, $to } = state.selection
  if (!$from.parent.isTextblock || $from.parent.type.name !== 'heading') return null
  if ($to.parent !== $from.parent || $to.start() !== $from.start()) return null
  return { pos: $from.before(), level: Number($from.parent.attrs.level) || 1 }
}

const COARSE = () =>
  ['ios', 'android'].includes(globalThis.window?.api?.platform) ||
  Boolean(globalThis.window?.matchMedia?.('(pointer: coarse)').matches && !globalThis.window?.matchMedia?.('(pointer: fine)').matches)

export function createHeadingLevelPlugin() {
  return new Plugin({
    key: headingLevelKey,
    view(editorView) {
      const root = editorView.dom.parentElement
      const layer = document.createElement('div')
      layer.className = LAYER_CLASS
      layer.setAttribute('aria-hidden', 'true')
      const badge = document.createElement('span')
      badge.className = BADGE_CLASS
      badge.hidden = true
      layer.appendChild(badge)
      root?.appendChild(layer)

      let raf = 0
      let destroyed = false
      let shownPos = -1
      let observedHeading = null
      let handle = null
      let lastEditable = editorView.editable

      const hide = () => {
        shownPos = -1
        if (!badge.hidden) badge.hidden = true
        if (observedHeading) {
          resize?.unobserve(observedHeading)
          observedHeading = null
        }
      }

      // Crepe's block handle lives in the same gutter. While it is shown on
      // the badge's line, the badge steps aside (the handle is what the
      // pointer went there for).
      const findHandle = () => {
        if (handle?.isConnected) return handle
        handle = root?.querySelector('.milkdown-block-handle') || null
        if (handle) handleObserver?.observe(handle, { attributes: true, attributeFilter: ['data-show', 'style'] })
        return handle
      }
      const coveredByHandle = (top, bottom) => {
        const el = findHandle()
        if (!el || el.dataset.show !== 'true') return false
        const r = el.getBoundingClientRect()
        return r.height > 0 && r.bottom > top && r.top < bottom
      }

      const render = () => {
        raf = 0
        if (destroyed || !root) return
        const at = enabled && !COARSE() && editorView.editable && editorView.hasFocus() ? headingAtSelection(editorView.state) : null
        const el = at ? editorView.nodeDOM(at.pos) : null
        if (!at || !(el instanceof HTMLElement) || !el.isConnected) return hide()
        let line
        try {
          // The caret rectangle at the heading's start = its first line, also
          // for an empty heading (a new document's title placeholder).
          line = editorView.coordsAtPos(at.pos + 1, 1)
        } catch {
          return hide()
        }
        const box = el.getBoundingClientRect()
        if (!box.height) return hide()
        // Beside the top-level block holding the heading: the heading itself,
        // or the list / quote it is in (never over a bullet or a quote bar).
        // Not the editor's own box: a Typora theme pads #write.
        let block = el
        while (block.parentElement && block.parentElement !== editorView.dom) block = block.parentElement
        const blockBox = block.parentElement === editorView.dom ? block.getBoundingClientRect() : box
        const rtl = isRtl(el)
        const layerRect = layer.getBoundingClientRect()
        const label = `H${at.level}`
        if (badge.textContent !== label) badge.textContent = label
        if (badge.dataset.level !== String(at.level)) badge.dataset.level = String(at.level)
        // Its right edge; in the other gutter where the text starts there.
        const right = rtl
          ? Math.max(blockBox.right, box.right, line.right) + GAP + badge.offsetWidth
          : Math.min(blockBox.left, box.left, line.left) - GAP
        const midY = (line.top + line.bottom) / 2
        const left = `${Math.round(right - layerRect.left)}px`
        const top = `${Math.round(midY - layerRect.top)}px`
        if (badge.style.left !== left) badge.style.left = left
        if (badge.style.top !== top) badge.style.top = top
        const covered = coveredByHandle(line.top, line.bottom)
        if (badge.dataset.covered !== String(covered)) badge.dataset.covered = String(covered)
        if (badge.hidden) badge.hidden = false
        shownPos = at.pos
        if (observedHeading !== el) {
          if (observedHeading) resize?.unobserve(observedHeading)
          observedHeading = el
          resize?.observe(el)
        }
      }
      const schedule = () => {
        if (!raf && !destroyed) raf = requestAnimationFrame(render)
      }

      // The editor's height (content above loading, folds, width, fonts) and
      // the heading's own box move the line the badge stands beside.
      const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null
      resize?.observe(editorView.dom)
      const handleObserver = typeof MutationObserver === 'function' ? new MutationObserver(() => { if (shownPos >= 0) schedule() }) : null
      const onFocusChange = () => schedule()
      editorView.dom.addEventListener('focus', onFocusChange)
      editorView.dom.addEventListener('blur', onFocusChange)
      window.addEventListener('resize', schedule)
      views.add(schedule)
      // Nothing is measured until the caret moves or the editor takes the
      // focus: no layout read on the way to a document's first paint.

      return {
        update(view, prevState) {
          const sel = view.state.selection
          if (view.editable !== lastEditable) {
            lastEditable = view.editable
            return schedule()
          }
          if (sel === prevState.selection && view.state.doc === prevState.doc && shownPos < 0) return
          // Typing in the shown heading: the first line only moves when the
          // document changed; a selection inside the same heading moves nothing.
          if (view.state.doc === prevState.doc && shownPos >= 0) {
            const at = headingAtSelection(view.state)
            if (at && at.pos === shownPos) return
          }
          schedule()
        },
        destroy() {
          destroyed = true
          views.delete(schedule)
          if (raf) cancelAnimationFrame(raf)
          resize?.disconnect()
          handleObserver?.disconnect()
          editorView.dom.removeEventListener('focus', onFocusChange)
          editorView.dom.removeEventListener('blur', onFocusChange)
          window.removeEventListener('resize', schedule)
          layer.remove()
        }
      }
    }
  })
}
