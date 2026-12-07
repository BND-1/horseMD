// Settings › 文件与图片 › 插入图片时 (Typora: Preferences › Image › When
// Insert…): where pasted / dropped images go. ./assets stays the default;
// ./${filename}.assets, the document's folder and a custom folder; a
// document's typora-copy-images-to wins; an untitled document's images move
// there on the first save; an untitled document saved without images takes
// its next image straight into the folder (and shows it); images pasted from
// another folder are copied there; dropped files keep their names.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

function png(r, g, b) {
  const crc = (buf) => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)) } return ~c >>> 0 }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(3, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.from([0, r, g, b, r, g, b, r, g, b])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat([row, row]))), chunk('IEND', Buffer.alloc(0))])
}
const PNG_B64 = png(0, 160, 80).toString('base64')

const root = await mkdtemp(join(tmpdir(), 'horsemd-image-save-location-'))
const dir = (...parts) => join(root, ...parts)
for (const d of ['A/assets', 'D1', 'D2', 'D3', 'D4', 'D5']) await mkdir(dir(d), { recursive: true })
await writeFile(dir('A', 'assets', 'p.png'), png(255, 0, 0))
const files = {
  a: dir('A', 'a.md'),
  def: dir('D1', 'default.md'),
  note: dir('D1', 'note one.md'),
  same: dir('D2', 'same.md'),
  custom: dir('D2', 'custom.md'),
  fm: dir('D3', 'fm.md')
}
await writeFile(files.a, '# Alpha\n\n![red](assets/p.png)\n\nend A\n')
await writeFile(files.def, '# Default\n\nend default\n')
await writeFile(files.note, '# Note\n\nend note\n')
await writeFile(files.same, '# Same\n\nend same\n')
await writeFile(files.custom, '# Custom\n\nend custom\n')
await writeFile(files.fm, '---\ntitle: x\ntypora-copy-images-to: ./pics\n---\n\n# Front\n\nend fm\n')

const inspectPort = 9480 + Math.floor(Math.random() * 40)
async function mainEval(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  return reply.result?.result?.value
}

