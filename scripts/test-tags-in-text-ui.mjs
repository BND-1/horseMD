// #202: a tag somebody writes about (`标题标签 <h1> 没有闭合`) was drawn as
// HTML: an empty heading across the page, an empty entry in the outline, and
// `<b>` was not there at all. Its source is shown now. Closed tags, players
// and a tag that is an HTML block by itself are drawn as before.
// #207: a closed block element in a sentence (`（如<h3>实体关系图谱</h3>）`)
// was drawn: a heading in the middle of a list item's sentence. Its source
// shows (Typora), void block tags (`<hr>`) too; HTML that is a block by itself
// (also a cell holding only a list) is still drawn.
// #204: a line through text (or under it) goes through its inline code too.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { open, sleep } from './lib/probe-session.mjs'
import { chooseContextExportFormat } from './lib/context-menu.mjs'

const doc = `# 标题里的 <h2> 标签

标题标签 <h1> 没有闭合，<h3> 也是

行内 <b> 没闭合，<kbd>Esc</kbd>，<a id="x"></a>锚点，<a href="u">**粗**</a> 和 <font color="red">没关的字体

| 标签 | 说明 |
| --- | --- |
| <h1> | 标题 |
| <b> | 加粗 |
| <ul><li>甲</li><li>乙</li></ul> | 列表 |

<div align="center">

居中

</div>

句中 <div>闭合</div> 的，<hr> 不用闭合

1. 输出显式的结构化标注标题（如<h3>实体关系图谱</h3>）、或以元标注形式出现

<center>独立一段</center>

再打字

~~\`旧码\` 后 **粗 \`码二\`**~~ 与 \`~~没划~~\`

<u>下划线 \`码三\`</u> 与 <u>~~都有 \`码四\`~~</u>

打字处

尾段
`
const s = await open('tags-in-text', doc, 9620)
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
try {
  const blocks = () => s.app.evaluate(`[...(${editor}).children].map((n) => ({ text: n.innerText.trim(), height: n.offsetHeight, drawn: n.querySelectorAll('.hm-html-block, .hm-html-inline').length }))`)
  let list = await blocks()
  const block = (text) => list.find((b) => b.text.includes(text))
  const line = block('尾段').height
  assert.equal(block('标题里的').text, '标题里的 <h2> 标签')
  assert.deepEqual(block('标题标签'), { text: '标题标签 <h1> 没有闭合，<h3> 也是', height: line, drawn: 0 })
  const inline = block('行内')
  assert.ok(inline.text.startsWith('行内 <b> 没闭合，') && inline.height <= line + 4, JSON.stringify(inline))
  assert.ok(!inline.text.includes('<a id') && !inline.text.includes('<a href') && !inline.text.includes('<font'), `kept as they were: ${inline.text}`)
  assert.match(block('说明').text, /<h1>\s+标题[\s\S]*<b>\s+加粗/)
  assert.ok(!list.some((b) => b.text.includes('<div align')), 'a <div> line above Markdown is still not written out')
  assert.deepEqual(block('句中'), { text: '句中 <div>闭合</div> 的，<hr> 不用闭合', height: line, drawn: 0 }, 'closed and void block tags in a sentence show their source')
  const item = block('结构化标注')
  assert.ok(item.text.includes('（如<h3>实体关系图谱</h3>）、或以') && item.drawn === 0 && item.height <= line + 4, `#207 ${JSON.stringify(item)}`)
  const kept = await s.app.evaluate(`(() => { const ed = ${editor}; return { center: [...ed.querySelectorAll('.hm-html-block center')].map((n) => n.textContent), cellList: [...ed.querySelectorAll('td .hm-html-block ul li, th .hm-html-block ul li')].map((n) => n.textContent) } })()`)
  assert.deepEqual(kept, { center: ['独立一段'], cellList: ['甲', '乙'] }, 'HTML that is a block by itself is drawn')
  const tagColor = await s.app.evaluate(`(() => { const ed = ${editor}; const tag = [...ed.querySelectorAll('.hm-html-source-tag')].find((n) => n.textContent === '<h3>'); const p = tag.closest('p'); return { tag: getComputedStyle(tag).color, text: getComputedStyle(p).color, count: ed.querySelectorAll('.hm-html-source-tag').length } })()`)
  assert.ok(tagColor.tag !== tagColor.text && tagColor.count >= 6, `source tags are lighter than the text ${JSON.stringify(tagColor)}`)
  const outline = await s.app.evaluate(`(() => { const heads = [...(${editor}).querySelectorAll('h1, h2, h3')]; return heads.map((h) => h.textContent.trim()) })()`)
  assert.deepEqual(outline, ['标题里的 <h2> 标签'], 'no empty headings')

  // Inline code in struck / underlined text (the <u> itself is inside the code).
  const lines = await s.app.evaluate(`Object.fromEntries([...(${editor}).querySelectorAll('code')].map((n) => [n.textContent, [...new Set([n, ...n.querySelectorAll('*')].flatMap((m) => getComputedStyle(m).textDecorationLine.split(' ')))].filter((l) => l !== 'none').sort().join(' ')]))`)
  assert.deepEqual(lines, { 旧码: 'line-through', 码二: 'line-through', '~~没划~~': '', 码三: 'underline', 码四: 'line-through underline' })

  // Typed, not only opened.
  await s.clickText('打字处')
  await s.type('用 <h1> 标签和 <b> 标签')
  await sleep(700)
  list = await blocks()
  assert.deepEqual(block('打字处'), { text: '打字处用 <h1> 标签和 <b> 标签', height: line, drawn: 0 })
  await s.clickText('没有闭合')
  await s.type('好')
  await s.clickText('再打字')
  await s.type('（如<h3>图谱</h3>）')
  await sleep(700)
  list = await blocks()
  assert.deepEqual(block('再打字'), { text: '再打字（如<h3>图谱</h3>）', height: line, drawn: 0 }, 'a typed block element in a sentence shows its source')
  await s.clickText('尾段')
  await s.type(' ~~`新码`~~')
  await sleep(900)
  assert.equal(await s.app.evaluate(`getComputedStyle([...(${editor}).querySelectorAll('code')].find((n) => n.textContent === '新码')).textDecorationLine`), 'line-through')
  assert.deepEqual(await s.toasts(), [])
  await s.app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  // (A typed `<b>` waits for its closing tag as text, editor-html-input.js.)
  const expected = doc.replace('打字处', '打字处用 <h1> 标签和 \\<b> 标签').replace('没有闭合', '没有闭合好').replace('再打字', '再打字（如<h3>图谱</h3>）').replace('尾段', '尾段 ~~`新码`~~')
  let saved = ''
  for (let i = 0; i < 60 && saved !== expected; i += 1) { await sleep(60); saved = await readFile(s.file, 'utf8') }
  assert.equal(saved, expected)

  // The HTML / PDF export takes the same picture.
  await s.app.evaluate('window.__HORSEMD_TEST_CAPTURE_PDF__ = true')
  const tab = await s.app.evaluate(`(() => { const r = [...document.querySelectorAll('.tab')].find((n) => n.offsetParent && /doc/.test(n.textContent)).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await s.app.send('Input.dispatchMouseEvent', { type, ...tab, button: 'right', clickCount: 1 })
  await sleep(300)
  await chooseContextExportFormat(s.app.evaluate, 'PDF')
  for (let i = 0; i < 150 && !(await s.app.evaluate('window.__horsemdLastPdfPreview?.result?.ok === true')); i += 1) await sleep(200)
  const html = await s.app.evaluate('window.__horsemdLastPdfPreview.source.html')
  assert.match(html, /标题标签 (<span[^>]*>)*&lt;h1&gt;(<\/span>)* 没有闭合/)
  assert.match(html, /（如(<span[^>]*>)*&lt;h3&gt;(<\/span>)*实体关系图谱(<span[^>]*>)*&lt;\/h3&gt;/)
  assert.ok(!/<h1[^>]*>\s*<\/h1>|<h3/.test(html), 'no empty heading in an export')
  console.log('PASS tags in text: unclosed <h1>/<b> in a sentence, heading or cell show their source (typed too), closed and void block tags in a sentence too (#207), HTML blocks drawn; strikethrough and underline go through inline code; saved bytes; export')
} finally { await s.close() }
