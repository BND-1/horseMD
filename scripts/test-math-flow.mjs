// `$$` display math whose formula starts / ends on the `$$` lines (#191):
//
//   $$\begin{aligned}        →  one math block "\begin{aligned}\n…\n\end{aligned}"
//   a &= b \\
//   \end{aligned}$$
//
// remark-math's fence took the text after `$$` for an info string (dropped)
// and ran on to the next `$$` line, swallowing the rest of the document.
// lib/math-flow.js replaces it by name. Checked here:
//   1. The parse of the cases below (values, positions, what follows).
//   2. Every CommonMark / GFM spec example and every Markdown file in the
//      repository parse exactly as with remark-math, except the files listed
//      as using the new spellings.
//   3. The line scanners agree with the parser on where `$$` blocks are:
//      mathBlockLines, the list-slot scanner's fences (via the exact
//      fingerprint) and withLiteralBlocksProtected.
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfm } from 'micromark-extension-gfm'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { math } from 'micromark-extension-math'
import {
  hasInnerMathRun, mathBlockLines, mathCloseIndex, mathFlowSyntax
} from '../src/renderer/src/lib/math-flow.js'
import { withLiteralBlocksProtected } from '../src/renderer/src/lib/literal-blocks.js'
import { inlineMathStringifyHandler } from '../src/renderer/src/lib/remark-table-math-pipes.js'
import { toMarkdown } from 'mdast-util-to-markdown'
import { gfmToMarkdown } from 'mdast-util-gfm'
import { mathFromMarkdown, mathToMarkdown } from 'mdast-util-math'
import {
  markdownListSlotFingerprint, markdownListSlotFingerprintExact
} from '../src/renderer/src/lib/source-structure-fingerprint.js'

const before = (md) => fromMarkdown(md, { extensions: [gfm(), math()], mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()] })
const after = (md) => fromMarkdown(md, { extensions: [gfm(), math(), mathFlowSyntax], mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()] })
const strip = (node) => {
  const { position, data, ...rest } = node
  if (node.children) rest.children = node.children.map(strip)
  return { ...rest, at: position ? [position.start.offset, position.end.offset] : null }
}
const outline = (tree) => tree.children.map((node) => node.type === 'math' ? `math:${node.value}` : node.type)

// ---- 1. cases -------------------------------------------------------------
const CASES = [
  // The issue's two formulas.
  {
    md: '$$\\begin{aligned}\n\\sum_{i=1}^n R(i, j)\n&= \\sum_{i=1}^n (i - 1) \\\\\n\\end{aligned}$$\n\n## 后文\n',
    expect: ['math:\\begin{aligned}\n\\sum_{i=1}^n R(i, j)\n&= \\sum_{i=1}^n (i - 1) \\\\\n\\end{aligned}', 'heading']
  },
  {
    md: '$$r_{ij} = \\begin{pmatrix}\n1 & 2 & 5/2 & 6 \\\\\n1/2 & 1 & 3/2 & 3 \\\\\n\\end{pmatrix}$$\n\n正文\n',
    expect: ['math:r_{ij} = \\begin{pmatrix}\n1 & 2 & 5/2 & 6 \\\\\n1/2 & 1 & 3/2 & 3 \\\\\n\\end{pmatrix}', 'paragraph']
  },
  // Opened with text, closed by a `$$` line; opened bare, closed with text.
  { md: '$$x\ny\n$$\nafter', expect: ['math:x\ny', 'paragraph'] },
  { md: '$$\nx\ny$$\nafter', expect: ['math:x\ny', 'paragraph'] },
  // Blanks around the delimiters belong to them.
  { md: '$$   x\ny   $$  \n', expect: ['math:x\ny'] },
  // Standard blocks are unchanged.
  { md: '$$\nx\n\ny\n$$\n', expect: ['math:x\n\ny'] },
  { md: '$$\nx\n', expect: ['math:x'] },
  // Not closed before a blank line / the end: ordinary text, nothing swallowed.
  { md: '$$5 price\nnext line\n\nmore', expect: ['paragraph', 'paragraph'] },
  { md: '$$a\n\nb$$', expect: ['paragraph', 'paragraph'] },
  { md: '$$a\nb', expect: ['paragraph'] },
  // A `$` on the first line: the inline rules, as before.
  { md: '$$x$$', expect: ['paragraph'] },
  { md: '$$a $ b\nc$$', expect: ['paragraph'] },
  // Another `$$` inside a line: not this block (the paragraph's inline math).
  { md: '$$x\ny $$ z$$\nq', expect: ['paragraph'] },
  // An escaped dollar does not close.
  { md: '> $$x\n> y \\$$\n> z$$', expect: ['blockquote'] },
  { md: '$$\nx \\$$\n$$', expect: ['math:x \\$$'] },
  { md: '$$\nx \\\\$$\nafter', expect: ['math:x \\\\', 'paragraph'] },
  // A longer opening run needs as long a closing one.
  { md: '$$$\nx$$\n$$$\n', expect: ['math:x$$'] },
  // It can interrupt a paragraph, like a `$$` line.
  { md: 'text\n$$\\begin{a}\nb\n\\end{a}$$\nmore', expect: ['paragraph', 'math:\\begin{a}\nb\n\\end{a}', 'paragraph'] },
  // Lines that look like Markdown are formula text.
  { md: '- $$\\begin{a}\n  - b\n  \\end{a}$$\n- c', expect: ['list'] }
]
for (const { md, expect } of CASES) {
  assert.deepEqual(outline(after(md)), expect, JSON.stringify(md))
}
// The quote / list cases hold the block inside.
{
  const quote = after('> $$x\n> y \\$$\n> z$$').children[0]
  assert.deepEqual(outline(quote), ['math:x\ny \\$$\nz'])
  const list = after('- $$\\begin{a}\n  - b\n  \\end{a}$$\n- c').children[0]
  assert.deepEqual(outline(list.children[0]), ['math:\\begin{a}\n- b\n\\end{a}'])
  assert.equal(list.children.length, 2)
}
// Positions cover the delimiters.
{
  const md = 'a\n\n$$x\ny$$\n\nb'
  const node = after(md).children[1]
  assert.equal(md.slice(node.position.start.offset, node.position.end.offset), '$$x\ny$$')
}

