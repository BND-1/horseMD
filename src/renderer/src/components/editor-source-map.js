import { parseAlignedImage } from '../lib/aligned-image.js'
import { pairSequences } from '../lib/pair-sequences.js'
import { alignText } from '../lib/source-text-align.js'

// unified/remark consumes a leading BOM before assigning AST offsets. Every
// raw range returned by this module must still address the physical authored
// Markdown, so restore that one byte centrally for blocks, text spans and atoms.
// Local value lookup below then remains exact for both empty and non-empty nodes.
const markdownAstOffset = (markdown) => String(markdown || '').charCodeAt(0) === 0xFEFF ? 1 : 0
const nodeStart = (markdown, node) => {
  const offset = node?.position?.start?.offset
  return Number.isFinite(offset) ? offset + markdownAstOffset(markdown) : offset
}
const nodeEnd = (markdown, node) => {
  const offset = node?.position?.end?.offset
  return Number.isFinite(offset) ? offset + markdownAstOffset(markdown) : offset
}

// Inline nodes ProseMirror holds as one atom: one position, no text.
const MD_INLINE_ATOMS = new Set(['image', 'imageReference', 'inlineMath', 'footnoteReference', 'html'])

// The text two sides are compared by: the text a reader sees, without what
// ProseMirror holds as an atom (its Markdown spelling is not in the document).
const comparableTextOf = (node) => {
  if (!node || node.type === 'break' || MD_INLINE_ATOMS.has(node.type)) return ''
  if (node.value != null) return String(node.value)
  return node.children ? node.children.map(comparableTextOf).join('') : ''
}

