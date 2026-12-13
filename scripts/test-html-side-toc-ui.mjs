// HTML export with the contents in a sidebar (#205; Typora): the option and
// what is remembered, the sidebar in the real (sandboxed) preview frame — the
// current heading follows real wheel scrolling and real clicks, the long list
// follows it — a script in the document still cannot run, the saved file is
// the previewed one, and in a browser window: wide, narrow, printed.
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const ROOT = join(tmpdir(), 'horsemd-html-side-toc')
const PROFILE = join(ROOT, 'profile')
const DOC = join(ROOT, 'guide.md')
const INSPECT_PORT = 9600 + Math.floor(Math.random() * 40)
const text = '正文 body text, long enough to give every section some height in the page.\n\n'
const DOCUMENT = ['# 使用说明\n\n' + text, '## Setup\n\n' + text.repeat(2), '#### Too deep\n\n' + text,
  ...Array.from({ length: 24 }, (_, index) => `## 第 ${index + 1} 章\n\n${text.repeat(2)}### Section ${index + 1}.1 with a *rather* long English heading\n\n${text}`),
  '## Setup\n\n' + text, '## 致谢\n\n### 许可\n\nMIT\n'].join('')
const WANTED = ['使用说明', 'Setup', ...Array.from({ length: 24 }, (_, index) => [`第 ${index + 1} 章`, `Section ${index + 1}.1 with a rather long English heading`]).flat(), 'Setup', '致谢', '许可']

async function mainEval(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${INSPECT_PORT}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description || reply.result.exceptionDetails.text)
  return reply.result?.result?.value
}
// The sandboxed preview frame itself (its origin is opaque to the page).
const inPreview = (expression) => mainEval(`(() => {
  const { BrowserWindow } = require('electron')
  const frame = BrowserWindow.getAllWindows()[0].webContents.mainFrame.framesInSubtree.find((item) => item.url.startsWith('about:srcdoc'))
  return frame ? frame.executeJavaScript(${JSON.stringify(expression)}) : 'no-frame'
})()`)
const ACTIVE = `[...document.querySelectorAll('.outline-item-active > .outline-item .outline-label')].map((link) => link.textContent).join('|')`
const STATE = `(() => {
  const box = document.querySelector('.outline-content')
  const page = document.querySelector('.hm-html-shell') || document.querySelector('#write')
  const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom } }
  const active = document.querySelector('.outline-item-active > .outline-item .outline-label')
  const style = active && getComputedStyle(active)
  return { active: ${ACTIVE}, current: document.querySelectorAll('[aria-current="location"]').length, weight: style?.fontWeight, box: box && rect(box), row: active && rect(active), page: rect(page),
    position: box && getComputedStyle(box).position, width: innerWidth, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, y: Math.round(scrollY), end: innerHeight + scrollY >= document.documentElement.scrollHeight - 2, hacked: String(window.__hacked), scripts: document.scripts.length,
    labels: [...document.querySelectorAll('.outline-label')].map((link) => link.textContent), broken: [...document.querySelectorAll('.outline-label')].filter((link) => !document.getElementById(link.getAttribute('href').slice(1))).length }
})()`
// Two equal reads once `until` holds — say what is awaited: a background
// window on Windows draws about one frame a second, so "nothing changes any
// more" comes too early there.
const settle = async (read, until = () => true) => {
  for (let last = null, index = 0; index < 100; index += 1) {
    // A frame that is still loading has nothing to read.
    const now = await read().catch(() => null)
    const value = JSON.stringify(now)
    if (now?.width && value === last && until(now)) return JSON.parse(value)
    last = value
    await sleep(250)
  }
  throw new Error(`did not settle: ${JSON.stringify(await read()).slice(0, 400)}`)
}

