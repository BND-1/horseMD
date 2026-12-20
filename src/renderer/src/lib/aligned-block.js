// A centred / right-aligned paragraph or heading in Markdown (user request
// 2026-12-15: select a paragraph, centre it). Markdown has no alignment and
// neither have Typora or Obsidian; the spelling every renderer that shows
// HTML knows is the one GitHub READMEs use (GitHub keeps `align`, drops CSS),
// and the one HorseMD already writes for an aligned image:
//
//   <p align="center">落款 <strong>杨sir</strong></p>
//   <h2 align="center">标题</h2>
//
// Inside an HTML block Markdown is not read, so the content is HTML:
// <strong> / <em> / <code> / <del> / <a href title> / <img src alt title> /
// <br> / <mark class="hm-hl-…"> are the editor's bold, italic, code,
// strikethrough, link, picture, line break and highlight; any other tag is
// inline HTML exactly as in a Markdown paragraph (<u>, <kbd>, <font> become
// the editable html_span, the rest raw HTML). Text is literal (`**`, `$x$`,
// `==x==` are characters). Formulas and footnote references have no HTML
// spelling: a paragraph holding one is not aligned (editor-block-align.js).
//
// Only that shape is read: a <p> / <h1>…<h6> whose only attribute is
// `align` (left / center / right), with a closing tag at the end, no block
// tags inside and every one of the tags above complete and well nested.
// Anything else (style, a width, a <div>, `<p align="center"><img …></p>`
// — an aligned image block, lib/aligned-image.js) stays the raw HTML it was.
//
// Whitespace, as a Markdown paragraph reads it: blanks around a line ending
// and at the content's edges are not text; a line ending is a soft line
// break, except right after <br> (the writer puts one there to keep lines
// short). The writer spells blanks that would be dropped as `&#x20;`, and a
// line ending right after another one as `&#10;` (a blank line would end
// the HTML block).
//
// This module is pure (no DOM, no editor): the remark side
// (editor-block-align.js) turns its result into the editor's nodes, the
// writer works on ProseMirror nodes by their type names.

import { decodeNamedCharacterReference } from 'decode-named-character-reference'

export const BLOCK_ALIGNS = ['left', 'center', 'right']

const WRAPPER = /^[ \t]*<(p|h[1-6])\s+align\s*=\s*(?:"([a-z]+)"|'([a-z]+)'|([a-z]+))\s*>([\s\S]*)<\/\1\s*>[ \t\r\n]*$/i