const ENTITY = /^&(?:#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[A-Za-z][A-Za-z0-9]{1,31});/
const TAG = /^<\/?[A-Za-z][^<>]*>/
// A soft or hard line break, with what precedes it on its line, as a newline,
// a character reference or `<br>` (table cells).
const BREAK = /^[\t ]*(?:\\?(?:\r\n|\r|\n)|(?:&#(?:0*13|[xX]0*[dD]);)?&#(?:0*10|[xX]0*[aA]);|<br\s*\/?>)/i
const LINE_PREFIX = /^[\t >]*/
const FOLLOW_AHEAD = 64

// Where each character of `value` stands in source[start, end), for text that
// is not a plain copy of it (entities by name, the text of an aligned
// `<p align>` block, inline code over two lines): markup between the
// characters is skipped. There is always one answer per character, so what
// comes after it in the block keeps its place.
const followLoosely = (value, source, start, end) => {
  const map = new Array(value.length)
  let at = start
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    let found = -1
    let next = at
    for (let probe = at; probe < Math.min(end, at + FOLLOW_AHEAD);) {
      const here = source[probe]
      if (here === char) {
        found = probe
        next = probe + 1
        break
      }
      if (here === '\r' || here === '\n') {
        const after = probe + (here === '\r' && source[probe + 1] === '\n' ? 2 : 1)
        if (char === ' ' || char === '\n') {
          found = probe
          next = after + LINE_PREFIX.exec(source.slice(after, end))[0].length
          break
        }
        probe = after
        continue
      }
      const entity = here === '&' ? ENTITY.exec(source.slice(probe, probe + 40)) : null
      if (entity) {
        found = probe
        next = probe + entity[0].length
        break
      }
      const tag = here === '<' ? TAG.exec(source.slice(probe, end)) : null
      probe += tag ? tag[0].length : 1
    }
    map[index] = { at: found < 0 ? at : found }
    at = next
  }
  map.end = at
  return map
}

const lineBreakEnd = (source, from, to) => {
  const match = /\r\n|\r|\n/.exec(source.slice(from, to))
  return match ? from + match.index + match[0].length : null
}

// One item per ProseMirror position of the block: a character, or an atom.
// `lineStart`: the item is a line break, and from there on the source is
// already on the next line (its indentation, a quote's `> `).
const collectInlineItems = (source, node, blockStart, blockEnd) => {
  const items = []
  let at = blockStart
  const pushText = (value, map) => {
    for (let index = 0; index < value.length; index += 1) {
      items.push({ rawStart: map[index].at, rawEnd: index + 1 < value.length ? map[index + 1].at : map.end })
    }
    at = map.end
  }
  const walk = (child) => {
    const start = child.position?.start?.offset
    const end = child.position?.end?.offset
    const placed = Number.isFinite(start) && Number.isFinite(end)
    if (placed) at = start
    if (child.type === 'text') {
      // Milkdown splits a text at its soft breaks into pieces without
      // positions: each goes on where the one before it ended.
      const to = placed ? end : blockEnd
      pushText(child.value, alignText(child.value, source, at, to) || followLoosely(child.value, source, at, to))
      return
    }
    if (child.type === 'inlineCode') {
      const to = placed ? end : blockEnd
      const ticks = /^`*/.exec(source.slice(at, to))[0].length
      const padded = source[at + ticks] === ' ' && child.value[0] !== ' ' ? 1 : 0
      pushText(child.value, followLoosely(child.value, source, at + ticks + padded, to))
      if (placed) at = end
      return
    }
    if (child.type === 'break') {
      const from = at
      const spelled = placed ? end - start : BREAK.exec(source.slice(at, blockEnd))?.[0].length || 0
      const lineStart = lineBreakEnd(source, from, from + spelled)
      at = from + spelled
      if (lineStart !== null) at += /^[\t ]*(?:>[\t ]?)*[\t ]*/.exec(source.slice(at, blockEnd))[0].length
      items.push({ rawStart: from, rawEnd: at, atom: true, lineStart })
      return
    }
    if (MD_INLINE_ATOMS.has(child.type)) {
      // A run of inline HTML merged into one node (editor-html.js) has no
      // position of its own: its text follows from here.
      const to = placed ? end : child.value ? followLoosely(child.value, source, at, blockEnd).end : at
      items.push({ rawStart: at, rawEnd: to, atom: true })
      at = to
      return
    }
    for (const inner of child.children || []) walk(inner)
    if (placed) at = end
  }
  for (const child of node.children || []) walk(child)
  return items
}

// The lines of a fenced / indented code block or a `$$` formula. Its
// content is not a plain copy of the source inside a list or a quote, nor in
// a file with CRLF line endings.
const collectCodeItems = (source, node, start, end) => {
  const value = String(node.value || '')
  if (!value) return []
  const lines = []
  for (let from = start; from <= end;) {
    const ending = /\r\n|\r|\n/.exec(source.slice(from, end))
    const to = ending ? from + ending.index : end
    lines.push({ from, to, next: ending ? to + ending[0].length : end })
    if (!ending) break
    from = to + ending[0].length
  }
  const opening = source.slice(lines[0].from, lines[0].to)
  const math = /^\s*(?:\$\$+|\\\[)/.exec(opening)
  const first = math ? (opening.slice(math[0].length).trim() ? 0 : 1) : /^(?:`{3,}|~{3,})/.test(opening) ? 1 : 0
  const items = []
  const valueLines = value.split('\n')
  valueLines.forEach((text, index) => {
    const line = lines[Math.min(first + index, lines.length - 1)]
    const raw = source.slice(line.from, line.to)
    const found = text ? raw.lastIndexOf(text) : raw.length
    const from = line.from + (found < 0 ? Math.max(0, raw.length - text.length) : found)
    for (let k = 0; k < text.length; k += 1) items.push({ rawStart: Math.min(from + k, line.to), rawEnd: Math.min(from + k + 1, line.to) })
    if (index < valueLines.length - 1) items.push({ rawStart: Math.min(from + text.length, line.to), rawEnd: line.next, atom: true, lineStart: line.next })
  })
  return items
}

// Where the caret goes in a block without content: an empty cell between its
// pipes, an empty heading after its marker. Other blocks: their start.
const emptyContentStart = (source, kind, start, end) => {
  const marker = kind === 'tableCell' ? /^\|?[\t ]?/ : kind === 'heading' ? /^#{1,6}[\t ]?/ : null
  return marker ? Math.min(end, start + marker.exec(source.slice(start, end))[0].length) : start
}

// A node's range; one that a transform wrapped (a raw HTML block in its
// paragraph) has that of its children.
const rangeOf = (markdown, node) => {
  const first = node.position ? node : node.children?.[0]
  const last = node.position ? node : node.children?.[node.children.length - 1]
  const start = nodeStart(markdown, first)
  const end = nodeEnd(markdown, last)
  return Number.isFinite(start) && Number.isFinite(end) ? { start, end } : null
}

const CODE_KINDS = new Set(['code', 'math'])
const ATOM_KINDS = new Set(['image', 'html', 'yaml', 'atom'])

const mdBlock = (markdown, node, kind = node.type, range = rangeOf(markdown, node)) => {
  if (!range) return null
  const shift = markdownAstOffset(markdown)
  const source = shift ? markdown.slice(shift) : markdown
  const { start, end } = range
  const items = ATOM_KINDS.has(kind)
    ? [{ rawStart: start - shift, rawEnd: end - shift, atom: true }]
    : CODE_KINDS.has(kind)
      ? collectCodeItems(source, node, start - shift, end - shift)
      : collectInlineItems(source, node, start - shift, end - shift)
  if (shift) {
    for (const item of items) {
      item.rawStart += shift
      item.rawEnd += shift
      if (Number.isFinite(item.lineStart)) item.lineStart += shift
    }
  }
  return {
    kind,
    start,
    end,
    contentStart: items.length ? start : emptyContentStart(source, kind, start - shift, end - shift) + shift,
    matchText: ATOM_KINDS.has(kind) ? '' : comparableTextOf(node),
    items
  }
}

const collectMdBlocks = (markdown, tree) => {
  const blocks = []
  const add = (node, kind, outer = node) => {
    blocks.push(mdBlock(markdown, node, kind, rangeOf(markdown, node) || rangeOf(markdown, outer)) || { kind, unplaced: true, matchText: '' })
  }
  const walk = (node) => {
    if (!node) return
    if (node.type === 'paragraph') {
      const only = node.children?.length === 1 ? node.children[0] : null
      // Alone in its paragraph a picture / raw HTML is a block of its own.
      if (only?.type === 'image' || only?.type === 'imageReference') add(only, 'image', node)
      else if (only?.type === 'html') add(only, parseAlignedImage(only.value) ? 'image' : 'html', node)
      else add(node, 'paragraph')
    } else if (node.type === 'image-block') add(node, 'image') // editor-image-markdown.js
    else if (node.type === 'html') add(node, parseAlignedImage(node.value) ? 'image' : 'html')
    else if (node.type === 'thematicBreak') add(node, 'atom')
    else if (['heading', 'code', 'yaml', 'math', 'tableCell'].includes(node.type)) add(node, node.type)
    else for (const child of node.children || []) walk(child)
  }
  walk(tree)
  // `<div>` and `</div>` with a blank line between them are merged into one
  // node without a position: it is what stands between its neighbours.
  blocks.forEach((block, index) => {
    if (!block.unplaced) return
    const from = blocks[index - 1]?.end ?? markdownAstOffset(markdown)
    const to = blocks.slice(index + 1).find((next) => !next.unplaced)?.start ?? markdown.length
    const between = markdown.slice(from, to)
    const start = from + (between.length - between.trimStart().length)
    const end = Math.max(start, from + between.trimEnd().length)
    blocks[index] = { kind: block.kind, matchText: '', start, end, contentStart: start, items: [{ rawStart: start, rawEnd: end, atom: true }] }
  })
  return blocks
}

const isPmAtom = (node) => {
  if (!node || node.isText || node.isTextblock) return false
  const name = node.type?.name || ''
  const attrs = node.attrs || {}
  return node.isAtom ||
    node.isLeaf ||
    node.childCount === 0 ||
    attrs.src ||
    attrs.url ||
    /image|html|frontmatter|horizontal_rule|hard_break|thematic|rule/i.test(name)
}

const isPmTableCellName = (name) =>
  name === 'table_cell' ||
  name === 'table_header' ||
  /table.*cell/i.test(name)

const pmKind = (node) => {
  const name = node.type?.name || ''
  if (/heading/i.test(name)) return 'heading'
  if (/code/i.test(name)) return 'code'
  if (/image/i.test(name)) return 'image'
  if (/html/i.test(name)) return 'html'
  if (/frontmatter|yaml/i.test(name)) return 'yaml'
  if (isPmTableCellName(name)) return 'tableCell'
  if (isPmAtom(node)) return 'atom'
  return 'paragraph'
}

const isInsideTableCell = (doc, pos) => {
  try {
    const $pos = doc.resolve(Math.max(0, Math.min(pos + 1, doc.content.size)))
    for (let depth = $pos.depth; depth >= 0; depth--) {
      if (isPmTableCellName($pos.node(depth).type?.name || '')) return true
    }
  } catch {
    // Fall back to the node's own type when resolving a transient position.
  }
  return false
}

const collectPmInlineItems = (node, contentPos) => {
  const items = []
  node.descendants((child, offset) => {
    const start = contentPos + offset
    if (child.isText) {
      for (let index = 0; index < child.nodeSize; index += 1) {
        items.push({ pmStart: start + index, pmEnd: start + index + 1 })
      }
      return false
    }
    if (child.isInline && isPmAtom(child)) {
      items.push({ pmStart: start, pmEnd: start + child.nodeSize, atom: true, lineBreak: /^hard_?break$/i.test(child.type.name) })
      return false
    }
    return true
  })
  return items
}

const pmComparableText = (node) => {
  let text = ''
  node.descendants((child) => {
    if (child.isText) text += child.text
    return !child.isText
  })
  return text
}

const collectPmBlocks = (doc) => {
  const blocks = []
  const addAtom = (node, pos, inline = false) => blocks.push({
    kind: pmKind(node),
    pos,
    contentPos: pos,
    matchText: '',
    items: [{ pmStart: pos, pmEnd: pos + node.nodeSize, atom: true }],
    atom: true,
    inline
  })
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      const inCell = isInsideTableCell(doc, pos)
      // A raw HTML block: the only child of its paragraph.
      if (!inCell && node.childCount === 1 && /^html$/i.test(node.firstChild.type.name)) {
        addAtom(node.firstChild, pos + 1, true)
        return false
      }
      const matchText = pmComparableText(node)
      const items = collectPmInlineItems(node, pos + 1)
      const kind = inCell ? 'tableCell' : pmKind(node)
      blocks.push({
        // ProseMirror places a paragraph inside each table_cell/table_header.
        // The Markdown side exposes the cell itself as the block.
        kind,
        pos,
        contentPos: pos + 1,
        matchText,
        items,
        textblock: true,
        // An empty line of the editor: the source has only blank lines there.
        empty: kind === 'paragraph' && !normText(matchText) && !items.some((item) => item.atom && !item.lineBreak)
      })
      return false
    }
    if (isPmAtom(node)) {
      addAtom(node, pos)
      return false
    }
    return true
  })
  return blocks
}

