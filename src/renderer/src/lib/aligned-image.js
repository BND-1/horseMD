// A left / right aligned image in Markdown. Markdown has no alignment; the
// spelling every app knows is the HTML GitHub READMEs use:
//
//   <p align="right"><img src="a.png" alt="说明"></p>
//
// (Typora has no image alignment of its own: "use HTML code"; GitHub drops
// CSS but keeps `align`.) Centred is how HorseMD and Typora show an image
// anyway, so a centred image stays the plain `![说明](a.png)`.
//
// `alt` / `title` hold what they hold in the Markdown spelling (a resized
// image's ratio, its caption — components/editor-image-markdown.js), so
// centring an image again gives back the same `![…](…)`.
//
// Only this exact shape is read as an image block: a paragraph with nothing
// but `align`, one <img> with nothing but src / alt / title. Anything else
// (width, style, links, badges in a row) stays the raw HTML it was.

const WRAPPER = /^\s*<p\s+align\s*=\s*(?:"(left|center|right)"|'(left|center|right)'|(left|center|right))\s*>\s*<img\b((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>\s*<\/p>\s*$/i
const ATTRIBUTE = /\s*([a-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gy
const NAMES = new Set(['src', 'alt', 'title'])
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

// null: an entity this does not know (the HTML stays as it is).
const decode = (value) => {
  let known = true
  const text = value.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (entity, dec, hex, name) => {
    if (name) {
      if (ENTITIES[name] == null) known = false
      return ENTITIES[name] ?? entity
    }
    return String.fromCodePoint(dec ? Number(dec) : Number.parseInt(hex, 16))
  })
  return known ? text : null
}

export function parseAlignedImage(html) {
  if (typeof html !== 'string' || !/^\s*<p\s/i.test(html)) return null
  const match = WRAPPER.exec(html)
  if (!match) return null
  const written = match[4]
  const attrs = {}
  ATTRIBUTE.lastIndex = 0
  let end = 0
  for (let m = ATTRIBUTE.exec(written); m; m = ATTRIBUTE.exec(written)) {
    const name = m[1].toLowerCase()
    const value = decode(m[2] ?? m[3])
    if (!NAMES.has(name) || name in attrs || value == null) return null
    attrs[name] = value
    end = ATTRIBUTE.lastIndex
  }
  if (written.slice(end).trim() || !attrs.src) return null
  return {
    align: (match[1] || match[2] || match[3]).toLowerCase(),
    url: attrs.src,
    alt: attrs.alt || '',
    title: attrs.title || null
  }
}

const escape = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\s*[\r\n]+\s*/g, ' ')

export const alignedImageHtml = ({ align, url, alt, title }) =>
  `<p align="${align}"><img src="${escape(url)}" alt="${escape(alt || '')}"${title ? ` title="${escape(title)}"` : ''}></p>`

const FLOW = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition'])

// Every aligned image of an mdast tree: callback(node, index, parent, image).
export function visitAlignedImages(tree, callback) {
  const walk = (parent) => {
    if (!Array.isArray(parent?.children)) return
    if (!FLOW.has(parent.type) && parent.type !== 'list') return
    parent.children.forEach((node, index) => {
      const image = node.type === 'html' ? parseAlignedImage(node.value) : null
      if (image) callback(node, index, parent, image)
      else walk(node)
    })
  }
  walk(tree)
}

// Pandoc's Word / ODT / RTF / LaTeX writers drop raw HTML — the picture would
// be missing — so it gets the plain Markdown image (without the alignment).
export function plainAlignedImages(markdown, parse) {
  const source = String(markdown || '')
  if (!/<p\s+align/i.test(source)) return source
  const edits = []
  visitAlignedImages(parse(source), (node, _index, _parent, image) => {
    const start = node.position?.start?.offset
    const end = node.position?.end?.offset
    if (!Number.isInteger(start) || !Number.isInteger(end)) return
    const alt = image.alt.replace(/[\\[\]]/g, '\\$&')
    const url = image.url.replace(/[<>]/g, (c) => (c === '<' ? '%3C' : '%3E'))
    const title = image.title ? ` "${image.title.replace(/["\\]/g, '\\$&')}"` : ''
    edits.push({ start, end, text: `![${alt}](<${url}>${title})` })
  })
  return edits.reduceRight((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), source)
}