// Helpers.
assert.equal(mathCloseIndex('\\end{aligned}$$', 2), 13)
assert.equal(mathCloseIndex('x $$  ', 2), 2)
assert.equal(mathCloseIndex('x \\$$', 2), -1)
assert.equal(mathCloseIndex('x \\\\$$', 2), 4)
assert.equal(mathCloseIndex('x$$', 3), -1)
assert.equal(hasInnerMathRun('a $$ b', 2), true)
assert.equal(hasInnerMathRun('a $$ b$$', 2), true)
assert.equal(hasInnerMathRun('a \\$$ b', 2), false)
assert.equal(hasInnerMathRun('a $ b$$', 2), false)

// ---- 1b. inline formulas side by side (lib/math-text.js) ---------------------
// A formula opened by n dollars ends at the first n of a longer run when the
// rest opens the next formula (Pandoc / TeX): `$x^2$$y$` is two formulas, as
// the editor holds a formula typed right after another one. After a blank the
// next formula must start with a non-blank (`$a $$ b$` stays one).
{
  const inline = (md) => (after(md).children[0]?.children || [])
    .map((node) => node.type === 'inlineMath' ? `$${node.value}` : node.type === 'text' ? `t:${node.value}` : node.type)
  const INLINE = [
    ['$x^2$$y$', ['$x^2', '$y']],
    ['第一$x^2$$y$项', ['t:第一', '$x^2', '$y', 't:项']],
    ['$a$$b$$c$', ['$a', '$b', '$c']],
    ['$$x$$$y$', ['$x', '$y']],
    ['$$ a$ $$$b$', ['$a$', '$b']],
    ['$x$$$ $ $$', ['$x', '$$']],
    // The rest of the run opens nothing: formula text / text, as before.
    ['$a$$', ['t:$a$$']],
    ['x $a$$b c', ['t:x $a$$b c']],
    ['$5 和 $$10', ['t:$5 和 $$10']],
    // Unchanged: a blank before the run, formulas opened by two or more.
    ['$a $$ b$', ['$a $$ b']],
    ['$5 和 $$', ['t:$5 和 $$']],
    ['a $$x$$ b', ['t:a ', '$x', 't: b']],
    ['$$a$b$$', ['$a$b']],
    ['$$$a$$b$$$', ['$a$$b']],
    ['\\$a$$b$', ['t:$a$$b$']],
    ['`$a$$b$`', ['inlineCode']],
    ['$a$ $b$', ['$a', 't: ', '$b']]
  ]
  for (const [md, expect] of INLINE) assert.deepEqual(inline(md), expect, JSON.stringify(md))
  const md = 'p $x^2$$y$ q'
  const [, first, second] = after(md).children[0].children
  assert.equal(md.slice(first.position.start.offset, first.position.end.offset), '$x^2$')
  assert.equal(md.slice(second.position.start.offset, second.position.end.offset), '$y$')

  // The writer: two formulas side by side, and values holding `$`, read back
  // as written (remark-table-math-pipes.js inlineMathStringifyHandler).
  const write = (tree) => toMarkdown(tree, {
    extensions: [gfmToMarkdown(), mathToMarkdown()],
    handlers: { inlineMath: inlineMathStringifyHandler }
  })
  const formulas = (tree) => tree.children[0].children.filter((node) => node.type === 'inlineMath').map((node) => node.value)
  for (const values of [['x^2', 'y'], ['a$$b'], ['a$b'], ['a', 'b$$c', 'd'], ['\\$5'], ['a\\', 'b'], ['$'], ['a$$$b', 'c'], ['\\\\$5', 'x'], ['x', '\\\\$5'], ['a$', 'b'], ['a ', 'b'], ['x', ' y'], ['x', '$']]) {
    const tree = { type: 'root', children: [{ type: 'paragraph', children: values.map((value) => ({ type: 'inlineMath', value })) }] }
    const text = write(tree)
    assert.deepEqual(formulas(after(text)), values, `${JSON.stringify(values)} written ${JSON.stringify(text)}`)
  }
}

