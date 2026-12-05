// Settings in their own window (Obsidian 1.13; user feedback 2026-11-28:
// change themes / fonts / CSS with the document in view). Covers:
//   1. the gear opens the settings window (?hmWindow=settings); the main
//      window gets no Settings tab;
//   2. Appearance in the window: the sample document is not shown; a font
//      size preset reaches the main window's document;
//   3. a slider being dragged shows in the main window before release
//      (live), and is saved on release;
//   4. CSS typed in the window styles the main window's document;
//   5. a theme picked in the window themes the main window;
//   6. the font under the pointer in a font list previews in the main window
//      and goes away when the list closes;
//   7. opening it again (云同步 from the main window) focuses the same
//      window at that section;
//   8. 云同步 › 开启同步 on a workspace folder: the main window lists it in
//      云空间; a folder sent from the window (addFolder) joins the main
//      window's workspace;
//   9. a sync run started in the window skips the main window's unsaved
//      document (main collects it: trace dirty-paths-collected);
//  10. Esc closes the window; Cmd/Ctrl+W (menu Close Tab) closes the window,
//      not a document tab; its size comes back on the next open;
//  11. 在新窗口中打开设置 off: the gear opens the Settings tab again;
//  12. closing the main window closes the settings window.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { connectCdp } from './lib/cdp.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-settings-window-'))
const workspace = join(root, '笔记')
const extra = join(root, '资料')
await fs.mkdir(workspace)
await fs.mkdir(extra)
const doc = join(workspace, '文档.md')
await fs.writeFile(doc, '# 文档\n\n正文一段。\n')
await fs.writeFile(join(extra, '资料.md'), '# 资料\n')
const profileDir = join(root, 'profile')
const inspectPort = 9300 + Math.floor(Math.random() * 150)
const port = 9500 + Math.floor(Math.random() * 200)
const app = await launchBuiltElectron({
  profileDir, port, settingsWindow: true,
  appArgs: [workspace, doc, '--horsemd-input-trace', `--inspect=${inspectPort}`]
})

async function mainEval(expression) {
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
const pages = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page')
const settingsPages = async () => (await pages()).filter((t) => t.url.includes('hmWindow=settings'))
async function waitFor(fn, label, ms = 10000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await sleep(150)
  }
  throw new Error(`timed out: ${label} (last: ${JSON.stringify(last)})`)
}
const settingsSelector = `.activity-bar .activity-item[aria-label="设置"], .activity-bar .activity-item[aria-label="Settings"]`
async function openFromGear() {
  await app.evaluate(`document.querySelector(${JSON.stringify(settingsSelector)}).click()`)
  const target = await waitFor(async () => (await settingsPages())[0], 'settings window')
  const sw = await connectCdp({ port, attempts: 20, match: (t) => t.id === target.id })
  await waitFor(() => sw.evaluate(`Boolean(document.querySelector('.settings-page'))`), 'settings page in the window')
  return sw
}
const nav = (sw, pattern) => sw.evaluate(`[...document.querySelectorAll('.settings-nav-item')].find((b) => ${pattern}.test(b.textContent)).click()`)
const activeNav = (sw) => sw.evaluate(`document.querySelector('.settings-nav-item.active')?.textContent`)
const mainVar = (name) => app.evaluate(`getComputedStyle(document.documentElement).getPropertyValue(${JSON.stringify(name)}).trim()`)
const savedSettings = () => app.evaluate(`JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}')`)
// `node`: a JS expression for the element. Measured until two readings
// agree: the page above it can still grow (theme list, fonts) and move it.
async function centerOf(cdp, node) {
  const measure = () => cdp.evaluate(`(() => { const n = ${node}; if (!n) return null; n.scrollIntoView({ block: 'center' }); const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right } })()`)
  let point = await measure()
  for (let i = 0; i < 20; i++) {
    await sleep(200)
    const next = await measure()
    if (next && point && Math.abs(next.x - point.x) < 0.5 && Math.abs(next.y - point.y) < 0.5) return next
    point = next
  }
  assert.ok(point, `on screen: ${node}`)
  return point
}
const mouse = (cdp, type, x, y, extraFields = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extraFields })

