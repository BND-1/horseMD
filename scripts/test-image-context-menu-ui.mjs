// Right-click on an image (Typora parity; user request 2026-12-01): the
// editor context menu gets 复制图片 / 复制图片路径 (链接) / 打开图片位置 /
// 用默认应用打开 (在浏览器中打开) / 图片另存为… above 复制. Real right
// clicks and real clicks on the items; the system clipboard is read and the
// save dialog / shell calls are replaced through the main-process inspector.
//   1. a local image: the picture reaches the clipboard at its own size, its
//      native path, Finder / Explorer selects it, the default app opens it,
//      另存为 writes the same bytes;
//   2. a missing local image: 复制图片 is disabled, 打开图片位置 says the
//      file is not there;
//   3. a web image (local server): its URL, the browser, a download;
//   4. an inline <svg> (a data: image): copy and save as .svg, no path items;
//   5. reading mode keeps the image group (without 上传图片); the document
//      never turns dirty.
// SHOT=<file.png> saves the local image's menu.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import { deflateSync } from 'node:zlib'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A w×h PNG of one colour.
function png(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (buf) => { let c = 0xffffffff; for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body))
    return Buffer.concat([len, body, sum])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'horsemd-image-menu-')))
const assets = join(root, '图片 素材')
await fs.mkdir(assets)
const localPng = png(160, 90, [200, 107, 53])
const webPng = png(120, 80, [74, 144, 217])
const localPath = join(assets, '本地 图.png')
await fs.writeFile(localPath, localPng)
const saveDir = join(root, 'saved')
await fs.mkdir(saveDir)

