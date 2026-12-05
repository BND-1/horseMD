// Left / right aligned images, pure part: the HTML spelling read and written,
// what stays raw HTML, and the Markdown Pandoc gets.
import assert from 'node:assert/strict'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import { alignedImageHtml, parseAlignedImage, plainAlignedImages, visitAlignedImages } from '../src/renderer/src/lib/aligned-image.js'
import { buildHtmlDocument } from '../src/shared/export/html-document.js'

const image = (align, url, alt = '', title = null) => ({ align, url, alt, title })
// Written, then read back.
for (const value of [
  image('left', 'a.png'), image('right', 'assets/空 格&b.png?x=1&y=2', '说明 "引号" <b>', '标题'), image('center', 'data:image/png;base64,AA=='),
  image('left', 'https://a.cn/1.png', '0.79', 'x')
]) assert.deepEqual(parseAlignedImage(alignedImageHtml(value)), value)
assert.equal(alignedImageHtml(image('left', 'a.png', '一\n二')), '<p align="left"><img src="a.png" alt="一 二"></p>', 'one line: a blank line would end the HTML block')

// Other spellings of the same thing.
assert.deepEqual(parseAlignedImage("<P ALIGN=Center>\n  <img src='a b.png' alt='' />\n</p>\n"), image('center', 'a b.png'))
assert.deepEqual(parseAlignedImage('<p align="right"><img alt="&#20013;&quot;" src="a.png"></p>'), image('right', 'a.png', '中"'))
// Anything more than that stays raw HTML.
for (const html of [
  '<p align="center"><img src="a.png" width="200"></p>', '<p align="center"><img src="a.png" style="zoom:50%"></p>', '<p align="left"><img src="a.png"><img src="b.png"></p>',
  '<p align="left" id="x"><img src="a.png"></p>', '<p align="left"><a href="x"><img src="a.png"></a></p>', '<p align="justify"><img src="a.png"></p>', '<p align="left"><img alt="x"></p>',
  '<p align="left"><img src="a.png"> 字</p>', '<div align="left"><img src="a.png"></div>', '<p><img src="a.png"></p>', '<p align="left"><img src="a.png" alt="&hellip;"></p>',
  '<p align="left"><img src="a.png" src="b.png"></p>', '<p align="left"><img src="a.png"></p>\n字'
]) assert.equal(parseAlignedImage(html), null, html)

// Pandoc: the plain image at the same place; code and other HTML untouched.
const parse = (source) => unified().use(remarkParse).parse(source)
const source = [
  '前', '', '<p align="right"><img src="图 1.png" alt="说[明]" title="标&quot;题"></p>', '', '> <p align="left"><img src="b.png" alt=""></p>', '',
  '- 项', '', '  <p align="left"><img src="c.png" alt=""></p>', '', '```html', '<p align="left"><img src="d.png" alt=""></p>', '```', '', '<p align="center"><img src="e.png" width="9"></p>', ''
].join('\n')
assert.equal(plainAlignedImages(source, parse), source
  .replace('<p align="right"><img src="图 1.png" alt="说[明]" title="标&quot;题"></p>', '![说\\[明\\]](<图 1.png> "标\\"题")')
  .replace('> <p align="left"><img src="b.png" alt=""></p>', '> ![](<b.png>)').replace('  <p align="left"><img src="c.png" alt=""></p>', '  ![](<c.png>)'))
const seen = []
visitAlignedImages(parse(source), (_node, _index, _parent, found) => seen.push(found.url))
assert.deepEqual(seen, ['图 1.png', 'b.png', 'c.png'])
assert.equal(plainAlignedImages('没有', parse), '没有')

// The HTML export's template places the figure.
const page = buildHtmlDocument({ html: '<figure data-hm-pdf-align="right"><img src="data:,"></figure>', title: 't', headings: [] })
assert.match(String(page?.html ?? page), /figure\[data-hm-pdf-align="right"\]>img\{margin-right:0\}/)
console.log('PASS aligned image: read / written, other HTML left alone, Pandoc, export template')