// Which item the caret stands before. Between two items there is only markup
// (`**`, `](url)`): one place in the document.
const blockLocalIndex = (block, rawOffset) => {
  const items = block.items
  const index = items.findIndex((item) => rawOffset < item.rawEnd)
  if (index < 0) return items.length
  const { lineStart } = items[index]
  return Number.isFinite(lineStart) && rawOffset >= lineStart ? index + 1 : index
}

const nearestMdBlockIndex = (blocks, rawOffset) => {
  if (!blocks.length) return -1
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (rawOffset >= b.start && rawOffset <= b.end) {
      // A block with no bytes right here (a cell a short table row is padded
      // with, remark-table-columns.js: at the row's end, where the cell before
      // it ends too) has no other offset: this one is its — unless the text
      // of the block before ends here as well (a row without a closing pipe).
      const next = blocks[i + 1]
      const textEnd = b.items?.length ? b.items[b.items.length - 1].rawEnd : null
      if (rawOffset === b.end && next && next.start === rawOffset && next.end === rawOffset && textEnd !== rawOffset) return i + 1
      return i
    }
    if (rawOffset < b.start) {
      if (i === 0) return 0
      const prev = blocks[i - 1]
      return rawOffset - prev.end <= b.start - rawOffset ? i - 1 : i
    }
  }
  return blocks.length - 1
}

