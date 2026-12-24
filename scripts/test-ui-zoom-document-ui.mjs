// 界面缩放 enlarges the interface, not the document (user request 2026-12-24:
// a 4K screen at 150 %, the document set to 24 px drew at 36 px). At 100 %,
// 150 % and 200 % this measures, in SCREEN px (CSS px × zoom):
//   - the document: paragraph / heading / list / quote / table / inline code /
//     code block / formula font sizes, a line's height, the gap between
//     paragraphs, the column width, a picture's width; the source textarea's
//     font and column — all the same at every zoom, and the font = the setting;
//   - the interface: status bar and tab text — they grow with it;
//   - custom (Typora) themes that size the document themselves: in px on
//     #write, in rem from html, in px on p / h1 — the same at every zoom.
// At 150 % real mouse input still lands where it should: a click puts the caret
// at the clicked character, a drag selects a word, typing goes there, Ctrl /
// ⌘ + wheel changes the document font by the setting's px.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { typeTextLikeUser } from './lib/human-input.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-ui-zoom-doc-'))
const profileDir = join(root, 'profile')
const doc = join(root, 'doc.md')
await fs.writeFile(join(root, 'red.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150"><rect width="300" height="150" fill="red"/></svg>')
await fs.writeFile(doc, [
  '# 一级标题', '', '## 二级标题', '',
  '第一段 abcdefgh 正文，有 `inline` 代码和公式 $x^2$。', '',
  '第二段正文。', '',
  '- 列表一项', '- 列表二项', '',
  '> 引用里的话', '',
  '| 表头 | 列二 |', '| --- | --- |', '| 单元 | 格子 |', '',
  '```js', 'const a = 1', '```', '',
  '![红](red.svg)', '',
  '行内图片 ![小](red.svg) 在文字中。', '',
  '末段。', ''
].join('\n'))

// Three ways Typora themes size the page (customThemes.js documentLengths).
const THEMES = {
  'zoom-write': '#write { font-size: 18px; max-width: 900px; } h1 { font-size: 2em; margin-top: 30px; }',
  'zoom-rem': 'html { font-size: 17px; } #write p { font-size: 1rem; } h1 { font-size: 2.2rem; }',
  'zoom-px': 'p, li { font-size: 15px; line-height: 26px; } h1 { font-size: 30px; padding-bottom: 6px; border-bottom: 1px solid #ddd; }'
}
await fs.mkdir(join(profileDir, 'themes'), { recursive: true })
for (const [name, css] of Object.entries(THEMES)) await fs.writeFile(join(profileDir, 'themes', `${name}.css`), css)

async function waitFor(fn, label, ms = 10000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await sleep(100)
  }
  throw new Error(`timed out: ${label} (last: ${JSON.stringify(last)})`)
}

const inspectPort = 9300 + Math.floor(Math.random() * 150)
const app = await launchBuiltElectron({ profileDir, port: 9500 + Math.floor(Math.random() * 200), appArgs: [doc, `--inspect=${inspectPort}`, '--horsemd-input-trace'], cleanProfile: false })
const mainEval = async (expression) => {
  const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description || 'main eval failed')
  return reply.result?.result?.value
}
const menu = (id) => mainEval(`(() => {
  const { BrowserWindow, Menu } = require('electron')
  const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && /index\\.html/.test(x.webContents.getURL()) && !/hmWindow=/.test(x.webContents.getURL()))
  Menu.getApplicationMenu().getMenuItemById(${JSON.stringify(id)}).click(undefined, w, w.webContents)
  return true
})()`)
const zoomNow = () => app.evaluate(`Number(getComputedStyle(document.documentElement).getPropertyValue('--hm-ui-zoom')) || 1`)
async function setZoom(percent) {
  await menu('view.zoomReset')
  await waitFor(async () => (await zoomNow()) === 1, 'back to 100 %')
  for (let i = 0; i < 12 && Math.round(await zoomNow() * 100) < percent; i++) {
    const before = await zoomNow()
    await menu('view.zoomIn')
    await waitFor(async () => (await zoomNow()) !== before, 'a zoom step')
  }
  assert.equal(Math.round(await zoomNow() * 100), percent)
  // The page zoom itself (devicePixelRatio follows it; the screen is DPR 1 or 2).
  await waitFor(async () => Math.abs(await app.evaluate('outerWidth / innerWidth') - percent / 100) < 0.02, `page zoom ${percent} %`)
  await sleep(400)
}

