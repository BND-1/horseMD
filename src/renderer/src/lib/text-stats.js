// What the status bar counts (#186): the text a reader sees, not the Markdown
// around it. `**重点**` is 2 characters, a link is its text, formulas, images
// and diagrams are pictures, front matter is not part of the text.
//
// The rich editor counts its ProseMirror document (`docCounts`), the source
// textarea the parsed Markdown (lib/markdown-text-stats.js). Both hand each
// text block's text to the one `countText` here, so both give one number —
// locked by scripts/test-text-stats.mjs and scripts/test-text-stats-ui.mjs.

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu
// A run of letters / digits; `don't`, `well-known` and `3.14` are one word.
const WORD = /[\p{L}\p{N}\p{M}]+(?:['’-][\p{L}\p{N}\p{M}]+|(?<=\p{N})[.,:]\p{N}+)*/gu
// Not characters of the text: line ends, the zero-width sentinels some files
// and the editor itself use.
const UNCOUNTED = /[\r\n​﻿]+/g
const PAIRS = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g

export const EMPTY_COUNTS = Object.freeze({ chars: 0, charsNoSpace: 0, cjk: 0, words: 0 })

const matches = (text, pattern) => (text.match(pattern) || []).length
const lengthOf = (text) => text.length - matches(text, PAIRS)

// `cjk`: Chinese / Japanese characters (each is a word, as in Word and
// Typora); `words`: the words of every other script.
export function countText(text) {
  const visible = String(text || '')
  if (!visible) return EMPTY_COUNTS
  const line = visible.replace(UNCOUNTED, '')
  if (!line) return EMPTY_COUNTS
  return {
    chars: lengthOf(line),
    charsNoSpace: lengthOf(line.replace(/\s+/g, '')),
    cjk: matches(visible, CJK),
    words: matches(visible.replace(CJK, ' '), WORD)
  }
}

export const addCounts = (a, b) => (b === EMPTY_COUNTS ? a : a === EMPTY_COUNTS ? b : {
  chars: a.chars + b.chars,
  charsNoSpace: a.charsNoSpace + b.charsNoSpace,
  cjk: a.cjk + b.cjk,
  words: a.words + b.words
})

// Reading speed: about 400 Chinese characters or 220 English words a minute.
export function summarizeCounts(counts) {
  const words = counts.cjk + counts.words
  return {
    words,
    chars: counts.chars,
    charsNoSpace: counts.charsNoSpace,
    readMin: words ? Math.max(1, Math.round(counts.cjk / 400 + counts.words / 220)) : 0
  }
}

// Code blocks shown as a picture: formulas (Crepe keeps `$$` as LaTeX code),
// diagrams, drawings.
export const isPictureLanguage = (language) => /^(?:latex|mermaid|svg|plantuml|puml|markmap)$/i.test(String(language || '').trim())

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const INLINE_TAG = /^(?:a|abbr|b|bdi|bdo|big|cite|code|data|del|dfn|em|font|i|ins|kbd|label|mark|q|rp|rt|ruby|s|samp|small|span|strike|strong|sub|sup|time|tt|u|var|wbr)$/i

// The visible text of raw HTML: tags gone (a block tag ends the line),
// comments, scripts, styles and drawings too.
export function htmlVisibleText(html) {
  const value = String(html || '')
  if (!value.includes('<') && !value.includes('&')) return value
  return value
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style|svg|template|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<\/?([a-z][\w:-]*)(?:"[^"]*"|'[^']*'|[^>"'])*>/gi, (_tag, name) => (INLINE_TAG.test(name) ? '' : '\n'))
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (entity, dec, hex, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? entity
      const code = dec ? Number(dec) : Number.parseInt(hex, 16)
      try { return String.fromCodePoint(code) } catch { return entity }
    })
}

// --- the rich editor's document -------------------------------------------

const isCode = (node) => node.type.spec.code === true || node.type.name === 'code_block'

// A text block's visible text; everything that is not text ends a word.
const inlineText = (block) => {
  let text = ''
  block.forEach((child) => {
    if (child.isText) text += child.text
    else if (child.type.name === 'html') text += htmlVisibleText(child.attrs.value)
    else if (child.isLeaf) text += child.type.name === 'hardbreak' || !child.type.spec.leafText ? '\n' : child.textContent || '\n'
    else text += inlineText(child)
  })
  return text
}

const blockText = (node, literalCode = false) => {
  if (isCode(node)) return !literalCode && isPictureLanguage(node.attrs.language) ? '' : node.textContent
  return inlineText(node)
}

// ProseMirror nodes never change: a block is counted once, and an edit
// recounts only the blocks it touched.
const cache = new WeakMap()
function nodeCounts(node) {
  const known = cache.get(node)
  if (known) return known
  let counts = EMPTY_COUNTS
  if (node.isTextblock) counts = countText(blockText(node))
  else if (node.type.name === 'html') counts = countText(htmlVisibleText(node.attrs.value))
  else if (!node.isLeaf && node.type.name !== 'frontmatter') node.forEach((child) => { counts = addCounts(counts, nodeCounts(child)) })
  cache.set(node, counts)
  return counts
}

export const docCounts = (doc) => (doc ? nodeCounts(doc) : EMPTY_COUNTS)

// The counts of `from`…`to`. A selection inside one code block counts its
// code, also a formula's or a diagram's (the user is selecting that source).
export function rangeCounts(doc, from, to) {
  if (!(to > from)) return EMPTY_COUNTS
  const $from = doc.resolve(from)
  if ($from.sameParent(doc.resolve(to)) && $from.parent.isTextblock && isCode($from.parent)) {
    return countText($from.parent.textContent.slice($from.parentOffset, $from.parentOffset + (to - from)))
  }
  let counts = EMPTY_COUNTS
  doc.nodesBetween(from, to, (node, pos) => {
    const end = pos + node.nodeSize
    if (from <= pos && to >= end) {
      counts = addCounts(counts, nodeCounts(node))
      return false
    }
    if (!node.isTextblock) return true
    const start = Math.max(0, from - pos - 1)
    const stop = Math.min(node.content.size, to - pos - 1)
    if (stop > start) counts = addCounts(counts, countText(blockText(node.cut(start, stop))))
    return false
  })
  return counts
}

// Cell selections have one range per cell.
export function selectionCounts(doc, selection) {
  if (!selection || selection.empty) return EMPTY_COUNTS
  return selection.ranges.reduce((counts, range) => addCounts(counts, rangeCounts(doc, range.$from.pos, range.$to.pos)), EMPTY_COUNTS)
}
