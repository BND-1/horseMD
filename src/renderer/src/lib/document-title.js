// The name of a document that has no file yet (user request 2026-12-16, #172):
// the tab shows it instead of 未命名 and the save dialog suggests it, as VS
// Code's untitled tabs show their first line and iA Writer / Bear name a note
// after its first line.
//
//   1. a `title:` in the front matter (Jekyll / Hugo),
//   2. else the first level-1 heading anywhere in the document,
//   3. else the first line of text (a heading of another level, a paragraph,
//      a list item, a quote), cut at the end of its first sentence.
//
// The result is a file name: Markdown and HTML are taken out, characters no
// file system takes are replaced, the name is at most 40 characters (VS
// Code's limit for its untitled labels) and 200 UTF-8 bytes, and never a
// Windows device name. '' when the document has nothing to name it after.
// Pure: runs on every edit of an unsaved tab, so it reads at most the first
// SCAN_LIMIT characters and never parses the document.

export const TITLE_MAX_CHARS = 40
const TITLE_MAX_BYTES = 200
const SCAN_LIMIT = 100000

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const ATX_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/
const SETEXT_H1_RE = /^ {0,3}=+[ \t]*$/
const SETEXT_H2_RE = /^ {0,3}-+[ \t]*$/
const THEMATIC_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const LINK_DEF_RE = /^ {0,3}\[[^\]]+\]:/
const TABLE_ROW_RE = /^ {0,3}\|/
const TABLE_DELIM_RE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/
const HTML_HEADING_RE = /^ {0,3}<h([1-6])\b[^>]*>(.*?)<\/h\1>\s*$/i
const MATH_FENCE_RE = /^ {0,3}(\$\$|\\\[)/
const HTML_LINE_RE = /^ {0,3}<\/?[a-zA-Z][^>]*>\s*$/
const QUOTE_RE = /^ {0,3}> ?/
const LIST_RE = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+/
const TASK_RE = /^\[[ xX]\][ \t]+/

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    return ENTITIES[body.toLowerCase()] ?? whole
  })
}

