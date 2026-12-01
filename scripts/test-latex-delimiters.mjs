// LaTeX math delimiters `\( … \)` / `\[ … \]` (#124): the micromark syntax in
// src/renderer/src/lib/latex-delimiters.js, the serializer's lone-bracket
// spelling and the authored-style line scan. Pure: micromark + mdast only.
//
//   1. Off (the default): every CommonMark / GFM spec example and every case
//      below parses exactly as without the syntax.
//   2. On: spec examples without `\(` / `\[` parse as before; the cases below
//      give the expected math nodes (positions cover the authored delimiters)
//      and leave everything else (escaped brackets, link text, code) alone.
//   3. `escapeLoneOpenBracketLine` and the serializer-style scan.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfm } from 'micromark-extension-gfm'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { math } from 'micromark-extension-math'
import { mathFromMarkdown } from 'mdast-util-math'
import {
  escapeLoneOpenBracketLine,
  latexDelimitersSyntax,
  setLatexDelimitersEnabled
} from '../src/renderer/src/lib/latex-delimiters.js'
import { detectMarkdownListStyle } from '../src/renderer/src/lib/serializer-style.js'

const plain = { extensions: [gfm(), math()], mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()] }
const withSyntax = { extensions: [gfm(), math(), latexDelimitersSyntax], mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()] }
const strip = (node) => JSON.parse(JSON.stringify(node, (key, value) => (key === 'data' ? undefined : value)))
const parse = (markdown, options) => strip(fromMarkdown(markdown, options))

const commonmark = JSON.parse(await readFile(new URL('./fixtures/commonmark-spec-0.31.2.json', import.meta.url), 'utf8'))
const gfmSpec = JSON.parse(await readFile(new URL('./fixtures/gfm-spec-extensions.json', import.meta.url), 'utf8'))
const spec = [...commonmark, ...gfmSpec].map((example) => example.markdown).filter((text) => typeof text === 'string')
assert.ok(spec.length > 600, `spec corpus loaded (${spec.length})`)

// Cases: markdown → expected (on). `math` = [type, value, raw source] list in
// document order; `text` = the concatenated text of the first paragraph.
const CASES = [
  { md: 'a \\(x^2\\) b', math: [['inlineMath', 'x^2', '\\(x^2\\)']] },
  { md: '\\( a \\ne 0 \\)', math: [['inlineMath', 'a \\ne 0', '\\( a \\ne 0 \\)']] },
  { md: '\\(a\\\\)b\\)', math: [['inlineMath', 'a\\\\)b', '\\(a\\\\)b\\)']] },
  { md: '\\(\\frac{1}{2}\\) 和 \\(\\alpha\\)', math: [['inlineMath', '\\frac{1}{2}', '\\(\\frac{1}{2}\\)'], ['inlineMath', '\\alpha', '\\(\\alpha\\)']] },
  { md: 'a \\(x\ny\\) b', math: [['inlineMath', 'x\ny', '\\(x\ny\\)']] },
  { md: 'cost \\(\\$5\\)', math: [['inlineMath', '\\$5', '\\(\\$5\\)']] },
  { md: '\\\\(x\\)', math: [], text: '\\(x)' },
  { md: '\\(\\)', math: [], text: '()' },
  { md: '\\( \\)', math: [], text: '( )' },
  { md: 'open \\(x only', math: [], text: 'open (x only' },
  { md: 'a \\[x\\] b', math: [], text: 'a [x] b' },
  { md: '[\\[x\\]](u)', math: [] },
  { md: '`\\(x\\)`', math: [] },
  { md: '\\[\nx = 1\n\\]', math: [['math', 'x = 1', '\\[\nx = 1\n\\]']] },
  { md: '\\[\r\nx = 1\r\n\\]\r\n', math: [['math', 'x = 1', '\\[\r\nx = 1\r\n\\]']] },
  { md: '\\[\n\\begin{aligned}\na &= b \\\\\n- c &= d\n\\end{aligned}\n\\]', math: [['math', '\\begin{aligned}\na &= b \\\\\n- c &= d\n\\end{aligned}', null]] },
  { md: '\\[\na\n\nb\n\\]', math: [['math', 'a\n\nb', null]] },
  { md: '说明：\n\\[\nx\n\\]\n后文', math: [['math', 'x', '\\[\nx\n\\]']], types: ['paragraph', 'math', 'paragraph'] },
  { md: '\\[ x \\]', math: [['math', 'x', '\\[ x \\]']] },
  { md: '\\[x\\]', math: [['math', 'x', '\\[x\\]']] },
  { md: '\\[ a \\] b \\]', math: [['math', 'a \\] b', null]] },
  { md: '\\[ x \\\\\\]', math: [['math', 'x \\\\', null]] },
  { md: '\\[ x \\] y', math: [], text: '[ x ] y' },
  { md: '\\[ \\]', math: [], text: '[ ]' },
  { md: '\\[\nx', math: [['math', 'x', null]] },
  { md: '- \\[\n  x\n  \\]', math: [['math', 'x', null]], types: ['list'] },
  { md: '> \\[\n> x\n> \\]', math: [['math', 'x', null]], types: ['blockquote'] },
  { md: '\\[\nx\n   \\]', math: [['math', 'x', null]] },
  { md: '    \\[\n    x', math: [], types: ['code'] },
  { md: '$x$ and \\(y\\)', math: [['inlineMath', 'x', '$x$'], ['inlineMath', 'y', '\\(y\\)']] },
  { md: '$$\nx\n$$', math: [['math', 'x', '$$\nx\n$$']] },
  { md: '| a | b |\n|---|---|\n| \\(x\\) | y |', math: [['inlineMath', 'x', '\\(x\\)']], types: ['table'] }
]