const normText = (text) => String(text || '').replace(/\s+/g, ' ').trim()

// The blocks of the source and of the document, paired once for the pair of
// them. Before 2026-12-20 every lookup searched by the block's text, then by
// its number among the blocks: a picture was not known as a block at all
// (Milkdown's `image-block`), so behind each one the numbers were off by one,
// and an empty cell, another picture or a short text found the wrong block.
const pairingCache = new WeakMap()

const pairingFor = (markdown, doc, remark) => {
  const cached = pairingCache.get(doc)
  if (cached && cached.markdown === markdown) return cached
  const mdBlocks = mdBlocksFor(markdown, remark)
  if (!mdBlocks) return null
  const pmBlocks = pmBlocksFor(doc)
  const keyed = (blocks) => blocks.map((block, index) => ({
    index,
    kind: block.kind === 'math' ? 'code' : block.kind,
    key: `${block.kind === 'math' ? 'code' : block.kind}\u0000${normText(block.matchText)}`
  }))
  const written = keyed(pmBlocks).filter(({ index }) => !pmBlocks[index].empty)
  const { aToB } = pairSequences(keyed(mdBlocks), written, (a, b) => a.kind === b.kind)
  const mdToPm = new Int32Array(mdBlocks.length).fill(-1)
  const pmToMd = new Int32Array(pmBlocks.length).fill(-1)
  aToB.forEach((to, mdIndex) => {
    if (to < 0) return
    mdToPm[mdIndex] = written[to].index
    pmToMd[written[to].index] = mdIndex
  })
  const pairing = { markdown, mdBlocks, pmBlocks, mdToPm, pmToMd }
  pairingCache.set(doc, pairing)
  return pairing
}

