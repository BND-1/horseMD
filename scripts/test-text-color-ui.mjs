// Text colour (#210: select text, show it in a chosen colour). Real mouse
// selections, right-clicks, keys; saved bytes and a cold reopen each time.
//   edit (LF, CRLF): right-click › 文字颜色 on plain, bold, underlined and
//     linked text, a heading, a list item, a quote, a table cell, an aligned
//     paragraph; another colour, the default colour, one undo step, typing at
//     the end goes on in the colour, hand-written `<font color>` and a Yuque
//     `<font>` with a background take the new colour; source mode shows it;
//   look: the toolbar's「A」(palette, a colour of one's own, the last one
//     offered again), right-click on coloured text › 去掉文字颜色, a dark
//     theme draws the palette lighter and leaves the file alone, copy / paste,
//     a typed `<span style="color:…">`, selected table cells;
//   export: PDF and HTML keep the colours of the file (they dropped every
//     `style` before).
// PART=edit-LF | edit-CRLF | look | export runs one part.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chooseContextExportFormat } from './lib/context-menu.mjs'
import { enableSelectionToolbar, launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { MOD_MODIFIER, pressKey, typeTextLikeUser } from './lib/human-input.mjs'
import { toggleSource, visibleSource } from './lib/code-block-exit-test.mjs'

const PART = process.env.PART || ''
const runs = (name) => !PART || PART === name
const root = await mkdtemp(join(tmpdir(), 'horsemd-text-color-'))
const port = 28000 + Math.floor(Math.random() * 800)
const inspectPort = port + 900
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null

const open = async (file, { ready = '结尾', profile = Math.random().toString(36).slice(2), args = [] } = {}) => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${profile}`), port, appArgs: [file, '--horsemd-input-trace', ...args] })
  for (let i = 0; i < 120; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes(${JSON.stringify(ready)}))`)) break
    await sleep(100)
  }
  await sleep(500)
}
const close = async () => { if (app) await stopBuiltElectron(app); app = null }
const waitFor = async (expression, what, ms = 60000) => {
  const start = Date.now()
  while (Date.now() - start < ms) { if (await app.evaluate(expression)) return; await sleep(150) }
  throw new Error(`timeout: ${what}`)
}
const move = (point, extra = {}) => app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, ...extra })
const mouse = async (point, button = 'left') => {
  await move(point)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button, clickCount: 1 })
}
// The place before character `at` of `text` (its last one's end: text.length).
const pointAt = async (text, at, dx = 0) => {
  const point = await app.evaluate(`(async () => {
    const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; let i = -1
    while ((n = w.nextNode())) { i = n.data.indexOf(${JSON.stringify(text)}); if (i >= 0) break }
    if (!n) return null
    n.parentElement.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 100))
    const last = ${at} === ${text.length}; const k = i + ${at} - (last ? 1 : 0)
    const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + 1); const b = r.getBoundingClientRect()
    return { x: (last ? b.right : b.left) + ${dx}, y: b.top + b.height / 2 } })()`)
  assert.ok(point, `「${text}」 is on screen`)
  return point
}
const select = async (text) => {
  const from = await pointAt(text, 0, 1)
  const to = await pointAt(text, text.length, -1)
  await move(from)
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1 })
  for (let i = 1; i <= 5; i += 1) await move({ x: from.x + (to.x - from.x) * i / 5, y: to.y }, { button: 'left', buttons: 1 })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...to, button: 'left', clickCount: 1 })
  await sleep(200)
  assert.equal(await app.evaluate('String(getSelection())'), text, 'mouse selection')
}
const centre = (selector) => app.evaluate(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) return null; const b = n.getBoundingClientRect(); return b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null })()`)
const openMenu = async (point) => { await mouse(point, 'right'); await sleep(300) }
const openColors = async (point) => {
  await openMenu(point)
  const trigger = await centre('[data-context-submenu-trigger=text-color]')
  assert.ok(trigger, 'the menu has 文字颜色')
  await move(trigger)
  await sleep(250)
}
// Select `text`, right-click it, 文字颜色 › `color`.
const colour = async (text, color, { checked } = {}) => {
  await select(text)
  await openColors(await pointAt(text, Math.floor(text.length / 2), 2))
  if (checked !== undefined) assert.deepEqual(await app.evaluate(`[...document.querySelectorAll('[data-context-submenu=text-color] [aria-checked=true]')].map((n) => n.dataset.textColor)`), checked ? [checked] : [], `the colour of「${text}」now`)
  const item = await centre(`[data-context-submenu=text-color] [data-text-color=${color}]`)
  assert.ok(item, `文字颜色 › ${color} shows`)
  await mouse(item)
  await sleep(250)
  assert.equal(await app.evaluate(`Boolean(document.querySelector('[data-context-submenu=text-color]'))`), false, 'the menu closed')
}
const shownColor = (text) => app.evaluate(`(() => { const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.includes(${JSON.stringify(text)})) return getComputedStyle(n.parentElement).color; return null })()`)
const type = async (text) => { await typeTextLikeUser(app.send, text, { delayMs: 30 }); await sleep(150) }
const shot = async (name) => {
  if (!process.env.SHOTS) return
  const r = await app.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from(r.data || r.result.data, 'base64'))
}
const key = async (name, code, modifiers = 0) => { await pressKey(app.send, { key: name, code, modifiers }); await sleep(250) }
const command = async (name, letter, code) => {
  for (const kind of ['rawKeyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type: kind, key: letter, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers: MOD_MODIFIER, commands: [name] })
  await sleep(250)
}
const doc = () => app.evaluate(`JSON.stringify(globalThis.__hmSourceReprintHarness.liveDoc().toJSON())`)
const save = async () => {
  await sleep(600)
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  for (let i = 0; i < 40; i += 1) { await sleep(100); if (!(await app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`))) break }
  await sleep(150)
}
const check = async (name, file, expected) => {
  const quiet = async (when) => {
    assert.equal(await app.evaluate(`globalThis.__hmLastSyncFailure ? String(__hmLastSyncFailure.reason) : ''`), '', `${name}: no pause ${when}`)
    assert.deepEqual(await app.evaluate(`[...document.querySelectorAll('.hm-toast')].map((n) => n.textContent)`), [], `${name}: no toast ${when}`)
  }
  await quiet('after the edits')
  await save()
  assert.equal(await readFile(file, 'utf8'), expected, `${name}: the saved bytes`)
  const live = await doc()
  await close()
  await open(file)
  assert.equal(await doc(), live, `${name}: reopened the same`)
  await quiet('after reopening')
}
const fileWith = async (name, text) => { const file = join(root, name); await writeFile(file, text); return file }
const span = (hex, text) => `<span style="color:${hex}">${text}</span>`
const RED = '#c62828'
const BLUE = '#1d5fd1'
const GREEN = '#1f7a3a'

