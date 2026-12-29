// Text from right to left, file by file (#218): Persian and English files open
// together, each block by its own words, a file set by hand (right-click, the
// command), kept over a restart and a rename, nothing written into the file.
// Real mouse and keys; what is placed by left and right (table「+」, column
// widths, fold button, H1 hint, ← →) in such text; source mode; exports.
// PART=LF|CRLF|places|export runs one, SHOTS=<dir> keeps pictures.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { chooseContextExportFormat } from './lib/context-menu.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-direction-'))
const port = 29400 + process.pid % 90
const windows = process.platform === 'win32'
const SHOTS = process.env.SHOTS
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const area = `[...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)`
let app = null
const js = (code) => app.evaluate(code)
const until = async (code, what, ms = 15_000) => {
  let value
  for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) { value = await js(`(async () => { const v = await (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  throw new Error(`${what}: ${JSON.stringify(value)}`)
}
const ready = (text) => until(`${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes(${JSON.stringify(text)})`, `ready: ${text}`)
const launch = async (profile, args, text, { again = false } = {}) => {
  app = await launchBuiltElectron({ profileDir: join(root, profile), port, cleanProfile: !again, appArgs: [...args, '--horsemd-input-trace'] })
  await ready(text)
  await sleep(600)
}
const stop = async () => { if (app) await stopBuiltElectron(app); app = null }
const mouse = (type, p, extra = {}) => app.send('Input.dispatchMouseEvent', { type, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1, x: p.x, y: p.y, ...extra })
const click = async (p, extra) => { await mouse('mouseMoved', p); await mouse('mousePressed', p, extra); await mouse('mouseReleased', p, extra); await sleep(windows ? 400 : 200) }
const key = async (name, modifiers = 0) => { await pressKey(app.send, { key: name, code: name, modifiers }); await sleep(windows ? 250 : 80) }
const rect = (code) => js(`(() => { const n = ${code}; if (!n) return null; const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2, w: r.width } })()`)
const tab = async (name, text) => { await click(await rect(`[...document.querySelectorAll('.tab')].find((t) => t.textContent.includes(${JSON.stringify(name)}))`)); await ready(text); await sleep(300) }
const dirs = () => js(`[...${editor}.children].map((n) => n.classList.contains('milkdown-code-block') ? 'code' : getComputedStyle(n).direction)`)
// Where the text of a block starts: near its right edge or its left one.
const startsAt = (text) => js(`(() => { const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n
  while ((n = w.nextNode())) { if (!n.data.includes(${JSON.stringify(text)})) continue
    const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); const e = ${editor}.firstElementChild.getBoundingClientRect()
    return e.right - b.right < b.left - e.left ? 'right' : 'left' }
  return null })()`)
const shot = async (name) => {
  if (!SHOTS) return
  const answer = await app.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(SHOTS, `${name}.png`), Buffer.from(answer.data ?? answer.result?.data, 'base64'))
}
const menu = async (text, trigger) => {
  const p = await rect(`[...${editor}.querySelectorAll('p, h1')].find((n) => n.textContent.includes(${JSON.stringify(text)}))`)
  await click({ x: p.x, y: p.top + 14 }, { button: 'right' })
  await until(`document.querySelector('.block-ctxmenu')`, 'menu')
  const item = await rect(`document.querySelector('[data-context-submenu-trigger="${trigger}"]')`)
  if (item) { await mouse('mouseMoved', item); await sleep(300) }
  return item
}
const choose = async (text, dir) => {
  assert.ok(await menu(text, 'direction'), 'the menu has 文字方向')
  // The submenu opens under the pointer and slides: press where the item has
  // come to rest. A real mouse over a visible window (Windows) can take the
  // hover away, so the pointer is put on the entry again then.
  const item = `document.querySelector('[data-direction="${dir}"]')`
  const trigger = `document.querySelector('[data-context-submenu-trigger="direction"]')`
  let p = null
  for (let tries = 0, last = null; ; tries++) {
    p = await rect(item)
    const hit = p && await js(`${item}.contains(document.elementFromPoint(${p.x}, ${p.y}))`)
    if (hit && last && last.x === p.x && last.y === p.y) break
    if (tries > 40) throw new Error(`the submenu did not open: ${JSON.stringify({ p, hover: await js(`${trigger}?.parentElement.matches(':hover')`), at: p && await js(`document.elementFromPoint(${p.x}, ${p.y})?.outerHTML.slice(0, 160)`) })}`)
    if (!hit) { const t = await rect(trigger); if (t) await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: t.left + 24 + (tries % 2), y: t.y }) }
    last = p
    await sleep(120)
  }
  await click(p)
  await until(`!document.querySelector('.block-ctxmenu')`, 'chosen')
  await sleep(300)
}
const undirty = async (what) => assert.equal(await js(`Boolean(document.querySelector('.hm-save-fab'))`), false, `${what}: the file is not changed`)

const PERSIAN = ['# سلام دنیا از HorseMD', '', 'HorseMD یک ویرایشگر است و `npm run` را اجرا کنید.', '', 'This paragraph is English only.', '', '- مورد یک', '- مورد دو', '', '> نقل قول فارسی', '', '```js', 'const a = 1', '```', '', 'پایان متن', '']
const ENGLISH = ['# English file', '', 'Plain text in English, long enough to say so.', '', '- one', '- two', '', 'یک پاراگراف فارسی', '', 'The end.', '']

const parts = {}
for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  parts[name] = async () => {
    const fa = join(root, `fa-${name}.md`)
    const en = join(root, `en-${name}.md`)
    const zh = join(root, `zh-${name}.md`)
    await writeFile(fa, PERSIAN.join(eol)); await writeFile(en, ENGLISH.join(eol)); await writeFile(zh, ['# 中文', '', '普通的一段文字。', ''].join(eol))
    await launch(name, [fa, en, zh], '普通的一段文字')
    // Nothing at all for a document without such text, and no menu entry.
    assert.equal(await js(`${editor}.outerHTML.includes(' dir=')`), false, 'a Chinese document gets no dir')
    assert.equal(await menu('普通', 'direction'), null, 'nor the menu entry')
    await key('Escape')
    await tab('en-', 'The end.')
    assert.deepEqual(await dirs(), ['ltr', 'ltr', 'ltr', 'rtl', 'ltr'])
    await tab('fa-', 'پایان متن')
    assert.deepEqual(await dirs(), ['rtl', 'rtl', 'ltr', 'rtl', 'rtl', 'code', 'rtl'])
    assert.equal(await startsAt('ویرایشگر'), 'right')
    assert.equal(await startsAt('This paragraph'), 'left')
    const bullet = await rect(`${editor}.querySelector('li .label-wrapper')`)
    const item = await rect(`${editor}.querySelector('li p')`)
    assert.ok(bullet.left >= item.right - 1, 'the bullet is on the right')
    // (2.4 px on a Windows screen at 125 %)
    assert.ok(Number.parseFloat(await js(`getComputedStyle(${editor}.querySelector('blockquote')).borderRightWidth`)) > 2, 'the quote bar is on the right')
    assert.equal(await js(`getComputedStyle(${editor}.querySelector('.cm-content')).direction`), 'ltr', 'code goes from left to right')
    await shot(`${name}-fa`)

    // A copy says it on each block (the clipboard of the page, not the system's).
    const copied = await js(`(() => { const e = ${editor}; e.focus(); getSelection().selectAllChildren(e); const d = new DataTransfer()
      e.dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true })); getSelection().collapse(e.querySelector('p').firstChild, 0); return d.getData('text/html') })()`)
    assert.match(copied, /<p [^>]*dir="rtl"[^>]*>HorseMD/)
    assert.match(copied, /<p [^>]*dir="ltr"[^>]*>This/)
    // This file by hand; the other one stays.
    await choose('English only', 'ltr')
    assert.deepEqual(await dirs(), ['ltr', 'ltr', 'ltr', 'ltr', 'ltr', 'code', 'ltr'])
    await undirty('a chosen direction')
    await tab('en-', 'The end.')
    assert.deepEqual(await dirs(), ['ltr', 'ltr', 'ltr', 'rtl', 'ltr'], 'the English file is as before')
    await choose('Plain text', 'rtl')
    assert.ok((await dirs()).every((dir) => dir === 'rtl'))
    // Typing: a new paragraph goes the same way.
    await click(await rect(`[...${editor}.querySelectorAll('p')].at(-1)`)); await key('End'); await key('Enter')
    await typeTextLikeUser(app.send, 'New'); await sleep(300)
    assert.ok((await dirs()).every((dir) => dir === 'rtl'))
    await sleep(700)
    await js(`document.querySelector('.hm-save-fab')?.click()`)
    await until(`!document.querySelector('.hm-save-fab')`, 'saved')
    assert.equal(await readFile(en, 'utf8'), [...ENGLISH.slice(0, -1), '', 'New', ''].join(eol), 'only the typed line is new')
    assert.equal(await readFile(fa, 'utf8'), PERSIAN.join(eol))

    // Source mode: each line by itself, or as chosen; the browser's caret.
    await tab('fa-', 'پایان متن')
    const source = async () => { await js(`[...document.querySelectorAll('.status-btn')].find((b) => /源码/.test(b.title || b.textContent)).click()`) }
    await source()
    await until(area, 'source')
    assert.equal(await js(`${area}.dir`), 'ltr')
    await js(`(async () => { const k = 'horsemd.textDirection.v1'; localStorage.setItem(k, '{}'); dispatchEvent(new StorageEvent('storage', { key: k })) })()`)
    await until(`${area}.dir === 'auto'`, 'by itself again')
    await js(`${area}.focus()`); await sleep(300)
    assert.equal(await js(`${area}.classList.contains('hm-source-caret-on')`), false, 'the browser draws the caret')
    await shot(`${name}-source`)
    await source()
    await ready('پایان متن')
    assert.deepEqual(await dirs(), ['rtl', 'rtl', 'ltr', 'rtl', 'rtl', 'code', 'rtl'])

    // A restart keeps the choice; the file has none of it.
    await choose('English only', 'rtl')
    await undirty('restart')
    await sleep(700)
    await stop()
    await launch(name, [fa], 'پایان متن', { again: true })
    assert.deepEqual(await dirs(), ['rtl', 'rtl', 'rtl', 'rtl', 'rtl', 'code', 'rtl'])
    assert.equal(await js(`document.querySelectorAll('.hm-sync-toast').length`), 0)
    await choose('English only', 'auto')
    assert.equal((await dirs())[2], 'ltr')
    // The command turns the file round and back (a key of the person's own).
    await js(`(() => { const k = 'horsemd.keybindings.v1'; const v = JSON.stringify({ version: 1, overrides: { 'view.textDirection': ['Mod+Alt+9'] } }); localStorage.setItem(k, v); dispatchEvent(new StorageEvent('storage', { key: k, newValue: v, storageArea: localStorage })) })()`)
    await sleep(300)
    const turn = async () => { await pressKey(app.send, { key: '9', code: 'Digit9', modifiers: (process.platform === 'darwin' ? 4 : 2) | 1 }); await sleep(400) }
    await turn()
    assert.ok((await dirs()).every((dir) => dir === 'ltr' || dir === 'code'), 'the command')
    await turn()
    assert.equal(await js(`localStorage.getItem('horsemd.textDirection.v1')`), '{}', 'back to what the text says: no choice is kept')
    assert.deepEqual(await dirs(), ['rtl', 'rtl', 'ltr', 'rtl', 'rtl', 'code', 'rtl'])
    await undirty('the command')
    await stop()
    // `dir:` in the front matter, and a stylesheet that turns everything.
    const written = join(root, `dir-${name}.md`)
    await writeFile(written, ['---', 'dir: rtl', '---', '', 'Only English here.', ''].join(eol))
    await launch(name, [written], 'Only English here')
    assert.equal((await dirs()).at(-1), 'rtl', 'dir: rtl in the front matter')
    await js(`document.head.insertAdjacentHTML('beforeend', '<style>#write { direction: rtl }</style>')`)
    await choose('Only English', 'ltr')
    assert.equal((await dirs()).at(-1), 'ltr', 'a chosen direction goes before a stylesheet')
    await stop()
  }
}

parts.places = async () => {
  const file = join(root, 'places.md')
  await writeFile(file, ['# عنوان اول', '', 'متن با `code` در میان', '', '| الف | ب | پ |', '| --- | :--- | --- |', '| یک | دو | سه |', '', '## بخش دوم', '', 'متن بخش دوم', ''].join('\n'))
  await launch('places', [file], 'متن بخش دوم')
  // First column on the right; `:---` stays left.
  const cell = (row, col) => rect(`${editor}.querySelectorAll('table.children tr')[${row}].cells[${col}]`)
  assert.ok((await cell(0, 0)).left >= (await cell(0, 1)).right - 2)
  assert.deepEqual(await js(`[...${editor}.querySelectorAll('th')].map((n) => getComputedStyle(n).textAlign)`), ['start', 'left', 'start'])
  assert.deepEqual(await js(`[...${editor}.querySelectorAll('th')].map((n) => getComputedStyle(n).borderLeftWidth !== '0px')`), [true, true, false], 'the inner column lines')
  const heads = () => js(`[...${editor}.querySelectorAll('th')].map((n) => n.textContent)`)
  // 「+」 at the line between column 1 and 2.
  const first = await cell(1, 0)
  await mouse('mouseMoved', { x: first.left + 2, y: first.y }); await sleep(300)
  const plus = await rect(`document.querySelector('.hm-table-insert[data-kind="col"][data-show="true"]')`)
  assert.ok(plus && Math.abs(plus.x - first.left) < 4, `the button is over the line: ${JSON.stringify([plus, first])}`)
  await click(plus)
  assert.deepEqual(await heads(), ['الف', '', 'ب', 'پ'])
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: process.platform === 'darwin' ? 4 : 2 }); await sleep(400)
  assert.deepEqual(await heads(), ['الف', 'ب', 'پ'])
  // Right-click › 表格 › 左侧: on the left on the screen.
  const second = await cell(1, 1)
  await click(second, { button: 'right' })
  await mouse('mouseMoved', await rect(`document.querySelector('[data-context-submenu-trigger="table"]')`)); await sleep(300)
  await click(await rect(`[...document.querySelectorAll('.block-ctxmenu button')].find((b) => /左侧插入列/.test(b.textContent))`))
  assert.deepEqual(await heads(), ['الف', 'ب', '', 'پ'])
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: process.platform === 'darwin' ? 4 : 2 }); await sleep(400)
  // The edge of the first column dragged to the left makes it wider.
  const before = await cell(1, 0)
  const y = before.y
  await mouse('mouseMoved', { x: before.left + 3, y }); await sleep(200)
  assert.equal(await js(`Boolean(document.querySelector('.hm-col-edge'))`), true, 'its left edge can be dragged')
  await mouse('mousePressed', { x: before.left + 3, y })
  for (let i = 1; i <= 8; i += 1) { await mouse('mouseMoved', { x: before.left + 3 - i * 5, y }, { button: 'left', buttons: 1 }); await sleep(20) }
  await mouse('mouseReleased', { x: before.left - 37, y }); await sleep(500)
  const after = await cell(1, 0)
  assert.ok(after.w > before.w + 25, `wider: ${before.w} → ${after.w}`)
  // The fold button is after the heading's words: on their left. The level
  // hint is beside the line, on the right.
  const heading = `[...${editor}.querySelectorAll('h2')][0]`
  const box = await rect(heading)
  await click({ x: box.right - 12, y: box.y })
  await sleep(300)
  const words = await js(`(() => { const r = document.createRange(); r.selectNodeContents(${heading}); const b = r.getBoundingClientRect(); return { left: b.left, right: b.right } })()`)
  await mouse('mouseMoved', { x: words.right - 10, y: box.y }); await sleep(300)
  const fold = await rect(`[...document.querySelectorAll('.hm-fold-toggle')].find((n) => n.getClientRects().length && Math.abs(n.getBoundingClientRect().top - ${box.y}) < 40)`)
  assert.ok(fold && fold.right <= words.left && fold.right > words.left - 30, `fold button ${JSON.stringify([fold, words])}`)
  const hint = await rect(`[...document.querySelectorAll('.hm-level-badge')].find((n) => n.textContent === 'H2' && n.getClientRects().length)`)
  assert.ok(hint && hint.left >= words.right, `H2 hint ${JSON.stringify([hint, words])}`)
  await shot('places')
  // ← goes forward: into the code and out of it again, typed inside.
  const code = await rect(`${editor}.querySelector('p code')`)
  const para = await rect(`${editor}.querySelector('p')`)
  await click({ x: para.right - 2, y: para.y })
  await key('Home')
  for (let i = 0; i < 'متن با '.length + 1; i += 1) await key('ArrowLeft')
  await typeTextLikeUser(app.send, 'x'); await sleep(300)
  assert.equal(await js(`${editor}.querySelector('p code').textContent.replace(/\`/g, '')`), 'xcode', `inside the code (${code.x})`)
  await stop()
}