// The nearest index with a partner, looking back first.
const nearestPaired = (pairs, index) => {
  for (let i = index; i >= 0; i -= 1) if (pairs[i] >= 0) return i
  for (let i = index + 1; i < pairs.length; i += 1) if (pairs[i] >= 0) return i
  return -1
}

// An empty paragraph exists in ProseMirror but has no authored block (empty
// paragraphs are blank-line separators, not markdown blocks). Its caret goes
// to the blank-line gap after the block before it.
const gapOffset = ({ mdBlocks, pmToMd }, pmIndex) => {
  let before = pmIndex - 1
  while (before >= 0 && pmToMd[before] < 0) before -= 1
  let after = pmIndex + 1
  while (after < pmToMd.length && pmToMd[after] < 0) after += 1
  const offset = before >= 0 ? mdBlocks[pmToMd[before]].end + 1 : 0
  return after < pmToMd.length ? Math.min(offset, mdBlocks[pmToMd[after]].start) : offset
}

const pmBlockEnd = (block) => {
  if (!block?.textblock) return (block?.pos || 0) + 1
  const items = block.items || []
  return items.length
    ? items[items.length - 1].pmEnd
    : block.contentPos
}

const pmBlockIndexAtPos = (blocks, pmPos) => {
  if (!blocks.length) return -1
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    const textEnd = pmBlockEnd(b)
    if (pmPos >= b.pos && pmPos <= textEnd) return i
    if (pmPos < b.pos) {
      if (i === 0) return 0
      const prev = blocks[i - 1]
      const prevEnd = pmBlockEnd(prev)
      return pmPos - prevEnd <= b.pos - pmPos ? i - 1 : i
    }
  }
  return blocks.length - 1
}