const collect = (tree, markdown) => {
  const found = []
  const walk = (node) => {
    if (node.type === 'inlineMath' || node.type === 'math') {
      found.push([node.type, node.value, markdown.slice(node.position.start.offset, node.position.end.offset)])
    }
    for (const child of node.children || []) walk(child)
  }
  walk(tree)
  return found
}
const firstParagraphText = (tree) => {
  const paragraph = tree.children.find((node) => node.type === 'paragraph')
  let text = ''
  const walk = (node) => {
    if (node.type === 'text') text += node.value
    for (const child of node.children || []) walk(child)
  }
  if (paragraph) walk(paragraph)
  return text
}

// 1. Off: identical to the parser without the syntax.
setLatexDelimitersEnabled(false)
let offChecked = 0
for (const markdown of [...spec, ...CASES.map((item) => item.md)]) {
  assert.deepEqual(parse(markdown, withSyntax), parse(markdown, plain), `off changes the parse of ${JSON.stringify(markdown)}`)
  offChecked += 1
}

// 2. On.
setLatexDelimitersEnabled(true)
let specUnchanged = 0
for (const markdown of spec) {
  if (/\\[([]/.test(markdown)) continue
  assert.deepEqual(parse(markdown, withSyntax), parse(markdown, plain), `on changes ${JSON.stringify(markdown)} (no \\( / \\[)`)
  specUnchanged += 1
}
for (const item of CASES) {
  const tree = parse(item.md, withSyntax)
  const found = collect(tree, item.md)
  assert.equal(found.length, item.math.length, `${JSON.stringify(item.md)}: ${JSON.stringify(found)}`)
  item.math.forEach(([type, value, raw], index) => {
    assert.equal(found[index][0], type, `${JSON.stringify(item.md)} node ${index} type`)
    assert.equal(found[index][1], value, `${JSON.stringify(item.md)} node ${index} value`)
    if (raw != null) assert.equal(found[index][2], raw, `${JSON.stringify(item.md)} node ${index} source range`)
  })
  if (item.text != null) assert.equal(firstParagraphText(tree), item.text, `${JSON.stringify(item.md)} text`)
  if (item.types) assert.deepEqual(tree.children.map((node) => node.type), item.types, `${JSON.stringify(item.md)} blocks`)
}
// Link text keeps its escaped brackets as text.
{
  const tree = parse('[\\[x\\]](u)', withSyntax)
  assert.equal(tree.children[0].children[0].type, 'link')
  assert.equal(tree.children[0].children[0].children[0].value, '[x]')
}

// 3. Lone `[` lines and the style scan.
assert.equal(escapeLoneOpenBracketLine('\\['), '&#91;')
assert.equal(escapeLoneOpenBracketLine('\\[  '), '&#91;  ')
assert.equal(escapeLoneOpenBracketLine('> \\['), '> &#91;')
assert.equal(escapeLoneOpenBracketLine('- \\['), '- &#91;')
assert.equal(escapeLoneOpenBracketLine('1. [ ] \\['), '1. [ ] &#91;')
assert.equal(escapeLoneOpenBracketLine('  \\['), '  &#91;')
assert.equal(escapeLoneOpenBracketLine('\\[x'), '\\[x')
assert.equal(escapeLoneOpenBracketLine('a \\['), 'a \\[')
assert.equal(escapeLoneOpenBracketLine('# \\['), '# \\[')
// `&#91;` reads back as the `[` it stands for, and opens nothing.
{
  const tree = parse('&#91;\n1, 2\n]', withSyntax)
  assert.deepEqual(tree.children.map((node) => node.type), ['paragraph'])
  assert.equal(firstParagraphText(tree), '[\n1, 2\n]')
}
setLatexDelimitersEnabled(false)
assert.equal(escapeLoneOpenBracketLine('\\['), '\\[', 'off: unchanged')
// A backslash at a line end inside `\[ … \]` is LaTeX, not a backslash hard
// break (the authored-style scan picks the document's break spelling; a
// LaTeX `\\` is an even run and never counted).
const doc = 'a  \nb  \nc\n\n\\[\nx \\\ny \\\nz \\\n\\]\n'
setLatexDelimitersEnabled(true)
assert.equal(detectMarkdownListStyle(doc).hardBreak, '  ', 'on: LaTeX line breaks are not counted')
setLatexDelimitersEnabled(false)
assert.equal(detectMarkdownListStyle(doc).hardBreak, '\\', 'off: unchanged (they were counted)')

console.log(`PASS latex delimiters: off = unchanged on ${offChecked} inputs (${spec.length} spec examples); on = ${specUnchanged} spec examples without \\( / \\[ unchanged, ${CASES.length} cases; lone-bracket spelling and style scan`)