parts.export = async () => {
  const fa = join(root, 'export.md')
  const zh = join(root, 'plain.md')
  await writeFile(fa, PERSIAN.join('\n')); await writeFile(zh, '# 中文\n\n一段\n\n> 引用\n')
  const inspect = 9560 + process.pid % 40
  await launch('export', [zh, fa, `--inspect=${inspect}`], 'پایان متن')
  const main = async (expression) => {
    const [target] = await (await fetch(`http://127.0.0.1:${inspect}/json/list`)).json()
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true } }))
    await new Promise((resolve) => ws.addEventListener('message', resolve, { once: true }))
    ws.close()
  }
  await main(`(() => { const { dialog } = require('electron'); const path = require('path'); dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: path.join(${JSON.stringify(root)}, path.basename((o || _w).defaultPath)) }) })()`)
  await js('window.__HORSEMD_TEST_CAPTURE_PDF__ = true')
  const open = async (name, label) => {
    await click(await rect(`[...document.querySelectorAll('.tab')].find((t) => t.textContent.includes('${name}'))`), { button: 'right' })
    await sleep(300)
    await chooseContextExportFormat(js, label)
  }
  await open('export', 'PDF')
  await until('window.__horsemdLastPdfPreview?.result?.ok === true', 'PDF', 60_000)
  const check = (html, what) => {
    assert.match(html, /<p [^>]*dir="rtl"[^>]*>HorseMD یک/, `${what}: Persian`)
    assert.match(html, /<p [^>]*dir="ltr"[^>]*>This paragraph/, `${what}: English`)
    assert.match(html, /<(?:ul|blockquote) [^>]*dir="rtl"/, `${what}: list and quote`)
  }
  check(await js('window.__horsemdLastPdfPreview.source.html'), 'PDF')
  await sleep(500); await shot('pdf')
  await js(`document.querySelector('.hm-pdf-studio .hm-pdf-close').click()`)
  for (const name of ['export', 'plain']) {
    if (name === 'plain') await tab('plain', '一段')
    await open(name, '网页')
    await until(`document.querySelector('.hm-html-studio footer button.primary:not(:disabled)')`, 'HTML', 60_000)
    await sleep(600); await shot(`html-${name}`)
    await js(`document.querySelector('.hm-html-studio footer button.primary').click()`)
    await until(`!document.querySelector('.hm-html-studio')`, 'saved')
    const html = await readFile(join(root, `${name}.html`), 'utf8')
    if (name === 'export') check(html, 'HTML')
    else assert.ok(!/<(?:p|h1|blockquote)[^>]* dir=/.test(html), 'a Chinese document is exported as before')
  }
  await stop()
}

try {
  for (const [name, run] of Object.entries(parts)) {
    if (process.env.PART && process.env.PART !== name) continue
    await run()
    console.log(`ok   ${name}`)
  }
  console.log('PASS text direction UI: each block by its words, each file by itself')
} finally {
  await stop()
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {})
}