// ---- 2. unchanged elsewhere ------------------------------------------------
const commonmark = JSON.parse(await readFile(new URL('./fixtures/commonmark-spec-0.31.2.json', import.meta.url), 'utf8'))
const gfmSpec = JSON.parse(await readFile(new URL('./fixtures/gfm-spec-extensions.json', import.meta.url), 'utf8'))
const spec = [...commonmark, ...gfmSpec].map((example) => example.markdown).filter((text) => typeof text === 'string')
assert.ok(spec.length > 600)
for (const md of spec) assert.deepEqual(strip(after(md)), strip(before(md)), `spec example changed: ${JSON.stringify(md)}`)

const root = new URL('..', import.meta.url).pathname
const files = []
const walk = async (dir) => {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'out', 'dist', 'release', 'android', 'ios', '.claude', '.tmp'].includes(entry.name)) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) await walk(path)
    else if (/\.(md|markdown)$/i.test(entry.name)) files.push(path)
  }
}
await walk(root)
assert.ok(files.length > 100, `repository Markdown files (${files.length})`)
const changed = []
for (const file of files) {
  const md = await readFile(file, 'utf8')
  if (!md.includes('$$')) continue
  if (JSON.stringify(strip(after(md))) !== JSON.stringify(strip(before(md)))) changed.push(file.slice(root.length))
}
// Files that use the spellings this change is about (none in the repo yet).
const EXPECTED_CHANGED = []
assert.deepEqual(changed, EXPECTED_CHANGED, 'repository files whose parse changed')

// ---- 3. scanners agree -----------------------------------------------------
const parserBlocks = (md) => {
  const tree = after(md)
  const lines = []
  for (const node of tree.children) {
    if (node.type === 'math') lines.push([node.position.start.line - 1, node.position.end.line - 1])
  }
  return lines
}
for (const { md } of CASES) {
  if (/^[>-]/.test(md)) continue
  const scanned = mathBlockLines(md.split('\n')).map(({ open, close }) => [open, Math.min(close, md.split('\n').length - 1)])
  assert.deepEqual(scanned, parserBlocks(md), `mathBlockLines: ${JSON.stringify(md)}`)
}
// The list-slot scanner and the parser see the same lists around such blocks.
for (const md of [
  '$$\\begin{a}\n- b\n\\end{a}$$\n\n- c\n- d\n',
  '$$5 price\n\n- c\n- d\n',
  '- a\n  $$x\n  - y\n  z$$\n- b\n',
  '$$\nx\n- y$$\n\n- c\n'
]) {
  assert.deepEqual(markdownListSlotFingerprint(md), markdownListSlotFingerprintExact(md), `list slots: ${JSON.stringify(md)}`)
}
// withLiteralBlocksProtected hides exactly the blocks' lines from a pass.
{
  const md = 'a\n\n$$\\begin{a}\n- b \\\\\n\\end{a}$$\n\n$$5 price\n- c\n'
  const seen = []
  const out = withLiteralBlocksProtected(md, (text) => { seen.push(text); return text })
  assert.equal(out, md)
  assert.ok(!seen[0].includes('- b'), 'formula lines are hidden from the pass')
  assert.ok(seen[0].includes('$$5 price\n- c'), 'an unclosed opener is text for the pass')
}

console.log(`PASS math flow: ${CASES.length} cases, formulas side by side read and written as two; ${spec.length} spec examples and ${files.length} repository files parse as before; scanners agree with the parser`)
