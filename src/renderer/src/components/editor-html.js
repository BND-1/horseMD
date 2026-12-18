// Raw-HTML rendering for Milkdown's `html` node + block-type conversion.
import { loadKatex } from '../lib/katex-lazy.js'
import { convertHtmlSpans } from './editor-html-span.js'
import { OPEN_MARK_TAG_RE } from '../lib/remark-highlight-parse.js'

// Tags we render as real DOM instead of escaped source. Split into block vs
// inline so the node view returns the right wrapper element (a block <div> or an
// inline <span>) — Milkdown's `html` node is an inline atom, so an inline
// fragment must render inline to sit inside a paragraph (issue #14).
const BLOCK_TAGS =
  'table|thead|tbody|tfoot|tr|td|th|div|details|summary|figure|figcaption|section|article|dl|center|blockquote|pre|hr|ul|ol|li|h1|h2|h3|h4|h5|h6|p|form|fieldset|nav|header|footer|main|aside|video|audio|iframe'
// Safe inline tags (formatting/semantic). Anything not here (object/embed,
// unknown tags, …) falls back to escaped-text so it can't run or break layout.
const INLINE_TAGS =
  'img|span|mark|sub|sup|kbd|u|ins|del|abbr|small|font|cite|q|samp|var|time|b|i|strong|em|a|bdo|bdi|ruby|rt|rp|label|dfn|big|tt|s|strike'

const BLOCK_RE = new RegExp(`^\\s*<(${BLOCK_TAGS})[\\s/>]`, 'i')
const INLINE_RE = new RegExp(`^\\s*<(${INLINE_TAGS})[\\s/>]`, 'i')

// `$$…$$` first (display), then single-line `$…$`. Currency-like prose ("花了他
// $5 和 $6") only matches when BOTH dollars sit on the same line with no `$`
// between — the same heuristic the GFM math inline node lives with.
const MATH_TEXT_RE = /\$\$([^$]+)\$\$|\$([^$\n]+)\$/g

// Replace every math run in a text node with a rendered KaTeX span. KaTeX's
// default HTML+MathML output matches what the GFM math inline node view uses,
// so table-cell formulas look identical to paragraph math. Render failures
// (unknown macros) leave the literal text in place rather than erroring.
const renderMathTextNodes = (root) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.nodeValue && node.nodeValue.includes('$')
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP
  })
  const targets = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) targets.push(node)
  targets.forEach((textNode) => {
    const text = textNode.nodeValue
    MATH_TEXT_RE.lastIndex = 0
    if (!MATH_TEXT_RE.test(text)) return
    MATH_TEXT_RE.lastIndex = 0
    const matches = []
    let match
    while ((match = MATH_TEXT_RE.exec(text))) {
      const display = match[1] != null
      const latex = (display ? match[1] : match[2] || '').trim()
      if (latex) matches.push({ index: match.index, end: match.index + match[0].length, latex, display })
    }
    if (!matches.length) return
    // KaTeX is lazy-loaded (P8). The raw `$…$` text stays visible until the
    // chunk resolves, then each run is materialized in one pass. The node view
    // reports ignoreMutation, so filling after it returned is safe; a detached
    // text node (view rebuilt meanwhile) is skipped.
    loadKatex().then((katex) => {
      if (!textNode.isConnected) return
      const fragment = document.createDocumentFragment()
      let cursor = 0
      for (const m of matches) {
        let span = null
        try {
          span = document.createElement('span')
          span.className = 'hm-html-block-math'
          span.innerHTML = katex.renderToString(m.latex, {
            throwOnError: false,
            displayMode: m.display
          })
        } catch {
          span = null
        }
        if (!span) continue
        if (m.index > cursor) fragment.appendChild(document.createTextNode(text.slice(cursor, m.index)))
        fragment.appendChild(span)
        cursor = m.end
      }
      if (cursor > 0) {
        if (cursor < text.length) fragment.appendChild(document.createTextNode(text.slice(cursor)))
        textNode.replaceWith(fragment)
      }
    }).catch(() => {
      /* KaTeX unavailable — the literal $…$ text remains, which round-trips fine */
    })
  })
}