const measure = () => app.evaluate(`(() => {
  const z = Number(getComputedStyle(document.documentElement).getPropertyValue('--hm-ui-zoom')) || 1
  const pm = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
  const font = (el) => el ? Math.round(parseFloat(getComputedStyle(el).fontSize) * z * 100) / 100 : null
  const px = (n) => Math.round(n * z * 10) / 10
  const ps = [...pm.querySelectorAll(':scope > p')]
  const first = ps.find((p) => p.textContent.startsWith('第一段'))
  const second = ps.find((p) => p.textContent.startsWith('第二段'))
  const img = pm.querySelector('.milkdown-image-block img')
  const inline = [...pm.querySelectorAll('p img')].find((n) => !n.closest('.milkdown-image-block') && n.naturalWidth)
  const label = pm.querySelector('li .label-wrapper')
  const liText = pm.querySelector('li p')
  const centre = (r) => r.top + r.height / 2
  const katex = pm.querySelector('.katex')
  const out = {
    p: font(first), h1: font(pm.querySelector('h1')), h2: font(pm.querySelector('h2')),
    li: font(pm.querySelector('li p') || pm.querySelector('li')), quote: font(pm.querySelector('blockquote p')),
    cell: font(pm.querySelector('td p') || pm.querySelector('td')), code: font(pm.querySelector('p code')),
    block: font(pm.querySelector('.cm-content')), math: font(katex),
    line: px(second.getBoundingClientRect().height),
    gap: px(second.getBoundingClientRect().top - first.getBoundingClientRect().bottom),
    column: px(pm.getBoundingClientRect().width),
    image: img ? px(img.getBoundingClientRect().width) : null,
    imageH: img ? px(img.getBoundingClientRect().height) : null,
    inline: inline ? px(inline.getBoundingClientRect().width) : null,
    bullet: label && liText ? px(centre(label.getBoundingClientRect()) - centre(liText.getBoundingClientRect())) : null,
    status: font(document.querySelector('.statusbar')), tab: font(document.querySelector('.tab'))
  }
  return out
})()`)