const app = await launchBuiltElectron({
  profileDir: join(root, 'profile'), cleanProfile: false,
  port: 29300 + process.pid % 300,
  appArgs: [...Object.values(files), '--horsemd-input-trace', `--inspect=${inspectPort}`]
})
const editor = "[...document.querySelectorAll('.ProseMirror')].find(e => e.offsetParent)"
const waitFor = async (fn, label, tries = 120) => {
  for (let i = 0; i < tries; i++) { const v = await fn(); if (v) return v; await sleep(80) }
  throw new Error(label)
}
const MOD = process.platform === 'darwin' ? 4 : 2
const key = async (k, code, mods = 0, commands) => {
  for (const type of ['rawKeyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', {
    type, key: k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code,
    modifiers: mods, ...(commands && type === 'rawKeyDown' ? { commands } : {})
  })
  await sleep(120)
}
const setPrefs = (patch) => app.evaluate(`(() => {
  const key = 'horsemd.settings.v1'
  const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), ...${JSON.stringify(patch)} })
  localStorage.setItem(key, next)
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
})()`).then(() => sleep(300))
const openTab = async (name, marker) => {
  await app.evaluate(`[...document.querySelectorAll('.tab')].find((t) => t.textContent.includes(${JSON.stringify(name)})).click()`)
  await waitFor(() => app.evaluate(`((${editor})?.textContent || '').includes(${JSON.stringify(marker)})`), `tab ${name} did not show`)
  await sleep(400)
}
const caretAfter = async (text) => {
  await app.evaluate(`(() => { const p = [...(${editor}).querySelectorAll('p')].find(n => n.textContent === ${JSON.stringify(text)}); (${editor}).focus(); const t = p.lastChild; getSelection().setBaseAndExtent(t, t.length, t, t.length) })()`)
  await sleep(150)
  await key('Enter', 13)
}
const pastePng = (name = 'image.png') => app.evaluate(`(() => {
  const bytes = Uint8Array.from(atob(${JSON.stringify(PNG_B64)}), c => c.charCodeAt(0))
  const data = new DataTransfer(); data.items.add(new File([bytes], ${JSON.stringify(name)}, { type: 'image/png' }))
  ;(${editor}).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
})()`)
// Crepe's image block also holds an <img> with no src (its chrome).
const images = () => app.evaluate(`[...(${editor}).querySelectorAll('img[src]')].map(i => ({ src: i.getAttribute('src'), w: i.naturalWidth }))`)
const imagesLoad = (count, label) => waitFor(async () => {
  const im = await images(); return im.length === count && im.every((i) => i.w === 3) ? im : null
}, label, 150).catch(async (e) => { console.log(JSON.stringify(await images())); throw e })
const save = async (file, marker) => {
  await waitFor(() => app.evaluate(`!!document.querySelector('.hm-save-fab')`), `${file} did not turn dirty`)
  await app.evaluate(`document.querySelector('.hm-save-fab').click()`)
  return waitFor(async () => { const t = await readFile(file, 'utf8').catch(() => ''); return t.includes(marker) ? t : null }, `${file} was not saved`)
}
const list = async (...parts) => (await readdir(dir(...parts)).catch(() => [])).sort()
const STAMPED = /^image-\d{17}\.png$/
const results = {}

// One image pasted at the end of `name`, saved: the saved Markdown's image
// destination and the folder listing it should land in.
async function pasteAndSave(name, marker, file) {
  await openTab(name, marker)
  await caretAfter(marker)
  await pastePng()
  await imagesLoad(1, `${name}: pasted image did not load`)
  const saved = await save(file, '![image.png]')
  return saved.match(/!\[image\.png\]\(([^)\n]+)\)/)[1]
}

