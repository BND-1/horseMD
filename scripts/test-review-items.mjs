// The 批注 sidebar's item list (#65, src/renderer/src/lib/review-items.js):
// every kind, document order, grouping by the heading above, what the rich
// editor does not treat as review markup (code, inline code, math, HTML
// comments, front matter, markers across lines, empty contents), CRLF,
// offsets that slice back to the marker, and speed on 400 000 characters.
import assert from 'node:assert/strict'
import {
  filterReviewItems,
  groupReviewItems,
  listReviewItems,
  reviewItemCategory
} from '../src/renderer/src/lib/review-items.js'

const kinds = (items) => items.map((item) => item.kind)
const raws = (items) => items.map((item) => item.raw)
const sliceBack = (text, items) => {
  for (const item of items) {
    assert.equal(text.slice(item.start, item.end), item.raw, `offsets of ${item.raw}`)
    assert.ok(item.end > item.start)
  }
}

// 1. Every kind, in document order, under its heading.
{
  const text = [
    '开头没有标题：{++先加++}。',
    '',
    '# 第一章',
    '',
    '这里{==重点==}{>>这里要改<<}，还有{>>单独的批注<<}。',
    '',
    '## 第二节 ##',
    '',
    '新增{++一句++}，删除{--两字--}，替换{~~旧词~>新词~~}。',
    ''
  ].join('\n')
  const items = listReviewItems(text)
  sliceBack(text, items)
  assert.deepEqual(kinds(items), ['addition', 'highlight', 'comment', 'addition', 'deletion', 'substitution'])
  assert.deepEqual(items.map((item) => item.category), ['change', 'comment', 'comment', 'change', 'change', 'change'])
  assert.deepEqual(items.map((item) => item.heading), ['', '第一章', '第一章', '第二节', '第二节', '第二节'])
  assert.equal(items[0].headingStart, -1)
  assert.equal(items[1].headingStart, text.indexOf('# 第一章'))
  assert.equal(items[3].headingStart, text.indexOf('## 第二节'))
  assert.deepEqual(items.map((item) => item.quote), ['先加', '重点', '', '一句', '两字', '旧词 → 新词'])
  assert.deepEqual(items.map((item) => item.comment), ['', '这里要改', '单独的批注', '', '', ''])
  assert.equal(items[5].oldText, '旧词')
  assert.equal(items[5].newText, '新词')
  assert.equal(items[1].raw, '{==重点==}{>>这里要改<<}')
  assert.equal(items[1].start, text.indexOf('{==重点'))
  assert.equal(reviewItemCategory('highlight'), 'comment')
  assert.equal(reviewItemCategory('substitution'), 'change')

  const groups = groupReviewItems(items)
  assert.deepEqual(groups.map((group) => [group.heading, group.items.length]), [['', 1], ['第一章', 2], ['第二节', 3]])
  assert.deepEqual(kinds(filterReviewItems(items, 'comment')), ['highlight', 'comment'])
  assert.deepEqual(kinds(filterReviewItems(items, 'change')), ['addition', 'addition', 'deletion', 'substitution'])
  assert.equal(filterReviewItems(items, 'all').length, 6)
}

// 2. No markup, nothing; a document without any opener takes the fast path.
assert.deepEqual(listReviewItems(''), [])
assert.deepEqual(listReviewItems('# 标题\n\n正文 {a} 与 {b}。\n'), [])
assert.deepEqual(listReviewItems(null), [])

// 3. Not review markup in the editor: code, math, HTML comments, front matter.
{
  const text = [
    '---',
    'title: {++front++}',
    '---',
    '',
    '# 标题',
    '',
    '```js',
    'const a = "{++fenced++}"',
    '# not a heading',
    '```',
    '',
    '~~~',
    '{--tilde fence--}',
    '~~~',
    '',
    '    {++indented code++}',
    '',
    '行内 `{++code++}` 与 ``a ` {--double--}`` 与 $x {++math++} y$。',
    '',
    '$$',
    '{++display++}',
    '$$',
    '',
    '$${~~a~>b~~}$$',
    '',
    '<!-- {++comment++} -->',
    '',
    '<!--',
    '{==hidden==}{>>block comment<<}',
    '-->',
    '',
    '文字 <!-- {--inline comment--} --> 之后 {++kept++}。',
    '',
    '转义的 \\`{++not code++}\\` 和落单的 ` {--lone--}。',
    ''
  ].join('\n')
  const items = listReviewItems(text)
  sliceBack(text, items)
  assert.deepEqual(raws(items), ['{++kept++}', '{++not code++}', '{--lone--}'])
  assert.ok(items.every((item) => item.heading === '标题'), 'a heading inside a fence does not count')
}

// 4. A list item's indented paragraph is not code; a fence in a list item is.
{
  const text = [
    '- 第一项 {++a++}',
    '',
    '    续段 {--b--}',
    '',
    '  ```',
    '  {++in fence++}',
    '  ```',
    '',
    '      {++code in item++}',
    '',
    '段落',
    '    懒续行 {~~x~>y~~}',
    ''
  ].join('\n')
  const items = listReviewItems(text)
  sliceBack(text, items)
  assert.deepEqual(raws(items), ['{++a++}', '{--b--}', '{~~x~>y~~}'])
}

