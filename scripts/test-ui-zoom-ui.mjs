// 界面缩放 (Settings › 外观; user report 2026-12-18: everything too small on a
// 32-inch 4K screen). Covers:
//   1. 100 % by default: the page is as wide as the window, as before;
//   2. the list in Settings zooms every window at once (main, settings, a
//      secondary one), the document stays the size it was on screen;
//   3. View › Zoom In / Zoom Out / Actual Size change the same setting in
//      whatever window they are chosen, and stop at the ends;
//   4. what does not scale by itself: macOS's traffic lights stay centred in
//      the top bar with their room beside them; 复制图片 hits the picture;
//      the tab bar's place on the screen (tab tear-off) is right;
//   5. the biggest size in the smallest window: the top bar's buttons and the
//      list in Settings can still be reached (the way back);
//   6. exports are the same at any size: PNG width and height, PDF pages;
//   7. kept after a restart, in place before anything is drawn;
//   8. a zoom made with the View menu before the setting existed is kept.
// SHOTS=<dir>: screenshots. Windows stay hidden (background test mode).
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { connectCdp } from './lib/cdp.mjs'
// Electron 44+: the clipboard's methods return promises; an image is read as a Blob.
const CLIP_IMAGE_SIZE = `(async () => { const { nativeImage } = require('electron'); const items = await clipboard.read(); const item = items.find((i) => i.types.some((t) => t.startsWith('image/'))); if (!item) return { width: 0, height: 0 }; const blob = await item.getType(item.types.find((t) => t.startsWith('image/'))); return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize() })()`

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const SHOTS = process.env.SHOTS || ''
const isMac = process.platform === 'darwin'
const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-ui-zoom-'))
const profileDir = join(root, 'profile')
const docs = ['甲', '乙'].map((name) => join(root, `${name}.md`))
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150"><rect width="300" height="150" fill="red"/></svg>'
await fs.writeFile(join(root, 'red.svg'), SVG)
await fs.writeFile(docs[0], `# 甲\n\n第一段正文。\n\n![红](red.svg)\n\n${'一段普通的文字，用来撑开页面。'.repeat(12)}\n`)
await fs.writeFile(docs[1], '# 乙\n\n乙的正文。\n')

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