const server = http.createServer((req, res) => {
  if (req.url === '/pics/web.png') { res.writeHead(200, { 'content-type': 'image/png', 'access-control-allow-origin': '*' }); res.end(webPng); return }
  res.writeHead(404); res.end()
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const webUrl = `http://127.0.0.1:${server.address().port}/pics/web.png`

const doc = join(root, 'images.md')
await fs.writeFile(doc, [
  '# 图片右键',
  '',
  '![本地](<图片 素材/本地 图.png>)',
  '',
  '![缺失](assets/missing.png)',
  '',
  `![网络](${webUrl})`,
  '',
  '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"><rect width="90" height="60" fill="#3a7"/></svg>',
  '',
  '尾段。',
  ''
].join('\n'))

const inspectPort = 9390 + Math.floor(Math.random() * 40)
async function mainEval(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  if (reply.result?.exceptionDetails) throw new Error(JSON.stringify(reply.result.exceptionDetails))
  return reply.result?.result?.value
}

async function waitFor(check, label, timeout = 15000) {
  const start = Date.now()
  let last
  while (Date.now() - start < timeout) {
    last = await check()
    if (last) return last
    await sleep(100)
  }
  throw new Error(`timeout: ${label}`)
}

const app = await launchBuiltElectron({
  profileDir: join(root, 'profile'),
  port: 9700 + Math.floor(Math.random() * 200),
  appArgs: [doc, `--inspect=${inspectPort}`, '--horsemd-input-trace']
})
const visible = `[...document.querySelectorAll('.milkdown .ProseMirror')].find((n) => n.offsetParent)`
const imageRect = (alt) => app.evaluate(`(() => {
  const editor = ${visible}
  const want = ${JSON.stringify(alt)}
  const match = (src) => want === 'svg' ? src.startsWith('data:image/svg')
    : want === '本地' ? decodeURIComponent(src).endsWith('/本地 图.png')
    : want === '缺失' ? src.endsWith('/assets/missing.png')
    : src === ${JSON.stringify(webUrl)}
  const img = [...editor.querySelectorAll('img')].find((i) => match(i.currentSrc || i.src || ''))
  if (!img) return null
  img.scrollIntoView({ block: 'center' })
  const r = img.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, loaded: img.complete && img.naturalWidth > 0, src: img.currentSrc || img.src }
})()`)
const mouse = async (point, button, types) => {
  for (const type of types) await app.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button, clickCount: 1 })
}
const menuItems = () => app.evaluate(`[...document.querySelectorAll('.block-ctxmenu [data-image-menu]')].map((b) => ({ action: b.dataset.imageMenu, label: b.querySelector('.block-menu-name')?.textContent.trim(), disabled: b.disabled }))`)
const openMenu = async (alt) => {
  await app.evaluate(`document.querySelector('.menu-backdrop')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
  const at = await waitFor(async () => { const r = await imageRect(alt); return r && r.w > 4 ? r : null }, `${alt} image on screen`)
  await sleep(150)
  const again = await imageRect(alt)
  await mouse(again, 'none', ['mouseMoved'])
  await mouse(again, 'right', ['mousePressed', 'mouseReleased'])
  await waitFor(() => app.evaluate(`Boolean(document.querySelector('.block-ctxmenu'))`), `${alt}: context menu`)
  return { at, items: await menuItems() }
}
const pick = async (action) => {
  const r = await app.evaluate(`(() => { const b = document.querySelector('.block-ctxmenu [data-image-menu="${action}"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  assert.ok(r, `menu item ${action}`)
  await mouse(r, 'left', ['mouseMoved', 'mousePressed', 'mouseReleased'])
  await waitFor(() => app.evaluate(`!document.querySelector('.block-ctxmenu')`), `${action}: menu closed`)
}
const toasts = () => app.evaluate('window.__hmToasts.splice(0)')
// Electron 44+: the clipboard's methods return promises; an image is read as a Blob.
const CLIP_IMAGE_SIZE = `(async () => { const { nativeImage } = require('electron'); const items = await clipboard.read(); const item = items.find((i) => i.types.some((t) => t.startsWith('image/'))); if (!item) return { width: 0, height: 0 }; const blob = await item.getType(item.types.find((t) => t.startsWith('image/'))); return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize() })()`
const clipboard = (expr) => mainEval(`(async () => { const { clipboard } = require('electron'); return await ${expr} })()`)
const shellCalls = () => mainEval('globalThis.__hmTestShellCalls.splice(0)')

let saveTarget = ''
const setSaveTarget = async (name) => {
  saveTarget = join(saveDir, name)
  await mainEval(`(() => { const { dialog } = require('electron'); globalThis.__hmSaveAsked = []; dialog.showSaveDialog = async (_w, opts) => { globalThis.__hmSaveAsked.push(opts.defaultPath); return { canceled: false, filePath: ${JSON.stringify(saveTarget)} } }; return true })()`)
}

try {
  await waitFor(() => app.evaluate(`Boolean(${visible}?.textContent.includes('尾段'))`), 'document open')
  await app.evaluate(`(() => { window.__hmToasts = []; window.addEventListener('hm:toast', (e) => window.__hmToasts.push(typeof e.detail === 'string' ? e.detail : e.detail?.msg)) })()`)
  await waitFor(async () => (await imageRect('本地'))?.loaded && (await imageRect('网络'))?.loaded, 'images loaded')
  await shellCalls()

  // 1. Local image.
  let { items } = await openMenu('本地')
  // + 上传图片 / 上传所有本地图片 (#196: two local images here; test:image-upload-local-ui).
  assert.deepEqual(items.map((i) => i.action), ['copy', 'copyPath', 'reveal', 'open', 'saveAs', 'upload', 'uploadAll'], 'local image: the five items + upload')
  assert.deepEqual(items.map((i) => i.label), ['复制图片', '复制图片路径', '打开图片位置', '用默认应用打开', '图片另存为…', '上传图片', '上传所有本地图片'])
  assert.ok(items.every((i) => !i.disabled), 'local image: all enabled')
  if (process.env.SHOT) {
    const shot = await app.send('Page.captureScreenshot', { format: 'png' })
    await fs.writeFile(process.env.SHOT, Buffer.from(shot.data ?? shot.result?.data ?? '', 'base64'))
  }
  assert.ok(await app.evaluate(`Boolean(document.querySelector('.block-ctxmenu [data-context-copy]'))`), '复制 still there')
  await clipboard('(clipboard.clear(), true)')
  await pick('copy')
  const localSize = await waitFor(async () => { const s = await clipboard(CLIP_IMAGE_SIZE); return s.width ? s : null }, 'image on the clipboard')
  assert.deepEqual(localSize, { width: 160, height: 90 }, 'the picture at its own size')
  assert.ok((await toasts()).includes('已复制图片'))
  console.log('  ✓ local: 复制图片 → clipboard 160×90')

  await openMenu('本地'); await pick('copyPath')
  await waitFor(async () => (await clipboard('clipboard.readText()')) === localPath, 'path on the clipboard')
  console.log(`  ✓ local: 复制图片路径 → ${localPath}`)

  await openMenu('本地'); await pick('reveal')
  await waitFor(async () => (await mainEval('globalThis.__hmTestShellCalls.slice()')).includes(`reveal:${localPath}`), 'revealed')
  await shellCalls()
  console.log('  ✓ local: 打开图片位置 → Finder / Explorer selects the file')

  await openMenu('本地'); await pick('open')
  await waitFor(async () => (await mainEval('globalThis.__hmTestShellCalls.slice()')).includes(`path:${localPath}`), 'opened in the default app')
  await shellCalls()
  console.log('  ✓ local: 用默认应用打开')

  await setSaveTarget('另存 本地.png')
  await openMenu('本地'); await pick('saveAs')
  await waitFor(async () => (await fs.readFile(saveTarget).catch(() => null))?.equals(localPng), 'saved copy')
  const asked = await mainEval('globalThis.__hmSaveAsked.slice()')
  assert.match(asked[0], /本地 图\.png$/, `the dialog proposes the image's name: ${asked[0]}`)
  console.log('  ✓ local: 图片另存为… → same bytes, proposed name = the image name')

  // 2. Missing image.
  ;({ items } = await openMenu('缺失'))
  assert.equal(items.find((i) => i.action === 'copy').disabled, true, 'missing: 复制图片 disabled')
  await toasts()
  await pick('reveal')
  const missingToast = await waitFor(async () => (await app.evaluate('window.__hmToasts.slice()')).find((m) => /找不到图片文件/.test(m)), 'missing toast')
  assert.match(missingToast, /assets[\\/]missing\.png/)
  assert.deepEqual(await shellCalls(), [], 'nothing revealed')
  await toasts()
  console.log(`  ✓ missing: 复制图片 disabled; 打开图片位置 → 「${missingToast}」`)

  // 3. Web image.
  ;({ items } = await openMenu('网络'))
  assert.deepEqual(items.map((i) => i.label), ['复制图片', '复制图片链接', '在浏览器中打开', '图片另存为…'], 'web image items')
  await pick('copyPath')
  await waitFor(async () => (await clipboard('clipboard.readText()')) === webUrl, 'URL on the clipboard')
  await openMenu('网络'); await pick('open')
  await waitFor(async () => (await mainEval('globalThis.__hmTestShellCalls.slice()')).includes(`url:${webUrl}`), 'opened in the browser')
  await shellCalls()
  await clipboard('(clipboard.clear(), true)')
  await openMenu('网络'); await pick('copy')
  const webSize = await waitFor(async () => { const s = await clipboard(CLIP_IMAGE_SIZE); return s.width ? s : null }, 'web image on the clipboard')
  assert.deepEqual(webSize, { width: 120, height: 80 })
  await setSaveTarget('web.png')
  await openMenu('网络'); await pick('saveAs')
  await waitFor(async () => (await fs.readFile(saveTarget).catch(() => null))?.equals(webPng), 'downloaded copy')
  console.log('  ✓ web: 复制图片链接 / 在浏览器中打开 / 复制图片 120×80 / 另存为 downloads the same bytes')

  // 4. Inline SVG (data: image).
  ;({ items } = await openMenu('svg'))
  assert.deepEqual(items.map((i) => i.action), ['copy', 'copyPath', 'saveAs'], 'svg items')
  assert.equal(items.find((i) => i.action === 'copyPath').disabled, true, 'no path for a data: image')
  await clipboard('(clipboard.clear(), true)')
  await pick('copy')
  await waitFor(async () => (await clipboard(CLIP_IMAGE_SIZE)).width > 0, 'svg on the clipboard')
  await setSaveTarget('inline.svg')
  await openMenu('svg'); await pick('saveAs')
  const svgText = await waitFor(async () => (await fs.readFile(saveTarget, 'utf8').catch(() => '')).includes('<svg') && fs.readFile(saveTarget, 'utf8'), 'svg saved')
  assert.match(await svgText, /<rect[^>]*fill="#3a7"/)
  const svgAsked = await mainEval('globalThis.__hmSaveAsked.slice()')
  assert.match(svgAsked[0], /image\.svg$/, `an inline svg is proposed as image.svg: ${svgAsked[0]}`)
  console.log('  ✓ inline svg: 复制图片, 另存为 image.svg; no path / location items')

  // 5. Reading mode keeps the group; the document stayed clean.
  await app.evaluate(`document.querySelector('.menu-backdrop')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
  await app.evaluate(`(() => {
    const key = 'horsemd.settings.v1'
    const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), readingMode: true })
    localStorage.setItem(key, next)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
  })()`)
  await waitFor(() => app.evaluate(`${visible}?.getAttribute('contenteditable') === 'false'`), 'reading mode')
  ;({ items } = await openMenu('本地'))
  assert.deepEqual(items.map((i) => i.action), ['copy', 'copyPath', 'reveal', 'open', 'saveAs'], 'reading mode: image group (no upload)')
  await pick('reveal')
  await waitFor(async () => (await mainEval('globalThis.__hmTestShellCalls.slice()')).includes(`reveal:${localPath}`), 'revealed in reading mode')
  const dirty = await app.evaluate(`Boolean(document.querySelector('.tab-close.dirty, .hm-save-fab'))`)
  assert.equal(dirty, false, 'the document is not dirty')
  assert.equal(await fs.readFile(doc, 'utf8').then((t) => t.includes('图片 素材/本地 图.png')), true, 'the file is untouched')
  console.log('  ✓ reading mode: the image group stays; document clean')
} finally {
  await stopBuiltElectron(app).catch(() => {})
  server.close()
  await fs.rm(root, { recursive: true, force: true }).catch(() => {})
}
console.log('PASS image context menu: copy image / path / location / default app / save as for local, web and inline-svg images; missing file explained; reading mode too')
