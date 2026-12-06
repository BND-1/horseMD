// Image resize helpers:
// 1. Enhance `.milkdown-image-block` with left/right/corner drag handles and
//    a live percentage/dimension badge, while keeping Crepe's native bottom
//    `.image-resize-handle` intact and respecting `data-hm-align`.
// 2. Programmatically set an image's `ratio` (used by handles and context menu).
// 3. Keep rendered heights in sync with ProseMirror `ratio` on undo/redo.
import { Plugin } from '@milkdown/kit/prose/state'

const MIN_RATIO = 0.1
const MAX_RATIO = 3
const MIN_DIM_PX = 48
const SNAP_TO_ONE_DELTA = 0.03

export const IMAGE_RESIZE_PRESETS = [0.25, 0.5, 0.75, 1]

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))
const roundRatio = (value) => Math.round(clamp(value, MIN_RATIO, MAX_RATIO) * 100) / 100

// Compute the baseline height Crepe's ImageViewer uses for ratio === 1.
function ensureOriginHeight(img) {
  const existing = Number(img?.dataset?.origin)
  if (Number.isFinite(existing) && existing > 0) return existing
  const block = img?.closest?.('.milkdown-image-block')
  const naturalWidth = img?.naturalWidth || 0
  const naturalHeight = img?.naturalHeight || 0
  if (!block || !naturalWidth || !naturalHeight) return null
  const maxWidth = block.getBoundingClientRect().width
  if (!maxWidth) return null
  const origin = naturalWidth < maxWidth
    ? naturalHeight
    : maxWidth * (naturalHeight / naturalWidth)
  if (!Number.isFinite(origin) || origin <= 0) return null
  img.dataset.origin = origin.toFixed(2)
  return origin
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
    const origin = ensureOriginHeight(img)
    if (origin) {
      const h = (origin * ratio).toFixed(2)
      img.dataset.height = h
      img.style.height = `${h}px`
    }
  }
  markUserEdit?.()
  if (resolved.kind === 'block') {
    const current = Number(resolved.node.attrs.ratio ?? 1)
    if (Math.abs(current - ratio) < 0.001) return { ok: true, ratio }
    const tr = view.state.tr.setNodeMarkup(resolved.pos, undefined, {
      ...resolved.node.attrs,
      ratio
    })
    view.dispatch(tr)
    return { ok: true, ratio }
  }
  const blockType = view.state.schema.nodes['image-block']
  if (!blockType) return { ok: false }
  const nextNode = blockType.create({
    src: resolved.node.attrs.src || '',
    alt: resolved.node.attrs.alt || '',
    caption: resolved.node.attrs.title || '',
    ratio
  })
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

function attachHandlesToWrapper(wrapper) {
  if (!wrapper || wrapper.dataset.hmResizeEnhanced === '1') return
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
    badge.textContent = formatBadgeText(ratio, rect.width, rect.height)
    badge.classList.add('is-visible')
  }

  const hideBadge = (wrapper) => {
    const badge = wrapper?.querySelector?.('.hm-image-resize-badge')
    if (badge) badge.classList.remove('is-visible')
  }

  const onPointerDown = (event) => {
    if (event.button !== 0 || isReadOnly?.()) return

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
        const origin = ensureOriginHeight(img)
        const current = Number(img.dataset.height) || img.getBoundingClientRect().height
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

    const originHeight = ensureOriginHeight(img)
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
      const h = (originHeight * latestRatio).toFixed(2)
      img.dataset.height = h
      img.style.height = `${h}px`
      showBadge(wrapper, latestRatio, img)
    }

    const finish = (commit) => {
      stopActive()
      if (commit) setImageRatio(view, img, latestRatio, { markUserEdit })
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

// Keep rendered `.milkdown-image-block` heights in sync with ProseMirror's
// `ratio` attr after undo/redo, context-menu presets, or programmatic updates
// (Crepe's ImageViewer only reads `ratio` once inside img `onLoad`).
export function createImageResizeSyncPlugin() {
  return new Plugin({
    view: () => ({
      update(view, prevState) {
        if (prevState.doc === view.state.doc) return
        view.state.doc.descendants((node, pos) => {
          if (node.type.name !== 'image-block') return
          const domNode = view.nodeDOM(pos)
          const block = domNode instanceof HTMLElement
            ? (domNode.matches('.milkdown-image-block') ? domNode : domNode.querySelector?.('.milkdown-image-block'))
            : null
          const wrapper = block?.querySelector?.(':scope > .image-wrapper')
          if (!wrapper || wrapper.classList.contains('is-resizing')) return
          const img = wrapper.querySelector('img')
          if (!img) return
          const origin = ensureOriginHeight(img)
          if (!origin) return
          const ratio = Number(node.attrs.ratio ?? 1)
          if (!Number.isFinite(ratio) || ratio <= 0) return
          const expected = origin * ratio
          const current = Number(img.dataset.height) || parseFloat(img.style.height) || 0
          if (Math.abs(current - expected) > 1) {
            const h = expected.toFixed(2)
            img.dataset.height = h
            img.style.height = `${h}px`
          }
        })
      }
    })
  })
}