async function launch(paths = []) {
  const inspectPort = 9300 + Math.floor(Math.random() * 150)
  const port = 9500 + Math.floor(Math.random() * 200)
  const app = await launchBuiltElectron({ profileDir, cleanProfile: false, port, settingsWindow: true, appArgs: [...paths, `--inspect=${inspectPort}`] })
  app.port = port
  app.mainEval = async (expression) => {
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
  // Runs `body` in main with `w` = the window of that role.
  app.inWindow = (role, body) => app.mainEval(`(async () => {
    const { BrowserWindow, Menu, clipboard } = require('electron')
    const roleOf = (x) => (/hmWindow=(\\w+)/.exec(x.webContents.getURL()) || [])[1] || 'main'
    const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && /index\\.html/.test(x.webContents.getURL()) && roleOf(x) === ${JSON.stringify(role)})
    ${body}
  })()`)
  app.menu = (role, id) => app.inWindow(role, `Menu.getApplicationMenu().getMenuItemById(${JSON.stringify(id)}).click(undefined, w, w.webContents); return true`)
  app.page = async (role) => {
    const match = (t) => t.type === 'page' && t.url.includes(`hmWindow=${role}`)
    return connectCdp({ port, attempts: 40, match })
  }
  return app
}
const shot = async (cdp, name) => {
  if (!SHOTS) return
  await fs.mkdir(SHOTS, { recursive: true })
  const reply = await cdp.send('Page.captureScreenshot', { format: 'png' })
  const data = reply.data || reply.result.data
  await fs.writeFile(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
}
// The window's width in its own px / the page's width in CSS px = the zoom.
const zoomOf = async (app, role, cdp) => {
  const width = await app.inWindow(role, 'return w.getContentSize()[0]')
  return Math.round(width / await cdp.evaluate('innerWidth') * 100)
}
async function waitZoom(app, role, cdp, percent) {
  let now
  await waitFor(async () => Math.abs((now = await zoomOf(app, role, cdp)) - percent) <= 1, `${role} at ${percent} %`)
    .catch((error) => { throw new Error(`${error.message}, is at ${now} %`) })
}
const saved = (cdp) => cdp.evaluate(`JSON.parse(localStorage.getItem('horsemd.settings.v1')).uiZoom`)
// The paragraph's size ON SCREEN (CSS px × zoom): 界面缩放 leaves the document
// at its own size (test:ui-zoom-document-ui measures the rest).
const fontSize = (cdp) => cdp.evaluate(`(() => {
  const z = Number(getComputedStyle(document.documentElement).getPropertyValue('--hm-ui-zoom')) || 1
  return Math.round(parseFloat(getComputedStyle([...document.querySelectorAll('.ProseMirror p')].find((n) => n.offsetParent)).fontSize) * z * 100) / 100
})()`)
const pick = (cdp, percent) => cdp.evaluate(`(() => {
  const select = document.querySelector('.settings-ui-zoom')
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '${percent}')
  select.dispatchEvent(new Event('change', { bubbles: true }))
})()`)
const ready = (cdp) => waitFor(() => cdp.evaluate(`Boolean([...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)?.pmViewDesc)`), 'editor', 20000)

async function checkTopBar(app, role, cdp, percent) {
  const bar = await cdp.evaluate(`(() => {
    const bar = document.querySelector('.topbar, .hm-settings-window-bar')
    return { height: bar.getBoundingClientRect().height, pad: parseFloat(getComputedStyle(bar).paddingLeft) }
  })()`)
  if (!isMac) return
  const at = await app.inWindow(role, 'return w.getWindowButtonPosition()')
  const height = bar.height * percent / 100
  assert.ok(Math.abs(at.y + 6 - height / 2) <= 1, `${role} ${percent} %: lights centred (y ${at.y} in ${height})`)
  assert.ok(Math.abs(bar.pad * percent / 100 - 80) < 1, `${role} ${percent} %: 80 px for the lights (${bar.pad * percent / 100})`)
}

// A PNG and a PDF of the same snapshot; what a file says about its size.
async function exportSizes(app, name) {
  const file = join(root, `${name}.png`)
  await app.mainEval(`(() => { require('electron').dialog.showSaveDialog = async () => ({ canceled: false, filePath: ${JSON.stringify(file)} }); return true })()`)
  const result = await app.evaluate(`(async () => {
    const source = { html: '<h1>导出</h1>' + '<p>一段导出的文字，看看宽高会不会变。</p>'.repeat(90), headings: [], title: '导出', images: [] }
    const preview = await window.api.previewHTML(source, '导出', { contentWidth: 'standard' }, null, 'image')
    const image = await window.api.exportImage(preview.token, { scale: 2 })
    const pdf = await window.api.previewPDF(source, '导出', {}, null)
    const bytes = pdf.data || pdf.bytes || pdf.buffer
    return { preview: Object.keys(preview), image, pdfKeys: Object.keys(pdf), pdf: bytes ? new TextDecoder('latin1').decode(bytes) .match(/\\/Type ?\\/Page\\b/g)?.length : null }
  })()`)
  const png = await fs.readFile(file).catch(() => { throw new Error(`no PNG: ${JSON.stringify(result)}`) })
  assert.ok(result.pdf > 1, `PDF pages: ${JSON.stringify(result)}`)
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20), pages: result.pdf }
}

