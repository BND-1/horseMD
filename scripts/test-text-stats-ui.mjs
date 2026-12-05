// Status bar counts in the real app (#186): the rich editor and the source
// textarea give the same numbers for the same document; a selection shows
// "selected / total" — words, across blocks, table cells, inside code, in the
// source, with the mouse and with the keyboard, in reading mode, in the pane
// that has the focus — and goes away with the selection; the popover keeps it.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey } from './lib/human-input.mjs'
import { countText, summarizeCounts } from '../src/renderer/src/lib/text-stats.js'

const root = await mkdtemp(join(tmpdir(), 'horsemd-text-stats-'))
const doc = [
  '---', 'title: 不算正文的标题', '---', '',
  '# 今天**天气**', '', '我们去公园[散步](https://example.com/a/very/long/address)。', '',
  '- 第一项', '- ==第二==项', '', '| 甲乙 | 丙 |', '| --- | --- |', '| one two | 丁 |', '',
  '```js', 'const a = 1', '```', '', '$$', 'x^2 + y^2', '$$', '', '行内 $z$ 式，<kbd>Esc</kbd> 键。', '',
  '```mermaid', 'graph TD', '  A --> B', '```', '', '![图](missing.png)', '', '结尾段。', ''
].join('\n')
const other = '# 右边\n\n右边的正文有十个字啊。\n'
const file = join(root, 'a.md')
const right = join(root, 'b.md')
const plain = join(root, 'c.txt')
await writeFile(file, doc)
await writeFile(right, other)
await writeFile(plain, '**不是** Markdown\n第二行\n')
// What a reader sees, block by block.
const visible = ['今天天气', '我们去公园散步。', '第一项', '第二项', '甲乙', '丙', 'one two', '丁', 'const a = 1', '行内  式，Esc 键。', '结尾段。']
const expected = summarizeCounts(visible.map(countText).reduce((a, b) => ({ chars: a.chars + b.chars, charsNoSpace: a.charsNoSpace + b.charsNoSpace, cjk: a.cjk + b.cjk, words: a.words + b.words })))

const port = 29600 + process.pid % 100
const mod = process.platform === 'darwin' ? 4 : 2
const SHIFT = 8
const app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port, appArgs: [plain, right, file] })
const waitFor = async (check, message, attempts = 80) => {
  let last
  for (let i = 0; i < attempts; i += 1) { last = await check(); if (last) return last; await sleep(100) }
  throw new Error(typeof message === 'function' ? await message() : message)
}
const editor = "[...document.querySelectorAll('.ProseMirror')].find((e) => e.offsetParent)"
const label = () => app.evaluate("document.querySelector('.hm-stats .status-btn')?.textContent.trim() || ''")
const shows = (text, when) => waitFor(async () => (await label()) === text, async () => `${when}: "${await label()}", expected "${text}"`)
const n = (x) => x.toLocaleString('en-US')
const popover = async () => {
  await app.evaluate("document.querySelector('.hm-stats .status-btn').click()")
  await waitFor(() => app.evaluate("Boolean(document.querySelector('.hm-stats-pop'))"), 'no popover')
  const rows = await app.evaluate("Object.fromEntries([...document.querySelectorAll('.hm-stat-row')].map((r) => [r.dataset.stat, r.querySelector('.hm-stat-value').textContent]))")
  await app.evaluate("document.querySelector('.hm-stats .status-btn').click()")
  return rows
}
const mouse = (type, p, extra = {}) => app.send('Input.dispatchMouseEvent', { type, button: 'left', ...p, ...extra })
const point = (find, offset) => app.evaluate(`(() => {
  const el = ${find}; el.scrollIntoView({ block: 'center' })
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let left = ${offset}; let node
  while ((node = walker.nextNode())) { if (left <= node.length) break; left -= node.length }
  const r = document.createRange(); r.setStart(node, left); r.setEnd(node, left); const b = r.getBoundingClientRect()
  return { x: b.x, y: b.y + b.height / 2 }
})()`)
const blockWith = (text) => `[...(${editor}).querySelectorAll('h1,p')].find((x) => x.textContent.includes(${JSON.stringify(text)}))`
const drag = async (from, to) => {
  await mouse('mouseMoved', from, { button: 'none' })
  await mouse('mousePressed', from, { clickCount: 1 })
  for (let i = 1; i <= 8; i += 1) { await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }, { buttons: 1 }); await sleep(20) }
  await mouse('mouseReleased', to, { clickCount: 1 })
}
const activate = async (name) => {
  await app.evaluate(`[...document.querySelectorAll('.tab')].find((t) => t.textContent.includes(${JSON.stringify(name)})).click()`)
  await waitFor(() => app.evaluate(`document.querySelector('.tab.active')?.textContent.includes(${JSON.stringify(name)})`), `tab ${name}`)
}
const toggleSource = async (on) => {
  await app.evaluate("[...document.querySelectorAll('.status-btn')].find((b) => /源码|富文本/.test(b.textContent)).click()")
  await waitFor(() => app.evaluate(`Boolean(document.querySelector('textarea.source-editor')) === ${on}`), `source ${on}`)
  await sleep(600)
}