// 5. Empty contents as the editor shows them; markers across lines; escapes.
{
  const text = [
    '空的 {++++} {----} {~~~>new~~} {====}{>>x<<} {>>  <<}',
    '待写批注 {==选中==}{>><<}',
    '跨行 {++第一行',
    '第二行++}',
    '转义分隔 {~~old\\~>new~~} 全转义 {\\~\\~旧\\~>新\\~\\~}',
    '转义括号 \\{++仍然算++}'
  ].join('\n')
  const items = listReviewItems(text)
  sliceBack(text, items)
  assert.deepEqual(kinds(items), ['highlight', 'addition', 'substitution', 'substitution', 'addition'])
  assert.equal(items[1].raw, '{++第一行\n第二行++}')
  assert.equal(items.splice(1, 1)[0].quote, '第一行 第二行')
  // Over the lines of a quote; not into another block or table row.
  const quoted = '> 甲{==乙\r\n> 丙==}{>>丁<<}\r\n'
  assert.deepEqual(listReviewItems(quoted).map((item) => [item.quote, item.comment, item.raw]), [['乙 丙', '丁', '{==乙\r\n> 丙==}{>>丁<<}']])
  for (const apart of ['甲{++乙\n\n丙++}', '- 甲{++乙\n- 丙++}', '| 甲 | {++乙 |\n| --- | --- |\n| 丙++} | 丁 |', '# 甲{++乙\n丙++}']) assert.deepEqual(listReviewItems(apart), [], apart)
  assert.equal(items[0].quote, '选中')
  assert.equal(items[0].comment, '')
  assert.equal(items[1].oldText, 'old')
  assert.equal(items[1].newText, 'new')
  assert.equal(items[1].quote, 'old → new')
  assert.equal(items[2].raw, '{\\~\\~旧\\~>新\\~\\~}')
  assert.equal(items[2].oldText, '旧')
  assert.equal(items[2].newText, '新')
  assert.equal(items[3].raw, '{++仍然算++}')
}

// 6. Setext headings, headings in quotes, tables, quotes with fences.
{
  const text = [
    '设置文本标题',
    '======',
    '',
    '{++under setext++}',
    '',
    '> ## 引用里的标题',
    '> {==引用==}{>>引用批注<<}',
    '> ```',
    '> {++quoted fence++}',
    '> ```',
    '',
    '| 列 | 列 |',
    '| --- | --- |',
    '| {--cell--} | `{++code cell++}` |',
    '',
    '第二个',
    '---',
    '',
    '{>>last<<}',
    ''
  ].join('\n')
  const items = listReviewItems(text)
  sliceBack(text, items)
  assert.deepEqual(raws(items), ['{++under setext++}', '{==引用==}{>>引用批注<<}', '{--cell--}', '{>>last<<}'])
  assert.deepEqual(items.map((item) => item.heading), ['设置文本标题', '引用里的标题', '引用里的标题', '第二个'])
  assert.equal(items[3].headingStart, text.indexOf('第二个'))
}

// 7. CRLF and a BOM: the same items, offsets into the string as given.
{
  const lf = [
    '# 标题',
    '',
    '```',
    '{++in code++}',
    '```',
    '',
    '正文{==甲==}{>>乙<<}与{--丙--}',
    '',
    '## 下一节',
    '',
    '{~~旧~>新~~}',
    ''
  ].join('\n')
  const crlf = '﻿' + lf.replace(/\n/g, '\r\n')
  const a = listReviewItems(lf)
  const b = listReviewItems(crlf)
  sliceBack(crlf, b)
  assert.deepEqual(raws(b), raws(a))
  assert.deepEqual(raws(b), ['{==甲==}{>>乙<<}', '{--丙--}', '{~~旧~>新~~}'])
  assert.deepEqual(b.map((item) => item.heading), ['标题', '标题', '下一节'])
  assert.equal(b[2].headingStart, crlf.indexOf('## 下一节'))
  // A lone CR is a line ending too.
  const cr = lf.replace(/\n/g, '\r')
  assert.deepEqual(raws(listReviewItems(cr)), raws(a))
}

// 8. Speed: 400 000 characters, and paragraphs full of unmatched delimiters.
{
  const section = (i) => [
    `## 第 ${i} 节`,
    '',
    `这一段有{==重点 ${i}==}{>>说明 ${i}<<}，也有{++新增++}和 \`{--代码里--}\` 与 $公式 {++不算++}$。`,
    '',
    '```',
    '{++fenced++} {--fenced--}',
    '```',
    '',
    '普通段落，没有任何审阅标记，只是用来把文档撑大的文字。'.repeat(3),
    ''
  ].join('\n')
  const parts = []
  let length = 0
  for (let i = 0; length < 400000; i += 1) {
    const part = section(i)
    parts.push(part)
    length += part.length + 1
  }
  const big = parts.join('\n')
  assert.ok(big.length >= 400000)
  let started = performance.now()
  const items = listReviewItems(big)
  const took = performance.now() - started
  assert.equal(items.length, parts.length * 2)
  sliceBack(big, items.slice(0, 50))
  assert.ok(took < 500, `400 000 characters took ${Math.round(took)} ms`)

  const unmatched = '{++a++} ' + '` $ `` $$ <!-- '.repeat(30000) + '{--z--}'
  started = performance.now()
  assert.deepEqual(raws(listReviewItems(unmatched)), ['{++a++}', '{--z--}'])
  assert.ok(performance.now() - started < 500, 'one paragraph of unmatched backticks / dollars / comments stays linear')

  const manyParagraphs = Array.from({ length: 20000 }, (_, i) => `段落 ${i} <!-- 未闭合 \` {++x${i}++}`).join('\n\n')
  started = performance.now()
  assert.equal(listReviewItems(manyParagraphs).length, 20000)
  assert.ok(performance.now() - started < 500, 'unclosed comments in many paragraphs stay linear')

  const plain = 'x'.repeat(400000)
  started = performance.now()
  assert.deepEqual(listReviewItems(plain), [])
  assert.ok(performance.now() - started < 50)
}

console.log('PASS review items: every kind in order under its heading, code / inline code / math / HTML comments / front matter left out, empty contents and markers over line breaks as the editor shows them, escaped substitutions, CRLF + BOM offsets, 400 000 characters fast')