const renderMathInHtmlBlock = (dom) => {
  dom.querySelectorAll('td, th, p, li, figcaption, summary').forEach((cell) => {
    renderMathTextNodes(cell)
  })
}

// Strip <script>/<style> and inline event handlers so rendering local HTML can't
// run code. Tables/fragments parse correctly inside a <template>.
//
// Memoized by the raw HTML string: an html node's attrs.value is immutable (it
// round-trips unchanged on save), but the node view is reconstructed whenever
// ProseMirror re-renders it (decoration/selection changes). Re-parsing +
// sweeping every attribute each time is wasteful on a doc with many raw-HTML
// tables — the cache returns the sanitized string instantly. Capped (FIFO) so a
// pathological variety of fragments can't grow it without bound.
const SANITIZE_CACHE = new Map()
const SANITIZE_CACHE_MAX = 256
function sanitizeHtml(html) {
  const cached = SANITIZE_CACHE.get(html)
  if (cached !== undefined) return cached
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  tpl.content.querySelectorAll('script, style').forEach((el) => el.remove())
  sanitizeMedia(tpl.content)
  tpl.content.querySelectorAll('*').forEach((el) => {
    for (const attr of [...el.attributes]) {
      if (/^on/i.test(attr.name)) el.removeAttribute(attr.name)
      else if (/^(href|src)$/i.test(attr.name) && /^\s*javascript:/i.test(attr.value)) {
        el.removeAttribute(attr.name)
      }
    }
  })
  const out = tpl.innerHTML
  if (SANITIZE_CACHE.size >= SANITIZE_CACHE_MAX) {
    SANITIZE_CACHE.delete(SANITIZE_CACHE.keys().next().value)
  }
  SANITIZE_CACHE.set(html, out)
  return out
}

// Video / audio / iframe embeds (Typora-style `<video src="a.mp4">`). Display
// only — the saved Markdown keeps the authored HTML.
// - <video>/<audio> always get native controls (otherwise there is no way to
//   start playback inside the editor) and load metadata only, never autoplay.
// - <iframe> is kept only for an https:// src and is always sandboxed, so an
//   embedded player (Bilibili, YouTube…) can run its own scripts but cannot
//   reach the app or navigate the window.
const IFRAME_SANDBOX = 'allow-scripts allow-same-origin allow-presentation allow-popups'
function sanitizeMedia(root) {
  root.querySelectorAll('video, audio').forEach((el) => {
    el.setAttribute('controls', '')
    el.removeAttribute('autoplay')
    if (!el.hasAttribute('preload')) el.setAttribute('preload', 'metadata')
  })
  root.querySelectorAll('iframe').forEach((el) => {
    let src = (el.getAttribute('src') || '').trim()
    if (src.startsWith('//')) src = `https:${src}`
    if (!/^https:\/\//i.test(src)) {
      el.remove()
      return
    }
    el.setAttribute('src', src)
    el.removeAttribute('srcdoc')
    el.setAttribute('sandbox', IFRAME_SANDBOX)
    el.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
    el.setAttribute('allow', 'fullscreen; picture-in-picture; encrypted-media')
    el.setAttribute('allowfullscreen', '')
  })
}

const MEDIA_RE = /<(video|audio|iframe)\b/i
// Clicks on a player's controls belong to the player, not ProseMirror (which
// would turn the mousedown into a node selection and swallow the click).
const MEDIA_TARGET = 'video, audio, iframe'