let app = await launch(docs)
try {
  await ready(app)
  await app.evaluate(`[...document.querySelectorAll('.tab')].find((n) => n.textContent.includes('甲')).click()`)
  // 1
  await waitZoom(app, 'main', app, 100)
  assert.equal(await saved(app), 100)
  await checkTopBar(app, 'main', app, 100)
  const docFont = await fontSize(app)
  const before = await exportSizes(app, 'at-100')
  await shot(app, 'main-100')

  // 2
  await app.evaluate(`[...document.querySelectorAll('.tab')].find((n) => n.textContent.includes('乙')).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 20 }))`)
  await waitFor(() => app.evaluate(`(() => { const b = [...document.querySelectorAll('button, [role=menuitem]')].find((n) => /移到新窗口|Move to New Window/i.test(n.textContent)); b?.click(); return Boolean(b) })()`), '移到新窗口')
  const second = await app.page('secondary')
  await ready(second)
  await app.evaluate(`window.api.openSettingsWindow ? window.api.openSettingsWindow('appearance') : document.querySelector('.activity-bar [aria-label*="设置"], .activity-bar [title*="设置"]').click()`)
  const settings = await app.page('settings')
  await waitFor(() => settings.evaluate(`Boolean(document.querySelector('.settings-nav-item'))`), 'settings')
  await settings.evaluate(`[...document.querySelectorAll('.settings-nav-item')].find((n) => /外观|Appearance/.test(n.textContent)).click()`)
  await waitFor(() => settings.evaluate(`document.querySelector('.settings-ui-zoom')?.value === '100'`), 'the list says 100 %')
  await shot(settings, 'settings-100')
  await pick(settings, 150)
  for (const [role, cdp] of [['main', app], ['secondary', second], ['settings', settings]]) {
    await waitZoom(app, role, cdp, 150)
    await checkTopBar(app, role, cdp, 150)
  }
  assert.equal(await fontSize(app), docFont, 'the document keeps its size on screen')
  await shot(app, 'main-150')
  await shot(settings, 'settings-150')
  await shot(second, 'secondary-150')

  // 4
  await app.inWindow('main', 'clipboard.clear()')
  const corner = await app.evaluate(`(() => {
    const image = [...document.querySelectorAll('.ProseMirror img')].find((n) => n.offsetParent && n.naturalWidth)
    image.scrollIntoView({ block: 'center' })
    const r = image.getBoundingClientRect()
    // Not the corner: the resize handle lies over it.
    const p = { x: r.right - 40, y: r.top + 30 }
    return { ...p, picture: document.elementFromPoint(p.x, p.y) === image, unscaled: document.elementFromPoint(p.x / 1.5, p.y / 1.5) === image }
  })()`)
  assert.ok(corner.picture && !corner.unscaled, `a point only right when scaled: ${JSON.stringify(corner)}`)
  await sleep(300)
  await app.evaluate(`window.api.imageCopyAt(${corner.x}, ${corner.y})`)
  await waitFor(() => app.inWindow('main', 'return ' + CLIP_IMAGE_SIZE.replace(/\.getSize\(\) \}\)\(\)$/, '.getSize().width > 0 })()')), '复制图片 at 150 %')

  const strip = await app.evaluate('({ inner: innerWidth, outer: outerWidth })')
  assert.ok(Math.abs(strip.outer / strip.inner - 1.5) < 0.02, `tab-transfer reads the zoom: ${JSON.stringify(strip)}`)

  // 3
  await app.menu('main', 'view.zoomIn')
  await waitZoom(app, 'settings', settings, 175)
  assert.equal(await settings.evaluate(`document.querySelector('.settings-ui-zoom').value`), '175')
  await app.menu('secondary', 'view.zoomOut')
  await waitZoom(app, 'main', app, 150)
  await app.menu('settings', 'view.zoomReset')
  for (const [role, cdp] of [['main', app], ['secondary', second], ['settings', settings]]) await waitZoom(app, role, cdp, 100)
  for (let i = 0; i < 4; i += 1) await app.menu('main', 'view.zoomOut')
  await waitZoom(app, 'secondary', second, 80)
  await sleep(300)
  assert.equal(await saved(app), 80, 'stops at the smallest')
  await checkTopBar(app, 'main', app, 80)
  await shot(app, 'main-80')

  // 5
  await pick(settings, 200)
  await waitZoom(app, 'main', app, 200)
  const mainSize = await app.inWindow('main', 'const s = w.getSize(); w.setSize(...w.getMinimumSize()); return s')
  await app.inWindow('settings', 'w.setSize(...w.getMinimumSize())')
  await sleep(600)
  const reach = (cdp, selector) => cdp.evaluate(`(() => {
    const list = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((n) => n.offsetParent)
    return list.map((n) => {
      n.scrollIntoView({ block: 'center' })
      const r = n.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return { name: n.title || n.getAttribute('aria-label') || n.className, ok: Boolean(hit) && (n.contains(hit) || hit.contains(n)), x: Math.round(r.left), right: Math.round(r.right), inner: innerWidth }
    })
  })()`)
  await shot(app, 'main-200-min')
  await shot(settings, 'settings-200-min')
  const list = await reach(settings, '.settings-ui-zoom')
  assert.ok(list.length === 1 && list[0].ok && list[0].right <= list[0].inner, `the list can be reached: ${JSON.stringify(list)}`)
  const bar = await reach(app, '.topbar button:not(.tab-close)')
  assert.ok(bar.length >= 4 && bar.every((b) => b.ok), `top bar buttons: ${JSON.stringify(bar)}`)
  await app.inWindow('main', `w.setSize(${mainSize.join(',')})`)
  await shot(app, 'main-200')

  // 6
  const after = await exportSizes(app, 'at-200')
  assert.deepEqual(after, before, 'exports do not follow the interface')
  await waitZoom(app, 'main', app, 200)

  // 7
  await pick(settings, 130)
  await waitZoom(app, 'main', app, 130)
  await sleep(800)
  await stopBuiltElectron(app)
  app = await launch()
  await ready(app)
  await waitZoom(app, 'main', app, 130)
  await app.send('Page.enable')
  await app.send('Page.addScriptToEvaluateOnNewDocument', { source: 'globalThis.__hmWidthAtStart = []; addEventListener("DOMContentLoaded", () => __hmWidthAtStart.push(innerWidth))' })
  await app.inWindow('main', 'w.webContents.setZoomFactor(1); w.webContents.reload(); return true')
  await sleep(1500)
  await ready(app)
  const widths = await app.evaluate('[...__hmWidthAtStart, innerWidth]')
  assert.equal(widths[0], widths[1], `zoomed before the page is drawn: ${widths}`)
  await waitZoom(app, 'main', app, 130)

  // 8: an older version's profile: no setting, the window zoomed by the menu.
  await app.evaluate(`(() => {
    const s = JSON.parse(localStorage.getItem('horsemd.settings.v1')); delete s.uiZoom
    Storage.prototype.setItem = () => {}
    localStorage['horsemd.settings.v1'] = JSON.stringify(s)
  })()`)
  await app.inWindow('main', 'w.webContents.setZoomLevel(1); return true') // 120 %
  await app.evaluate('window.api.flushStorage()')
  await sleep(1000)
  // A real quit: Chromium writes its own zoom list then (the kill that ends a
  // test is a TerminateProcess on Windows).
  await app.mainEval(`(() => { const { app } = require('electron'); setTimeout(() => app.quit(), 50); return true })()`)
  await waitFor(() => app.child.exitCode !== null || app.child.signalCode !== null, 'the app quits')
  await stopBuiltElectron(app)
  app = await launch()
  await ready(app)
  await waitZoom(app, 'main', app, 120)
  assert.equal(await waitFor(() => saved(app), 'kept as the setting'), 120)
  console.log('PASS ui zoom', JSON.stringify(before))
} finally {
  await stopBuiltElectron(app).catch(() => {})
  await fs.rm(root, { recursive: true, force: true }).catch(() => {})
}