const rawOffsetFromBlockLocal = (block, local) => {
  const items = block.items || []
  if (!items.length) return block.contentStart
  const idx = Math.max(0, Math.min(Math.round(local || 0), items.length))
  if (idx >= items.length) return items[items.length - 1].rawEnd
  return items[idx].rawStart
}

const pmItemIndexAtPos = (block, pmPos) => {
  const items = block.items || []
  if (!items.length) return 0
  const pos = Math.max(block.contentPos, Number(pmPos) || 0)
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    if (pos >= item.pmStart && pos < item.pmEnd) return index
    if (pos < item.pmStart) {
      if (index === 0) return 0
      const previous = items[index - 1]
      return pos - previous.pmEnd <= item.pmStart - pos ? index - 1 : index
    }
  }
  return items.length
}

const pmPosFromItemIndex = (block, index) => {
  const items = block.items || []
  if (!items.length) return block.contentPos
  const safe = Math.max(0, Math.min(Math.round(index || 0), items.length))
  if (safe >= items.length) return items[items.length - 1].pmEnd
  return items[safe].pmStart
}

// Prepare one immutable PM→Markdown mapping snapshot for callers that need to
// resolve many positions against the same source/doc pair. The scalar helper
// below historically reparsed and recollected the complete document on every
// call; SourceRangeMap construction asks for two offsets per paragraph, which
// makes that scalar shape prohibitively expensive on long documents.
//
// Keep all block correspondence rules centralized here: this is a cache of the
// existing mapping model, not a second mapping algorithm.
// The block lists are read-only once built, so they are reused: a tab switch
// saves every open document's caret (useDocPositions), and each call used to
// re-parse the whole Markdown (~120 ms for a 250 K-char file on an M-series
// Mac, more on Windows) although neither the text nor the document changed.
// Keyed by the Markdown string (a few entries) and the immutable PM document.
const MD_BLOCK_CACHE_SIZE = 4
const mdBlockCache = []
const pmBlockCache = new WeakMap()

// The processor is held weakly: it belongs to one editor, and a strong
// reference here kept up to four closed tabs' editors in memory.
const mdBlocksFor = (markdown, remark) => {
  const index = mdBlockCache.findIndex((entry) => entry.remark.deref() === remark && entry.markdown === markdown)
  if (index >= 0) {
    const [entry] = mdBlockCache.splice(index, 1)
    mdBlockCache.unshift(entry)
    return entry.blocks
  }
  let tree
  try {
    tree = remark.runSync(remark.parse(markdown), markdown)
  } catch {
    return null
  }
  const blocks = collectMdBlocks(markdown, tree)
  mdBlockCache.unshift({ remark: new WeakRef(remark), markdown, blocks })
  mdBlockCache.length = Math.min(mdBlockCache.length, MD_BLOCK_CACHE_SIZE)
  return blocks
}

const pmBlocksFor = (doc) => {
  if (!doc || typeof doc !== 'object') return collectPmBlocks(doc)
  let blocks = pmBlockCache.get(doc)
  if (!blocks) {
    blocks = collectPmBlocks(doc)
    pmBlockCache.set(doc, blocks)
  }
  return blocks
}

