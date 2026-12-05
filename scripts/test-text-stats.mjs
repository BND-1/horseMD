// Status bar counts (#186), pure part: what is text in Markdown source, how it
// is counted, and that counting a long source in parts gives the same numbers.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { countText, htmlVisibleText, summarizeCounts } from '../src/renderer/src/lib/text-stats.js'
import { insideFence, markdownCounts, splitForCounting } from '../src/renderer/src/lib/markdown-text-stats.js'
import { setLatexDelimitersEnabled } from '../src/renderer/src/lib/latex-delimiters.js'

const sum = (text) => summarizeCounts(countText(text))
const md = async (source, syntax) => summarizeCounts(await markdownCounts(source, { syntax }))

// Words: a Chinese / Japanese character each, a run in other scripts.
assert.equal(sum('今天天气很好，我们去公园散步。').words, 13)
assert.equal(sum('今天天气很好，我们去公园散步。').chars, 15)
assert.deepEqual([sum("don't stop — well-known 3.14").words, sum('用 Claude 写 3 篇').words], [4, 5])
assert.equal(sum('한국어 문서').words, 2)
assert.equal(sum('😀好').chars, 2, 'an emoji is one character')
assert.deepEqual([sum('a b\nc').chars, sum('a b\nc').charsNoSpace], [4, 3], 'line ends are not characters')
assert.equal(sum('​﻿').chars, 0)
assert.equal(sum('').readMin, 0)
assert.equal(sum('字'.repeat(2000)).readMin, 5)
assert.equal(sum('word '.repeat(660)).readMin, 3)

// Marks are not text.
const cases = [
  ['**重点**', 2], ['# 标题', 2], ['`code` 和 ~~删~~', 8], ['[文档](https://example.com/very/long)', 2],
  ['<https://a.cn>', 12], ['![图](a.png "说明")', 0], ['正文 ![图](a.png) 完', 5], ['$x^2$ 是', 2],
  ['$$\nx^2\n$$', 0], ['| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |', 4], ['---\n\n字', 1], ['---\ntitle: 很长的标题\n---\n\n字', 1],
  ['> 引用\n\n- 项\n  - [ ] 任务', 5], ['```js\nab\nc\n```', 3], ['```mermaid\ngraph TD\n```', 0], ['```svg\n<svg/>\n```', 0],
  ['==高亮== 与 ==**粗**亮==', 7], ['<u>线</u> 与 <kbd>Esc</kbd>', 7], ['<!-- 注释 -->\n\n字', 1],
  ['<table><tr><td>甲</td><td>乙</td></tr></table>', 2], ['这是**「重点」**内容', 8], ['a&amp;b \\* c', 7],
  ['[文][1]\n\n[1]: https://example.com', 1], ['第一行\n第二行', 6], ['第一行  \n第二行', 6], ['![](a b.png)', 0],
  ['H~2~O', 5]
]
for (const [source, chars] of cases) assert.equal((await md(source)).chars, chars, JSON.stringify(source))
assert.equal((await md('H~2~O x^2^', { subscript: true, superscript: true })).chars, 6)
assert.equal((await md('\\(x\\) 字')).chars, 5)
setLatexDelimitersEnabled(true)
assert.equal((await md('\\(x\\) 字', { latexDelimiters: true })).chars, 2)
setLatexDelimitersEnabled(false)
assert.equal(htmlVisibleText('<p>a<b>b</b></p><script>x()</script>&lt;c&#x4e2d;').replace(/\n+/g, '|'), '|ab|<c中')

// A selection inside a fence is code.
const fenced = '# 甲\n\n```sh\n# 注释\n```\n\n- 乙\n'
assert.equal(insideFence(fenced, fenced.indexOf('注释')), true)
assert.equal(insideFence(fenced, fenced.indexOf('乙')), false)
assert.equal(insideFence(fenced, 2), false)

// In parts = at once, on the repository's own documents.
const { unified } = await import('unified')
assert.ok(unified)
for (const file of ['CLAUDE.md', 'README.md', 'docs/implementation-notes.md', 'docs/performance-large-doc.md', 'guide/editing/images.md']) {
  const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8')
  const parts = splitForCounting(source)
  assert.equal(parts.join(''), source, `${file}: parts`)
  const whole = []
  for (const part of splitForCounting(source, source.length)) whole.push(part)
  assert.equal(whole.length, 1)
  const inParts = await markdownCounts(source)
  const { wholeCounts } = await import('../src/renderer/src/lib/markdown-text-stats.js')
  assert.deepEqual(inParts, await wholeCounts(source), `${file}: counted in ${parts.length} parts`)
}
// A stale count stops.
const big = Array.from({ length: 4000 }, (_, i) => `第 ${i} 段**正文** [链接](https://example.com/${i})\n`).join('\n')
assert.ok(splitForCounting(big).length > 10)
assert.equal(await markdownCounts(big, { isStale: () => true }), null)
console.log('PASS text stats: words / characters, what is text in Markdown and HTML, parts = whole, code selections')