// A tag somebody writes ABOUT, in a sentence, a heading or a table cell
// (`标题标签 <h1> 没有闭合`, #202): nothing closes it, so there is nothing to
// render. Drawn as HTML it was an empty heading across the page (and an empty
// entry in the outline), and `<b>` simply vanished; its source is shown
// instead (Typora), as a closing tag on its own always was.
// A block element in a sentence or a heading shows its source too, closed or
// void (`（如<h3>实体关系图谱</h3>）`, #207): drawn, it broke the sentence in
// two around a heading. Typora pairs only inline tags inside a line (its
// INLINE_TYPE list) and shows every block tag there as source. Kept as
// before: HTML that is a block by itself (`<div align="center">` above
// Markdown, GitHub READMEs, a cell holding only `<ul><li>…</li></ul>`),
// players, and an inline tag with attributes or with its closing tag later
// in the line.
const LONE_OPENING_TAG_RE = /^\s*<([a-zA-Z][\w-]*)(\s[^>]*)?\/?>\s*$/
const PLAYER_TAGS = new Set(['video', 'audio', 'iframe'])
function isTagWrittenAsText(value, isBlock, view, getPos) {
  const match = LONE_OPENING_TAG_RE.exec(value)
  const tag = (match?.[1] || (isBlock ? BLOCK_RE.exec(value)?.[1] : '') || '').toLowerCase()
  if (!tag || PLAYER_TAGS.has(tag)) return false
  if (!isBlock && (!match || VOID_TAGS.has(tag))) return false
  let $pos = null
  try {
    const pos = typeof getPos === 'function' ? getPos() : null
    if (Number.isFinite(pos)) $pos = view.state.doc.resolve(pos)
  } catch { /* view not ready: rendered as before */ }
  if (!$pos?.parent.isTextblock) return false
  if (isBlock) {
    const inSentence = $pos.parent.childCount > 1 || $pos.parent.type.name !== 'paragraph'
    if (!match || VOID_TAGS.has(tag)) return inSentence
    const inCell = $pos.depth > 1 && /^table_(cell|header)$/.test($pos.node(-1).type.name)
    return inSentence || inCell
  }
  if (match[2]?.trim()) return false
  let closed = false
  const closing = new RegExp(`</${tag}\\s*>`, 'i')
  $pos.parent.forEach((child, offset) => {
    if (offset > $pos.parentOffset && child.type.name === 'html' && closing.test(child.attrs.value)) closed = true
  })
  return !closed
}

// HTML shown as its source: the tags (and comments) in a lighter colour, the
// text between them as it is (Typora). The span's text stays the value, byte
// for byte.
const SOURCE_TAG_RE = /<!--[\s\S]*?-->|<\/?[a-zA-Z][^<>]*>/g
function appendHtmlSource(span, value) {
  let cursor = 0
  for (const m of value.matchAll(SOURCE_TAG_RE)) {
    if (m.index > cursor) span.appendChild(document.createTextNode(value.slice(cursor, m.index)))
    const tag = document.createElement('span')
    tag.className = 'hm-html-source-tag'
    tag.textContent = m[0]
    span.appendChild(tag)
    cursor = m.index + m[0].length
  }
  if (cursor < value.length) span.appendChild(document.createTextNode(value.slice(cursor)))
}

