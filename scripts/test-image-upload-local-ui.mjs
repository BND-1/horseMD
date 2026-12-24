// #196: images already in a document go to the image host (Typora: right-
// click an image › Upload Image; Format › Image › Upload All Local Images).
// Real app, real right-clicks, a stand-in PicGo server (the app's server
// upload: a temp-file path in {list}):
//   0. no image host set: 上传图片 says so (with 打开设置), nothing changes;
//   1. 上传图片 on an inline image: only that image's src becomes the URL —
//      the saved file differs from the original at exactly that link;
//   2. 上传所有本地图片: every local image (an image block twice = uploaded
//      once, <img src> in raw HTML), web images untouched, a missing file
//      reported, the rest replaced; ONE undo step takes them back;
//   3. saved bytes = the original with only the URLs changed; the local
//      files are still there;
//   4. the command palette's 上传所有本地图片 runs the same (here: only the
//      missing file is left → reported, nothing uploaded);
//   5. reading mode offers no upload.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { pressKey } from './lib/human-input.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const MOD = process.platform === 'darwin' ? 4 : 2

const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'horsemd-upload-local-')))
await fs.mkdir(join(root, 'assets'))
for (const name of ['a.png', 'b.png', 'c.png']) await fs.writeFile(join(root, 'assets', name), PNG)

// Stand-in PicGo app server: reads the file it is given, answers its URL on
// this server (so the uploaded images load), serves those images.
const uploads = []
const server = http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/upload') {
    let body = ''
    for await (const chunk of req) body += chunk
    try {
      const { list } = JSON.parse(body)
      const bytes = await fs.readFile(list[0])
      uploads.push({ name: basename(list[0]), size: bytes.length })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ success: true, result: [`${base}/img/${encodeURIComponent(basename(list[0]))}`] }))
    } catch (error) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ success: false, message: String(error.message) }))
    }
    return
  }
  if (req.url.startsWith('/img/')) { res.writeHead(200, { 'content-type': 'image/png' }); res.end(PNG); return }
  res.writeHead(404); res.end()
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const urlOf = (name) => `${base}/img/${name}`
// The editor shows a relative image as its resolved file: URL.
const local = (name) => (src) => Boolean(src) && (src === `assets/${name}` || (src.startsWith('file:') && src.endsWith(`/assets/${name}`)))

