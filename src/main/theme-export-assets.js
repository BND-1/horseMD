// The HTML export's current-theme style (#198) puts the theme's CSS into the
// exported file, which must stand alone: the fonts and pictures the theme
// uses (loadThemeCss has turned them into absolute file:// URLs) are embedded
// as data: URLs. Only files inside the themes folder, of a font or image
// type, within the size caps; anything else becomes `url("")` and is counted
// (the preview says how many). Web URLs (https / http), data: URLs and
// `url(#id)` stay as written: the export CSP allows web styles and fonts.
import { promises as fs } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const THEME_ASSET_MAX_FILE_BYTES = 8 * 1024 * 1024
export const THEME_ASSET_MAX_TOTAL_BYTES = 32 * 1024 * 1024

export const THEME_ASSET_MIME = Object.freeze({
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp'
})

// url("…") / url('…') / url(…): a quoted value may hold `)`.
const URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^'"()\s]+))\s*\)/gi
// An @import of a file: URL is left by loadThemeCss only when the theme wrote
// it absolute itself; a stylesheet cannot be a data: font or picture, and
// `@import url("")` would ask for the page itself: the rule goes.
const FILE_IMPORT_RE = /@import\s+(?:url\(\s*(?:"\s*file:[^"]*"|'\s*file:[^']*'|file:[^'"()\s]*)\s*\)|"\s*file:[^"]*"|'\s*file:[^']*')[^;]*;?/gi

const inside = (root, full) => full === root || full.startsWith(root + sep)

const splitHash = (ref) => {
  const index = ref.indexOf('#')
  return index < 0 ? [ref, ''] : [ref.slice(0, index), ref.slice(index)]
}

export async function inlineThemeAssets(css, root, {
  readFile = (path) => fs.readFile(path),
  statFile = (path) => fs.stat(path),
  realpath = (path) => fs.realpath(path),
  maxFileBytes = THEME_ASSET_MAX_FILE_BYTES,
  maxTotalBytes = THEME_ASSET_MAX_TOTAL_BYTES
} = {}) {
  const skipped = new Set()
  const source = String(css || '').replace(FILE_IMPORT_RE, (rule) => {
    skipped.add(rule)
    return ''
  })
  const base = resolve(root)
  let realBase = base
  try { realBase = await realpath(base) } catch { /* keep the resolved path */ }
  const files = new Map() // path → data URL ('' = not embedded)
  let total = 0

  // A symlink inside the folder must not pull in a file from elsewhere.
  const load = async (path) => {
    if (files.has(path)) return files.get(path)
    let value = ''
    try {
      const mime = THEME_ASSET_MIME[extname(path).toLowerCase()]
      if (mime && inside(base, path)) {
        const real = await realpath(path)
        const info = await statFile(real)
        const isFile = typeof info?.isFile !== 'function' || info.isFile()
        if (inside(realBase, real) && isFile && info.size <= maxFileBytes && total + info.size <= maxTotalBytes) {
          const bytes = Buffer.from(await readFile(real))
          if (bytes.length <= maxFileBytes && total + bytes.length <= maxTotalBytes) {
            total += bytes.length
            value = `data:${mime};base64,${bytes.toString('base64')}`
          }
        }
      }
    } catch {
      value = ''
    }
    files.set(path, value)
    return value
  }

  const targets = []
  for (const match of source.matchAll(URL_RE)) {
    const ref = (match[1] ?? match[2] ?? match[3] ?? '').trim()
    if (!/^file:/i.test(ref)) continue
    let path = null
    let hash = ''
    try {
      const [withoutHash, fragment] = splitHash(ref)
      // fileURLToPath drops the ?query (LapisCV's `icon.ttf?t=…`).
      path = resolve(fileURLToPath(new URL(withoutHash)))
      hash = fragment
    } catch {
      path = null
    }
    targets.push({ match, path, hash })
  }
  // One file at a time, in CSS order: the total cap is reached the same way
  // every run.
  for (const target of targets) {
    if (target.path) await load(target.path)
  }

  const embedded = new Set()
  let cursor = 0
  const parts = []
  for (const { match, path, hash } of targets) {
    parts.push(source.slice(cursor, match.index))
    cursor = match.index + match[0].length
    const data = path ? files.get(path) : ''
    if (data) {
      embedded.add(path)
      // A fragment only means something in an SVG (font id, sprite view).
      const keepHash = hash && /^data:image\/svg\+xml;/.test(data)
        ? hash.replace(/["'\\\s()]/g, (char) => encodeURIComponent(char))
        : ''
      parts.push(`url("${data}${keepHash}")`)
    } else {
      skipped.add(path || match[0])
      parts.push('url("")')
    }
  }
  parts.push(source.slice(cursor))
  return { css: parts.join(''), embedded: embedded.size, skipped: skipped.size }
}
