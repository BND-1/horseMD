// Image resize helpers:
// 1. Enhance `.milkdown-image-block` with left/right/corner drag handles and
//    a live percentage/dimension badge, while keeping Crepe's native bottom
//    `.image-resize-handle` intact and respecting `data-hm-align`.
// 2. Programmatically set an image's `ratio` (used by handles and context menu).
// The size on screen is app.css's: the wrapper's `--hm-img-w` (natural width)
// and `--hm-img-r` (ratio), set by the node view (vite.milkdown-fixes.mjs) —
// right at every column width, after undo and under 界面缩放 without any code.
import { imageBlockAttrs } from './editor-image-markdown.js'

const MIN_RATIO = 0.1
const MAX_RATIO = 3
const MIN_DIM_PX = 48
const SNAP_TO_ONE_DELTA = 0.03

export const IMAGE_RESIZE_PRESETS = [0.25, 0.5, 0.75, 1]

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const roundRatio = (value) => Math.round(clamp(value, MIN_RATIO, MAX_RATIO) * 100) / 100

// 界面缩放 (settings.js applyUiZoom): the page zoom would draw a picture's own
// pixels larger, but the document keeps its size (app.css divides the font and
// width by the zoom), so a picture's natural size counts divided by it too, as
// in app.css. The inline style is read: no style recalculation.
export const documentZoom = () =>
  Number(globalThis.document?.documentElement?.style.getPropertyValue('--hm-ui-zoom')) || 1

// The height the picture has now at ratio 1: its own size, or the column's
// width when it is wider (app.css does the same for what is on screen).
function fullHeight(img) {
  const column = img?.closest?.('.milkdown-image-block')?.getBoundingClientRect().width
  if (!column || !img.naturalWidth || !img.naturalHeight) return null
  return Math.min(img.naturalWidth / documentZoom(), column) * (img.naturalHeight / img.naturalWidth)
}

function showRatio(img, ratio) {
  img.closest('.image-wrapper')?.style.setProperty('--hm-img-r', String(ratio))
}

function resolveImageNode(view, element) {
  if (!view || !element) return null
  const block = element.closest?.('.milkdown-image-block')
  if (block && view.dom.contains(block)) {
    try {
      const pos = view.posAtDOM(block, 0)
      const candidates = [pos, pos - 1]
      for (const candidate of candidates) {
        if (candidate < 0 || candidate >= view.state.doc.content.size) continue
        const node = view.state.doc.nodeAt(candidate)
        if (node?.type?.name === 'image-block') return { kind: 'block', pos: candidate, node }
      }
      const $pos = view.state.doc.resolve(Math.min(Math.max(pos, 0), view.state.doc.content.size))
      if ($pos.nodeAfter?.type?.name === 'image-block') {
        return { kind: 'block', pos: $pos.pos, node: $pos.nodeAfter }
      }
      if ($pos.nodeBefore?.type?.name === 'image-block') {
        return { kind: 'block', pos: $pos.pos - $pos.nodeBefore.nodeSize, node: $pos.nodeBefore }
      }
    } catch {
      /* ignore DOM resolution errors */
    }
  }
  const img = element.closest?.('img')
  if (!img || !view.dom.contains(img)) return null
  try {
    const pos = view.posAtDOM(img, 0)
    const $pos = view.state.doc.resolve(Math.min(Math.max(pos, 0), view.state.doc.content.size))
    const parent = $pos.parent
    if (
      parent?.type?.name === 'paragraph' &&
      parent.childCount === 1 &&
      parent.firstChild?.type?.name === 'image' &&
      // A linked / bold / highlighted image keeps its marks only as an
      // inline image: an image block has no marks, and converting one lost
      // the link (`[![](a.png)](url)` alone on a line).
      parent.firstChild.marks.length === 0 &&
      $pos.depth >= 1
    ) {
      const grandParent = $pos.node($pos.depth - 1)
      const index = $pos.index($pos.depth - 1)
      const blockType = view.state.schema.nodes['image-block']
      if (blockType && grandParent.canReplaceWith(index, index + 1, blockType)) {
        return {
          kind: 'lone-inline',
          pos: $pos.before($pos.depth),
          end: $pos.after($pos.depth),
          node: parent.firstChild
        }
      }
    }
  } catch {
    /* ignore */
  }
  return null
}

export function getImageResizeState(view, element) {
  const resolved = resolveImageNode(view, element)
  if (!resolved) return null
  const ratio = resolved.kind === 'block' ? Number(resolved.node.attrs.ratio ?? 1) : 1
  return {
    resizable: true,
    ratio: Number.isFinite(ratio) && ratio > 0 ? ratio : 1
  }
}

