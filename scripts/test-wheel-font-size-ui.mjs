// Ctrl + mouse wheel over a document changes its font size (#155; VS Code's
// editor.mouseWheelZoom, Typora): 1 px a notch within 12–24 px, saved like
// the 排版 slider, a badge shows the size. macOS: ⌘ + wheel too. A trackpad
// pinch (a wheel with ctrlKey but no Control key held) stays the visual
// zoom of #180; the wheel elsewhere (sidebar) and in the image lightbox
// (it zooms the picture) leave the font alone. The line under the pointer
// stays in place. Real CDP key and wheel input, built app.
// Run: npm run build && node scripts/test-wheel-font-size-ui.mjs
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { deflateSync } from 'node:zlib'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

function png() {
  const crc = (buf) => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)) } return ~c >>> 0 }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]) }
  const w = 40, h = 30
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 120)])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))])
}

const root = join(tmpdir(), `horsemd-wheel-font-${process.pid}`)
await rm(root, { recursive: true, force: true })
await mkdir(root, { recursive: true })
await writeFile(join(root, 'pic.png'), png())
const paragraphs = Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 段。` + '一些用来滚动的文字。'.repeat(12))
const file = join(root, 'wheel.md')
await writeFile(file, '# 滚轮字号\n\n![pic](pic.png)\n\n' + paragraphs.join('\n\n') + '\n')

const app = await launchBuiltElectron({
  profileDir: join(root, 'p'), port: 29500 + (process.pid % 200),
  appArgs: [file, '--horsemd-input-trace']
})
const isMac = process.platform === 'darwin'
const waitFor = async (fn, label, tries = 100) => {
  let last
  for (let i = 0; i < tries; i++) { last = await fn(); if (last) return last; await sleep(60) }
  throw new Error(`${label} (last: ${JSON.stringify(last)})`)
}
const editorSize = () => app.evaluate(`parseFloat(getComputedStyle([...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent).querySelector('p')).fontSize)`)
const storedSize = () => app.evaluate(`JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}').fontSize ?? null`)
const KEYS = {
  Control: { key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17, modifiers: 2 },
  Meta: { key: 'Meta', code: 'MetaLeft', windowsVirtualKeyCode: 91, nativeVirtualKeyCode: 91, modifiers: 4 }
}
const hold = (name, down) => app.send('Input.dispatchKeyEvent', { type: down ? 'rawKeyDown' : 'keyUp', ...KEYS[name], modifiers: down ? KEYS[name].modifiers : 0 })
const wheel = (point, deltaY, modifiers) => app.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY, modifiers })
async function notches(point, count, deltaY, name = 'Control') {
  await hold(name, true)
  for (let i = 0; i < count; i++) { await wheel(point, deltaY, KEYS[name].modifiers); await sleep(60) }
  await hold(name, false)
  await sleep(60)
}
const at = (selector, fx = 0.5, fy = 0.5) => waitFor(() => app.evaluate(`(() => {
  const n = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetParent)
  if (!n) return null
  const r = n.getBoundingClientRect()
  return { x: Math.round(r.left + r.width * ${fx}), y: Math.round(r.top + r.height * ${fy}) }
})()`), `no ${selector}`)