try {
  // Wide enough that the column is never squeezed by the zoomed sidebars.
  await mainEval(`(() => { const { BrowserWindow } = require('electron'); for (const w of BrowserWindow.getAllWindows()) w.setBounds({ x: 0, y: 0, width: 2600, height: 1400 }); return true })()`)
  await waitFor(() => app.evaluate(`Boolean([...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)?.querySelector('img')?.naturalWidth && document.querySelector('.cm-content'))`), 'document ready', 20000)
  const setting = await app.evaluate(`JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}').fontSize || 16`)
  const at = {}
  for (const percent of [100, 150, 200]) {
    await setZoom(percent)
    at[percent] = await measure()
  }
  const DOC = ['p', 'h1', 'h2', 'li', 'quote', 'cell', 'code', 'block', 'math', 'line', 'gap', 'column', 'image', 'imageH', 'inline', 'bullet']
  for (const key of DOC) {
    for (const percent of [150, 200]) {
      assert.ok(at[100][key] != null && Math.abs(at[percent][key] - at[100][key]) <= Math.max(1, Math.abs(at[100][key]) * 0.01), `${key} on screen at ${percent} % = at 100 %: ${JSON.stringify({ 100: at[100][key], [percent]: at[percent][key] })}`)
    }
  }
  assert.equal(at[150].p, setting, 'the paragraph is the font size setting on screen')
  for (const key of ['status', 'tab']) {
    assert.ok(Math.abs(at[150][key] - at[100][key] * 1.5) < 0.5, `${key} grows with the interface: ${at[100][key]} → ${at[150][key]}`)
  }

  // Real input at 150 %.
  await setZoom(150)
  const send = app.send.bind(app)
  const mouse = async (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra })
  const spot = (word, offset) => app.evaluate(`(() => {
    const pm = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
    const p = [...pm.querySelectorAll(':scope > p')].find((n) => n.textContent.includes(${JSON.stringify(word)}))
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walker.nextNode()) && !node.data.includes(${JSON.stringify(word)})) {}
    const i = node.data.indexOf(${JSON.stringify(word)}) + ${offset}
    const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1)
    const b = r.getBoundingClientRect()
    p.scrollIntoView({ block: 'center' })
    const c = r.getBoundingClientRect()
    return { x: c.left + c.width * 0.25, y: c.top + c.height / 2, right: c.right - c.width * 0.25 }
  })()`)
  const selection = () => app.evaluate(`(() => { const s = getSelection(); const r = s.getRangeAt(0); return { text: s.toString(), before: r.startContainer.data?.slice(0, r.startOffset) } })()`)
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 400, y: 300, deltaX: 0, deltaY: 1 })
  let p = await spot('abcdefgh', 3)
  await mouse('mouseMoved', p.x, p.y, { button: 'none' })
  await mouse('mousePressed', p.x, p.y)
  await mouse('mouseReleased', p.x, p.y)
  await sleep(200)
  let s = await selection()
  assert.ok(s.before?.endsWith('abc'), `a click puts the caret before the clicked character: ${JSON.stringify(s)}`)
  await typeTextLikeUser(send, 'Z')
  await waitFor(() => app.evaluate(`[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent).textContent.includes('abcZdefgh')`), 'typing lands at the caret')
  const a = await spot('abcZdefgh', 0)
  const b = await spot('abcZdefgh', 8)
  await mouse('mouseMoved', a.x, a.y, { button: 'none' })
  await mouse('mousePressed', a.x, a.y)
  for (let i = 1; i <= 6; i++) await mouse('mouseMoved', a.x + (b.right - a.x) * i / 6, a.y, { buttons: 1 })
  await mouse('mouseReleased', b.right, b.y)
  await sleep(200)
  s = await selection()
  assert.equal(s.text, 'abcZdefgh', `a drag selects the word: ${JSON.stringify(s)}`)

  // Ctrl + wheel (a mouse notch, 120): 1 px of the setting, on screen too.
  const key = { key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17, modifiers: 2 }
  const text = await app.evaluate(`(() => { const r = [...document.querySelectorAll('.editor-scroll')].find((n) => n.offsetParent).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.6 } })()`)
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: text.x, y: text.y, deltaX: 0, deltaY: -120, modifiers: key.modifiers })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key, modifiers: 0 })
  await waitFor(() => app.evaluate(`JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}').fontSize === ${setting + 1}`), 'the wheel changed the setting by 1 px')
  assert.equal((await measure()).p, setting + 1, 'and the paragraph on screen with it')

  // Source mode: the textarea's font and text column keep their size too.
  const source = async () => {
    await app.evaluate(`[...document.querySelectorAll('.status-btn')].find((n) => /源码|Source|⌘\\/|Ctrl\\+\\//.test(n.title || n.textContent || ''))?.click()`)
    await waitFor(() => app.evaluate(`Boolean([...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent))`), 'source mode')
    return app.evaluate(`(() => {
      const z = Number(getComputedStyle(document.documentElement).getPropertyValue('--hm-ui-zoom')) || 1
      const t = [...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)
      const cs = getComputedStyle(t)
      return { font: Math.round(parseFloat(cs.fontSize) * z * 100) / 100, column: Math.round((t.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) * z) }
    })()`)
  }
  const src150 = await source()
  await setZoom(100)
  const src100 = await app.evaluate(`(() => { const t = [...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent); const cs = getComputedStyle(t); return { font: parseFloat(cs.fontSize), column: Math.round(t.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) } })()`)
  // The textarea's own scrollbar is interface and grows a little: 1 %.
  assert.ok(src150.font === src100.font && Math.abs(src150.column - src100.column) <= src100.column * 0.01, `source mode: font and column the same at 150 % and 100 %: ${JSON.stringify({ src150, src100 })}`)
  await app.evaluate(`[...document.querySelectorAll('.status-btn')].find((n) => /源码|Source|⌘\\/|Ctrl\\+\\//.test(n.title || n.textContent || ''))?.click()`)
  await waitFor(() => app.evaluate(`![...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)`), 'back to rich text')

  // Custom themes.
  const themed = {}
  for (const name of Object.keys(THEMES)) {
    await app.evaluate(`document.querySelector('.status-btn .theme-swatch').closest('button').click()`)
    await waitFor(() => app.evaluate(`Boolean([...document.querySelectorAll('.theme-menu .block-menu-item')].find((n) => (n.title || '').endsWith(${JSON.stringify(name + '.css')})))`), `theme ${name} listed`)
    await app.evaluate(`[...document.querySelectorAll('.theme-menu .block-menu-item')].find((n) => (n.title || '').endsWith(${JSON.stringify(name + '.css')})).click()`)
    await waitFor(() => app.evaluate(`document.body.classList.contains('hm-has-custom-theme')`), `theme ${name} on`)
    await sleep(500)
    const row = {}
    for (const percent of [100, 150]) {
      await setZoom(percent)
      const m = await measure()
      const h1 = await app.evaluate(`(() => { const z = Number(getComputedStyle(document.documentElement).getPropertyValue('--hm-ui-zoom')) || 1; const h = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent).querySelector('h1'); const r = h.getBoundingClientRect(); return Math.round(r.height * z * 10) / 10 })()`)
      row[percent] = { p: m.p, h1: m.h1, h1box: h1, line: m.line, column: m.column, li: m.li }
    }
    themed[name] = row
    // A theme without a page width fills the window, which the zoomed sidebars narrow.
    for (const key of Object.keys(row[100]).filter((k) => k !== 'column' || /max-width/.test(THEMES[name]))) {
      assert.ok(Math.abs(row[150][key] - row[100][key]) <= Math.max(1, Math.abs(row[100][key]) * 0.01), `theme ${name}: ${key} on screen at 150 % = at 100 %: ${JSON.stringify(row)}`)
    }
  }
  console.log('PASS ui zoom keeps the document', JSON.stringify({ ...at, src100, src150, themed }))
} finally {
  await stopBuiltElectron(app).catch(() => {})
  await fs.rm(root, { recursive: true, force: true }).catch(() => {})
}