// CommonMark inline raw HTML (spec 6.6).
const ATTRIBUTE = '(?:\\s+[a-zA-Z_:][a-zA-Z0-9_.:-]*(?:\\s*=\\s*(?:[^"\'=<>`\\s]+|\'[^\']*\'|"[^"]*"))?)'
const OPEN_TAG = new RegExp(`<([a-zA-Z][a-zA-Z0-9-]*)(${ATTRIBUTE}*)\\s*(/?)>`, 'y')
const CLOSE_TAG = /<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/y
const OTHER_HTML = /<!--(?:-?>|[\s\S]*?-->)|<\?[\s\S]*?\?>|<![a-zA-Z][^>]*>|<!\[CDATA\[[\s\S]*?\]\]>/y
const ATTR_ITEM = /\s+([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:([^"'=<>`\s]+)|'([^']*)'|"([^"]*)"))?/y

// HTML block tags (CommonMark type 6): a paragraph holding one is not a
// paragraph in a browser (`<p>` closes before `<div>`).
const BLOCK_TAGS = new Set(('address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt ' +
  'fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link main menu ' +
  'menuitem nav noframes ol optgroup option p param search section summary table tbody td tfoot th thead title tr track ul ' +
  'pre script style textarea').split(' '))

const HIGHLIGHT_COLORS = new Set(['yellow', 'red', 'blue'])
// Tags read as formatting: an opening one is closed by the next closing one.
const PAIRED = new Set(['strong', 'em', 'del', 'a', 'mark', 'code'])
const FLOW = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition'])

// `&name;` / `&#123;` / `&#x7b;` (CommonMark: the semicolon is required);
// anything else stays as written.
const decodeEntities = (text) => text.replace(/&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([a-zA-Z][a-zA-Z\d]{0,31}));/g, (entity, dec, hex, name) => {
  if (name) {
    const value = decodeNamedCharacterReference(name)
    return value === false ? entity : value
  }
  const code = dec ? Number(dec) : Number.parseInt(hex, 16)
  if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\uFFFD'
  return String.fromCodePoint(code)
})

const attributesOf = (written) => {
  const attrs = new Map()
  ATTR_ITEM.lastIndex = 0
  for (let match = ATTR_ITEM.exec(written); match; match = ATTR_ITEM.exec(written)) {
    const name = match[1].toLowerCase()
    if (attrs.has(name)) return null
    const raw = match[2] ?? match[3] ?? match[4]
    attrs.set(name, raw == null ? '' : decodeEntities(raw))
  }
  return attrs
}
const only = (attrs, names) => [...attrs.keys()].every((name) => names.includes(name))

// The inner HTML as tokens: { kind: 'text', raw, at } / { kind: 'tag', raw, at, name, close, attrs, selfClosing } / { kind: 'other', raw, at }.
function tokenize(inner) {
  const tokens = []
  let text = ''
  let textAt = 0
  const flush = () => {
    if (text) tokens.push({ kind: 'text', raw: text, at: textAt })
    text = ''
  }
  let at = 0
  while (at < inner.length) {
    if (inner[at] === '<') {
      let match = null
      let token = null
      for (const [re, make] of [
        [CLOSE_TAG, (m) => ({ kind: 'tag', close: true, name: m[1].toLowerCase() })],
        [OPEN_TAG, (m) => ({ kind: 'tag', close: false, name: m[1].toLowerCase(), written: m[2], selfClosing: m[3] === '/' })],
        [OTHER_HTML, () => ({ kind: 'other' })]
      ]) {
        re.lastIndex = at
        match = re.exec(inner)
        if (match) { token = make(match); break }
      }
      if (token) {
        flush()
        tokens.push({ ...token, raw: match[0], at })
        at += match[0].length
        textAt = at
        continue
      }
    }
    if (!text) textAt = at
    text += inner[at]
    at += 1
  }
  flush()
  return tokens
}

/**
 * `<p align="center">…</p>` / `<h2 align="right">…</h2>` → { tag, depth,
 * align, children } (mdast phrasing: text, break, strong, emphasis,
 * inlineCode, delete, link, image, highlight, html), or null when the HTML is
 * not that shape. `offset`: where `html` starts in the source — children get
 * positions when the block is one line (the source map places the caret).
 */
export function parseAlignedBlockHtml(html, offset = null) {
  try {
    return readAlignedBlockHtml(html, offset)
  } catch {
    return null
  }
}

function readAlignedBlockHtml(html, offset) {
  if (typeof html !== 'string' || !/^[ \t]*<(?:p|h[1-6])\s/i.test(html)) return null
  const wrapper = WRAPPER.exec(html)
  if (!wrapper) return null
  const align = (wrapper[2] || wrapper[3] || wrapper[4]).toLowerCase()
  if (!BLOCK_ALIGNS.includes(align)) return null
  const tag = wrapper[1].toLowerCase()
  const inner = wrapper[5]
  const innerAt = html.indexOf('>', html.indexOf('align')) + 1
  // `offset`: a number, or a point { line, column, offset } (mdast).
  const point = Number.isInteger(offset) ? { offset } : offset
  const located = Number.isInteger(point?.offset) && !html.includes('\n')
  const at = (delta) => (Number.isInteger(point.line) && Number.isInteger(point.column)
    ? { line: point.line, column: point.column + innerAt + delta, offset: point.offset + innerAt + delta }
    : { offset: point.offset + innerAt + delta })
  const position = (from, to) => (located ? { start: at(from), end: at(to) } : undefined)
  const tokens = tokenize(inner)

  const root = { children: [] }
  const stack = [{ node: root, name: null }]
  const top = () => stack[stack.length - 1].node
  const add = (node) => { top().children.push(node) }
  // A line ending is a soft line break; a heading is one line (a browser
  // shows a space there).
  const lineEnd = () => add(tag === 'p' ? { type: 'break', data: { isInline: true } } : { type: 'text', value: ' ' })
  let afterBreak = false
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token.kind === 'text') {
      let raw = token.raw
      let start = token.at
      if (index === 0) {
        const lead = /^[ \t\r\n]*/.exec(raw)[0].length
        raw = raw.slice(lead)
        start += lead
      }
      if (index === tokens.length - 1) raw = raw.replace(/[ \t\r\n]+$/, '')
      // The line ending the writer puts after <br>.
      if (afterBreak) {
        const lead = /^[ \t]*\r?\n[ \t]*/.exec(raw)?.[0].length || 0
        raw = raw.slice(lead)
        start += lead
      }
      afterBreak = false
      // Lines, without the blanks around their line endings.
      const re = /[ \t]*\r?\n[ \t]*/g
      let last = 0
      const pushText = (from, to) => {
        if (from >= to) return
        const value = decodeEntities(raw.slice(from, to))
        if (/\r/.test(value)) throw new Error('cr')
        // `&#10;` is a line break too.
        value.split('\n').forEach((part, i) => {
          if (i) lineEnd()
          if (part) add({ type: 'text', value: part, position: value === raw.slice(from, to) ? position(start + from, start + to) : undefined })
        })
      }
      for (let match = re.exec(raw); match; match = re.exec(raw)) {
        pushText(last, match.index)
        lineEnd()
        last = match.index + match[0].length
      }
      pushText(last, raw.length)
      continue
    }
    afterBreak = false
    if (token.kind === 'other') {
      add({ type: 'html', value: token.raw })
      continue
    }
    const { name } = token
    if (BLOCK_TAGS.has(name)) return null
    const attrs = token.close ? new Map() : attributesOf(token.written || '')
    if (!attrs) return null
    if (token.close) {
      if (!PAIRED.has(name)) {
        add({ type: 'html', value: token.raw })
        continue
      }
      // These pair strictly (`<strong><em>a</strong></em>` is not read).
      const open = stack[stack.length - 1]
      if (open.name !== name) return null
      stack.pop()
      if (!open.mapped) {
        add({ type: 'html', value: token.raw })
        continue
      }
      if (!open.node.children.length) return null
      open.node.position = position(open.at, token.at + token.raw.length)
      continue
    }
    const plain = attrs.size === 0 && !token.selfClosing
    const open = (node) => {
      add(node)
      stack.push({ node, name, mapped: true, at: token.at })
    }
    // The same tag with attributes: inline HTML, still paired.
    const asHtml = () => {
      add({ type: 'html', value: token.raw })
      if (PAIRED.has(name) && !token.selfClosing) stack.push({ node: top(), name, mapped: false })
    }
    if (name === 'strong' && plain) { open({ type: 'strong', children: [] }); continue }
    if (name === 'em' && plain) { open({ type: 'emphasis', children: [] }); continue }
    if (name === 'del' && plain) { open({ type: 'delete', children: [] }); continue }
    if (name === 'mark' && attrs.size === 1 && !token.selfClosing) {
      const color = /^hm-hl-([a-z]+)$/.exec(attrs.get('class') || '')?.[1]
      if (color && HIGHLIGHT_COLORS.has(color)) { open({ type: 'highlight', color, data: { hName: 'mark' }, children: [] }); continue }
    }
    if (name === 'a' && attrs.has('href') && only(attrs, ['href', 'title']) && !token.selfClosing) {
      if (stack.some((entry) => entry.name === 'a' && entry.mapped)) return null
      open({ type: 'link', url: attrs.get('href'), title: attrs.has('title') ? attrs.get('title') : null, children: [] })
      continue
    }
    if (name === 'code' && plain) {
      // Text only, on one line, up to </code>.
      const body = tokens[index + 1]
      const end = tokens[index + 2]
      if (body?.kind !== 'text' || end?.kind !== 'tag' || !end.close || end.name !== 'code' || /[\r\n]/.test(body.raw)) return null
      const value = decodeEntities(body.raw)
      if (!value) return null
      add({ type: 'inlineCode', value, position: position(token.at, end.at + end.raw.length) })
      index += 2
      continue
    }
    if (name === 'img' && attrs.has('src') && only(attrs, ['src', 'alt', 'title'])) {
      add({ type: 'image', url: attrs.get('src'), alt: attrs.get('alt') || '', title: attrs.has('title') ? attrs.get('title') : null, position: position(token.at, token.at + token.raw.length) })
      continue
    }
    if (name === 'br' && attrs.size === 0) {
      add({ type: 'break' })
      afterBreak = true
      continue
    }
    asHtml()
  }
  if (stack.length !== 1) return null
  // Something to see: a paragraph of blanks is no paragraph. (A no-break
  // space is something: only blanks and line endings are not.) Nor is one of
  // only raw HTML: `<p align="center"><img src="a.png" width="64"></p>` stays
  // the raw HTML block it was (aligned images keep only that exact shape).
  const visible = (nodes) => nodes.some((node) => (
    node.type === 'text' || node.type === 'inlineCode' ? /[^ \t\r\n]/.test(node.value)
      : node.type !== 'break' && node.type !== 'html' && (node.children ? visible(node.children) : true)))
  if (!visible(root.children)) return null
  // Edge breaks show nothing (as in a Markdown paragraph).
  const kids = root.children
  while (kids.length && kids[0].type === 'break') kids.shift()
  while (kids.length && kids[kids.length - 1].type === 'break') kids.pop()
  return {
    tag,
    depth: tag === 'p' ? 0 : Number(tag.slice(1)),
    align,
    children: kids
  }
}

// --- Writing ---------------------------------------------------------------

const escapeText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (text) => escapeText(String(text ?? '')).replace(/"/g, '&quot;').replace(/\r?\n/g, '&#10;')

// The tags of one mark, or null when HTML cannot spell it here.
function markTags(mark) {
  const name = mark.type.name
  const attrs = mark.attrs || {}
  switch (name) {
    case 'strong': return ['<strong>', '</strong>']
    case 'emphasis': return ['<em>', '</em>']
    case 'strike_through': return ['<del>', '</del>']
    case 'inlineCode': return ['<code>', '</code>']
    case 'subscript': return ['<sub>', '</sub>']
    case 'superscript': return ['<sup>', '</sup>']
    case 'highlight': {
      const color = attrs.color || 'yellow'
      return HIGHLIGHT_COLORS.has(color) ? [`<mark class="hm-hl-${color}">`, '</mark>'] : null
    }
    case 'link': return [`<a href="${escapeAttr(attrs.href || '')}"${attrs.title ? ` title="${escapeAttr(attrs.title)}"` : ''}>`, '</a>']
    case 'text_color':
    case 'html_span': {
      const open = String(attrs.open || '')
      const close = String(attrs.close || '')
      return /^<[a-zA-Z][^>]*>$/.test(open) && /^<\/[a-zA-Z][a-zA-Z0-9-]*\s*>$/.test(close) && !/[\r\n]/.test(open) ? [open, close] : null
    }
    default: return null
  }
}

const isBreakNode = (node) => /^hard_?break$/.test(node.type.name)
const isSoftBreak = (node) => isBreakNode(node) && node.attrs?.isInline === true
const isCodeMarked = (node) => (node.marks || []).some((mark) => mark.type.name === 'inlineCode')
const isBlankText = (node) => node.isText && /^[ \t]*$/.test(node.text) && !isCodeMarked(node)

// What a text block's inline content can hold to be written as HTML:
// null = everything, else the type name of the first thing that cannot.
export function unspellableInAlignedBlock(block) {
  let found = null
  let html = false
  let visible = false
  block.forEach((node) => {
    if (found) return
    for (const mark of node.marks || []) {
      if (!markTags(mark)) { found = mark.type.name; return }
    }
    if (node.isText) {
      if (/[\r\n]/.test(node.text)) found = 'newline'
      else if (/[^ \t]/.test(node.text)) visible = true
      return
    }
    if (isBreakNode(node)) return
    if (node.type.name === 'image') { visible = true; return }
    if (node.type.name === 'html') {
      const value = String(node.attrs?.value || '')
      html = true
      if (/\n[ \t]*\n/.test(value)) found = 'html'
      // `<span>s</span>` as one atom: its text is read as text.
      else if (/[^ \t\r\n]/.test(value.replace(/<!--[\s\S]*?-->|<[^>]*>/g, ''))) visible = true
      return
    }
    found = node.type.name
  })
  // Only raw HTML (no text, no image): read back as a raw HTML block.
  if (!found && html && !visible) return 'html'
  return found
}

/**
 * A paragraph / heading node with an `align` attr → its HTML, or null when it
 * has nothing to write (empty, only breaks and blanks — no Markdown at all,
 * like an empty paragraph) or holds something HTML cannot spell.
 */
export function alignedBlockHtml(block) {
  const align = block.attrs?.align
  if (!BLOCK_ALIGNS.includes(align)) return null
  const tag = block.type.name === 'heading' ? `h${Math.min(6, Math.max(1, Number(block.attrs.level) || 1))}` : 'p'
  const all = []
  block.forEach((node) => all.push(node))
  // Lines of only breaks / blanks at the edges are not written (as in a
  // Markdown paragraph, inline-serializer.js trimEdgeLines).
  let start = 0
  for (;;) {
    let at = start
    while (at < all.length && isBlankText(all[at])) at += 1
    if (at < all.length && isBreakNode(all[at])) { start = at + 1; continue }
    if (at === all.length) start = at
    break
  }
  let end = all.length
  while (end > start && (isBreakNode(all[end - 1]) || isBlankText(all[end - 1]))) end -= 1
  const nodes = all.slice(start, end)
  if (!nodes.length) return null
  if (unspellableInAlignedBlock({ forEach: (fn) => nodes.forEach(fn) })) return null

  // Segments: { text } (escaped, its blanks may need spelling), { raw }, { nl }.
  const out = []
  const stack = [] // { mark, close }
  const sameMark = (a, b) => a.type === b.type && JSON.stringify(a.attrs) === JSON.stringify(b.attrs)
  const has = (marks, mark) => marks.some((m) => sameMark(m, mark))
  // Characters from node `index` on that carry `mark` (a leaf counts 1).
  const extent = (index, mark) => {
    let length = 0
    for (let at = index; at < nodes.length && has(nodes[at].marks || [], mark); at += 1) length += nodes[at].isText ? nodes[at].text.length : 1
    return length
  }
  let lastWasBreak = false
  nodes.forEach((node, index) => {
    const marks = node.marks || []
    let keep = 0
    while (keep < stack.length && has(marks, stack[keep].mark)) keep += 1
    // <code> holds text only: a mark that starts inside code closes the code
    // and opens it again inside the new mark.
    if (marks.some((mark) => !stack.slice(0, keep).some((open) => sameMark(open.mark, mark)))) {
      const code = stack.slice(0, keep).findIndex((open) => open.mark.type.name === 'inlineCode')
      if (code >= 0) keep = code
    }
    for (let at = stack.length - 1; at >= keep; at -= 1) out.push({ raw: stack[at].close })
    stack.length = keep
    const opening = marks
      .filter((mark) => !stack.some((open) => sameMark(open.mark, mark)))
      .map((mark, order) => ({ mark, order, code: mark.type.name === 'inlineCode', length: extent(index, mark) }))
      // Code innermost (its content is text only), then the longer run outside.
      .sort((x, y) => x.code - y.code || y.length - x.length || x.mark.type.rank - y.mark.type.rank || x.order - y.order)
    for (const { mark } of opening) {
      const [openTag, closeTag] = markTags(mark)
      out.push({ raw: openTag })
      stack.push({ mark, close: closeTag })
    }
    if (node.isText) {
      out.push({ text: escapeText(node.text) })
      lastWasBreak = false
    } else if (isSoftBreak(node)) {
      // A line ending right after another is a blank line: it would end the
      // HTML block.
      out.push(lastWasBreak ? { raw: '&#10;' } : { nl: true })
      lastWasBreak = true
    } else if (isBreakNode(node)) {
      out.push({ raw: '<br>' }, { nl: true })
      lastWasBreak = true
    } else if (node.type.name === 'image') {
      const { src, alt, title } = node.attrs
      out.push({ raw: `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}"${title ? ` title="${escapeAttr(title)}"` : ''}>` })
      lastWasBreak = false
    } else {
      out.push({ raw: String(node.attrs?.value ?? '') })
      lastWasBreak = false
    }
  })
  for (let at = stack.length - 1; at >= 0; at -= 1) out.push({ raw: stack[at].close })

  // Blanks next to a line ending or the content's edges are dropped on
  // reading: spell them.
  const charBefore = (index) => {
    for (let at = index - 1; at >= 0; at -= 1) {
      const seg = out[at]
      if (seg.nl) return '\n'
      const value = seg.text ?? seg.raw
      if (value) return value[value.length - 1]
    }
    return null
  }
  const charAfter = (index) => {
    for (let at = index + 1; at < out.length; at += 1) {
      const seg = out[at]
      if (seg.nl) return '\n'
      const value = seg.text ?? seg.raw
      if (value) return value[0]
    }
    return null
  }
  const spell = (ch) => (ch === '\t' ? '&#x9;' : '&#x20;')
  let html = ''
  out.forEach((seg, index) => {
    if (seg.nl) { html += '\n'; return }
    if (seg.raw != null) { html += seg.raw; return }
    let text = seg.text
    const before = charBefore(index)
    const after = charAfter(index)
    if ((before == null || before === '\n') && /^[ \t]/.test(text)) text = spell(text[0]) + text.slice(1)
    if ((after == null || after === '\n') && /[ \t]$/.test(text)) text = text.slice(0, -1) + spell(text[text.length - 1])
    html += text
  })
  return `<${tag} align="${align}">${html}</${tag}>`
}

// The aligned blocks of an mdast tree become paragraphs / headings with
// `data.hmAlign` (Milkdown has wrapped a block-level `html` node in a
// paragraph in the root, quotes and list items; a footnote definition holds
// it bare). `after(node)` runs on each converted node.
export function convertAlignedBlocks(tree, after = null) {
  const convert = (node) => {
    const html = node.type === 'html'
      ? node
      : node.type === 'paragraph' && node.children?.length === 1 && node.children[0].type === 'html' ? node.children[0] : null
    if (!html || typeof html.value !== 'string') return null
    const block = parseAlignedBlockHtml(html.value, html.position?.start || null)
    if (!block) return null
    const converted = block.depth
      ? { type: 'heading', depth: block.depth, children: block.children }
      : { type: 'paragraph', children: block.children }
    converted.data = { hmAlign: block.align }
    if (html.position) converted.position = html.position
    if (after) after(converted)
    return converted
  }
  const walk = (parent) => {
    if (!Array.isArray(parent?.children)) return
    if (!FLOW.has(parent.type) && parent.type !== 'list') return
    parent.children.forEach((node, index) => {
      const converted = FLOW.has(parent.type) ? convert(node) : null
      if (converted) parent.children[index] = converted
      else walk(node)
    })
  }
  walk(tree)
  return tree
}

// Is this mdast `html` value (a block) an aligned paragraph / heading?
export const isAlignedBlockHtml = (value) => parseAlignedBlockHtml(value) != null

// --- Pandoc ----------------------------------------------------------------

// Every aligned block of an mdast tree: callback(node, index, parent, block).
export function visitAlignedBlocks(tree, callback) {
  const walk = (parent) => {
    if (!Array.isArray(parent?.children)) return
    if (!FLOW.has(parent.type) && parent.type !== 'list') return
    parent.children.forEach((node, index) => {
      let block = null
      try {
        block = node.type === 'html' ? parseAlignedBlockHtml(node.value) : null
      } catch {
        block = null
      }
      if (block) callback(node, index, parent, block)
      else walk(node)
    })
  }
  walk(tree)
}

// Pandoc's Word / ODT / RTF / LaTeX writers drop raw HTML, and an aligned
// paragraph with it: it gets the plain Markdown paragraph / heading (the
// alignment is lost, like an aligned image's). `toMarkdown(mdastNode)`
// writes one block.
export function plainAlignedBlocks(markdown, parse, toMarkdown) {
  const source = String(markdown || '')
  if (!/<(?:p|h[1-6])\s+align/i.test(source)) return source
  const edits = []
  visitAlignedBlocks(parse(source), (node, _index, _parent, block) => {
    const start = node.position?.start?.offset
    const end = node.position?.end?.offset
    if (!Number.isInteger(start) || !Number.isInteger(end)) return
    // A soft line break is a line ending in Markdown (mdast `break` is hard).
    const softBreaks = (nodes) => nodes.map((child) => (child.type === 'break' && child.data?.isInline
      ? { type: 'text', value: '\n' }
      : child.children ? { ...child, children: softBreaks(child.children) } : child))
    const children = softBreaks(block.children)
    const mdast = block.depth
      ? { type: 'heading', depth: block.depth, children }
      : { type: 'paragraph', children }
    const text = String(toMarkdown(mdast) || '').replace(/\n+$/, '')
    if (!text) return
    // In a list item / quote the later lines need the container's prefix.
    const lineStart = source.lastIndexOf('\n', start - 1) + 1
    const prefix = source.slice(lineStart, start).replace(/[^\s>]/g, ' ')
    edits.push({ start, end, text: text.replace(/\n/g, `\n${prefix}`) })
  })
  return edits.reduceRight((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), source)
}