// ProseMirror node view for Milkdown's `html` node. Renders recognized HTML as
// real DOM (block tags → a block <div>, inline tags → an inline <span>); leaves
// unsafe/unknown html nodes to the default escaped-text rendering. The node is
// an atom (no editable content), so we ignore inner DOM mutations — the original
// HTML round-trips through attrs.value when saving.
export function renderHtmlNodeView(node, view, getPos) {
  const value = node.attrs?.value || ''
  const svg = SVG_RE.test(value) ? svgImageSrc(value) : null
  if (svg) return renderSvgNodeView(value, svg, view, getPos)
  const isBlock = BLOCK_RE.test(value)
  const isInline = !isBlock && INLINE_RE.test(value)
  if ((!isBlock && !isInline) || isTagWrittenAsText(value, isBlock, view, getPos)) {
    // Not something we render — mimic the default: escaped text in a span.
    const span = document.createElement('span')
    span.setAttribute('data-type', 'html')
    // Milkdown's parseDOM rule reads the value back from `data-value` when
    // ProseMirror re-reads this DOM (IME, a selection typed over): without
    // it the node came back as an empty html node, which has no Markdown.
    span.setAttribute('data-value', value)
    appendHtmlSource(span, value)
    return { dom: span, ignoreMutation: () => true }
  }
  const dom = document.createElement(isBlock ? 'div' : 'span')
  const hasTable = isBlock && /<table\b/i.test(value)
  dom.className = isBlock
    ? `hm-html-block${hasTable ? ' hm-html-table-block' : ''}`
    : 'hm-html-inline'
  dom.setAttribute('data-type', 'html')
  dom.setAttribute('data-value', value)
  dom.contentEditable = 'false'
  dom.innerHTML = sanitizeHtml(value)
  // Raw-HTML table blocks carry formulas as literal `$x_1$` text — most MD
  // editors render math inside HTML tables, so materialize each `$…$` /
  // `$$…$$` run into KaTeX HTML at node-view build time. Render-only: the
  // node still round-trips the original bytes through attrs.value, so the
  // saved Markdown is untouched.
  if (isBlock && hasTable) renderMathInHtmlBlock(dom)
  if (isBlock && MEDIA_RE.test(value)) {
    dom.classList.add('hm-html-media-block')
    return {
      dom,
      ignoreMutation: () => true,
      stopEvent: (event) => Boolean(event.target?.closest?.(MEDIA_TARGET))
    }
  }
  return { dom, ignoreMutation: () => true, stopEvent: () => false }
}

// Inline `<svg>…</svg>` (issue #162; AI tools hand out diagrams as SVG
// source). Rendered as an <img> of the same markup, not as live DOM: inside an
// image the SVG runs no script, and its <style> rules and ids stay inside it
// (two AI diagrams both using `id="g"` for a gradient would otherwise paint
// each other's fills, and a <style> would restyle the whole page). The
// lightbox and PDF/HTML export take it like any image. Display only — the
// node keeps the authored bytes in attrs.value.
const SVG_RE = /^\s*<svg[\s>][\s\S]*<\/svg>\s*$/i
const SVG_CACHE = new Map()
const SVG_NS = 'http://www.w3.org/2000/svg'
// The document font, for text the SVG does not give a font: inline in a page
// it would inherit the paragraph font, inside an image it gets the browser
// default serif.
const editorFontFamily = () => {
  const host = document.querySelector('.milkdown .ProseMirror') || document.body
  return getComputedStyle(host).fontFamily || 'sans-serif'
}
// The size an SVG draws at by itself, in CSS px: width/height (px or
// unitless; one of them + the viewBox ratio), else the viewBox. null = no
// fixed size (a percentage or other unit, or neither) — the caller lets it
// fill the line.
function intrinsicSvgSize(svg) {
  const length = (name) => {
    const m = String(svg.getAttribute(name) || '').trim().match(/^(\d+(?:\.\d+)?)(?:px)?$/i)
    return m && Number(m[1]) > 0 ? Number(m[1]) : null
  }
  const box = String(svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number)
  const ratio = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0 ? box[3] / box[2] : null
  let width = length('width')
  let height = length('height')
  if (width && !height && ratio) height = width * ratio
  if (height && !width && ratio) width = height / ratio
  if (!width && !height && ratio && !svg.hasAttribute('width') && !svg.hasAttribute('height')) {
    width = box[2]
    height = box[3]
  }
  return width && height ? { width, height } : null
}

// A ```svg code block's text (#166) → the same image #162 uses, or null when
// it is not one <svg> element. A file's XML declaration, doctype and
// comments around the element are allowed (what an .svg file starts with).
const SVG_PROLOG_RE = /^\s*(?:(?:<\?xml[\s\S]*?\?>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->)\s*)*/i
const SVG_EPILOG_RE = /(?:\s*<!--[\s\S]*?-->)*\s*$/
export function svgCodeImage(code) {
  const value = String(code || '').replace(SVG_PROLOG_RE, '').replace(SVG_EPILOG_RE, '')
  if (!SVG_RE.test(value)) return null
  return svgImageSrc(value)
}