const doc = join(root, '上传.md')
const original = [
  '# 上传本地图片',
  '',
  '![a](assets/a.png)',
  '',
  '正文 ![b](assets/b.png) 继续。',
  '',
  `![web](${base}/img/web.png)`,
  '',
  '<img src="assets/c.png" width="40">',
  '',
  '![a again](assets/a.png)',
  '',
  '![missing](assets/missing.png)',
  '',
  '尾段。',
  ''
].join('\n')
await fs.writeFile(doc, original)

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
  appArgs: [doc, '--horsemd-input-trace']
})
const visible = `[...document.querySelectorAll('.milkdown .ProseMirror')].find((n) => n.offsetParent)`
// The n-th <img> whose src ends with `tail`.
const imageAt = (tail, nth = 0) => app.evaluate(`(() => {
  const img = [...${visible}.querySelectorAll('img')].filter((i) => (i.getAttribute('src') || '').endsWith(${JSON.stringify(tail)}))[${nth}]
  if (!img) return null
  img.scrollIntoView({ block: 'center' })
  const r = img.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }
})()`)
const srcs = () => app.evaluate(`[...${visible}.querySelectorAll('img')].map((i) => i.getAttribute('src'))`)
const mouse = async (point, button, types) => {
  for (const type of types) await app.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button, clickCount: 1 })
}
const menuActions = () => app.evaluate(`[...document.querySelectorAll('.block-ctxmenu [data-image-menu]')].map((b) => b.dataset.imageMenu)`)
const openMenu = async (tail, nth = 0) => {
  await app.evaluate(`document.querySelector('.menu-backdrop')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
  await waitFor(async () => (await imageAt(tail, nth))?.w > 0, `image ${tail} on screen`)
  await sleep(150)
  const at = await imageAt(tail, nth)
  await mouse(at, 'none', ['mouseMoved'])
  await mouse(at, 'right', ['mousePressed', 'mouseReleased'])
  try {
    await waitFor(() => app.evaluate(`Boolean(document.querySelector('.block-ctxmenu'))`), `${tail}: context menu`, 5000)
  } catch (error) {
    console.log('DEBUG', JSON.stringify(await app.evaluate(`(() => { const e = document.elementFromPoint(${at.x}, ${at.y}); return { at: ${JSON.stringify(at)}, tag: e?.tagName, cls: String(e?.className || '').slice(0, 80), parent: String(e?.parentElement?.className || '').slice(0, 80), toasts: [...document.querySelectorAll('.hm-toast')].map((t) => t.textContent.slice(0, 60)) } })()`)))
    if (process.env.SHOT) { const shot = await app.send('Page.captureScreenshot', { format: 'png' }); await fs.writeFile(process.env.SHOT, Buffer.from(shot.data ?? shot.result?.data ?? '', 'base64')) }
    throw error
  }
  return menuActions()
}
const pick = async (action) => {
  const r = await app.evaluate(`(() => { const b = document.querySelector('.block-ctxmenu [data-image-menu="${action}"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  assert.ok(r, `menu item ${action}`)
  await mouse(r, 'left', ['mouseMoved', 'mousePressed', 'mouseReleased'])
  await waitFor(() => app.evaluate(`!document.querySelector('.block-ctxmenu')`), `${action}: menu closed`)
}
const toasts = () => app.evaluate('window.__hmToasts.slice()')
const dirty = () => app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`)
const save = async () => {
  await waitFor(dirty, 'tab dirty')
  await app.evaluate(`document.querySelector('.hm-save-fab').click()`)
  await waitFor(async () => !(await dirty()), 'saved')
}
const setUploadCommand = async (command) => {
  await app.evaluate(`(() => {
    const key = 'horsemd.settings.v1'
    const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), imageUploadCommand: ${JSON.stringify(command)} })
    localStorage.setItem(key, next)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
  })()`)
  await sleep(500)
}
const caretInLastParagraph = async () => {
  // At the line's start: an installed older app (Windows run) shows its update
  // card over the right side of the document.
  const at = await app.evaluate(`(() => { const p = [...${visible}.querySelectorAll('p')].find((n) => n.textContent.includes('尾段')); p.scrollIntoView({ block: 'center' }); const r = p.getBoundingClientRect(); return { x: r.left + 4, y: r.top + r.height / 2 } })()`)
  await mouse(at, 'left', ['mouseMoved', 'mousePressed', 'mouseReleased'])
  await sleep(200)
}

try {
  await waitFor(() => app.evaluate(`Boolean(${visible}?.textContent.includes('尾段'))`), 'document open')
  await app.evaluate(`(() => { window.__hmToasts = []; window.addEventListener('hm:toast', (e) => window.__hmToasts.push(typeof e.detail === 'string' ? e.detail : e.detail?.msg)) })()`)
  // An installed older app (HM_TEST_APP_EXE) prompts for its update: close it.
  await app.evaluate(`document.querySelector('.update-toast-close')?.click()`)

  // 0. No image host.
  let actions = await openMenu('assets/b.png')
  assert.deepEqual(actions.slice(-2), ['upload', 'uploadAll'], `local image: upload items (${actions})`)
  await pick('upload')
  await waitFor(async () => (await toasts()).some((m) => /设置 › 文件与图片/.test(m)), 'no-command toast')
  assert.ok(await app.evaluate(`[...document.querySelectorAll('.hm-toast-action')].some((b) => b.textContent.includes('打开设置'))`), '打开设置 button')
  assert.equal(await app.evaluate(`document.querySelector('.hm-toast .hm-alert-title')?.textContent`), '还没有设置图床', 'card title')
  // 打开设置 opens Settings at 文件与图片 and closes the card (the test
  // profile opens Settings as a tab).
  await app.evaluate(`document.querySelector('.hm-toast-action').click()`)
  await waitFor(() => app.evaluate(`!document.querySelector('.hm-toast.has-action') && [...document.querySelectorAll('.settings-nav-item')].some((b) => /active|current/.test(b.className) && b.textContent.includes('文件与图片'))`), 'settings at 文件与图片')
  await app.evaluate(`[...document.querySelectorAll('.tab')].find((t) => t.textContent.includes('上传.md'))?.click()`)
  await waitFor(() => app.evaluate(`Boolean(${visible}?.textContent.includes('尾段'))`), 'back to the document')
  assert.equal(await dirty(), false, 'nothing changed')
  assert.equal(uploads.length, 0)
  console.log('  ✓ no image host: says so with 打开设置; nothing changed')

  // 1. One image.
  await setUploadCommand(`${base}/upload`)
  await openMenu('assets/b.png')
  await pick('upload')
  await waitFor(async () => (await srcs()).includes(urlOf('b.png')), 'b replaced')
  assert.deepEqual(uploads.map((u) => u.name), ['b.png'])
  assert.equal(uploads[0].size, PNG.length, 'the file bytes reached the server')
  let now = await srcs()
  assert.equal(now.filter(local('a.png')).length, 2, `a untouched: ${JSON.stringify(now)}`)
  assert.ok(now.some(local('c.png')), 'c untouched')
  await save()
  const afterOne = original.replace('assets/b.png', urlOf('b.png'))
  assert.equal(await fs.readFile(doc, 'utf8'), afterOne, 'saved: only the b link changed')
  console.log('  ✓ 上传图片: only that image; saved file differs at that link only')

  // 2. All local images.
  uploads.length = 0
  await app.evaluate('window.__hmToasts.length = 0')
  actions = await openMenu('assets/a.png', 0)
  assert.ok(actions.includes('uploadAll'))
  await pick('uploadAll')
  const summary = await waitFor(async () => (await toasts()).find((m) => /已上传 2 张/.test(m)), 'summary toast', 30000)
  assert.match(summary, /1 张没传上/)
  assert.match(summary, /找不到文件：.*missing\.png/)
  assert.deepEqual(uploads.map((u) => u.name).sort(), ['a.png', 'c.png'], 'a once (two images), c from raw HTML; missing never sent')
  now = await srcs()
  assert.equal(now.filter((s) => s === urlOf('a.png')).length, 2, 'both a images')
  assert.ok(now.includes(urlOf('c.png')), '<img> in raw HTML')
  assert.ok(now.includes(`${base}/img/web.png`), 'web image untouched')
  assert.ok(now.some(local('missing.png')), 'missing stays')
  console.log('  ✓ 上传所有本地图片: a ×2 uploaded once, <img src> in HTML, web untouched, missing reported')

  // One undo step takes the batch back; redo brings it again.
  await caretInLastParagraph()
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: MOD })
  await waitFor(async () => (await srcs()).filter(local('a.png')).length === 2 && (await srcs()).some(local('c.png')), 'undo restored a and c')
  assert.ok((await srcs()).includes(urlOf('b.png')), 'the earlier single upload is its own step')
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: MOD | 8 })
  await waitFor(async () => (await srcs()).filter((s) => s === urlOf('a.png')).length === 2 && (await srcs()).includes(urlOf('c.png')), 'redo')
  console.log('  ✓ one undo step for the batch; redo')

  // 3. Saved bytes.
  await save()
  const expected = afterOne
    .replaceAll('](assets/a.png)', `](${urlOf('a.png')})`)
    .replace('src="assets/c.png"', `src="${urlOf('c.png')}"`)
  assert.equal(await fs.readFile(doc, 'utf8'), expected, 'saved: only the URLs changed')
  for (const name of ['a.png', 'b.png', 'c.png']) assert.ok((await fs.stat(join(root, 'assets', name))).isFile(), `${name} kept on disk`)
  console.log('  ✓ saved bytes = original with only the URLs changed; local files kept')

  // 4. The command palette.
  uploads.length = 0
  await app.evaluate('window.__hmToasts.length = 0')
  await caretInLastParagraph()
  // Mod+P is a native menu accelerator (CDP keys do not reach it): the
  // top bar's 命令面板 button.
  const paletteButton = await app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((n) => n.offsetParent && /命令面板|Command Palette/i.test(n.title || n.getAttribute('aria-label') || '')); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  assert.ok(paletteButton, '命令面板 button')
  await mouse(paletteButton, 'left', ['mouseMoved', 'mousePressed', 'mouseReleased'])
  // Electron 45 shows the input before it takes the focus: text sent at once
  // went nowhere and the item stayed 10th in the whole list, below the panel.
  await waitFor(() => app.evaluate(`document.activeElement === document.querySelector('.palette-input input')`), 'palette input focused')
  await app.send('Input.insertText', { text: '上传所有本地图片' })
  await waitFor(() => app.evaluate(`[...document.querySelectorAll('.palette-item')].length === 1`), 'palette filtered')
  const itemAt = () => app.evaluate(`(() => { const i = [...document.querySelectorAll('.palette-item')].find((n) => n.textContent.includes('上传所有本地图片')); if (!i) return null; const r = i.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  const item = await waitFor(itemAt, 'palette item')
  assert.ok(await app.evaluate(`document.elementFromPoint(${item.x}, ${item.y})?.closest('.palette-item')?.textContent.includes('上传所有本地图片') === true`), 'the point is on 上传所有本地图片')
  await mouse(item, 'left', ['mouseMoved', 'mousePressed', 'mouseReleased'])
  let fromPalette
  try {
    fromPalette = await waitFor(async () => (await toasts()).find((m) => /没传上|图片上传失败/.test(m)), 'palette result', 8000)
  } catch (error) {
    console.log('DEBUG', JSON.stringify(await toasts()), JSON.stringify(uploads), await app.evaluate(`Boolean(document.querySelector('.palette'))`))
    throw error
  }
  assert.match(fromPalette, /找不到文件：.*missing\.png/)
  assert.equal(uploads.length, 0)
  assert.equal(await dirty(), false, 'nothing to replace')
  console.log('  ✓ command palette 上传所有本地图片: runs; only the missing file left → reported')

  // 5. Reading mode: no upload.
  await app.evaluate(`[...document.querySelectorAll('button')].find((b) => /阅读模式/.test(b.getAttribute('aria-label') || b.title || ''))?.click()`)
  await waitFor(() => app.evaluate(`${visible}?.getAttribute('contenteditable') === 'false'`), 'reading mode')
  actions = await openMenu('assets/missing.png')
  assert.ok(!actions.includes('upload') && !actions.includes('uploadAll'), `reading mode: ${actions}`)
  console.log('  ✓ reading mode: no upload items')

  console.log('PASS image upload local UI (#196)')
} finally {
  await stopBuiltElectron(app).catch(() => {})
  server.close()
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {})
}
