// Right-click on an image (Typora parity; user request 2026-12-01: "like
// Typora, right-clicking an image should offer things like jumping to where
// it is stored"). The editor context menu gets an image group:
//   复制图片            — the picture itself (Chromium's Copy image, main
//                         `image:copyAt`; any loaded image);
//   复制图片路径 / 链接  — a local file's native path, a web image's URL;
//   打开图片位置         — the file selected in Finder / Explorer (Typora's
//                         Open Image Location); local files only;
//   用默认应用打开 /
//   在浏览器中打开       — the system's image viewer, or the browser;
//   图片另存为…          — a save dialog (Typora's Save Resources As…).
// None of them changes the document, so they show in reading mode too.
import { copyToClipboard, fireToast } from '../ui.js'
import { getImageResizeState } from './editor-image-resize.js'

const SKIP = '.caption-input, .operation, .operation-item, .image-resize-handle, .hm-image-resize-handle, button, input, textarea'

const kindOf = (url) => {
  if (/^file:/i.test(url)) return 'file'
  if (/^https?:/i.test(url)) return 'web'
  if (/^data:image\//i.test(url)) return 'data'
  return null
}

// The image under a right-click, or null.
export function imageMenuContext(target, root, view = null) {
  if (!target?.closest || target.closest(SKIP)) return null
  const image = target.closest('img') || target.closest('.image-wrapper')?.querySelector?.('img')
  if (!image || !root?.contains(image)) return null
  const url = image.currentSrc || image.src || ''
  const kind = kindOf(url)
  if (!kind) return null
  return {
    element: image,
    url,
    kind,
    // An image on its own line can be aligned, and an image inside a
    // paragraph made one (editor-image-align.js `alignTargetOf`).
    block: image.closest('.milkdown-image-block, .milkdown-image-inline'),
    loaded: image.complete && image.naturalWidth > 0,
    resize: view ? getImageResizeState(view, image) : null
  }
}

// A point of the image inside the window (copyImageAt hit-tests there).
function visiblePoint(element) {
  const r = element.getBoundingClientRect()
  const left = Math.max(r.left, 0)
  const right = Math.min(r.right, window.innerWidth)
  const top = Math.max(r.top, 0)
  const bottom = Math.min(r.bottom, window.innerHeight)
  if (right - left < 1 || bottom - top < 1) return null
  return { x: (left + right) / 2, y: (top + bottom) / 2 }
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()))

export async function runImageMenuAction(action, context, t) {
  const api = window.api || {}
  const { url, kind, element } = context
  if (action === 'copy') {
    // The menu and its backdrop must be gone from that point first.
    await nextFrame()
    await nextFrame()
    if (!element.isConnected) return
    element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    const point = visiblePoint(element)
    const ok = point && await api.imageCopyAt?.(point.x, point.y)
    fireToast(t(ok ? 'imageMenu.copied' : 'imageMenu.copyFailed'))
    return
  }
  if (action === 'copyPath') {
    const text = kind === 'file' ? await api.imageFilePath?.(url) : url
    if (text) await copyToClipboard(text, t(kind === 'file' ? 'imageMenu.pathCopied' : 'imageMenu.linkCopied'))
    return
  }
  if (action === 'reveal') {
    const result = await api.imageReveal?.(url)
    if (!result?.ok) fireToast(t('imageMenu.missing', { path: result?.path || url }))
    return
  }
  if (action === 'open') {
    if (kind === 'web') {
      api.openExternal?.(url)
      return
    }
    const result = await api.openFileUrl?.(url)
    if (result && !result.ok) {
      const path = await api.imageFilePath?.(url)
      fireToast(t('imageMenu.openFailed', { path: path || url }))
    }
    return
  }
  if (action === 'saveAs') {
    const result = await api.imageSaveAs?.(url)
    if (result?.ok) fireToast(t('imageMenu.saved', { path: result.path }))
    else if (result?.error === 'missing') fireToast(t('imageMenu.missing', { path: result.path || url }))
    else if (result && !result.canceled) fireToast(t('imageMenu.saveFailed', { msg: result.error || '' }))
  }
}

// The items for a context: [action, short, label key, enabled].
export function imageMenuItems(context) {
  if (!context) return []
  const local = context.kind === 'file'
  return [
    ['copy', '⧉', 'imageMenu.copy', context.loaded],
    ['copyPath', '/', local ? 'imageMenu.copyPath' : 'imageMenu.copyLink', context.kind !== 'data'],
    ...(local ? [['reveal', '◎', 'imageMenu.reveal', true]] : []),
    ...(context.kind === 'data' ? [] : [['open', '↗', local ? 'imageMenu.open' : 'imageMenu.openBrowser', true]]),
    ['saveAs', '↓', 'imageMenu.saveAs', true]
  ]
}
