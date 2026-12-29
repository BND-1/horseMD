// The 批注 (Annotations) sidebar list (#65): every review item of a Markdown
// text, in document order, with the heading it stands under.
//
//   listReviewItems(markdown) → [{ kind, category, start, end, raw, quote,
//     comment, oldText, newText, heading, headingStart }]
//
// Offsets index the string passed in (`markdown.slice(start, end) === raw`).
// `kind` is reviewMarkup.js REVIEW_KINDS (highlight = `{==text==}{>>note<<}`,
// comment = a bare `{>>note<<}`, addition, deletion, substitution);
// `category` groups them for the panel's filters: 'comment' (highlight,
// comment) or 'change' (the other three). `heading` is the text of the
// nearest heading at or before the item ('' / -1 before the first one).
//
// What counts is what the rich editor draws as review markup
// (editor-review-decorations.js runs scanReviewMarkup on each text block):
//  - Items are found paragraph by paragraph with scanReviewMarkup: a marker
//    may go over the line breaks of its paragraph (2026-12-26), never into
//    another block; a table line by line.
//  - Nothing inside a fenced or indented code block, a `$$` block, an HTML
//    comment or the front matter: those are CodeMirror blocks or atoms whose
//    text the decorations never reach. Nor in inline code or `$…$`: a code
//    span is literal text and a formula an atom.
//  - The same empty-content rules as getReviewMarkupDisplayParts: `{++++}`,
//    `{====}{>>x<<}`, `{~~~>new~~}` are not review items (the editor shows
//    their characters as text). A highlight with an empty note is (the
//    toolbar creates `{==x==}{>><<}` and the note is typed afterwards).
//  - The spellings the editor reads back as a substitution: an escaped
//    separator `{~~old\~>new~~}` and the fully escaped `{\~\~old\~>new\~\~}`
//    (remark escapes the tildes; normalizeReviewMarkupMarkdown).
//
// One pass over the lines (a block scanner in the spirit of the list-slot
// fingerprint, not a full CommonMark parser); inline code and math are
// paired per paragraph with memoized closer searches, so a long document or
// a paragraph full of unmatched backticks stays linear.
import { REVIEW_KINDS, scanReviewMarkup, withoutReviewMarkup } from '../reviewMarkup.js'
import { inlineOpenedMathCloses, mathCloseIndex, mathOpenLine } from './math-flow.js'

export const REVIEW_ITEM_CATEGORIES = Object.freeze({ comment: 'comment', change: 'change' })

export function reviewItemCategory(kind) {
  return kind === REVIEW_KINDS.highlight || kind === REVIEW_KINDS.comment
    ? REVIEW_ITEM_CATEGORIES.comment
    : REVIEW_ITEM_CATEGORIES.change
}

// Any CriticMarkup opener (also the escaped substitution `{\~\~`).
const OPENER = /\{(?:\+\+|--|~~|==|>>|\\~\\~)/
const ESCAPED_SUBSTITUTION = /\{\\~\\~([\s\S]*?)\\~>([\s\S]*?)\\~\\~\}/g

// ---------------------------------------------------------------- lines

function splitLines(text) {
  const starts = []
  const ends = []
  let at = text.charCodeAt(0) === 0xFEFF ? 1 : 0
  const length = text.length
  while (at <= length) {
    starts.push(at)
    let end = at
    while (end < length) {
      const code = text.charCodeAt(end)
      if (code === 10 || code === 13) break
      end += 1
    }
    ends.push(end)
    if (end >= length) break
    at = end + (text.charCodeAt(end) === 13 && text.charCodeAt(end + 1) === 10 ? 2 : 1)
    if (at === length) {
      // A final line ending: the empty line after it holds nothing.
      break
    }
  }
  return { starts, ends }
}

// `>` container markers: { depth, offset } (offset = characters consumed).
function quotePrefix(line) {
  let at = 0
  let depth = 0
  for (;;) {
    let k = at
    let spaces = 0
    while (spaces < 3 && line[k] === ' ') {
      k += 1
      spaces += 1
    }
    if (line[k] !== '>') break
    k += 1
    if (line[k] === ' ' || line[k] === '\t') k += 1
    at = k
    depth += 1
  }
  return { depth, offset: at }
}

// Leading columns (a tab goes to the next multiple of four).
function indentColumns(line) {
  let column = 0
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]
    if (char === ' ') column += 1
    else if (char === '\t') column += 4 - (column % 4)
    else break
  }
  return column
}