function svgImageSrc(value) {
  const font = editorFontFamily()
  const key = `${font}\n${value}`
  if (SVG_CACHE.has(key)) return SVG_CACHE.get(key)
  let out = null
  const tpl = document.createElement('template')
  tpl.innerHTML = value.trim()
  const nodes = [...tpl.content.childNodes].filter((n) => n.nodeType !== Node.TEXT_NODE || n.nodeValue.trim())
  const svg = nodes.length === 1 ? nodes[0] : null
  if (svg && svg.namespaceURI === SVG_NS && svg.localName === 'svg') {
    svg.querySelectorAll('script').forEach((el) => el.remove())
    if (!svg.hasAttribute('font-family') && !/font(-family)?\s*:/i.test(svg.getAttribute('style') || '')) {
      svg.setAttribute('font-family', font)
    }
    const hasSize = svg.hasAttribute('width')
    const size = intrinsicSvgSize(svg)
    const markup = new XMLSerializer().serializeToString(svg)
    out = { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`, hasSize, width: size?.width || null, height: size?.height || null }
  }
  if (SVG_CACHE.size >= SANITIZE_CACHE_MAX) SVG_CACHE.delete(SVG_CACHE.keys().next().value)
  SVG_CACHE.set(key, out)
  return out
}
function renderSvgNodeView(value, svg, view, getPos) {
  // Alone in its paragraph (an HTML block) it is a block figure; next to text
  // it sits in the line like an icon.
  let alone = false
  try {
    const pos = typeof getPos === 'function' ? getPos() : null
    if (Number.isFinite(pos)) alone = view.state.doc.resolve(pos).parent.childCount === 1
  } catch { /* view not ready: inline */ }
  const dom = document.createElement('span')
  dom.className = `hm-html-svg${alone ? ' hm-html-svg-block' : ''}${svg.hasSize ? '' : ' hm-html-svg-fluid'}`
  dom.setAttribute('data-type', 'html')
  dom.setAttribute('data-value', value)
  dom.contentEditable = 'false'
  const img = document.createElement('img')
  img.src = svg.src
  img.alt = ''
  img.draggable = false
  dom.appendChild(img)
  return { dom, ignoreMutation: () => true, stopEvent: () => false }
}

// HTML void elements (no closing tag) — don't push them on the balance stack.
const VOID_TAGS = new Set([
  'br', 'img', 'hr', 'input', 'wbr', 'meta', 'link', 'area', 'base',
  'col', 'embed', 'source', 'track', 'param'
])

// Does a raw HTML fragment have all its tags closed? Used to decide when a run of
// inline-HTML nodes forms one complete, renderable fragment (so `<span>红字</span>`
// becomes a single node instead of open / text / close).
function isBalancedFragment(s) {
  const re = /<\/?([a-zA-Z][\w-]*)([^>]*)>/g
  const stack = []
  let m
  while ((m = re.exec(s)) !== null) {
    const tag = m[1].toLowerCase()
    const closing = m[0].charAt(1) === '/'
    const selfClosing = /\/\s*$/.test(m[2])
    if (closing) {
      if (stack[stack.length - 1] !== tag) return false
      stack.pop()
    } else if (selfClosing || VOID_TAGS.has(tag)) {
      /* void / self-closed: nothing to close */
    } else {
      stack.push(tag)
    }
  }
  return stack.length === 0
}

// An inline `html` node that opens a tag (not a closer, comment, or void tag),
// i.e. the likely start of a `<tag>…</tag>` fragment worth merging.
function isOpeningInlineTag(s) {
  return typeof s === 'string' && /^<[a-zA-Z][\w-]*\b[^>]*>$/.test(s) && !/^<\//.test(s) && !/^<!--/.test(s)
}

// Merge consecutive `html` + `text` mdast siblings that form a balanced inline
// HTML fragment into a single `html` node. Commonmark parses `<span>x</span>`
// as three nodes (open tag / text / close tag); Milkdown turns each into an
// inline atom, so without merging the per-node renderer can't reconstruct the
// span around its text. We only coalesce runs of plain html+text — if markdown
// marks (emphasis, links…) sit inside the HTML we leave it alone (rare, and
// merging would drop their formatting).
function coalesceChildren(node) {
  if (!Array.isArray(node.children)) return
  for (const c of node.children) coalesceChildren(c)
  // Balanced <font>/<span> pairs become editable spans first (their content
  // is merged like any other phrasing content, below and inside them).
  // Only inside phrasing content: at block level a `<font>` line and a
  // `</font>` line are html blocks around whole paragraphs.
  if (PHRASING_PARENTS.has(node.type)) {
    const converted = convertHtmlSpans(node.children)
    node.children = converted.children
    for (const span of converted.spans) mergeInlineHtmlRuns(span)
  }
  mergeInlineHtmlRuns(node)
}

const PHRASING_PARENTS = new Set(['paragraph', 'heading', 'tableCell', 'emphasis', 'strong', 'delete', 'link', 'linkReference', 'highlight'])

function mergeInlineHtmlRuns(node) {
  const kids = node.children
  const next = []
  let i = 0
  while (i < kids.length) {
    const c = kids[i]
    // A highlight's own tags stay apart: the highlight parse (later) wraps
    // what is between them, HTML included.
    if (c.type === 'html' && isOpeningInlineTag(c.value) && !OPEN_MARK_TAG_RE.test(c.value)) {
      let raw = ''
      let j = i
      let balanced = false
      while (j < kids.length) {
        const k = kids[j]
        if (k.type !== 'html' && k.type !== 'text') break
        raw += k.value
        j += 1
        if (isBalancedFragment(raw)) {
          balanced = true
          break
        }
      }
      if (balanced && j > i + 1) {
        next.push({ type: 'html', value: raw })
        i = j
        continue
      }
    }
    next.push(c)
    i += 1
  }
  node.children = next
}

// A remark plugin (parse side) that merges fragmented inline HTML into whole
// fragments so the node view can render them. Registered in Editor.jsx.
export function remarkMergeInlineHtml() {
  return (tree) => {
    coalesceChildren(tree)
    return tree
  }
}

// Convert the block containing the cursor to a different type. Operates on the
// textblock the selection actually sits in and commits through the view so
// ProseMirror's state stays in sync.
export function convertBlock(view, typeName, attrs = {}, targetPos = null) {
  const { state } = view
  const { schema, selection } = state

  const targetType = schema.nodes[typeName]
  if (!targetType) return false

  let node = null
  let pos = null
  if (Number.isFinite(targetPos)) {
    const safePos = Math.max(0, Math.min(targetPos, state.doc.content.size))
    const $target = state.doc.resolve(safePos)
    let depth = $target.depth
    while (depth > 0 && !$target.node(depth).isTextblock) depth--
    if (depth > 0 && $target.node(depth).isTextblock) {
      node = $target.node(depth)
      pos = $target.before(depth)
    } else if ($target.nodeAfter?.isTextblock) {
      node = $target.nodeAfter
      pos = safePos
    } else if ($target.nodeBefore?.isTextblock) {
      node = $target.nodeBefore
      pos = safePos - node.nodeSize
    }
  } else {
    const { $from } = selection
    let depth = $from.depth
    while (depth > 0 && !$from.node(depth).isTextblock) depth--
    if (depth > 0 && $from.node(depth).isTextblock) {
      node = $from.node(depth)
      pos = $from.before(depth)
    }
  }
  if (!node || !Number.isFinite(pos)) return false

  // No-op if it's already exactly what we'd convert to.
  if (node.type.name === typeName) {
    if (typeName === 'heading' && node.attrs.level === attrs.level) return false
    if (typeName === 'paragraph') return false
  }

  const transaction = state.tr.setNodeMarkup(pos, targetType, attrs)
  if (!transaction.docChanged) return false
  view.dispatch(transaction)
  return true
}
