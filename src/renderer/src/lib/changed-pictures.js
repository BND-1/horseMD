// A picture file that changes while a document shows it (user report
// 2026-12-27: an agent makes a picture again under the same name, and the old
// one stayed until the document was closed and opened again). Chromium keeps
// a loaded picture by its address for as long as the page lives and never
// looks at the file again, and nothing watched picture files.
//
// Every second the files of the pictures on screen are asked for their
// version (main/picture-versions.js, a stat each). A changed one is dropped
// from Chromium's memory, loaded whole, and only then put in place: no empty
// moment, and a file that is only half written keeps the old picture. The
// address stays the same, so everything that reads it (copy, export, 打开图片
// 位置) is not concerned, and nothing of it reaches the document. Players
// (<video>, <audio>) the same. Not: a video's poster, pictures from the web.
const EVERY_MS = 1000
// A program may still be writing: the version must hold this long.
const SETTLE_MS = 200
// A file written just before it was first asked for may have been loaded in
// the version before.
const FRESH_MS = 5000

export function createChangedPictures({
  versionsOf,
  forget,
  picturesShown,
  load,
  show,
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
}) {
  // Address → the version on screen. For the page's life, like Chromium's
  // memory: a document opened again, or one that was hidden meanwhile, would
  // get the old picture from there.
  const known = new Map()
  let busy = false
  const ask = async (urls) => {
    try {
      const versions = await versionsOf(urls)
      return new Map(urls.map((url, i) => [url, versions?.[i] ?? null]))
    } catch {
      return new Map()
    }
  }
  const pass = async () => {
    if (busy) return []
    busy = true
    try {
      const urls = picturesShown()
      if (!urls.length) return []
      const versions = await ask(urls)
      const changed = []
      for (const [url, version] of versions) {
        // Cannot be told: next time.
        if (version === null) continue
        const before = known.get(url)
        if (version === '') {
          // Gone: what is shown stays until there is something new.
          if (before === undefined) known.set(url, '')
        } else if (before === undefined) {
          if (Math.abs(now() - version.mtimeMs) < FRESH_MS) changed.push(url)
          else known.set(url, version.key)
        } else if (before !== version.key) changed.push(url)
      }
      if (!changed.length) return []
      await sleep(SETTLE_MS)
      const settled = await ask(changed)
      const ready = changed.filter((url) => settled.get(url)?.key && settled.get(url).key === versions.get(url).key)
      if (!ready.length) return []
      forget()
      const shown = []
      await Promise.all(ready.map(async (url) => {
        // One that cannot be drawn is tried again when it changes again.
        known.set(url, settled.get(url).key)
        if (!await load(url)) return
        show(url)
        shown.push(url)
      }))
      return shown
    } finally {
      busy = false
    }
  }
  return { pass }
}

const addressOf = (element) => (element.tagName === 'IMG' ? element.src : element.currentSrc)
const isFile = (url) => /^file:/i.test(url)

export function startChangedPictures({ api = window.api, doc = document } = {}) {
  // Phones: no such question there.
  if (typeof api?.pictureVersions !== 'function' || typeof api.forgetPictures !== 'function') return () => {}
  const pictures = createChangedPictures({
    versionsOf: (urls) => api.pictureVersions(urls),
    forget: () => api.forgetPictures(),
    // Only the documents on screen; a hidden one is asked for when it shows.
    picturesShown: () => {
      const urls = new Set()
      for (const editor of doc.querySelectorAll('.ProseMirror')) {
        const files = [...editor.querySelectorAll('img, video, audio')].map(addressOf).filter(isFile)
        if (files.length && editor.offsetParent) for (const url of files) urls.add(url)
      }
      return [...urls]
    },
    // A player reads its file again by itself.
    load: (url) => new Promise((resolve) => {
      if (![...doc.querySelectorAll('img')].some((image) => image.src === url)) return resolve(true)
      const image = new Image()
      image.onload = () => resolve(true)
      image.onerror = () => resolve(false)
      image.src = url
    }),
    // Everywhere it is drawn: hidden documents, the enlarged picture too.
    show: (url) => {
      for (const image of doc.querySelectorAll('img')) {
        if (image.src !== url) continue
        image.src = url
        // An image block is as wide as this says (app.css). It is set again
        // on `load`, a frame late: the page would jump.
        const block = image.closest('.image-wrapper')
        if (block?.style.getPropertyValue('--hm-img-w') && image.naturalWidth) block.style.setProperty('--hm-img-w', `${image.naturalWidth}px`)
      }
      for (const player of doc.querySelectorAll('video, audio')) {
        if (player.currentSrc !== url) continue
        // Never under someone who is watching.
        if (player.paused) player.load()
        else player.addEventListener('pause', () => player.load(), { once: true })
      }
    }
  })
  let stopped = false
  let timer = null
  const pass = () => (doc.visibilityState === 'hidden' ? Promise.resolve() : pictures.pass().catch(() => {}))
  const schedule = () => {
    timer = setTimeout(async () => {
      await pass()
      if (!stopped) schedule()
    }, EVERY_MS)
  }
  const toFront = () => { void pass() }
  schedule()
  window.addEventListener('focus', toFront)
  doc.addEventListener('visibilitychange', toFront)
  return () => {
    stopped = true
    clearTimeout(timer)
    window.removeEventListener('focus', toFront)
    doc.removeEventListener('visibilitychange', toFront)
  }
}