try {
  await waitFor(() => app.evaluate(`!![...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)?.querySelector('p')`), 'document did not open')
  await sleep(600)
  assert.equal(await editorSize(), 16)
  const text = await at('.editor-scroll', 0.5, 0.6)

  // 1) Ctrl + wheel up: 1 px a notch; saved once the wheel stops.
  await notches(text, 3, -120)
  await waitFor(async () => (await editorSize()) === 19, 'Ctrl + wheel up did not enlarge the font')
  await waitFor(async () => (await storedSize()) === 19, 'the new size was not saved')
  const badge = await app.evaluate(`document.querySelector('[data-font-size-badge]')?.textContent || ''`)
  assert.equal(badge, '19 px')
  console.log('  ✓ Ctrl + wheel up ×3: 16 → 19 px, saved, badge "19 px"')

  // 2) Down, and the range stops at 12 / 24.
  await notches(text, 20, 120)
  await waitFor(async () => (await editorSize()) === 12, 'Ctrl + wheel down did not stop at 12')
  await notches(text, 20, -120)
  await waitFor(async () => (await editorSize()) === 24, 'Ctrl + wheel up did not stop at 24')
  await waitFor(async () => (await storedSize()) === 24, 'the size was not saved')
  console.log('  ✓ stops at 12 and 24 px')
  await notches(text, 8, 120)
  await waitFor(async () => (await editorSize()) === 16, 'back to 16')

  // 3) The line under the pointer stays put.
  await app.evaluate(`(() => { const s = [...document.querySelectorAll('.editor-scroll')].find((n) => n.offsetParent); s.scrollTop = s.scrollHeight / 3 })()`)
  await sleep(200)
  const under = () => app.evaluate(`(() => {
    const el = document.elementFromPoint(${text.x}, ${text.y})?.closest('p')
    return el ? el.textContent.slice(0, 8) : null
  })()`)
  const before = await under()
  await notches(text, 4, -120)
  await waitFor(async () => (await editorSize()) === 20, 'font did not grow')
  await sleep(150)
  assert.equal(await under(), before, 'the paragraph under the pointer moved away')
  console.log(`  ✓ the paragraph under the pointer stays there (${before})`)
  await notches(text, 4, 120)
  await waitFor(async () => (await editorSize()) === 16, 'back to 16')

  // 4) A wheel event carrying ctrlKey with no Control key held (what a
  //    trackpad pinch sends) does not change the font: pinch stays zoom.
  await wheel(text, -120, 2)
  await sleep(400)
  assert.equal(await editorSize(), 16, 'a pinch-style wheel changed the font size')
  console.log('  ✓ ctrlKey wheel without Control held (trackpad pinch): font unchanged')

  // 5) Ctrl + wheel over the sidebar / tab bar: nothing.
  const tabBar = await at('.tabs')
  await notches(tabBar, 3, -120)
  await sleep(400)
  assert.equal(await editorSize(), 16, 'Ctrl + wheel over the tab bar changed the font size')
  console.log('  ✓ Ctrl + wheel outside the document: nothing')

  // 6) macOS: ⌘ + wheel too.
  if (isMac) {
    await notches(text, 2, -120, 'Meta')
    await waitFor(async () => (await editorSize()) === 18, '⌘ + wheel did not enlarge the font')
    await notches(text, 2, 120, 'Meta')
    await waitFor(async () => (await editorSize()) === 16, '⌘ + wheel did not shrink the font')
    console.log('  ✓ macOS: ⌘ + wheel works too')
  }

  // 7) The image lightbox keeps Ctrl + wheel for the picture.
  await app.evaluate(`(() => { const s = [...document.querySelectorAll('.editor-scroll')].find((n) => n.offsetParent); s.scrollTop = 0 })()`)
  await sleep(300)
  const img = await at('.ProseMirror img')
  for (let i = 0; i < 2; i++) {
    await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: img.x, y: img.y, button: 'left', clickCount: i + 1 })
    await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: img.x, y: img.y, button: 'left', clickCount: i + 1 })
    await sleep(80)
  }
  await waitFor(() => app.evaluate(`!!document.querySelector('.hm-image-lightbox img')`), 'the lightbox did not open')
  await sleep(300)
  const lightbox = await at('.hm-image-lightbox img')
  await notches(lightbox, 2, -120)
  await sleep(400)
  assert.equal(await editorSize(), 16, 'Ctrl + wheel in the lightbox changed the font size')
  const scale = await app.evaluate(`document.querySelector('.hm-lightbox-scale')?.textContent || ''`)
  assert.notEqual(scale, '100%', 'the lightbox did not zoom')
  console.log('  ✓ lightbox: Ctrl + wheel zooms the picture, not the font')

  // 8) The size is the one the 排版 setting holds: it survives a restart.
  await app.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
  await sleep(200)
  await notches(text, 2, -120)
  await waitFor(async () => (await storedSize()) === 18, 'size 18 not saved')
  console.log('PASS wheel font size: Ctrl (macOS also ⌘) + wheel over the document, 1 px a notch, 12–24, saved; pinch, outside and lightbox untouched')
} finally {
  await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