export function createPmPosToMarkdownOffsetMapper(markdown, doc, remark) {
  if (!markdown || !doc || !remark) return null
  const pairing = pairingFor(markdown, doc, remark)
  if (!pairing) return null
  const { mdBlocks, pmBlocks, pmToMd } = pairing
  // An empty line maps to "the end of the block before it + 1" — inside the
  // CRLF of a Windows file. Never answer between CR and LF: an owner that
  // splices there leaves a lone CR (#171: `常用\r```…`, which the parser
  // reads as a line break and the list check did not).
  const outsideCrlf = (offset) => (
    Number.isInteger(offset) && markdown[offset - 1] === '\r' && markdown[offset] === '\n' ? offset + 1 : offset
  )

  return (pmPos) => {
    const pmIndex = pmBlockIndexAtPos(pmBlocks, pmPos)
    if (pmIndex < 0) return null
    if (pmBlocks[pmIndex].empty) return outsideCrlf(gapOffset(pairing, pmIndex))
    const paired = nearestPaired(pmToMd, pmIndex)
    if (paired < 0) return null
    const md = mdBlocks[pmToMd[paired]]
    // A block the source does not have yet: next to the one before it.
    if (paired !== pmIndex) return outsideCrlf(paired < pmIndex ? md.end : md.start)
    const pm = pmBlocks[pmIndex]
    if (pm.atom) return outsideCrlf(pm.inline && pmPos > pm.pos ? md.end : md.start)
    return outsideCrlf(rawOffsetFromBlockLocal(md, pmItemIndexAtPos(pm, pmPos)))
  }
}

export function pmPosToMarkdownOffset(markdown, pmPos, doc, remark) {
  const mapPosition = createPmPosToMarkdownOffsetMapper(markdown, doc, remark)
  return mapPosition ? mapPosition(pmPos) : null
}

export function markdownOffsetToPmPos(markdown, rawOffset, doc, remark) {
  if (!markdown || !doc || !remark) return null
  const pairing = pairingFor(markdown, doc, remark)
  if (!pairing) return null
  const { mdBlocks, pmBlocks, mdToPm } = pairing
  const mdIndex = nearestMdBlockIndex(mdBlocks, rawOffset)
  if (mdIndex < 0) return null
  const paired = nearestPaired(mdToPm, mdIndex)
  if (paired < 0) return null
  const md = mdBlocks[mdIndex]
  const pmIndex = mdToPm[paired]
  const pm = pmBlocks[pmIndex]
  // A caret on the blank line between two authored blocks belongs to the empty
  // paragraph that ProseMirror keeps there (absent from the source).
  const inGapAfter = rawOffset > md.end &&
    (mdIndex + 1 >= mdBlocks.length || rawOffset < mdBlocks[mdIndex + 1].start)
  if (inGapAfter && pmBlocks[pmIndex + 1]?.empty) return { pos: pmBlocks[pmIndex + 1].contentPos, atom: false }
  if (pm.atom) return { pos: pm.pos, atom: true }
  if (paired !== mdIndex) return { pos: pmPosFromItemIndex(pm, paired < mdIndex ? pm.items.length : 0), atom: false }
  return { pos: pmPosFromItemIndex(pm, blockLocalIndex(md, rawOffset)), atom: false }
}

// Block pairs for the source + preview scroll link (useSplitScrollSync):
// [{ raw, pmPos }] in document order, monotonic on both sides — the source
// line ↔ preview element table of VS Code's Markdown preview.
export function scrollAnchorPairs(markdown, doc, remark) {
  if (!markdown || !doc || !remark) return null
  const pairing = pairingFor(markdown, doc, remark)
  if (!pairing) return null
  pairing.scrollPairs ??= pairing.mdBlocks.flatMap((block, index) => (
    pairing.mdToPm[index] < 0 ? [] : [{ raw: block.start, pmPos: pairing.pmBlocks[pairing.mdToPm[index]].pos }]
  ))
  return pairing.scrollPairs
}