const isBlank = (line) => !/[^ \t]/.test(line)
const LIST_ITEM = /^([-+*]|\d{1,9}[.)])([ \t]+|$)/
const ATX_HEADING = /^(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/
const SETEXT_UNDERLINE = /^(=+|-+)[ \t]*$/
const THEMATIC_BREAK = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/
const FENCE_OPEN = /^(`{3,}|~{3,})(.*)$/

function cleanHeading(value) {
  return withoutReviewMarkup(value)
    .replace(/(?:^|[ \t]+)#+[ \t]*$/, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// ---------------------------------------------------- inline code / math

// Ranges [from, to) of code spans, `$…$` / `$$…$$` formulas and inline HTML
// comments in text[from, to) (one paragraph). Left to right, as micromark
// pairs them: a run of n backticks (dollars) closes at the next run of
// exactly n; a backslash escapes the next character outside them.
function inlineExclusions(text, from, to, commentCache) {
  const ranges = []
  // Run length → the first position from which no closer exists.
  const failed = new Map()
  const closer = (char, size, at) => {
    const key = char + size
    const known = failed.get(key)
    if (known !== undefined && at >= known) return -1
    let k = at
    while (k < to) {
      const found = text.indexOf(char, k)
      if (found < 0 || found >= to) break
      let end = found
      while (end < to && text[end] === char) end += 1
      if (end - found === size) return found
      k = end
    }
    failed.set(key, known === undefined ? at : Math.min(known, at))
    return -1
  }
  let i = from
  while (i < to) {
    const char = text[i]
    if (char === '\\') {
      i += 2
      continue
    }
    if (char === '`' || char === '$') {
      let end = i
      while (end < to && text[end] === char) end += 1
      const size = end - i
      const close = closer(char, size, end)
      if (close >= 0) {
        ranges.push([i, close + size])
        i = close + size
      } else {
        i = end
      }
      continue
    }
    if (char === '<' && text.startsWith('<!--', i)) {
      // One search for the next `-->` serves every comment after it.
      if (commentCache.at !== -1 && commentCache.at < i + 4) commentCache.at = text.indexOf('-->', i + 4)
      const close = commentCache.at
      if (close >= 0 && close + 3 <= to) {
        ranges.push([i, close + 3])
        i = close + 3
        continue
      }
      i += 4
      continue
    }
    i += 1
  }
  return ranges
}

function insideRanges(ranges, offset) {
  let low = 0
  let high = ranges.length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    const [a, b] = ranges[mid]
    if (offset < a) high = mid - 1
    else if (offset >= b) low = mid + 1
    else return true
  }
  return false
}

// ------------------------------------------------------------- markers

const TABLE_DELIMITER = /^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/
// A line break and what the next line starts with (`> `, an indent).
const oneLine = (value) => value.replace(/[ \t]*(?:\r\n|\r|\n)[ \t>]*/g, ' ')
const unescapeTildes = (value) => value.replace(/\\~/g, '~')

function lineMarkers(line) {
  const markers = []
  for (const marker of scanReviewMarkup(line)) {
    const { kind, content } = marker
    if (kind === REVIEW_KINDS.addition || kind === REVIEW_KINDS.deletion) {
      if (!content.text) continue
      markers.push({ kind, start: marker.start, end: marker.end, quote: content.text, comment: '', oldText: '', newText: '' })
    } else if (kind === REVIEW_KINDS.substitution) {
      // `{~~old\~>new~~}`: the scan reads `old\` as the old text.
      const oldText = content.oldText.endsWith('\\') ? content.oldText.slice(0, -1) : content.oldText
      if (!oldText) continue
      const newText = content.newText
      markers.push({ kind, start: marker.start, end: marker.end, quote: `${oldText} → ${newText}`, comment: '', oldText, newText })
    } else if (kind === REVIEW_KINDS.highlight) {
      if (!content.text) continue
      markers.push({ kind, start: marker.start, end: marker.end, quote: content.text, comment: content.comment, oldText: '', newText: '' })
    } else if (kind === REVIEW_KINDS.comment) {
      if (!content.text.trim()) continue
      markers.push({ kind, start: marker.start, end: marker.end, quote: '', comment: content.text, oldText: '', newText: '' })
    }
  }
  if (line.includes('{\\~\\~')) {
    ESCAPED_SUBSTITUTION.lastIndex = 0
    let match
    while ((match = ESCAPED_SUBSTITUTION.exec(line))) {
      const start = match.index
      const end = start + match[0].length
      if (!match[1] || markers.some((m) => m.start < end && start < m.end)) continue
      const oldText = unescapeTildes(match[1])
      const newText = unescapeTildes(match[2])
      markers.push({ kind: REVIEW_KINDS.substitution, start, end, quote: `${oldText} → ${newText}`, comment: '', oldText, newText })
    }
    markers.sort((a, b) => a.start - b.start)
  }
  return markers
}