try {
  for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    if (!runs(`edit-${name}`)) continue
    const spell = (text) => text.replace(/\n/g, eol)
    let file = await fileWith(`kinds-${name}.md`, spell([
      '# 大标题', '普通一段文字在这里', '有 **粗体字** 和 <u>下划线</u> 和 [链接字](https://a.cn)',
      '- 列表项目\n- 第二项', '> 引用内容', '| 表头 | 乙 |\n| --- | --- |\n| 格子字 | 丁 |',
      '<p align="center">居中文字</p>', '跨过 **粗的** 边界', '结尾。\n'
    ].join('\n\n')))
    await open(file)
    await colour('大标题', 'blue', { checked: '' })
    await colour('一段文字', 'red', { checked: '' })
    await colour('粗体字', 'green')
    await colour('下划线', 'red')
    await colour('链接字', 'red')
    await colour('列表项目', 'blue')
    await colour('引用内容', 'red')
    await colour('格子字', 'green')
    await colour('居中文字', 'red')
    assert.equal(await shownColor('一段文字'), 'rgb(198, 40, 40)', 'shown red')
    for (const text of ['粗体字', '下划线', '链接字', '大标题', '居中文字']) assert.notEqual(await shownColor(text), await shownColor('结尾'), `「${text}」 shows its colour`)
    await check(`every kind of text (${name})`, file, spell([
      `# ${span(BLUE, '大标题')}`, `普通${span(RED, '一段文字')}在这里`, `有 **${span(GREEN, '粗体字')}** 和 ${span(RED, '<u>下划线</u>')} 和 [${span(RED, '链接字')}](https://a.cn)`,
      `- ${span(BLUE, '列表项目')}\n- 第二项`, `> ${span(RED, '引用内容')}`, `| 表头 | 乙 |\n| --- | --- |\n| ${span(GREEN, '格子字')} | 丁 |`,
      `<p align="center">${span(RED, '居中文字')}</p>`, '跨过 **粗的** 边界', '结尾。\n'
    ].join('\n\n')))
    console.log(`  ok  plain, bold, underlined, linked, heading, list, quote, cell, centred (${name})`)

    // Another colour (the menu marks the one it has), undo, default, typing on.
    await colour('一段文字', 'blue', { checked: 'red' })
    assert.equal(await shownColor('一段文字'), 'rgb(29, 95, 209)')
    await key('z', 'KeyZ', MOD_MODIFIER)
    assert.equal(await shownColor('一段文字'), 'rgb(198, 40, 40)', 'one undo step takes the new colour back')
    await colour('大标题', 'none', { checked: 'blue' })
    await colour('粗体字', 'none')
    await mouse(await pointAt('一段文字', 4, -1))
    await key('End', 'End')
    await mouse(await pointAt('列表项目', 4, -1))
    await type('红了')
    await check(`change, undo, default, typing on (${name})`, file, spell([
      '# 大标题', `普通${span(RED, '一段文字')}在这里`, `有 **粗体字** 和 ${span(RED, '<u>下划线</u>')} 和 [${span(RED, '链接字')}](https://a.cn)`,
      `- ${span(BLUE, '列表项目红了')}\n- 第二项`, `> ${span(RED, '引用内容')}`, `| 表头 | 乙 |\n| --- | --- |\n| ${span(GREEN, '格子字')} | 丁 |`,
      `<p align="center">${span(RED, '居中文字')}</p>`, '跨过 **粗的** 边界', '结尾。\n'
    ].join('\n\n')))
    await close()
    console.log(`  ok  another colour, one undo step, the default, typing goes on in the colour (${name})`)

    // Written by hand / by Yuque, then recoloured; source mode.
    const authored = [
      '手写 <font color=red>老红字</font> 尾', "单引号 <span style='color: #ff0000;'>也是红</span> 尾",
      '语雀 <font style="color:rgb(38, 38, 38);background-color:#fff1b8;">带底色字</font> 尾', '没动过 <font color="green">绿的</font> 尾', '结尾。\n'
    ]
    file = await fileWith(`authored-${name}.md`, spell(authored.join('\n\n')))
    await open(file)
    assert.equal(await shownColor('老红字'), 'rgb(255, 0, 0)', 'a hand-written <font color> is drawn')
    await colour('老红字', 'blue', { checked: '' })
    await colour('带底色字', 'blue')
    await colour('也是红', 'none')
    assert.equal(await shownColor('带底色字'), 'rgb(29, 95, 209)', 'the new colour shows, not the one of the Yuque tag')
    assert.ok(await toggleSource(app))
    let source = null
    for (let i = 0; i < 40 && source == null; i += 1) { await sleep(100); source = await visibleSource(app) }
    const expected = [
      `手写 ${span(BLUE, '老红字')} 尾`, '单引号 也是红 尾',
      `语雀 ${span(BLUE, '<font style="background-color:#fff1b8">带底色字</font>')} 尾`, '没动过 <font color="green">绿的</font> 尾', '结尾。\n'
    ].join('\n\n')
    assert.equal(source.replace(/\r\n/g, '\n'), expected, 'source mode shows the tags')
    assert.ok(await toggleSource(app))
    await sleep(600)
    await check(`hand-written colours (${name})`, file, spell(expected))
    await close()
    console.log(`  ok  <font color>, <span style>, a Yuque tag with a background; source mode (${name})`)
  }

  if (runs('look')) {
    let file = await fileWith('look.md', '# 标题\n\n第一段说明文字在这\n\n第二段要挑颜色\n\n第三段再来一次\n\n| 甲一 | 甲二 |\n| --- | --- |\n| 乙一 | 乙二 |\n\n写标签：\n\n结尾。\n')
    await open(file)
    await enableSelectionToolbar(app.evaluate)
    await sleep(300)
    const pickInToolbar = async (text, key_) => {
      // An open card of the last selection may lie over the text.
      await mouse(await pointAt('结尾。', 3, -1))
      await sleep(250)
      await select(text)
      await sleep(400)
      const item = await app.evaluate(`(() => { const t = [...document.querySelectorAll('.milkdown-toolbar')].find((n) => n.dataset.show === 'true'); const b = t?.querySelector('.hm-text-color-item')?.getBoundingClientRect(); return b && { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
      if (!item && process.env.SHOTS) { await shot('no-toolbar'); console.log(await app.evaluate(`JSON.stringify([...document.querySelectorAll('.milkdown-toolbar')].map((n) => [n.dataset.show, n.className, n.children.length, String(getSelection()), document.activeElement.className]))`)) }
      assert.ok(item, 'the toolbar has the text colour button')
      await move(item)
      await sleep(300)
      const swatch = await app.evaluate(`(() => { const t = [...document.querySelectorAll('.milkdown-toolbar')].find((n) => n.dataset.show === 'true'); const b = t?.querySelector('.hm-text-color-swatch[data-text-color=${key_}]')?.getBoundingClientRect(); return b?.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null })()`)
      if (!swatch) return false
      await move(swatch)
      await mouse(swatch)
      await sleep(300)
      return true
    }
    assert.equal(await pickInToolbar('说明文字', 'recent'), false, 'no colour of one\'s own yet')
    assert.ok(await pickInToolbar('说明文字', 'purple'))
    assert.equal(await shownColor('说明文字'), 'rgb(123, 53, 201)')
    await shot('toolbar')
    assert.ok(await pickInToolbar('要挑', 'custom'))
    assert.equal(await app.evaluate(`document.querySelectorAll('input.hm-text-color-input').length`), 1, 'the chooser is asked for')
    // What closing the chooser with a colour does.
    await app.evaluate(`(() => { const i = document.querySelector('input.hm-text-color-input'); i.value = '#0a7f8c'; i.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await sleep(300)
    assert.equal(await shownColor('要挑'), 'rgb(10, 127, 140)', 'a colour of one\'s own')
    assert.equal(await app.evaluate(`document.querySelectorAll('input.hm-text-color-input').length`), 0)
    assert.ok(await pickInToolbar('再来', 'recent'), 'the last own colour is offered again')
    console.log('  ok  toolbar: palette, a colour of one\'s own, the last one again')

    // Caret in coloured text: take the colour off the whole run.
    await mouse(await pointAt('说明文字', 2))
    await openMenu(await pointAt('说明文字', 2, 2))
    const remove = await centre('[data-remove-text-color]')
    assert.ok(remove, 'right-click › 去掉文字颜色')
    await mouse(remove)
    await sleep(300)
    // Selected cells: every one of them.
    const a = await pointAt('乙一', 1)
    const b = await pointAt('乙二', 1)
    await move(a)
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...a, button: 'left', buttons: 1, clickCount: 1 })
    for (let i = 1; i <= 8; i += 1) { await move({ x: a.x + (b.x - a.x) * i / 8, y: b.y }, { button: 'left', buttons: 1 }); await sleep(30) }
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...b, button: 'left', clickCount: 1 })
    await sleep(300)
    assert.equal(await app.evaluate(`document.querySelectorAll('.selectedCell').length`), 2, 'two cells selected')
    await app.evaluate(`(() => { const s = JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}'); s.selectionToolbar = false; const v = JSON.stringify(s); localStorage.setItem('horsemd.settings.v1', v); window.dispatchEvent(new StorageEvent('storage', { key: 'horsemd.settings.v1', newValue: v })) })()`)
    await sleep(300)
    await openColors(b)
    await shot('menu')
    await mouse(await centre('[data-context-submenu=text-color] [data-text-color=red]'))
    await sleep(300)
    // Typed as HTML.
    await mouse(await pointAt('写标签：', 4, -1))
    await key('End', 'End')
    await type('<span style="color:red">手打</span>完')
    assert.equal(await shownColor('手打'), 'rgb(255, 0, 0)', 'a typed tag becomes the colour')
    // Copy / paste inside the document.
    // (From plain text to plain text: inside one mark only, a copy takes the
    // bare text, as for bold.)
    const from = await pointAt('第二段', 2, 1)
    const to = await pointAt('颜色', 1, -1)
    await move(from)
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1 })
    for (let i = 1; i <= 5; i += 1) await move({ x: from.x + (to.x - from.x) * i / 5, y: from.y }, { button: 'left', buttons: 1 })
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...to, button: 'left', clickCount: 1 })
    await sleep(200)
    assert.equal(await app.evaluate('String(getSelection())'), '段要挑颜')
    await command('copy', 'c', 67)
    await mouse(await pointAt('结尾。', 3, -1))
    await key('End', 'End')
    await command('paste', 'v', 86)
    await check('toolbar, caret, cells, typed, pasted', file, `# 标题\n\n第一段说明文字在这\n\n第二段${span('#0a7f8c', '要挑')}颜色\n\n第三段${span('#0a7f8c', '再来')}一次\n\n| 甲一 | 甲二 |\n| --- | --- |\n| ${span(RED, '乙一')} | ${span(RED, '乙二')} |\n\n写标签：<span style="color:red">手打</span>完\n\n结尾。段${span('#0a7f8c', '要挑')}颜\n`)
    console.log('  ok  去掉文字颜色 at the caret, selected cells, a typed tag, copy / paste')

    // A dark theme: the palette lighter, a custom colour as it is, same file.
    const before = await readFile(file, 'utf8')
    await app.evaluate(`(() => { document.body.classList.remove('light'); document.body.classList.add('dark') })()`)
    await sleep(200)
    assert.equal(await shownColor('乙一'), 'rgb(255, 138, 128)', 'red is drawn lighter on a dark theme')
    assert.equal(await shownColor('要挑'), 'rgb(10, 127, 140)', 'a colour of one\'s own is not changed')
    await shot('dark')
    assert.equal(await app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`), false, 'not dirty')
    assert.equal(await readFile(file, 'utf8'), before)
    await close()
    console.log('  ok  dark theme')
  }

  if (runs('export')) {
    const file = await fileWith('export.md', `# 导出\n\n有 ${span(RED, '红**粗**字')} 和 <font color="green">绿字</font> 和 <font style="color:rgb(0, 0, 255);">蓝字</font>\n\n结尾。\n`)
    await open(file, { args: [`--inspect=${inspectPort}`] })
    const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
    const answered = new Promise((resolve) => ws.addEventListener('message', resolve, { once: true }))
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(() => { const { dialog } = require('electron'); const path = require('path'); dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: path.join(${JSON.stringify(root)}, path.basename((o || _w).defaultPath)) }); return 1 })()`, includeCommandLineAPI: true, returnByValue: true } }))
    await answered
    ws.close()
    await app.evaluate('window.__HORSEMD_TEST_CAPTURE_PDF__ = true')
    // Exported from a dark theme: the file's colours all the same.
    await app.evaluate(`(() => { document.body.classList.remove('light'); document.body.classList.add('dark') })()`)
    const openExport = async (label) => {
      const point = await app.evaluate(`(() => { const t = [...document.querySelectorAll('.tab')].find((n) => n.offsetParent && /export/.test(n.textContent)); const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
      await mouse(point, 'right')
      await sleep(300)
      await chooseContextExportFormat(app.evaluate, label)
    }
    const verify = (html, where) => {
      assert.match(html, /<span style="color: ?rgb\(198, 40, 40\);?">红<\/span>/, `${where}: red`)
      assert.match(html, /<strong[^>]*><span style="color: ?rgb\(198, 40, 40\);?">粗<\/span><\/strong>/, `${where}: bold in red`)
      assert.match(html, /<font style="color: ?green;?">绿字<\/font>/, `${where}: green`)
      assert.match(html, /<font style="color: ?rgb\(0, 0, 255\);?">蓝字<\/font>/, `${where}: blue`)
      assert.ok(!/hm-text-color|data-hm-html-open/.test(html), `${where}: nothing of the editor's`)
    }
    await openExport('PDF')
    await waitFor(`window.__horsemdLastPdfPreview?.result?.ok === true`, 'PDF preview')
    verify(await app.evaluate('window.__horsemdLastPdfPreview.source.html'), 'PDF')
    await app.evaluate(`document.querySelector('.hm-pdf-studio .hm-pdf-close').click()`)
    await waitFor(`!document.querySelector('.hm-pdf-studio')`, 'PDF studio closed')
    await openExport('网页')
    await waitFor(`Boolean(document.querySelector('.hm-html-studio footer button.primary:not(:disabled)'))`, 'HTML preview')
    await app.evaluate(`document.querySelector('.hm-html-studio footer button.primary').click()`)
    await waitFor(`!document.querySelector('.hm-html-studio')`, 'HTML saved')
    verify(await readFile(join(root, 'export.html'), 'utf8'), 'HTML')
    await close()
    console.log('  ok  PDF and HTML keep the colours')
  }
  console.log(`PASS text colour UI${PART ? ` (${PART})` : ''}`)
} finally {
  await close()
  await rm(root, { recursive: true, force: true })
}