// Visible text of one line of inline Markdown: what the editor shows.
export function inlineText(line) {
  let s = String(line || '')
  s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
  // CriticMarkup: a deletion and a comment are not text of the document.
  s = s.replace(/\{>>[\s\S]*?<<\}/g, '')
    .replace(/\{--[\s\S]*?--\}/g, '')
    .replace(/\{~~[\s\S]*?~>([\s\S]*?)~~\}/g, '$1')
    .replace(/\{\+\+([\s\S]*?)\+\+\}/g, '$1')
    .replace(/\{==([\s\S]*?)==\}/g, '$1')
  // Code spans keep their text and protect it from the rules below.
  const code = []
  s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _ticks, body) => {
    code.push(body.trim())
    return `\u0000${code.length - 1}\u0000`
  })
  // Escaped characters are text: kept away from the emphasis rules.
  const escaped = []
  s = s.replace(/\\([!-/:-@[-`{-~])/g, (_, ch) => {
    escaped.push(ch)
    return `\u0001${escaped.length - 1}\u0001`
  })
  s = s.replace(/!\[[^\]]*\]\((?:[^()]|\([^)]*\))*\)/g, ' ')
    .replace(/!\[[^\]]*\]\[[^\]]*\]/g, ' ')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/<((?:https?|mailto|ftp):[^>\s]+)>/gi, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/\$\$?([^$]+)\$\$?/g, '$1')
    .replace(/\*\*|__|~~|==/g, '')
    .replace(/(^|[^\p{L}\p{N}*])\*(?=\S)([^*]*?\S)\*(?![\p{L}\p{N}])/gu, '$1$2')
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([^_]*?\S)_(?![\p{L}\p{N}])/gu, '$1$2')
  s = s.replace(/\u0001(\d+)\u0001/g, (_, i) => escaped[Number(i)] ?? '')
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => code[Number(i)] ?? '')
  return decodeEntities(s).replace(/\s+/g, ' ').trim()
}

function frontMatterTitle(lines) {
  const fence = lines[0]?.trim()
  if (fence !== '---' && fence !== '+++') return { title: '', end: 0 }
  for (let i = 1; i < Math.min(lines.length, 400); i++) {
    const line = lines[i].trim()
    if (line === fence || (fence === '---' && line === '...')) {
      let title = ''
      for (let j = 1; j < i; j++) {
        const m = /^title[ \t]*[:=][ \t]*(.*?)[ \t]*$/.exec(lines[j])
        if (!m) continue
        let value = m[1]
        if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1)
        if (/^[|>]/.test(value)) value = ''
        title = value.replace(/\s+/g, ' ').trim()
        break
      }
      return { title, end: i + 1 }
    }
  }
  return { title: '', end: 0 }
}

// The first sentence of a line of body text (Notes / Bear take the first
// line; a Chinese paragraph is usually one long line).
function firstSentence(text) {
  const m = /[。！？!?；;…]|\.(?=\s|$)/.exec(text)
  return m && m.index >= 2 ? text.slice(0, m.index) : text
}

// The title the document gives itself, as plain text ('' if none).
export function documentTitleFromMarkdown(markdown) {
  const source = String(markdown || '').slice(0, SCAN_LIMIT).replace(/^\uFEFF/, '')
  if (!source.trim()) return ''
  const lines = source.split(/\r\n|\r|\n/)
  const front = frontMatterTitle(lines)
  if (front.title) return inlineText(front.title)
  let fence = null
  let math = null
  let comment = false
  let htmlBlock = false
  let table = false
  let prevBlank = true
  let paragraph = false
  let first = ''
  for (let i = front.end; i < lines.length; i++) {
    const line = lines[i]
    const blank = !line.trim()
    if (fence) {
      const m = FENCE_RE.exec(line)
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(line.indexOf(m[1]) + m[1].length).trim()) fence = null
      prevBlank = false
      continue
    }
    if (math) {
      if (line.includes(math)) math = null
      prevBlank = false
      continue
    }
    if (comment) {
      if (line.includes('-->')) comment = false
      prevBlank = false
      continue
    }
    // An HTML heading: `<h1 align="center">…</h1>` (段落对齐) or inside a
    // README's `<div align="center">` block.
    const htmlHeading = HTML_HEADING_RE.exec(line)
    if (htmlHeading && !paragraph) {
      const text = inlineText(htmlHeading[2])
      prevBlank = false
      if (text && htmlHeading[1] === '1') return text
      if (text && !first) first = text
      continue
    }
    if (htmlBlock || table) {
      if (blank) htmlBlock = table = false
      prevBlank = blank
      continue
    }
    if (blank) {
      prevBlank = true
      paragraph = false
      continue
    }
    const fenceMatch = FENCE_RE.exec(line)
    if (fenceMatch) {
      fence = fenceMatch[1]
      paragraph = false
      continue
    }
    const mathMatch = MATH_FENCE_RE.exec(line)
    if (mathMatch) {
      const close = mathMatch[1] === '$$' ? '$$' : '\\]'
      const rest = line.slice(line.indexOf(mathMatch[1]) + mathMatch[1].length)
      if (!rest.includes(close)) math = close
      paragraph = false
      prevBlank = false
      continue
    }
    if (/^ {0,3}<!--/.test(line)) {
      if (!line.includes('-->')) comment = true
      prevBlank = false
      continue
    }
    // Indented code: four spaces after a blank line, outside a paragraph.
    if (prevBlank && !paragraph && /^(?: {4}|\t)/.test(line)) {
      prevBlank = false
      continue
    }
    prevBlank = false
    const atx = ATX_RE.exec(line)
    if (atx) {
      paragraph = false
      const text = inlineText(atx[2] || '')
      if (!text) continue
      if (atx[1].length === 1) return text
      if (!first) first = text
      continue
    }
    if (THEMATIC_RE.test(line) || LINK_DEF_RE.test(line) || TABLE_ROW_RE.test(line) || /^\s*\[TOC\]\s*$/i.test(line)) {
      paragraph = false
      continue
    }
    if (HTML_LINE_RE.test(line) && !paragraph) {
      htmlBlock = true
      continue
    }
    if (paragraph) continue
    // A table (its header row may start without a pipe).
    if (line.includes('|') && TABLE_DELIM_RE.test(lines[i + 1] ?? '') && (lines[i + 1] ?? '').includes('-')) {
      table = true
      continue
    }
    // A setext heading: this line underlined by the next one.
    const next = lines[i + 1] ?? ''
    if (SETEXT_H1_RE.test(next) || SETEXT_H2_RE.test(next)) {
      const text = inlineText(line)
      i += 1
      if (!text) continue
      if (SETEXT_H1_RE.test(next)) return text
      if (!first) first = text
      continue
    }
    paragraph = true
    if (first) continue
    let body = line
    for (let guard = 0; guard < 8; guard++) {
      const before = body
      body = body.replace(QUOTE_RE, '').replace(LIST_RE, '').replace(TASK_RE, '')
      if (body === before) break
    }
    const atxInside = ATX_RE.exec(body)
    if (atxInside) {
      const text = inlineText(atxInside[2] || '')
      if (text && atxInside[1].length === 1 && !QUOTE_RE.test(line) && !LIST_RE.test(line)) return text
      if (text) first = text
      continue
    }
    const text = inlineText(body)
    if (text) first = firstSentence(text)
  }
  return first
}

function graphemes(text) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment)
  }
  return Array.from(text)
}

const TRAILING_RE = /[\s.,，。、;；:：!！?？…·\-—–~～]+$/u
const LEADING_RE = /^[\s.\-—–·]+/u
const WINDOWS_DEVICE_RE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i

// A file name (without extension) made from a title: safe on Windows, macOS
// and Linux, at most TITLE_MAX_CHARS characters. '' when nothing is left.
export function fileNameFromTitle(title, { maxChars = TITLE_MAX_CHARS } = {}) {
  let s = String(title || '')
    .replace(/[\u200B\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s*[\\/:|]+\s*/g, (m) => (/\s/.test(m) ? ' - ' : '-'))
    .replace(/["*?<>]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/-{2,}/g, '-')
    .replace(LEADING_RE, '')
    .replace(TRAILING_RE, '')
  if (!s) return ''
  let parts = graphemes(s)
  if (parts.length > maxChars) {
    let cut = parts.slice(0, maxChars)
    // Not in the middle of an English word when there is a space to stop at.
    if (/[\p{L}\p{N}]/u.test(parts[maxChars]) && /[A-Za-z0-9]/.test(cut[cut.length - 1])) {
      const space = cut.lastIndexOf(' ')
      if (space >= maxChars / 2) cut = cut.slice(0, space)
    }
    parts = cut
  }
  const encoder = new TextEncoder()
  while (parts.length && encoder.encode(parts.join('')).length > TITLE_MAX_BYTES) parts.pop()
  s = parts.join('').replace(TRAILING_RE, '')
  if (!s || s === '.' || s === '..') return ''
  if (WINDOWS_DEVICE_RE.test(s)) s += '_'
  return s
}

const cache = new Map()

// The name an unsaved document goes by: '' when it has none (the caller
// shows 未命名 / Untitled). Memoized per text: it runs on every edit.
export function untitledDocumentName(markdown) {
  const key = String(markdown || '')
  if (cache.has(key)) return cache.get(key)
  const name = fileNameFromTitle(documentTitleFromMarkdown(key))
  if (cache.size >= 64) cache.delete(cache.keys().next().value)
  cache.set(key, name)
  return name
}

// Tabs of unsaved documents take their name from their text; every other tab
// keeps its title: a file, Settings, and a document the app gave and nobody
// edited (the welcome document: its text is still its saved text). Returns
// the same array when nothing changed, so a tabs update renders nothing extra.
export function withUntitledTitles(tabs, fallback) {
  if (!Array.isArray(tabs)) return tabs
  let changed = false
  const next = tabs.map((tab) => {
    if (!tab || tab.path || (tab.kind && tab.kind !== 'doc')) return tab
    if (tab.savedContent && tab.content === tab.savedContent) return tab
    const title = untitledDocumentName(tab.content) || fallback
    if (!title || title === tab.title) return tab
    changed = true
    return { ...tab, title }
  })
  return changed ? next : tabs
}