try {
  await activate('a.md')
  await waitFor(() => app.evaluate(`Boolean((${editor})?.querySelector('h1'))`), 'editor')

  // 1. The document: visible text only; the source's own length in the popover.
  const total = `${n(expected.chars)} 字符`
  await shows(total, 'rich')
  let rows = await popover()
  assert.deepEqual(rows, {
    words: n(expected.words), chars: n(expected.chars), charsNoSpace: n(expected.charsNoSpace),
    source: n(doc.length), read: `${expected.readMin} 分钟`
  })

  // 2. A drag over part of a paragraph; a selection across blocks; the popover
  // is open while it lasts; Esc / an arrow key ends it.
  await drag(await point(blockWith('我们去公园'), 0), await point(blockWith('我们去公园'), 5))
  await shows(`5 / ${total}`, 'a mouse selection')
  rows = await popover()
  assert.equal(rows.selected, '5 字符 · 5 字')
  assert.equal(await label(), `5 / ${total}`, 'the popover ended the selection count')
  await app.evaluate(`(${editor}).focus()`)
  await pressKey(app.send, { key: 'ArrowRight', code: 'ArrowRight' })
  await shows(total, 'after an arrow key')
  await drag(await point(blockWith('今天'), 2), await point(blockWith('我们去公园'), 3))
  await shows(`5 / ${total}`, 'across a heading (a bold word) and a paragraph')
  // A selection over a link counts its text, not its address.
  await drag(await point(blockWith('我们去公园'), 5), await point(blockWith('我们去公园'), 8))
  await shows(`3 / ${total}`, 'over a link')
  // Everything: the whole document's number.
  await pressKey(app.send, { key: 'a', code: 'KeyA', modifiers: mod })
  await shows(`${n(expected.chars)} / ${total}`, 'select all')
  // Typing in a text field elsewhere is not a selection in the document.
  await app.evaluate("(() => { const i = document.createElement('input'); i.id = 'probe'; document.body.appendChild(i); i.focus() })()")
  await shows(total, 'focus in a text field')
  await app.evaluate("document.getElementById('probe').remove()")

  // 3. Code (CodeMirror): the selected code; a table: the selected cells.
  await app.evaluate(`(${editor}).querySelector('.milkdown-code-block .cm-content').scrollIntoView({ block: 'center' })`)
  await sleep(200)
  const code = await app.evaluate(`(() => { const l = (${editor}).querySelector('.cm-line'); const r = document.createRange(); r.selectNodeContents(l); const b = r.getBoundingClientRect(); return { x: b.x, y: b.y + b.height / 2, w: b.width } })()`)
  await drag({ x: code.x + 1, y: code.y }, { x: code.x + code.w + 30, y: code.y })
  await shows(`11 / ${total}`, 'inside a code block')
  const cell = (text) => app.evaluate(`(() => { const c = [...(${editor}).querySelectorAll('td,th')].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); const b = c.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
  await app.evaluate(`(${editor}).querySelector('table').scrollIntoView({ block: 'center' })`)
  await sleep(300)
  await drag(await cell('甲乙'), await cell('丁'))
  await shows(`11 / ${total}`, 'four table cells')

  // 4. An edit: the total follows.
  await mouse('mousePressed', await point(blockWith('结尾段'), 4), { clickCount: 1 })
  await mouse('mouseReleased', await point(blockWith('结尾段'), 4), { clickCount: 1 })
  await pressKey(app.send, { key: 'End', code: 'End' })
  await app.send('Input.insertText', { text: '加三字' })
  await shows(`${n(expected.chars + 3)} 字符`, 'after typing')
  for (let i = 0; i < 3; i += 1) await pressKey(app.send, { key: 'Backspace', code: 'Backspace' })
  await shows(total, 'after deleting it')

  // 5. Source mode: the same total; a selection of the source counts what it
  // would show; inside a fence the code as it stands.
  await toggleSource(true)
  await shows(total, 'source mode')
  const select = async (text, length = text.length) => {
    await app.evaluate(`(() => { const t = document.querySelector('textarea.source-editor'); const at = t.value.indexOf(${JSON.stringify(text)}); t.focus(); t.setSelectionRange(at, at + ${length}) })()`)
  }
  await select('# 今天**天气**')
  await shows(`4 / ${total}`, 'a heading in the source')
  await select('[散步](https://example.com/a/very/long/address)')
  await shows(`2 / ${total}`, 'a link in the source')
  await select('const a')
  await shows(`7 / ${total}`, 'code in the source')
  await select('今天', 0)
  await shows(total, 'a caret in the source')
  await pressKey(app.send, { key: 'ArrowRight', code: 'ArrowRight', modifiers: SHIFT })
  await shows(`1 / ${total}`, 'Shift+→ in the source')
  await toggleSource(false)
  await shows(total, 'back in rich text')

  // 6. Reading mode.
  const setReading = (on) => app.evaluate(`(() => { const key = 'horsemd.settings.v1'; const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), readingMode: ${on} }); localStorage.setItem(key, next); window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage })) })()`)
  await setReading(true)
  await waitFor(() => app.evaluate(`(${editor}).getAttribute('contenteditable') === 'false'`), 'reading mode')
  await drag(await point(blockWith('我们去公园'), 0), await point(blockWith('我们去公园'), 5))
  await shows(`5 / ${total}`, 'a selection in reading mode')
  await setReading(false)
  await waitFor(() => app.evaluate(`(${editor}).getAttribute('contenteditable') === 'true'`), 'editing again')

  // 7. Another tab, a plain text file (its marks are its text).
  await activate('b.md')
  await shows('13 字符', 'another document')
  await activate('c.txt')
  await shows('18 字符', 'a text file')

  // 8. The repository's own documents: rich = source.
  for (const name of ['README.md', 'guide/editing/images.md', 'guide/editing/math-and-mermaid.md', 'docs/features.md', 'docs/implementation-notes.md']) {
    const source = await readFile(new URL(`../${name}`, import.meta.url), 'utf8')
    const copy = join(root, `repo-${name.replace(/\W+/g, '-')}.md`)
    await writeFile(copy, source)
    await app.evaluate(`window.dispatchEvent(new CustomEvent('hm:open-document', { detail: { path: ${JSON.stringify(copy)} } }))`)
    await waitFor(() => app.evaluate(`document.querySelector('.tab.active')?.textContent.includes('repo-')`), name)
    await waitFor(() => app.evaluate(`Boolean((${editor})?.querySelector('h1,h2'))`), `${name} editor`)
    await waitFor(async () => /^[\d,]+ 字符$/.test(await label()), `${name}: no count`)
    await sleep(1500)
    const rich = await popover()
    await toggleSource(true)
    await sleep(1200)
    const inSource = await popover()
    assert.deepEqual(rich, inSource, `${name}: rich ${JSON.stringify(rich)} ≠ source ${JSON.stringify(inSource)}`)
    console.log(`  ${name}: ${rich.chars} 字符, ${rich.words} 字, 源码 ${rich.source}`)
    await toggleSource(false)
    await app.evaluate("document.querySelector('.tab.active .tab-close').click()")
    await sleep(300)
  }

  // 9. Two documents side by side: the numbers of the pane in use.
  await activate('a.md')
  await app.evaluate("(() => { const t = [...document.querySelectorAll('.tab')].find((x) => x.textContent.includes('b.md')); const b = t.getBoundingClientRect(); t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.x + 10, clientY: b.y + 10 })) })()")
  await waitFor(() => app.evaluate("(() => { const b = [...document.querySelectorAll('.tab-menu-item')].find((x) => /分屏/.test(x.textContent)); if (!b) return false; b.click(); return true })()"), 'split')
  await waitFor(() => app.evaluate("Boolean(document.querySelector('.hm-pane-right .ProseMirror h1'))"), 'right pane')
  // Its selection from step 6 is still there and highlighted again.
  await app.evaluate("document.querySelector('.hm-pane-left .ProseMirror').focus()")
  await shows(`5 / ${total}`, 'the left pane')
  const inRight = (text, offset) => point(`[...document.querySelectorAll('.hm-pane-right .ProseMirror h1, .hm-pane-right .ProseMirror p')].find((x) => x.textContent.includes(${JSON.stringify(text)}))`, offset)
  await drag(await inRight('右边的正文', 0), await inRight('右边的正文', 4))
  await shows('4 / 13 字符', 'a selection in the right pane')
  const left = await point("document.querySelector('.hm-pane-left .ProseMirror h1')", 1)
  await mouse('mousePressed', left, { clickCount: 1 })
  await mouse('mouseReleased', left, { clickCount: 1 })
  await shows(total, 'back in the left pane')
  await drag(await point("document.querySelector('.hm-pane-left .ProseMirror h1')", 0), await point("document.querySelector('.hm-pane-left .ProseMirror h1')", 4))
  await shows(`4 / ${total}`, 'a selection in the left pane')
  await app.evaluate("document.querySelector('.hm-stats .status-btn').click()")
  await sleep(300)
  if (process.env.SHOT) await writeFile(process.env.SHOT, Buffer.from((await app.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
  console.log('PASS text stats UI: rich = source, visible text only, selection by mouse / keyboard / across blocks / cells / code / source / reading mode / split pane, popover keeps it, text files')
} finally {
  await stopBuiltElectron(app, { removeProfile: true })
}
