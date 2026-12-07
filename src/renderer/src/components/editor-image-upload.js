// Upload images the document already holds to the image host (#196;
// Typora: right-click an image › Upload Image, Format › Image › Upload All
// Local Images). Before, only a paste / drop went to the image host; images
// already in a document (written while no host was set, from another app, a
// note moved here) stayed local and had to be re-pasted one by one.
//
// A local image is any image whose src is not a web URL: relative paths,
// absolute paths, file: and data: URLs. Main reads the file (image:uploadLocal,
// main/image-upload-local.js) — the src is sent as written, with the
// document's path — and uploads it with the configured command / PicGo. Each
// distinct src is uploaded once, one after another (PicGo takes one at a
// time); then ONE transaction swaps every finished src for its URL, so undo
// takes them all back. The doc is read again at that point: what the user
// typed meanwhile stays, an image deleted meanwhile is skipped. The files on
// disk are not touched.
//
// Nodes: `image` (inline) and `image-block` carry `src`; raw HTML (`html`)
// can hold `<img src=…>` — its value is rewritten at the src attribute only.

const IMG_SRC_RE = /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi

const decodeEntities = (value) => String(value)
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

export function isLocalImageSrc(src) {
  const s = String(src || '').trim()
  if (!s) return false
  if (/^data:/i.test(s)) return /^data:image\//i.test(s)
  if (/^file:/i.test(s)) return true
  if (/^(?:blob|https?|ftp|mailto|javascript):/i.test(s)) return false
  if (/^\/\//.test(s)) return false
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return false
  return true
}

// The `<img src>` attributes of an html value: { start, end, src } with the
// offsets of the attribute VALUE (as written) inside `value`.
export function htmlImageSources(value) {
  const out = []
  const text = String(value || '')
  for (const m of text.matchAll(IMG_SRC_RE)) {
    const raw = m[1] ?? m[2] ?? m[3] ?? ''
    const quoted = m[1] != null || m[2] != null
    const end = m.index + m[0].length - (quoted ? 1 : 0)
    out.push({ start: end - raw.length, end, src: decodeEntities(raw), raw })
  }
  return out
}

// Every local image in the document, in document order:
// { pos, kind: 'attr' | 'html', src, index } (index: the n-th <img> of an
// html node).
export function localImagesIn(doc) {
  const found = []
  doc.descendants((node, pos) => {
    const type = node.type.name
    if (type === 'image' || type === 'image-block') {
      if (isLocalImageSrc(node.attrs.src)) found.push({ pos, kind: 'attr', src: String(node.attrs.src).trim() })
      return false
    }
    if (type === 'html') {
      htmlImageSources(node.attrs.value).forEach((img, index) => {
        if (isLocalImageSrc(img.src)) found.push({ pos, kind: 'html', src: img.src.trim(), index })
      })
      return false
    }
    return true
  })
  return found
}

// The image node a rendered <img> belongs to, and which of the document's
// images with that src it is (its occurrence, so the same image is found again
// after the upload even if the text moved).
export function localImageAtElement(view, element) {
  if (!view || !element) return null
  let el = element
  let desc = null
  while (el && el !== view.dom) {
    const d = el.pmViewDesc
    if (d?.node && d.dom === el && ['image', 'image-block', 'html'].includes(d.node.type.name)) {
      desc = d
      break
    }
    el = el.parentNode
  }
  if (!desc) return null
  const pos = desc.posBefore
  const node = view.state.doc.nodeAt(pos)
  if (!node) return null
  let target = null
  if (node.type.name === 'html') {
    const index = [...desc.dom.querySelectorAll('img')].indexOf(element.closest('img') || element)
    const img = htmlImageSources(node.attrs.value)[Math.max(index, 0)]
    if (img && isLocalImageSrc(img.src)) target = { pos, kind: 'html', src: img.src.trim(), index: Math.max(index, 0) }
  } else if (isLocalImageSrc(node.attrs.src)) {
    target = { pos, kind: 'attr', src: String(node.attrs.src).trim() }
  }
  if (!target) return null
  const all = localImagesIn(view.state.doc)
  const occurrence = all
    .filter((img) => img.src === target.src)
    .findIndex((img) => img.pos === target.pos && (img.index ?? 0) === (target.index ?? 0))
  return { ...target, occurrence: Math.max(occurrence, 0) }
}

// Replace uploaded srcs in ONE transaction. `urls`: Map src → url. `only`:
// { src, occurrence } to replace that one image instead of every image with
// an uploaded src. Returns how many images changed.
export function replaceImageSources(view, urls, only = null) {
  const { state } = view
  const targets = localImagesIn(state.doc).filter((img) => urls.has(img.src))
  let chosen = targets
  if (only) {
    const same = targets.filter((img) => img.src === only.src)
    chosen = same[only.occurrence] ? [same[only.occurrence]] : same.slice(0, 1)
  }
  if (!chosen.length) return 0
  let tr = state.tr
  // html nodes may hold several images: rewrite each node's value once.
  const htmlByPos = new Map()
  for (const img of chosen) {
    if (img.kind === 'attr') tr = tr.setNodeAttribute(img.pos, 'src', urls.get(img.src))
    else {
      if (!htmlByPos.has(img.pos)) htmlByPos.set(img.pos, new Set())
      htmlByPos.get(img.pos).add(img.index)
    }
  }
  for (const [pos, indexes] of htmlByPos) {
    const node = tr.doc.nodeAt(pos)
    if (!node) continue
    let value = String(node.attrs.value)
    const imgs = htmlImageSources(value)
    for (let i = imgs.length - 1; i >= 0; i--) {
      if (!indexes.has(i)) continue
      const url = urls.get(imgs[i].src.trim())
      if (!url) continue
      value = value.slice(0, imgs[i].start) + url.replace(/"/g, '%22') + value.slice(imgs[i].end)
    }
    tr = tr.setNodeAttribute(pos, 'value', value)
  }
  view.dispatch(tr)
  return chosen.length
}

// Upload and replace. `target`: one image (from localImageAtElement), or
// null for every local image. Reports progress through `notify` (the toast).
export async function uploadLocalImages(view, {
  target = null,
  getCommand,
  getDocPath,
  t,
  notify,
  onEdit,
  onOpenSettings
}) {
  const api = window.api || {}
  if (!view?.editable || !api.uploadLocalImage) return { uploaded: 0, failed: 0 }
  const command = String(getCommand?.() || '').trim()
  if (!command) {
    notify?.({
      msg: t('imghost.noCommand'),
      sticky: true,
      ...(onOpenSettings ? { action: { title: t('imghost.noCommandTitle'), label: t('imghost.openSettings'), run: onOpenSettings, closeOnRun: true } } : {})
    })
    return { uploaded: 0, failed: 0, noCommand: true }
  }
  const sources = target ? [target.src] : [...new Set(localImagesIn(view.state.doc).map((img) => img.src))]
  if (!sources.length) {
    notify?.(t('imghost.noLocalImages'))
    return { uploaded: 0, failed: 0 }
  }
  const urls = new Map()
  const failures = []
  for (let i = 0; i < sources.length; i++) {
    const src = sources[i]
    notify?.(sources.length > 1
      ? t('imghost.uploadingN', { n: i + 1, total: sources.length })
      : t('imghost.uploading'))
    let res
    try {
      res = await api.uploadLocalImage(command, src, getDocPath?.() || '')
    } catch (error) {
      res = { ok: false, error: 'upload', detail: error?.message || String(error) }
    }
    if (res?.ok && res.url) urls.set(src, res.url)
    else failures.push({ src, error: res?.error || 'upload', detail: res?.detail || '', path: res?.path || '' })
  }
  let changed = 0
  if (urls.size && view.dom.isConnected) {
    onEdit?.()
    changed = replaceImageSources(view, urls, target ? { src: target.src, occurrence: target.occurrence || 0 } : null)
  }
  if (!failures.length) {
    notify?.(target ? t('imghost.uploaded') : t('imghost.uploadedN', { n: changed }))
  } else {
    const first = failures[0]
    const why = reasonText(first, t)
    const msg = sources.length > 1
      ? t('imghost.uploadSummary', { ok: urls.size, failed: failures.length, reason: why })
      : `${t('imghost.uploadFailedKept')}\n${why}`
    notify?.({ msg, sticky: true })
  }
  return { uploaded: urls.size, failed: failures.length, changed }
}

function reasonText(failure, t) {
  const name = failure.path || failure.src.slice(0, 120)
  if (failure.error === 'missing') return t('imghost.reason.missing', { path: name })
  if (failure.error === 'no-document') return t('imghost.reason.noDocument')
  if (failure.error === 'not-image') return t('imghost.reason.notImage', { path: name })
  if (failure.error === 'too-large') return t('imghost.reason.tooLarge', { path: name })
  return String(failure.detail || failure.error || '').slice(0, 240)
}