// ---------------------------------------------------------------- list

export function listReviewItems(markdown) {
  const text = typeof markdown === 'string' ? markdown : String(markdown ?? '')
  if (!OPENER.test(text)) return []

  const { starts, ends } = splitLines(text)
  const count = starts.length
  const lineText = (index) => text.slice(starts[index], ends[index])
  const items = []
  const commentCache = { at: -2 }
  // Next `{` at or after a position (monotonic: one pass over the text).
  let nextBrace = -2
  const lineHasBrace = (index) => {
    if (nextBrace === -1) return false
    if (nextBrace < starts[index]) nextBrace = text.indexOf('{', starts[index])
    return nextBrace >= 0 && nextBrace < ends[index]
  }

  let heading = ''
  let headingStart = -1
  const scanLines = (first, last, excluded) => {
    const base = starts[first]
    const line = text.slice(base, ends[last])
    if (!OPENER.test(line)) return
    for (const marker of lineMarkers(line)) {
      const start = base + marker.start
      if (excluded.length && insideRanges(excluded, start)) continue
      const end = base + marker.end
      items.push({
        kind: marker.kind,
        category: reviewItemCategory(marker.kind),
        start,
        end,
        raw: text.slice(start, end),
        quote: oneLine(marker.quote),
        comment: oneLine(marker.comment),
        oldText: oneLine(marker.oldText),
        newText: oneLine(marker.newText),
        heading,
        headingStart
      })
    }
  }

  // Front matter: `---` (or `+++`) on the first line, closed by the same
  // fence (remark-frontmatter). Unclosed, the first line is an ordinary block.
  let index = 0
  if (count > 1) {
    const first = lineText(0)
    const fence = /^(---|\+\+\+)[ \t]*$/.exec(first)?.[1]
    if (fence) {
      const close = fence === '---' ? /^---[ \t]*$/ : /^\+\+\+[ \t]*$/
      for (let k = 1; k < count; k += 1) {
        if (close.test(lineText(k))) {
          index = k + 1
          break
        }
      }
    }
  }

  let paragraph = null // { first, last, inList, setext }
  let fence = null // { char, size, depth }
  let math = null // { size, depth }
  let htmlComment = false
  let listIndent = null
  let previous = 'start' // 'blank' | 'paragraph' | 'code' | 'block' | 'start'

  const flushParagraph = () => {
    if (!paragraph) return
    const { first, last } = paragraph
    if (paragraph.setext) {
      const parts = []
      for (let k = first; k <= last; k += 1) {
        const line = lineText(k)
        parts.push(line.slice(quotePrefix(line).offset))
      }
      heading = cleanHeading(parts.join(' '))
      headingStart = starts[first]
    }
    paragraph = null
    let hasBrace = false
    for (let k = first; k <= last && !hasBrace; k += 1) hasBrace = lineHasBrace(k)
    if (!hasBrace) return
    const excluded = inlineExclusions(text, starts[first], ends[last], commentCache)
    let table = false
    for (let k = first + 1; k <= last && !table; k += 1) table = TABLE_DELIMITER.test(lineText(k))
    if (table) for (let k = first; k <= last; k += 1) scanLines(k, k, excluded)
    else scanLines(first, last, excluded)
  }

  for (; index < count; index += 1) {
    const raw = lineText(index)
    const { depth, offset } = quotePrefix(raw)
    const content = raw.slice(offset)
    const blank = isBlank(content)

    if (fence) {
      if (depth < fence.depth) {
        fence = null // its container (a quote) ended: so did the block
      } else {
        const body = content.replace(/^[ \t]+/, '')
        const close = /^(`{3,}|~{3,})[ \t]*$/.exec(body)
        if (close && close[1][0] === fence.char && close[1].length >= fence.size && indentColumns(content) < 4 + fence.indent) {
          fence = null
          previous = 'block'
        }
        continue
      }
    }
    if (math) {
      if (depth < math.depth) {
        math = null
      } else {
        if (mathCloseIndex(content, math.size) >= 0) {
          math = null
          previous = 'block'
        }
        continue
      }
    }
    if (htmlComment) {
      if (content.includes('-->')) {
        htmlComment = false
        previous = 'block'
      }
      continue
    }

    if (blank) {
      flushParagraph()
      previous = 'blank'
      continue
    }

    const indent = indentColumns(content)
    const body = content.replace(/^[ \t]+/, '')
    // A list ends at a line less indented than its content after a blank line.
    if (listIndent != null && previous === 'blank' && indent < listIndent && !LIST_ITEM.test(body)) listIndent = null
    const relative = indent - (listIndent ?? 0)

    if (relative >= 4) {
      if (paragraph) {
        // A lazy continuation line of the paragraph.
        paragraph.last = index
        previous = 'paragraph'
      } else {
        previous = 'code' // indented code block
      }
      continue
    }

    const fenceOpen = FENCE_OPEN.exec(body)
    if (fenceOpen && !(fenceOpen[1][0] === '`' && fenceOpen[2].includes('`'))) {
      flushParagraph()
      fence = { char: fenceOpen[1][0], size: fenceOpen[1].length, depth, indent: listIndent ?? 0 }
      previous = 'block'
      continue
    }

    const mathOpen = mathOpenLine(body)
    if (mathOpen) {
      let opens = !mathOpen.text
      if (!opens) {
        const following = [body]
        for (let k = index + 1; k < count; k += 1) {
          const next = lineText(k)
          const nextContent = next.slice(quotePrefix(next).offset)
          following.push(nextContent)
          if (isBlank(nextContent)) break
        }
        opens = inlineOpenedMathCloses(following, 0, mathOpen.size)
      }
      if (opens) {
        flushParagraph()
        math = { size: mathOpen.size, depth }
        previous = 'block'
        continue
      }
    }

    if (body.startsWith('<!--')) {
      flushParagraph()
      if (!body.includes('-->', 4)) htmlComment = true
      previous = 'block'
      continue
    }

    const atx = ATX_HEADING.exec(body)
    if (atx) {
      flushParagraph()
      heading = cleanHeading(atx[2] || '')
      headingStart = starts[index]
      if (lineHasBrace(index)) scanLines(index, index, inlineExclusions(text, starts[index], ends[index], commentCache))
      previous = 'block'
      continue
    }

    if (paragraph && !paragraph.inList && SETEXT_UNDERLINE.test(body)) {
      paragraph.setext = true
      flushParagraph()
      previous = 'block'
      continue
    }
    if (THEMATIC_BREAK.test(body)) {
      flushParagraph()
      previous = 'block'
      continue
    }

    const item = LIST_ITEM.exec(body)
    if (item) {
      flushParagraph()
      const spaces = item[2] ? indentColumns(item[2]) : 1
      listIndent = indent + item[1].length + (spaces >= 1 && spaces <= 4 ? spaces : 1)
      paragraph = { first: index, last: index, inList: true, setext: false }
      previous = 'paragraph'
      continue
    }

    if (paragraph) paragraph.last = index
    else paragraph = { first: index, last: index, inList: false, setext: false }
    previous = 'paragraph'
  }
  flushParagraph()
  return items
}

// Items of one category ('comment' / 'change'); any other value = all.
export function filterReviewItems(items, category) {
  if (category !== REVIEW_ITEM_CATEGORIES.comment && category !== REVIEW_ITEM_CATEGORIES.change) return items
  return items.filter((item) => item.category === category)
}

// Consecutive items under the same heading: [{ heading, headingStart, items }].
export function groupReviewItems(items) {
  const groups = []
  for (const item of items) {
    const last = groups[groups.length - 1]
    if (last && last.headingStart === item.headingStart) last.items.push(item)
    else groups.push({ heading: item.heading, headingStart: item.headingStart, items: [item] })
  }
  return groups
}

// Source text → what a reader sees: emphasis / code / highlight delimiters and
// link syntax dropped, whitespace collapsed (the row shows at most two lines).
export function plainText(value) {
  return String(value || '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[A-Za-z][^<>\n]*>/g, '')
    .replace(/\*\*|__|==|`/g, '')
    .replace(/(^|[^\\*\w])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/g, '$1$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!~=<>|])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