await rm(ROOT, { recursive: true, force: true })
await mkdir(ROOT, { recursive: true })
await writeFile(DOC, DOCUMENT, 'utf8')
const app = await launchBuiltElectron({ profileDir: PROFILE, cleanProfile: false, port: 9483, appArgs: [DOC, `--inspect=${INSPECT_PORT}`] })
const waitFor = async (expression, message) => {
  for (let index = 0; index < 120; index += 1) {
    if (await app.evaluate(expression)) return
    await sleep(120)
  }
  throw new Error(message)
}
try {
  await app.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(`!![...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent && node.textContent.includes('许可'))`, 'editor not ready')
  const ready = (extra = 'true') => waitFor(`document.querySelector('.hm-html-preview')?.dataset.previewStatus === 'ready' && (${extra})`, `preview not ready: ${extra}`)
  const src = () => app.evaluate(`document.querySelector('.hm-html-preview iframe')?.srcdoc || ''`)
  const openStudio = async () => {
    await app.evaluate(`[...document.querySelectorAll('button')].find((node) => /command palette|命令面板/i.test(node.title || node.getAttribute('aria-label') || ''))?.click()`)
    await waitFor(`!!document.querySelector('.palette')`, 'no palette')
    await app.evaluate(`([...document.querySelectorAll('.palette-item')].find((node) => /HTML/i.test(node.textContent || ''))?.click(), true)`)
    await waitFor(`!!document.querySelector('.hm-html-studio')`, 'no studio')
    await ready()
  }
  const tocSwitch = `[...document.querySelectorAll('.hm-html-settings .hm-pdf-switch')].find((node) => /显示目录|Show contents/.test(node.textContent))`
  const choosePosition = (value) => app.evaluate(`(() => {
    const select = document.querySelector('[data-html-toc-position]')
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)})
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)

  // Off: no contents, no script, a frame that runs none.
  await openStudio()
  assert.equal(await app.evaluate(`!!document.querySelector('[data-html-toc-position]')`), false, 'no position while the contents are off')
  assert.equal(await app.evaluate(`document.querySelector('.hm-html-preview iframe').getAttribute('sandbox')`), '')
  assert.doesNotMatch(await src(), /<script/i)

  // On: the sidebar is the default place.
  await app.evaluate(`${tocSwitch}.click()`)
  await ready(`document.querySelector('.hm-html-preview iframe')?.srcdoc.includes('typora-export-sidebar" aria')`)
  assert.equal(await app.evaluate(`document.querySelector('[data-html-toc-position]').value`), 'side')
  assert.equal(await app.evaluate(`document.querySelector('.hm-html-preview iframe').getAttribute('sandbox')`), 'allow-scripts')
  let state = await settle(() => inPreview(STATE), (now) => now.width > 950 && now.active)
  assert.deepEqual(state.labels, WANTED, 'H1–H3 in order, formatting as text')
  assert.equal(state.broken, 0, 'every entry has its heading (two headings of the same name too)')
  assert.equal(state.position, 'fixed')
  assert.ok(state.box.right <= state.page.left, `beside the page: ${JSON.stringify([state.box, state.page])}`)
  assert.equal(state.overflow, 0, 'no sideways scrolling')
  assert.equal(state.active, '使用说明')
  assert.equal(state.weight, '700')
  assert.equal(state.current, 1)

  // Real wheel over the page: one heading after the other, the row in view.
  const frame = await app.evaluate(`(() => { const r = document.querySelector('.hm-html-preview iframe').getBoundingClientRect(); return { x: r.x, y: r.y } })()`)
  const over = { x: frame.x + state.page.left + 200, y: frame.y + 300 }
  const seen = [state.active]
  for (let index = 0; index < 400; index += 1) {
    await app.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...over, deltaX: 0, deltaY: 100 })
    await sleep(60)
    const next = await inPreview(STATE)
    if (next.active !== seen.at(-1)) seen.push(next.active)
    assert.ok(next.row.top >= next.box.top && next.row.bottom <= next.box.bottom, `the current entry stays in view: ${next.active}`)
    if (next.y === state.y && index > 5) break
    state = next
  }
  // A step of 100 px may jump over a section shorter than that.
  let at = -1
  for (const heading of seen) { const found = WANTED.indexOf(heading, at + 1); assert.ok(found > at, `in order: ${heading}`); at = found }
  assert.ok(seen.length >= WANTED.length - 4, `${seen.length} of ${WANTED.length} headings marked while scrolling`)
  assert.equal(seen.at(-1), '许可', 'the last heading at the end of the page')

  // Real clicks on entries: the page goes there and that entry is the current
  // one, also where the heading cannot reach the top (致谢) — until the wheel.
  const click = async (label, arrived) => {
    const point = await inPreview(`(() => {
      const link = [...document.querySelectorAll('.outline-label')].find((node) => node.textContent === ${JSON.stringify(label)})
      link.scrollIntoView({ block: 'center' })
      const r = link.getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }
    })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: frame.x + point.x, y: frame.y + point.y, button: 'left', clickCount: 1 })
    const top = `Math.round([...document.querySelectorAll('#write h1,#write h2,#write h3')].find((node) => node.textContent === ${JSON.stringify(label)}).getBoundingClientRect().top)`
    return settle(() => inPreview(`({ ...${STATE}, top: ${top} })`), (now) => now.active === label && arrived(now))
  }
  await click('第 9 章', (now) => now.top >= 0 && now.top < 60)
  const thanks = await click('致谢', (now) => now.end)
  assert.ok(thanks.top > 60, 'this one cannot reach the top')
  for (let index = 0; index < 8; index += 1) await app.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...over, deltaX: 0, deltaY: -300 })
  assert.notEqual((await settle(() => inPreview(STATE), (now) => now.y < thanks.y - 500)).active, '致谢', 'scrolling takes over again')

  // A small HorseMD window: the desktop preview is still a desktop page.
  await app.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 760, deviceScaleFactor: 1, mobile: false })
  await waitFor(`Number(document.querySelector('.hm-html-preview iframe').style.zoom) < 1 && document.querySelector('.hm-html-preview iframe').style.zoom !== ''`, 'not scaled down')
  state = await settle(() => inPreview(STATE), (now) => now.width > 800 && now.width < 950)
  assert.ok(state.width > 800 && state.position === 'fixed' && state.box.right <= state.page.left, `scaled down: ${JSON.stringify([state.width, state.box, state.page])}`)
  if (process.env.SHOT) await writeFile(process.env.SHOT, Buffer.from((await app.send('Page.captureScreenshot')).result.data, 'base64'))
  await app.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })

  // Before the document: no sidebar, no script. The choice is remembered.
  await choosePosition('top')
  await ready(`document.querySelector('.hm-html-preview iframe')?.srcdoc.includes('<nav class="hm-html-toc">')`)
  assert.doesNotMatch(await src(), /<script|typora-export-sidebar/i)
  assert.equal(await app.evaluate(`document.querySelector('.hm-html-preview iframe').getAttribute('sandbox')`), '')
  await app.evaluate(`document.querySelector('.hm-pdf-close').click()`)
  await waitFor(`JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}').htmlExportTocPosition === 'top'`, 'position not remembered')
  await openStudio()
  await app.evaluate(`${tocSwitch}.click()`)
  await waitFor(`document.querySelector('[data-html-toc-position]')?.value === 'top'`, 'remembered position not used')
  await choosePosition('side')
  await ready(`document.querySelector('.hm-html-preview iframe')?.srcdoc.includes('typora-export-sidebar" aria')`)

  // The phone preview: above the document.
  await app.evaluate(`document.querySelectorAll('.hm-html-viewport-controls button')[1].click()`)
  state = await settle(() => inPreview(STATE), (now) => now.width < 500)
  assert.equal(state.position, 'static')
  assert.ok(state.width < 420 && state.box.bottom <= state.page.top && state.overflow === 0, JSON.stringify([state.width, state.box, state.page, state.overflow]))

  // Saved: the previewed bytes.
  const previewed = await src()
  await mainEval(`(() => { const { dialog, shell } = require('electron'); dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${JSON.stringify(join(ROOT, 'guide.html'))} }); shell.openPath = async () => ''; return 1 })()`)
  await waitFor(`!!document.querySelector('.hm-html-studio footer button.primary:not(:disabled)')`, 'export disabled')
  await app.evaluate(`document.querySelector('.hm-html-studio footer button.primary').click()`)
  await waitFor(`!document.querySelector('.hm-html-studio')`, 'not saved')
  const saved = await readFile(join(ROOT, 'guide.html'), 'utf8')
  assert.equal(saved, previewed)

  // The file in a window of its own. A script put into it cannot run.
  const hostile = saved.replace('</article>', '<script>window.__hacked = 1</script><img src="x" onerror="window.__hacked = 2"></article>')
  assert.notEqual(hostile, saved)
  await writeFile(join(ROOT, 'hostile.html'), hostile, 'utf8')
  const inWindow = (file, width, expression, media = '') => mainEval(`(async () => {
    const { BrowserWindow } = require('electron')
    const win = new BrowserWindow({ show: false, width: ${width}, height: 800, useContentSize: true, webPreferences: { offscreen: true, sandbox: true } })
    try {
      await win.loadURL(${JSON.stringify(pathToFileURL(join(ROOT, file)).href)})
      if (${JSON.stringify(media)}) { win.webContents.debugger.attach(); await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { media: ${JSON.stringify(media)} }) }
      await new Promise((resolve) => setTimeout(resolve, 400))
      return await win.webContents.executeJavaScript(${JSON.stringify(expression)})
    } finally { win.destroy() }
  })()`)
  state = await inWindow('hostile.html', 1280, STATE)
  assert.equal(state.hacked, 'undefined', 'a script / handler in the document does not run')
  assert.equal(state.active, '使用说明', 'ours does')
  // Not 800 / 801: Windows at 125 % opens a window a pixel or two wider.
  for (const width of [810, 1280, 1920]) {
    state = await inWindow('guide.html', width, STATE)
    assert.ok(state.box.right <= state.page.left && state.overflow === 0 && state.position === 'fixed', `${width}: ${JSON.stringify([state.box, state.page, state.overflow])}`)
  }
  state = await inWindow('guide.html', 790, STATE)
  assert.ok(state.position === 'static' && state.box.bottom <= state.page.top && state.overflow === 0, `narrow: above the document: ${JSON.stringify([state.width, state.position, state.box, state.page, state.overflow])}`)
  assert.equal(await inWindow('guide.html', 1280, `getComputedStyle(document.querySelector('.typora-export-sidebar')).display`, 'print'), 'none', 'not printed (Typora)')
  // Bold never changes a row's height: the list does not jump while reading.
  assert.equal(await inWindow('guide.html', 1280, `(() => { let changed = 0; for (const row of document.querySelectorAll('.outline-item-wrapper')) { const item = row.querySelector('.outline-item'); row.classList.remove('outline-item-active'); const height = item.offsetHeight; row.classList.add('outline-item-active'); if (item.offsetHeight !== height) changed += 1; row.classList.remove('outline-item-active') } return changed })()`), 0)

  console.log(`PASS html side toc: ${seen.length}/${WANTED.length} headings followed the wheel; clicks, remembered place, phone width, file, print, no other script`)
} finally {
  await stopBuiltElectron(app)
  await rm(ROOT, { recursive: true, force: true }).catch(() => {})
}