export function setImageRatio(view, element, nextRatio, { markUserEdit } = {}) {
  const resolved = resolveImageNode(view, element)
  if (!resolved) return { ok: false }
  const ratio = roundRatio(nextRatio)
  const img = element.closest?.('.milkdown-image-block')?.querySelector?.('img') || element.closest?.('img')
  if (img && resolved.kind === 'block') {
    showRatio(img, ratio)
  }
  markUserEdit?.()
  if (resolved.kind === 'block') {
    const current = Number(resolved.node.attrs.ratio ?? 1)
    if (Math.abs(current - ratio) < 0.001) return { ok: true, ratio }
    const tr = view.state.tr.setNodeAttribute(resolved.pos, 'ratio', ratio)
    view.dispatch(tr)
    return { ok: true, ratio }
  }
  const blockType = view.state.schema.nodes['image-block']
  if (!blockType) return { ok: false }
  // The same attrs reading the written Markdown gives (alt → caption when
  // there is no title), like the alignment split (editor-image-align.js).
  const { src, alt, title } = resolved.node.attrs
  const nextNode = blockType.create({ ...imageBlockAttrs({ url: src, alt, title }), ratio })
  const tr = view.state.tr.replaceWith(resolved.pos, resolved.end, nextNode)
  view.dispatch(tr)
  return { ok: true, ratio }
}

function formatBadgeText(ratio, width, height) {
  const pct = `${Math.round(ratio * 100)}%`
  const w = Math.round(width)
  const h = Math.round(height)
  return w > 0 && h > 0 ? `${pct} · ${w}×${h}` : pct
}

// The editor gives every <img> a vertical margin (app.css, a custom theme
// may change it), so the wrapper is taller than the picture: the corner
// handle and the badge are placed from the picture's bottom edge, not the
// wrapper's (they sat ~20 px below the picture).
function syncImageInset(wrapper) {
  const img = wrapper?.querySelector?.(':scope > img') || wrapper?.querySelector?.('img')
  if (!img) return
  const inset = getComputedStyle(img).marginBottom || '0px'
  if (wrapper.style.getPropertyValue('--hm-img-inset-b') !== inset) {
    wrapper.style.setProperty('--hm-img-inset-b', inset)
  }
  if (wrapper.classList.contains('is-resizing')) return
  // On a small picture the buttons go above it, and one the handles would
  // cover has none: a click has to reach the picture (it opens it).
  const { width, height } = img.getBoundingClientRect()
  wrapper.classList.toggle('is-small', width > 0 && (width < 160 || height < 72))
  wrapper.classList.toggle('is-tiny', width > 0 && (width < 48 || height < 48))
}

function attachHandlesToWrapper(wrapper) {
  if (!wrapper) return
  syncImageInset(wrapper)
  if (wrapper.dataset.hmResizeEnhanced === '1') return
  wrapper.dataset.hmResizeEnhanced = '1'
  const specs = [
    ['left', 'hm-image-resize-handle is-left'],
    ['right', 'hm-image-resize-handle is-right'],
    ['corner', 'hm-image-resize-handle is-corner']
  ]
  for (const [edge, className] of specs) {
    const handle = document.createElement('div')
    handle.className = className
    handle.dataset.hmResizeEdge = edge
    handle.setAttribute('aria-hidden', 'true')
    wrapper.appendChild(handle)
  }
  const badge = document.createElement('div')
  badge.className = 'hm-image-resize-badge'
  badge.setAttribute('aria-hidden', 'true')
  wrapper.appendChild(badge)
}