try {
  await waitFor(() => app.evaluate(`document.querySelectorAll('.tab').length >= 6`), 'tabs did not open')

  // 1. Default: ./assets, as before.
  results.default = await pasteAndSave('default.md', 'end default', files.def)
  assert.match(results.default, /^assets\/image-\d{17}\.png$/)
  assert.equal((await list('D1', 'assets')).length, 1)

  // 2. ./${filename}.assets — a name with a space is written as <…>.
  await setPrefs({ imageSaveMode: 'filename-assets' })
  results.filename = await pasteAndSave('note one.md', 'end note', files.note)
  assert.match(results.filename, /^<note one\.assets\/image-\d{17}\.png>$/)
  assert.equal((await list('D1', 'note one.assets')).length, 1)

  // 3. The document's own folder.
  await setPrefs({ imageSaveMode: 'same' })
  results.same = await pasteAndSave('same.md', 'end same', files.same)
  assert.match(results.same, STAMPED)
  assert.ok((await list('D2')).some((n) => STAMPED.test(n)))

  // 4. A custom folder with ${filename}, outside the document's folder.
  await setPrefs({ imageSaveMode: 'custom', imageSaveFolder: '../shared/${filename}' })
  results.custom = await pasteAndSave('custom.md', 'end custom', files.custom)
  assert.match(results.custom, /^\.\.\/shared\/custom\/image-\d{17}\.png$/)
  assert.equal((await list('shared', 'custom')).length, 1)

  // 5. typora-copy-images-to wins over the settings.
  results.frontmatter = await pasteAndSave('fm.md', 'end fm', files.fm)
  assert.match(results.frontmatter, /^pics\/image-\d{17}\.png$/)
  assert.equal((await list('D3', 'pics')).length, 1)

  // 6. Pasted from a document in another folder → copied into the target's folder.
  await openTab('a.md', 'end A')
  await app.evaluate(`(${editor}).focus()`)
  await key('a', 65, MOD, ['selectAll'])
  await key('c', 67, MOD, ['copy'])
  await openTab('custom.md', 'end custom')
  await caretAfter('end custom')
  await key('v', 86, MOD, ['paste'])
  await imagesLoad(2, 'custom: image pasted from a.md did not load')
  const savedCustom = await save(files.custom, 'Alpha')
  assert.ok(savedCustom.includes('![red](../shared/custom/p.png)'), savedCustom)
  assert.deepEqual(await readFile(dir('shared', 'custom', 'p.png')), await readFile(dir('A', 'assets', 'p.png')))

  // 7. Dropped files keep their names, every one of them (the 2nd used to get a timestamp).
  await setPrefs({ imageSaveMode: 'assets', imageSaveFolder: '' })
  await openTab('same.md', 'end same')
  await caretAfter('end same')
  await app.evaluate(`(() => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(PNG_B64)}), c => c.charCodeAt(0))
    const data = new DataTransfer()
    data.items.add(new File([bytes], 'first.png', { type: 'image/png' }))
    data.items.add(new File([bytes], 'second.png', { type: 'image/png' }))
    const p = [...(${editor}).querySelectorAll('p')].find(n => n.textContent === 'end same')
    const r = p.getBoundingClientRect()
    ;(${editor}).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data, clientX: r.right - 2, clientY: r.top + r.height / 2 }))
  })()`)
  await imagesLoad(3, 'same: dropped images did not load')
  await waitFor(async () => (await list('D2', 'assets')).length === 2, 'dropped files were not saved')
  assert.deepEqual(await list('D2', 'assets'), ['first.png', 'second.png'])

  // 8. Untitled document: the image waits in the paste folder and moves into
  //    ./${filename}.assets of the name it is saved under.
  await setPrefs({ imageSaveMode: 'filename-assets' })
  await mainEval(`(() => { const { dialog } = require('electron'); globalThis.__hmNextSaveAs = []; dialog.showSaveDialog = async () => ({ canceled: false, filePath: globalThis.__hmNextSaveAs.shift() }); return 1 })()`)
  await app.evaluate(`document.querySelector('.tab-new').click()`)
  await waitFor(() => app.evaluate(`!!(${editor}) && !(${editor}).textContent.includes('end')`), 'new tab did not open')
  await sleep(500)
  await app.evaluate(`(${editor}).focus()`)
  await app.send('Input.insertText', { text: '未命名一' })
  await sleep(300)
  await pastePng()
  const untitled = await imagesLoad(1, 'untitled: pasted image did not load')
  assert.match(untitled[0].src, /paste-images\/image-\d{17}\.png$/)
  const firstSave = dir('D4', 'first doc.md')
  await mainEval(`globalThis.__hmNextSaveAs.push(${JSON.stringify(firstSave)})`)
  await waitFor(() => app.evaluate(`!!document.querySelector('.hm-save-fab')`), 'untitled tab did not turn dirty')
  await app.evaluate(`document.querySelector('.hm-save-fab').click()`)
  const savedFirst = await waitFor(async () => { const t = await readFile(firstSave, 'utf8').catch(() => ''); return t.includes('未命名一') ? t : null }, 'untitled document was not saved')
  assert.match(savedFirst, /!\[image\.png\]\(<first doc\.assets\/image-\d{17}\.png>\)/, savedFirst)
  assert.equal((await list('D4', 'first doc.assets')).length, 1)
  await imagesLoad(1, 'untitled: the moved image did not load after the save')

  // 9. Untitled document saved with no image: the editor stays, and the next
  //    image goes straight into the new path's folder and shows.
  await app.evaluate(`document.querySelector('.tab-new').click()`)
  await waitFor(() => app.evaluate(`!!(${editor}) && !(${editor}).textContent.includes('未命名一')`), 'second new tab did not open')
  await sleep(500)
  await app.evaluate(`(${editor}).focus()`)
  await app.send('Input.insertText', { text: '未命名二' })
  await sleep(300)
  const secondSave = dir('D5', 'second.md')
  await mainEval(`globalThis.__hmNextSaveAs.push(${JSON.stringify(secondSave)})`)
  await waitFor(() => app.evaluate(`!!document.querySelector('.hm-save-fab')`), 'untitled tab did not turn dirty')
  await app.evaluate(`document.querySelector('.hm-save-fab').click()`)
  await waitFor(async () => (await readFile(secondSave, 'utf8').catch(() => '')).includes('未命名二'), 'second untitled document was not saved')
  await sleep(500)
  await app.evaluate(`(${editor}).focus()`)
  await pastePng()
  const afterSave = await imagesLoad(1, 'second: image pasted after the first save did not load')
  assert.ok(!/paste-images/.test(afterSave[0].src), `pasted after saving, still parked: ${afterSave[0].src}`)
  assert.equal((await list('D5', 'second.assets')).length, 1)
  const savedSecond = await save(secondSave, '![image.png]')
  assert.match(savedSecond, /!\[image\.png\]\(second\.assets\/image-\d{17}\.png\)/, savedSecond)

  // 10. Attachments go to the same folder.
  const attached = await app.evaluate(`window.api.saveAttachment(${JSON.stringify(files.note)}, ${JSON.stringify(files.a)}, './\${filename}.assets')`)
  assert.deepEqual(attached, { ok: true, path: 'note one.assets/a.md', name: 'a.md' })

  // 11. Settings › 文件与图片: the four choices, the folder box for 指定文件夹.
  const settingsUi = await app.evaluate(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const visible = (n) => n && n.getBoundingClientRect().width > 0
    const gear = [...document.querySelectorAll('button')].find((b) => visible(b) && /^(设置|Settings)$/.test(b.getAttribute('aria-label') || b.title || ''))
    if (!gear) return 'no settings button'
    gear.click(); await sleep(500)
    const nav = [...document.querySelectorAll('.settings-nav-item')].find((b) => /文件与图片|Files/.test(b.textContent))
    if (!nav) return 'no files section'
    nav.click(); await sleep(400)
    const block = document.querySelector('[data-settings-image-folder]')
    const select = block?.querySelector('select')
    if (!select) return 'no image folder select'
    const options = [...select.options].map((o) => o.value + '=' + o.textContent)
    const before = { value: select.value, input: !!block.querySelector('input') }
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    setter.call(select, 'custom'); select.dispatchEvent(new Event('change', { bubbles: true })); await sleep(300)
    const input = document.querySelector('[data-settings-image-folder] input')
    if (!input) return 'no folder input for 指定文件夹'
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    inputSetter.call(input, '../图片/\${filename}'); input.dispatchEvent(new Event('input', { bubbles: true })); await sleep(300)
    const stored = JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}')
    return { options, before, stored: { mode: stored.imageSaveMode, folder: stored.imageSaveFolder }, pick: !!document.querySelector('[data-settings-image-folder] .settings-action-btn') }
  })()`)
  assert.equal(typeof settingsUi, 'object', String(settingsUi))
  assert.deepEqual(settingsUi.options.map((o) => o.split('=')[0]), ['assets', 'filename-assets', 'same', 'custom'])
  assert.deepEqual(settingsUi.before, { value: 'filename-assets', input: false })
  assert.deepEqual(settingsUi.stored, { mode: 'custom', folder: '../图片/${filename}' })
  assert.equal(settingsUi.pick, true)
  results.settings = settingsUi.options

  const toasts = await app.evaluate(`[...document.querySelectorAll('.toast, .hm-toast')].map(t => t.textContent)`)
  assert.ok(!toasts.some((t) => /不一致|mismatch/i.test(t)), `sync mismatch toast: ${toasts}`)
  console.log(JSON.stringify(results))
  console.log('PASS image save location (default, ${filename}.assets, same folder, custom, front matter, paste between folders, drop names, untitled first save, attachments)')
} finally {
  await stopBuiltElectron(app)
}
