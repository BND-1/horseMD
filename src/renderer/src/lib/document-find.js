// Find in the document that is drawn (rich mode): what matches, by the
// document itself and never by the page. The page has only a part of it — a
// long code block draws the lines in view (user report 2026-12-30: a word in
// line 270 was found in source mode only) —, cuts a word at every change of
// colour or weight, and holds text that is not the document's (the buttons
// and line numbers of a code block).
//
// → [{ kind, from, to, … }] in the order of the document:
//   text  in a paragraph, heading, cell …, over bold and links too
//   code  in a code block (`block` = its position)
//   math  in a formula's source (`block`, `at` = where in it)
//   note  in a picture's caption (`block`)
//   drawn something shown by a view of its own (raw HTML, the YAML card, a
//         footnote's number): only the page knows its words (`find` asks)
import { matchIndices } from '../find.js'

const DRAWN = new Set(['html', 'frontmatter', 'footnote_reference'])

// One character per position; '\n' = a break, U+FFFC = no text.
const texts = new WeakMap()
export function findText(node) {
  let text = texts.get(node)
  if (text === undefined) {
    text = ''
    node.forEach((child) => { text += child.isText ? child.text : child.type.name === 'hardbreak' ? '\n' : '\uFFFC'.repeat(child.nodeSize) })
    texts.set(node, text)
  }
  return text
}

// `drawn(pos, node)` → the ranges in what stands there on the page.
export function findInDocument(doc, query, drawn = () => []) {
  const found = []
  if (!query) return found
  const special = (node, pos) => {
    const name = node.type.name
    if (name === 'math_inline') for (const at of matchIndices(node.attrs.value, query)) found.push({ kind: 'math', from: pos, to: pos + node.nodeSize, block: pos, at })
    else if (name === 'image-block') for (const at of matchIndices(node.attrs.caption, query)) found.push({ kind: 'note', from: pos, to: pos + node.nodeSize, block: pos, at })
    else if (DRAWN.has(name)) for (const range of drawn(pos, node)) found.push({ kind: 'drawn', from: pos, to: pos + node.nodeSize, range })
  }
  doc.descendants((node, pos) => {
    if (!node.isTextblock) {
      if (node.type.name === 'footnote_definition') for (const range of drawn(pos, node)) found.push({ kind: 'drawn', from: pos, to: pos + 1, range })
      if (node.isAtom) special(node, pos)
      return !node.isAtom
    }
    const kind = node.type.spec.code ? 'code' : 'text'
    const start = found.length
    for (const at of matchIndices(findText(node), query)) found.push({ kind, from: pos + 1 + at, to: pos + 1 + at + query.length, block: pos })
    if (kind === 'text') {
      const before = found.length
      node.forEach((child, offset) => { if (child.isAtom && !child.isText) special(child, pos + 1 + offset) })
      if (found.length > before && before > start) found.push(...found.splice(start).sort((a, b) => a.from - b.from))
    }
    return false
  })
  return found
}

// Puts `text` in the place of the matches, in one step; those that only the
// page has (`drawn`, a caption) stay as they are.
export function replaceMatches(tr, matches, query, text) {
  let count = 0
  for (const match of [...matches].reverse()) {
    if (match.kind === 'text' || match.kind === 'code') tr.insertText(text, match.from, match.to)
    else if (match.kind === 'math') {
      const { attrs, nodeSize } = tr.doc.nodeAt(match.block)
      const value = attrs.value.slice(0, match.at) + text + attrs.value.slice(match.at + query.length)
      if (value.trim()) tr.setNodeMarkup(match.block, null, { ...attrs, value })
      else tr.delete(match.block, match.block + nodeSize)
    } else continue
    count += 1
  }
  return count
}