try {
  await waitFor(() => app.evaluate(`Boolean(document.querySelector('.ProseMirror')) && Boolean(globalThis.__hmSourceReprintHarness)`), 'editor')
  await sleep(800)

  // 1. The gear opens the settings window; no Settings tab in the main window.
  let sw = await openFromGear()
  assert.equal(await app.evaluate(`Boolean(document.querySelector('.settings-page'))`), false, 'no Settings page in the main window')
  assert.equal(await sw.evaluate('document.title'), '设置', 'window title')
  assert.equal((await settingsPages()).length, 1, 'one settings window')
  console.log('  ✓ the gear opens the settings window, not a tab')

  // 2. Appearance: no sample document; a font size preset reaches the document.
  await nav(sw, /外观|Appearance/)
  await waitFor(() => sw.evaluate(`Boolean(document.querySelector('.settings-typo-preview'))`), 'typography block')
  assert.equal(await sw.evaluate(`getComputedStyle(document.querySelector('.settings-typo-preview')).display`), 'none', 'no sample document in the window')
  await sw.evaluate(`(() => { const g = document.querySelectorAll('.hm-adjust-group')[0]; const seg = [...g.querySelectorAll('.hm-seg-item')]; seg[seg.length - 1].click() })()`)
  const presetSize = await waitFor(async () => { const v = await mainVar('--editor-font-size'); return v && v !== '16px' ? v : null }, 'font size in the main window')
  assert.equal((await savedSettings()).fontSize, Number.parseInt(presetSize, 10), 'saved')
  console.log(`  ✓ font size preset → main window ${presetSize}`)

  // 3. Live: drag the line-height slider; the main window follows before release.
  const lhBefore = await mainVar('--editor-line-height')
  // The second adjust group of the typography block is line height. Its
  // track is 4 px tall: press only once the point is on the thumb / track.
  const group = `document.querySelectorAll('[data-settings-group="typography"] .hm-adjust-group')[1]`
  const grip = await waitFor(async () => {
    const p = await sw.evaluate(`(() => { const g = ${group}; g.scrollIntoView({ block: 'center' }); const th = g.querySelector('.hm-fthumb').getBoundingClientRect(); const tr = g.querySelector('.hm-ftrack').getBoundingClientRect(); const x = th.left + th.width / 2; const y = tr.top + tr.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, right: tr.right, ok: !!hit && (hit.classList.contains('hm-fthumb') || hit.classList.contains('hm-ftrack') || hit.classList.contains('hm-ffill')) } })()`)
    await sleep(150)
    return p.ok ? p : null
  }, 'line-height slider under the pointer')
  await mouse(sw, 'mouseMoved', grip.x, grip.y, { button: 'none' })
  await mouse(sw, 'mousePressed', grip.x, grip.y, { buttons: 1 })
  for (let x = grip.x; x <= grip.right - 2; x += 12) await mouse(sw, 'mouseMoved', x, grip.y, { buttons: 1 })
  const lhLive = await waitFor(async () => { const v = await mainVar('--editor-line-height'); return v && v !== lhBefore ? v : null }, 'live line height in the main window')
  const savedDuring = (await savedSettings()).lineHeight
  await mouse(sw, 'mouseReleased', grip.right - 2, grip.y)
  await waitFor(async () => (await savedSettings()).lineHeight !== savedDuring, 'line height saved on release')
  console.log(`  ✓ dragging line height: main window ${lhBefore} → ${lhLive} before release, saved on release`)

  // 4. CSS typed in the window styles the main window's document.
  await sw.evaluate(`document.querySelector('.settings-css-editor').focus()`)
  await sw.send('Input.insertText', { text: '#write p { letter-spacing: 3px; }' })
  await waitFor(() => app.evaluate(`getComputedStyle(document.querySelector('.ProseMirror p')).letterSpacing === '3px'`), 'user CSS in the main window')
  console.log('  ✓ CSS typed in the window styles the document')

  // 5. A theme picked in the window themes the main window.
  assert.match(await app.evaluate('document.body.className'), /\blight\b/, 'light at start')
  await sw.evaluate(`[...document.querySelectorAll('[data-settings-group="themes"] button')].find((b) => /暖夜/.test(b.textContent)).click()`)
  await waitFor(async () => /\bdark\b/.test(await app.evaluate('document.body.className')), 'dark theme in the main window')
  console.log('  ✓ theme picked in the window → main window dark')

  // 6. The font under the pointer previews in the main window.
  await sw.evaluate(`window.queryLocalFonts = async () => [{ family: 'Georgia' }, { family: 'Courier New' }]`)
  const field = await centerOf(sw, `document.querySelector('.settings-font-field')`)
  await mouse(sw, 'mousePressed', field.x, field.y)
  await mouse(sw, 'mouseReleased', field.x, field.y)
  await waitFor(() => sw.evaluate(`[...document.querySelectorAll('.settings-font-option')].some((n) => /Georgia/.test(n.textContent))`), 'font list')
  const option = await sw.evaluate(`(() => { const n = [...document.querySelectorAll('.settings-font-option')].find((x) => /Georgia/.test(x.textContent)); const r = n.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 } })()`)
  await mouse(sw, 'mouseMoved', option.x, option.y, { button: 'none' })
  await waitFor(async () => (await app.evaluate(`document.querySelector('.app').style.getPropertyValue('--font-write')`)).includes('Georgia'), 'hovered font in the main window')
  for (const type of ['keyDown', 'keyUp']) await sw.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await waitFor(async () => !(await app.evaluate(`document.querySelector('.app').style.getPropertyValue('--font-write')`)).includes('Georgia'), 'preview gone when the list closes')
  assert.equal((await settingsPages()).length, 1, 'Esc closed the font list, not the window')
  console.log('  ✓ font under the pointer previews in the document; Esc closes the list only')

  // 7. Opening again at 云同步 focuses the same window at that section.
  await app.evaluate(`window.api.openSettingsWindow('sync')`)
  await waitFor(async () => /云同步/.test(await activeNav(sw) || ''), 'sync section')
  assert.equal((await settingsPages()).length, 1, 'still one settings window')
  console.log('  ✓ opening again (云同步) focuses the same window at that section')

  // 8. Enable sync on the workspace folder from the window → 云空间 in main.
  await waitFor(() => sw.evaluate(`[...document.querySelectorAll('.sync-folder-name')].some((n) => n.textContent === '笔记')`), 'workspace folder listed in the window')
  await sw.evaluate(`[...document.querySelectorAll('.sync-folder-row')].find((r) => r.querySelector('.sync-folder-name')?.textContent === '笔记').querySelector('.settings-link-btn').click()`)
  await waitFor(() => app.evaluate(`[...document.querySelectorAll('.sidebar[data-variant="cloud"] .tree-row')].some((n) => n.textContent.includes('笔记'))`), '云空间 in the main window lists the folder')
  await sw.evaluate(`window.api.windowToMain('addFolder', { path: ${JSON.stringify(extra)} })`)
  await waitFor(() => app.evaluate(`[...document.querySelectorAll('.sidebar[data-variant="workspace"] .tree-row')].some((n) => n.textContent.includes('资料'))`), 'the folder joins the workspace')
  console.log('  ✓ 开启同步 in the window shows in 云空间; a folder from the window joins the workspace')

  // 9. A run started in the window skips the main window's unsaved document.
  const pm = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
  await app.evaluate(`(() => { const p = ${pm}.querySelector('p'); const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); ${pm}.focus() })()`)
  await app.send('Input.insertText', { text: '未保存' })
  await waitFor(() => app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`), 'dirty document')
  const traceFile = (await app.evaluate('window.api.getInputTraceInfo()'))?.path
  assert.ok(traceFile, 'trace file')
  const result = await sw.evaluate(`window.api.syncRun(${JSON.stringify(workspace)}, 'merge', {}).then(() => 'ran', (e) => 'error: ' + e.message)`)
  const collected = (await fs.readFile(traceFile, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.step === 'dirty-paths-collected').pop()
  if (!(collected && collected.count === 1)) console.log('  debug trace:', traceFile, (await fs.readFile(traceFile, 'utf8')).split('\n').filter((l) => /dirty|window"|sync/.test(l)).slice(-8).map((l) => l.slice(0, 200)).join('\n    '))
  assert.ok(collected && collected.count === 1, `main's unsaved document was collected for the run (${JSON.stringify(collected)}; run: ${result})`)
  await app.evaluate(`document.querySelector('.hm-save-fab').click()`)
  await waitFor(async () => (await fs.readFile(doc, 'utf8')).includes('未保存'), 'saved')
  console.log(`  ✓ a run from the window carries the main window's unsaved file (${collected.windows} window(s) asked; run: ${result})`)

  // 10. Esc closes the window; Cmd/Ctrl+W closes the window, not a tab; size remembered.
  await sw.evaluate(`document.activeElement?.blur?.()`)
  // The window closes on the key press: the release may find it gone.
  for (const type of ['keyDown', 'keyUp']) await sw.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => {})
  await waitFor(async () => (await settingsPages()).length === 0, 'Esc closes the window')
  sw = await openFromGear()
  await mainEval(`(() => { const { BrowserWindow } = require('electron'); const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('hmWindow=settings')); w.setBounds({ x: 120, y: 90, width: 900, height: 640 }) })()`)
  await sleep(700)
  const tabsBefore = await app.evaluate(`document.querySelectorAll('.tab').length`)
  await mainEval(`(() => { const { Menu, BrowserWindow } = require('electron'); const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('hmWindow=settings')); const find = (items) => { for (const i of items) { if (i.label === 'Close Tab') return i; const s = i.submenu && find(i.submenu.items); if (s) return s } }; find(Menu.getApplicationMenu().items).click(undefined, w, w.webContents) })()`)
  await waitFor(async () => (await settingsPages()).length === 0, 'Close Tab closes the settings window')
  assert.equal(await app.evaluate(`document.querySelectorAll('.tab').length`), tabsBefore, 'no document tab closed')
  sw = await openFromGear()
  const bounds = await mainEval(`(() => { const { BrowserWindow } = require('electron'); return BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('hmWindow=settings')).getNormalBounds() })()`)
  // Windows at a fractional scale rounds window bounds outwards by a few px
  // (CLAUDE.md, window position memory).
  assert.ok(Math.abs(bounds.width - 900) <= 4, `width remembered (${JSON.stringify(bounds)})`)
  assert.ok(Math.abs(bounds.height - 640) <= 4, `height remembered (${JSON.stringify(bounds)})`)
  console.log('  ✓ Esc and Close Tab close the window (no document tab closed); its size comes back')

  // 11. Off: the gear opens the Settings tab again.
  await nav(sw, /通用|General/)
  await waitFor(() => sw.evaluate(`Boolean(document.querySelector('[data-settings-group="window"]'))`), 'window group')
  await sw.evaluate(`document.querySelector('[data-settings-group="window"] .hm-toggle').click()`)
  await waitFor(async () => (await savedSettings()).settingsInNewWindow === false, 'setting saved off')
  await waitFor(() => app.evaluate(`(() => { document.querySelector(${JSON.stringify(settingsSelector)}).click(); return Boolean(document.querySelector('.settings-page')) })()`), 'Settings tab in the main window')
  console.log('  ✓ 在新窗口中打开设置 off: the gear opens the Settings tab')
  await app.evaluate(`localStorage.setItem('horsemd.settings.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('horsemd.settings.v1')), settingsInNewWindow: true }))`)

  // 12. Closing the main window closes the settings window.
  assert.equal((await settingsPages()).length, 1, 'the settings window is open')
  await mainEval(`(() => { const { BrowserWindow } = require('electron'); BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('hmWindow=')).close() })()`)
  // macOS keeps the app running with no window; Windows / Linux quit.
  await waitFor(async () => {
    try {
      return (await mainEval(`require('electron').BrowserWindow.getAllWindows().length`)) === 0
    } catch {
      return app.child.exitCode !== null || app.child.signalCode !== null
    }
  }, 'all windows closed')
  console.log('  ✓ closing the main window closes the settings window')

  console.log('PASS settings window: opens from the gear, appearance / live sliders / CSS / theme / hovered font reach the document, one window per section request, sync enable + workspace + unsaved files across windows, Esc / Close Tab, remembered size, off = tab, closes with main')
} finally {
  await stopBuiltElectron(app, { removeProfile: true })
  await fs.rm(root, { recursive: true, force: true })
}
