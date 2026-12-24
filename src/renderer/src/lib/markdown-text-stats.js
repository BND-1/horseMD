// The counts of Markdown source (#186, source mode and documents opened as
// source): the same text blocks the rich editor would show, from the same
// remark plugins as far as they change what is text, counted by the same
// lib/text-stats.js. Loaded on demand (it pulls in the Markdown parser).
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkFrontmatter from 'remark-frontmatter'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkCjkFriendlyGfmStrikethrough from './remark-cjk-strikethrough.js'
import { remarkSpacedLinkDestinations } from './remark-spaced-link-destination.js'
import { highlightParseTransform } from './remark-highlight-parse.js'
import { convertAlignedBlocks } from './aligned-block.js'
import { remarkLatexDelimiters } from './latex-delimiters.js'
import { remarkMathFlow } from './math-flow.js'
import { addCounts, countText, EMPTY_COUNTS, htmlVisibleText, isPictureLanguage } from './text-stats.js'
import { remarkTableColumns } from './remark-table-columns.js'

const CHUNK = 12000
const SLICE_MS = 12

const build = (frontmatter) => {
  const processor = unified().use(remarkParse)
  if (frontmatter) processor.use(remarkFrontmatter, ['yaml', 'toml'])
  return processor
    .use(remarkSpacedLinkDestinations)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkMathFlow)
    .use(remarkLatexDelimiters)
    .use(remarkCjkFriendly)
    .use(remarkCjkFriendlyGfmStrikethrough)
    .use(remarkTableColumns)
    .freeze()
}
const processors = new Map()
const processorFor = (frontmatter) => {
  if (!processors.has(frontmatter)) processors.set(frontmatter, build(frontmatter))
  return processors.get(frontmatter)
}

const inlineText = (node) => {
  let text = ''
  for (const child of node.children || []) {
    if (child.type === 'text' || child.type === 'inlineCode') text += child.value
    else if (child.type === 'html') text += htmlVisibleText(child.value)
    else if (child.children) text += inlineText(child)
    else text += '\n'
  }
  return text
}

const treeCounts = (node) => {
  if (node.type === 'paragraph' || node.type === 'heading' || node.type === 'tableCell') return countText(inlineText(node))
  if (node.type === 'code') return isPictureLanguage(node.lang) ? EMPTY_COUNTS : countText(node.value)
  if (node.type === 'html') return countText(htmlVisibleText(node.value))
  let counts = EMPTY_COUNTS
  for (const child of node.children || []) counts = addCounts(counts, treeCounts(child))
  return counts
}

// `~x~` / `^x^` (off by default): the editor's module, loaded only when on.
let subSup = null
const subSupKinds = (syntax) => [syntax?.subscript && 'subscript', syntax?.superscript && 'superscript'].filter(Boolean)

function parseCounts(markdown, { first, syntax, definitions }) {
  const source = definitions ? `${markdown}\n\n${definitions}` : markdown
  const processor = processorFor(first)
  let tree = processor.parse(source)
  tree = processor.runSync(tree, { value: source })
  const kinds = subSupKinds(syntax)
  if (kinds.length && subSup) tree = subSup(tree, { value: source }, kinds) || tree
  tree = highlightParseTransform(tree, { value: source }) || tree
  // `<p align="center">…</p>`: a paragraph, as in the editor (last there too).
  convertAlignedBlocks(tree)
  return treeCounts(tree)
}

// Parts that parse on their own: cut at a blank line in front of a line at
// the margin, outside fences, `$$` blocks and comments.
export function splitForCounting(markdown, target = CHUNK) {
  if (markdown.length <= target * 1.5) return [markdown]
  const parts = []
  let start = 0
  let offset = 0
  let blank = false
  let fence = ''
  let math = false
  let comment = false
  for (const line of markdown.split(/(?<=\n)/)) {
    const text = line.replace(/[\r\n]+$/, '')
    if (blank && !fence && !math && !comment && offset - start >= target && /^\S/.test(text)) {
      parts.push(markdown.slice(start, offset))
      start = offset
    }
    const bare = text.replace(/^(?:[ \t]*>)*[ \t]*/, '')
    const mark = /^(`{3,}|~{3,})/.exec(bare)?.[1]
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && !bare.slice(mark.length).trim()) fence = ''
    } else if (math) {
      if (/\$\$\s*$/.test(bare)) math = false
    } else if (comment) {
      if (text.includes('-->')) comment = false
    } else if (mark) fence = mark
    else if (/^\$\$/.test(bare) && !/^\$\$.*\$\$\s*$/.test(bare)) math = true
    else if (/^<!--/.test(bare) && !bare.includes('-->')) comment = true
    blank = !text.trim()
    offset += line.length
  }
  parts.push(markdown.slice(start))
  return parts
}

// Links to a definition in another part are text there without it.
const DEFINITION = /^ {0,3}\[[^\]\n]+\]:[ \t]*\S.*$/gm

const cache = new Map() // part + syntax → counts, the most recent 600 parts
const remember = (key, counts) => {
  cache.set(key, counts)
  if (cache.size > 600) cache.delete(cache.keys().next().value)
  return counts
}

const nextIdle = () => new Promise((resolve) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 300 })
  else setTimeout(resolve, 0)
})

/**
 * The counts of a Markdown source. A long document is counted in parts with
 * pauses between them (typing and scrolling never wait for it); an edit
 * recounts only its part. Resolves null when `isStale()` turns true.
 */
export async function markdownCounts(markdown, { syntax = {}, isStale = () => false } = {}) {
  const source = String(markdown || '').replace(/^﻿/, '')
  const parts = splitForCounting(source)
  const definitions = parts.length > 1 ? (source.match(DEFINITION) || []).join('\n') : ''
  const syntaxKey = `${syntax?.subscript === true}|${syntax?.superscript === true}|${syntax?.latexDelimiters === true}|${definitions}`
  if (subSupKinds(syntax).length && !subSup) subSup = (await import('../components/editor-subsup.js')).transformSubSup
  let counts = EMPTY_COUNTS
  let sliceStart = performance.now()
  for (let i = 0; i < parts.length; i += 1) {
    const key = `${i === 0}|${syntaxKey}|${parts[i]}`
    let part = cache.get(key)
    if (!part) {
      if (performance.now() - sliceStart > SLICE_MS) {
        await nextIdle()
        if (isStale()) return null
        sliceStart = performance.now()
      }
      part = remember(key, parseCounts(parts[i], { first: i === 0, syntax, definitions }))
    }
    counts = addCounts(counts, part)
  }
  return counts
}

// All at once (tests: the parts must add up to this).
export const wholeCounts = (markdown, syntax = {}) => parseCounts(String(markdown || ''), { first: true, syntax, definitions: '' })

// Is `offset` inside a fenced code block? (A selection there is code as it
// stands, not Markdown.)
export function insideFence(markdown, offset) {
  let fence = ''
  for (const match of markdown.slice(0, offset).matchAll(/^(?:[ \t]*>)*[ \t]*(?:[-*+] |\d+[.)] )?[ \t]*(`{3,}|~{3,})(.*)$/gm)) {
    if (!fence) fence = match[1]
    else if (match[1][0] === fence[0] && match[1].length >= fence.length && !match[2].trim()) fence = ''
  }
  return Boolean(fence)
}
