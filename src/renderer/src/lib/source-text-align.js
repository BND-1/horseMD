// Follow a text node's value through the Markdown source it came from
// (pure; shared by the sub/superscript and highlight parses). A character
// written as a backslash escape or a character reference is not "plain":
// it never acts as a delimiter (CommonMark).

const ASCII_PUNCT = /[!-/:-@[-`{-~]/
const ENTITY = /^&(?:#[xX]([0-9a-fA-F]{1,6})|#(\d{1,7})|([A-Za-z][A-Za-z0-9]{1,31}));/
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }

// value index -> { at: source offset, plain: written literally } for a text
// node, or null when the value cannot be followed through the source
// (entities, unusual continuation prefixes).
export function alignText(value, source, start, end) {
  const map = new Array(value.length)
  let at = start
  // A text written U+200B + space (the leading-space sentinel, markdown-leading-
  // space.js) reaches us with the U+200B already stripped and its position
  // unchanged. Before, nothing after it could be followed: U+200B + ` a \==g==`
  // reopened as a highlight (fuzz seed 2829).
  if (source[at] === '\u200B' && value[0] !== '\u200B' && (value[0] === ' ' || value[0] === '\t') && source[at + 1] === value[0]) at += 1
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (char === '\n') {
      if (source[at] === '\r' && source[at + 1] === '\n') at += 1
      if (source[at] !== '\n' && source[at] !== '\r') return null
      map[index] = { at, plain: true }
      at += 1
      // Continuation-line indentation and quote prefixes are not in the value.
      const next = value[index + 1]
      while (at < end && (source[at] === ' ' || source[at] === '\t' || (source[at] === '>' && next !== '>'))) at += 1
      continue
    }
    if (source[at] === '\\' && ASCII_PUNCT.test(source[at + 1] || '') && source[at + 1] === char) {
      map[index] = { at, plain: false }
      at += 2
      continue
    }
    // A character reference (`&#x65;` — the strong / emphasis handlers
    // encode a neighbour that way, a tab inside sub/sup is `&#x9;`).
    if (source[at] === '&') {
      const entity = ENTITY.exec(source.slice(at, at + 40))
      if (entity) {
        const decoded = entity[1] ? String.fromCodePoint(parseInt(entity[1], 16)) : entity[2] ? String.fromCodePoint(parseInt(entity[2], 10)) : NAMED[entity[3]]
        if (decoded && decoded === value.slice(index, index + decoded.length)) {
          for (let k = 0; k < decoded.length; k += 1) map[index + k] = { at: at + (k ? entity[0].length : 0), plain: false }
          index += decoded.length - 1
          at += entity[0].length
          continue
        }
      }
    }
    if (source[at] !== char) return null
    map[index] = { at, plain: true }
    at += 1
  }
  if (at > end) return null
  // Where the value ends in the source (after its last character).
  map.end = at
  return map
}

// Where the content of a node that holds text starts in the source, or null.
const CONTENT_PREFIX = {
  paragraph: /^/,
  heading: /^(?:#{1,6}(?=[\t ])[\t ]*)?/, // none: underlined with === / ---
  tableCell: /^\|?[\t ]*/,
  emphasis: /^[*_]/,
  strong: /^(?:\*\*|__)/,
  delete: /^~{1,2}/,
  link: /^\[/,
  linkReference: /^\[/,
  subscript: /^~/,
  superscript: /^\^/
}
const contentStart = (node, source) => {
  const start = node.position?.start?.offset
  if (!Number.isInteger(start)) return null
  if (node.type === 'hmHtmlSpan') return source.startsWith(node.open, start) ? start + node.open.length : null
  const prefix = CONTENT_PREFIX[node.type]?.exec(source.slice(start, start + 16))
  return prefix ? start + prefix[0].length : null
}

// The text children of a node that holds text, followed through the source.
// Milkdown's remarkLineBreak splits a text at soft breaks into pieces WITHOUT
// positions before the sub/superscript and highlight parses run, so pieces
// are followed from the start of the content / the previous positioned
// sibling: a split break skips the line ending and the next line's
// indentation / quote prefix. Not followed, `H~2~O` on a paragraph's second
// line stayed text, and after a line break inside bold an escaped `\==g==`
// reopened as a highlight (fuzz seed 9208).
//   texts:      text child -> { map, end } (see alignText; `end`: its end in
//               the source); absent when it cannot be followed
//   references: the breaks written as a character reference
export function alignChildren(node, source) {
  const texts = new Map()
  const references = new Set()
  const bound = Number.isInteger(node.position?.end?.offset) ? node.position.end.offset : source.length
  let cursor = contentStart(node, source)
  node.children.forEach((kid, index) => {
    const start = kid.position?.start?.offset
    const end = kid.position?.end?.offset
    if (Number.isInteger(start) && Number.isInteger(end)) {
      const map = kid.type === 'text' ? alignText(kid.value, source, start, end) : null
      if (map) texts.set(kid, { map, end })
      cursor = end
      return
    }
    if (cursor === null) return
    if (kid.type === 'text') {
      const map = alignText(kid.value, source, cursor, bound)
      if (map) texts.set(kid, { map, end: map.end })
      cursor = map ? map.end : null
      return
    }
    if (kid.type === 'break') {
      const rest = source.slice(cursor, bound)
      const ending = /^[\t ]*(?:\r\n|\r|\n)/.exec(rest)
      if (!ending) {
        // A line break written as a character reference (`&#10;`, the
        // serializer's empty line inside a paragraph) is split off too. It
        // sits mid-line: nothing to skip after it. Without this, every `=`
        // after one counted and `a\n&#10;\==g==` reopened as a highlight.
        const reference = /^[\t ]*(?:&#(?:0*13|[xX]0*[dD]);)?&#(?:0*10|[xX]0*[aA]);|^[\t ]*&#(?:0*13|[xX]0*[dD]);/.exec(rest)
        if (reference) references.add(kid)
        cursor = reference ? cursor + reference[0].length : null
        return
      }
      cursor += ending[0].length
      const next = node.children[index + 1]?.value?.[0]
      while (cursor < bound && (source[cursor] === ' ' || source[cursor] === '\t' || (source[cursor] === '>' && next !== '>'))) cursor += 1
      return
    }
    cursor = null
  })
  return { texts, references }
}