export function mountImageResizeEnhancer({ view, markUserEdit, isReadOnly, cleanups }) {
  const dom = view?.dom
  if (!dom) return

  const scan = () => {
    dom.querySelectorAll('.milkdown-image-block > .image-wrapper').forEach(attachHandlesToWrapper)
  }
  scan()
  // Theme / layout settings can change the picture's margin after mount:
  // measure again when the pointer comes over an image (handles show then).
  const onPointerOver = (event) => {
    const wrapper = event.target?.closest?.('.milkdown-image-block > .image-wrapper')
    if (wrapper && dom.contains(wrapper)) syncImageInset(wrapper)
  }
  dom.addEventListener('pointerover', onPointerOver)
  cleanups?.push?.(() => dom.removeEventListener('pointerover', onPointerOver))

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const added of mutation.addedNodes) {
        if (!(added instanceof HTMLElement)) continue
        if (added.matches?.('.milkdown-image-block > .image-wrapper')) {
          attachHandlesToWrapper(added)
        } else if (added.querySelectorAll) {
          added.querySelectorAll('.milkdown-image-block > .image-wrapper').forEach(attachHandlesToWrapper)
        }
      }
    }
  })
  observer.observe(dom, { childList: true, subtree: true })

  let activeCleanup = null
  const stopActive = () => {
    if (activeCleanup) {
      activeCleanup()
      activeCleanup = null
    }
  }

  const showBadge = (wrapper, ratio, img) => {
    const badge = wrapper?.querySelector?.('.hm-image-resize-badge')
    if (!badge || !img) return
    const rect = img.getBoundingClientRect()
    // The size the picture has in the document (at 100 %), as the font size
    // setting counts it.
    badge.textContent = formatBadgeText(ratio, rect.width * documentZoom(), rect.height * documentZoom())
    badge.classList.add('is-visible')
  }

  const hideBadge = (wrapper) => {
    const badge = wrapper?.querySelector?.('.hm-image-resize-badge')
    if (badge) badge.classList.remove('is-visible')
  }

  const onPointerDown = (event) => {
    if (event.pointerType === 'touch' || event.button !== 0 || isReadOnly?.()) return

    // Native Crepe bottom handle: don't interfere with Crepe's own drag logic;
    // just show the live percentage/dimension badge while dragging.
    const nativeHandle = event.target.closest?.('.image-resize-handle')
    if (nativeHandle && dom.contains(nativeHandle)) {
      const wrapper = nativeHandle.closest('.image-wrapper')
      const img = wrapper?.querySelector('img')
      if (!wrapper || !img) return
      stopActive()
      wrapper.classList.add('is-resizing')
      const updateNativeBadge = () => {
        const origin = fullHeight(img)
        const current = img.getBoundingClientRect().height
        if (origin && current) showBadge(wrapper, current / origin, img)
      }
      updateNativeBadge()
      const onMove = () => requestAnimationFrame(updateNativeBadge)
      const onUp = () => stopActive()
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp, true)
      window.addEventListener('pointercancel', onUp, true)
      activeCleanup = () => {
        wrapper.classList.remove('is-resizing')
        hideBadge(wrapper)
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp, true)
        window.removeEventListener('pointercancel', onUp, true)
      }
      return
    }

    // Custom side / corner handles.
    const customHandle = event.target.closest?.('.hm-image-resize-handle')
    if (!customHandle || !dom.contains(customHandle)) return
    const edge = customHandle.dataset.hmResizeEdge
    const wrapper = customHandle.closest('.image-wrapper')
    const block = wrapper?.closest('.milkdown-image-block')
    const img = wrapper?.querySelector('img')
    if (!edge || !wrapper || !block || !img) return

    const originHeight = fullHeight(img)
    const rect = img.getBoundingClientRect()
    if (!originHeight || !rect.width || !rect.height) return

    event.preventDefault()
    event.stopPropagation()
    stopActive()

    const startX = event.clientX
    const startY = event.clientY
    const startWidth = rect.width
    const startHeight = rect.height
    const aspect = startWidth / startHeight
    const blockWidth = block.getBoundingClientRect().width || startWidth
    const maxWidth = Math.max(blockWidth, startWidth)
    const minHeight = Math.min(MIN_DIM_PX, originHeight)
    const minWidth = Math.min(MIN_DIM_PX, minHeight * aspect)
    const maxHeight = Math.min(originHeight * MAX_RATIO, maxWidth / aspect)

    let latestRatio = roundRatio(startHeight / originHeight)
    wrapper.classList.add('is-resizing')
    showBadge(wrapper, latestRatio, img)

    const align = block.getAttribute('data-hm-align') || 'center'
    const widthFactor = align === 'center' ? 2 : 1
    const onMove = (moveEvent) => {
      moveEvent.preventDefault()
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY

      let targetHeight
      if (edge === 'left' || edge === 'right') {
        // Centered images grow symmetrically (2*dx); left/right aligned images anchor one edge (1*dx).
        const deltaW = (edge === 'right' ? dx : -dx) * widthFactor
        const nextWidth = clamp(startWidth + deltaW, minWidth, maxWidth)
        targetHeight = nextWidth / aspect
      } else {
        // Bottom-right corner: follow whichever axis moved proportionally more.
        const scaleX = (startWidth + dx * widthFactor) / startWidth
        const scaleY = (startHeight + dy) / startHeight
        const scale = Math.abs(scaleX - 1) >= Math.abs(scaleY - 1) ? scaleX : scaleY
        targetHeight = startHeight * scale
      }

      targetHeight = clamp(targetHeight, minHeight, maxHeight)
      let ratio = targetHeight / originHeight
      if (!moveEvent.altKey && Math.abs(ratio - 1) <= SNAP_TO_ONE_DELTA) {
        ratio = 1
        targetHeight = originHeight
      }
      latestRatio = roundRatio(ratio)
      showRatio(img, latestRatio)
      showBadge(wrapper, latestRatio, img)
    }

    const finish = (commit) => {
      stopActive()
      if (commit) {
        setImageRatio(view, img, latestRatio, { markUserEdit })
        return
      }
      const state = getImageResizeState(view, img)
      if (state) showRatio(img, state.ratio)
    }
    const onUp = () => finish(true)
    const onCancel = () => finish(false)

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    activeCleanup = () => {
      wrapper.classList.remove('is-resizing')
      hideBadge(wrapper)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  }

  dom.addEventListener('pointerdown', onPointerDown, true)
  cleanups.push(() => {
    stopActive()
    observer.disconnect()
    dom.removeEventListener('pointerdown', onPointerDown, true)
  })
}
