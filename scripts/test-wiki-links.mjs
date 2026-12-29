// `[[笔记]]` (Obsidian): finding the links in a text, and the file one means.
import assert from 'node:assert/strict'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { isOtherFile, plainWikiLinks, resolveWikiPath, scanWikiLinks, splitWikiTarget, withoutWikiLinks } from '../src/renderer/src/lib/wiki-links.js'

// What is a link, and what of it is shown.
const read = (text) => scanWikiLinks(text).map((link) => {
  assert.equal(text.slice(link.from, link.from + 2), '[[')
  assert.equal(text.slice(link.to - 2, link.to), ']]')
  return [link.target, text.slice(link.textFrom, link.textTo)]
})
const one = { '笔记': ['笔记', '笔记'], '文件夹/笔记#小标题|别名': ['文件夹/笔记#小标题', '别名'], 'a|b|c': ['a', 'b|c'], 'a|': ['a', 'a'], '#本文标题': ['#本文标题', '#本文标题'], '2026-06-04-专利评审': ['2026-06-04-专利评审', '2026-06-04-专利评审'], 'a_b *c*': ['a_b *c*', 'a_b *c*'] }
for (const [inner, expected] of Object.entries(one)) {
  assert.deepEqual(read(`[[${inner}]]`), [expected])
  assert.deepEqual(read(`前 [[${inner}]] 后[[x]]`), [expected, ['x', 'x']])
}
for (const text of ['[[]]', '[[ -f x ]]', '[[a ]]', '![[图.png]]', '[a]', '[[1,2],[3,4]]', '[[a\nb]]', '[[a\uFFFCb]]', '[[#]]', '[[|x]]', '[[a]', '[a]]']) assert.deepEqual(read(text), [], text)
assert.deepEqual(read('[[[a]]]'), [['a', 'a']])
assert.equal(withoutWikiLinks('和 [[a|甲]] 与 [[b]] 谈'), '和 甲 与 b 谈')

assert.deepEqual(splitWikiTarget('夹/笔记#一#二'), { path: '夹/笔记', anchor: '二' })
assert.deepEqual(splitWikiTarget('笔记#^abc'), { path: '笔记', anchor: '' })
assert.deepEqual(splitWikiTarget('#标题'), { path: '', anchor: '标题' })
assert.deepEqual(['合同.pdf', '图.PNG', 'v1.2', '2026.06.04', '笔记.md', '夹/笔记'].map(isOtherFile), [true, true, false, false, false, false])

// Which file. `/` and `\` alike.
for (const spell of [(p) => p, (p) => `C:${p.replace(/\//g, '\\')}`]) {
  const paths = ['/库/首页.md', '/库/项目/甲/会议.md', '/库/项目/乙/会议.md', '/库/项目/乙/深/会议.md', '/库/v1.2.md', '/库/Read Me.markdown', `/库/${'é'.normalize('NFD')}t.md`, '/别处/会议.md', '/库/乙/会议.md']
  const files = paths.map((path) => ({ path: spell(path) }))
  const find = (target, doc) => resolveWikiPath(target, doc && spell(doc), files)
  const is = (target, doc, path) => assert.equal(find(target, doc), path && spell(path), `${target} from ${doc}`)
  is('首页', '/库/项目/甲/a.md', '/库/首页.md')
  is('首页.md', '/库/项目/甲/a.md', '/库/首页.md')
  is('会议', '/库/项目/甲/a.md', '/库/项目/甲/会议.md')
  is('会议', '/库/项目/乙/深/a.md', '/库/项目/乙/深/会议.md')
  is('会议', '/库/项目/a.md', '/库/项目/乙/会议.md')
  is('乙/会议', '/库/项目/甲/a.md', '/库/项目/乙/会议.md')
  is('乙/会议', '/库/a.md', '/库/乙/会议.md')
  is('库/乙/会议', '/库/项目/甲/a.md', '/库/乙/会议.md')
  is('../乙/会议', '/库/项目/甲/a.md', '/库/项目/乙/会议.md')
  is('../会议', '/库/项目/甲/a.md', null)
  is('./会议', '/库/项目/甲/a.md', '/库/项目/甲/会议.md')
  is('v1.2', '/库/a.md', '/库/v1.2.md')
  is('read me', '/库/a.md', '/库/Read Me.markdown')
  is('ét', '/库/a.md', `/库/${'é'.normalize('NFD')}t.md`)
  is('没有', '/库/a.md', null)
  is('丙/会议', '/库/a.md', null)
  is('首页', null, '/库/首页.md')
  assert.equal(find('会议', '/库/项目/甲/a.md'), resolveWikiPath('会议', spell('/库/项目/甲/a.md'), [...files].reverse()), 'whatever the order of the list')
}
assert.equal(resolveWikiPath('x', '/a.md', []), null)

// Pandoc gets the words; code, formulas and embeds stay.
const parse = (text) => unified().use(remarkParse).use(remarkGfm).use(remarkMath).parse(text)
for (const eol of ['\n', '\r\n']) {
  const source = ['# 看 [[a|甲]]', '', '- [[夹/b]] — **[[c#节|丙]]**', '- `[[码]]` $[[x]]$ ![[图.png]]', '', '| 链 |', '| --- |', '| [[d\\|丁]] [[e]] |', '', '```', '[[f]]', '```', ''].join(eol)
  const expected = ['# 看 甲', '', '- 夹/b — **丙**', '- `[[码]]` $[[x]]$ ![[图.png]]', '', '| 链 |', '| --- |', '| 丁 e |', '', '```', '[[f]]', '```', ''].join(eol)
  assert.equal(plainWikiLinks(source, parse), expected)
}
console.log('PASS wiki links: what is one, its words, the file it means (folders, the nearest of several, ../, capitals, NFD), Pandoc source')
