// Pasting an image on an empty line immediately creates a resizable
// `.milkdown-image-block` (no save/reopen required):
//   1. Paste on an empty line -> `.milkdown-image-block` with side/corner handles.
//   2. Drag the right-side handle -> live badge appears, ratio updates, tab dirty,
//      no rich/source sync warning.
//   3. Undo (Ctrl/Cmd+Z) -> ratio and rendered height restore to 1.00;
//      small corner-handle drag near 100% snaps to 1.00; larger corner drag shrinks and undoes cleanly.
//   4. Context menu preset (`50%`) -> label/button CSS tokens resolve cleanly,
//      ratio becomes 0.50, rendered height halves, and undo/redo keeps height in sync.
//   5. Save and cold reopen -> 0.50 ratio persists cleanly with no warning.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey } from './lib/human-input.mjs'

function makePng(w, h, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf) => {
    let c = 0xffffffff
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type), data])
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc(body))
    return Buffer.concat([len, body, sum])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) raw.set([r, g, b], y * (w * 3 + 1) + 1 + x * 3)
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const pngBase64 = makePng(480, 300, [70, 128, 196]).toString('base64')
const root = await mkdtemp(join(tmpdir(), 'horsemd-paste-resize-'))
const file = join(root, 'paste-resize.md')
const port = Number(process.env.CDP_PORT || 9641)
// A linked image alone on its line stays an inline image (an image block has
// no marks): it must not offer the size presets, which used to convert it and
// drop the link.
const original = ['# 粘贴图片缩放', '', '第一段文字', '', '尾段文字', '', '[![](linked.png)](https://example.com/)', ''].join('\n')
await writeFile(join(root, 'linked.png'), makePng(320, 160, [196, 96, 70]))
await writeFile(file, original, 'utf8')

const launch = () => launchBuiltElectron({
  profileDir: join(root, 'profile'),
  cleanProfile: false,
  port,
  appArgs: [file, '--horsemd-input-trace']
})

const waitFor = async (evaluate, expression, message, attempts = 100) => {
  for (let index = 0; index < attempts; index += 1) {
    const value = await evaluate(expression)
    if (value) return value
    await sleep(100)
  }
  throw new Error(`timed out: ${message}`)
}

const editor = "[...document.querySelectorAll('.ProseMirror')].find((e) => e.offsetParent)"
const warnings = (evaluate) => evaluate(`[...document.querySelectorAll('.hm-toast')].map((n) => n.textContent).filter((t) => /不一致|bug/.test(t)).join(' | ')`)
const firstImageBlock = (evaluate) => evaluate(`(() => {
  const view = globalThis.__hmSourceReprintHarness?.view()
  let found = null
  view?.state.doc.descendants((node) => {
    if (!found && node.type.name === 'image-block') found = node.attrs
  })
  return found
})()`)

let app = await launch()
try {
  const { evaluate, send } = app
  await waitFor(evaluate, `Boolean(globalThis.__hmSourceReprintHarness?.view() && (${editor})?.textContent.includes('尾段文字'))`, 'editor ready')
  await sleep(600)

  // Place caret at end of first paragraph, press Enter to make an empty line, then paste an image.
  const point = await evaluate(`(() => {
    const p = [...(${editor}).querySelectorAll('p')].find((n) => n.textContent.includes('第一段文字'))
    const r = p.getBoundingClientRect()
    return { x: r.right - 2, y: r.top + r.height / 2 }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point })
  }
  await sleep(150)
  await pressKey(send, { key: 'End' })
  await pressKey(send, { key: 'Enter', text: '\r' })
  await sleep(300)

  await evaluate(`(() => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(pngBase64)}), (c) => c.charCodeAt(0))
    const data = new DataTransfer()
    data.items.add(new File([bytes], 'clip.png', { type: 'image/png' }))
    ;(document.activeElement || ${editor}).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })()`)

  // 1. Immediately renders as a resizable `.milkdown-image-block` with custom handles.
  await waitFor(evaluate, `(() => {
    const block = (${editor})?.querySelector('.milkdown-image-block')
    const img = block?.querySelector('img')
    return Boolean(img?.naturalWidth && img.parentElement.style.getPropertyValue('--hm-img-w') && block.querySelector('.hm-image-resize-handle.is-right'))
  })()`, 'pasted image-block loaded with resize handles')
  await sleep(300)

  const initialBlock = await firstImageBlock(evaluate)
  assert.equal(initialBlock.ratio, 1, 'initial pasted ratio is 1')

  // 2. Drag the right-side handle inward to shrink the image.
  const imgBox = await evaluate(`(() => {
    const img = (${editor}).querySelector('.milkdown-image-block img')
    img.scrollIntoView({ block: 'center' })
    const r = img.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }
  })()`)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: imgBox.x, y: imgBox.y, button: 'none' })
  await sleep(250)
  const rightHandle = await evaluate(`(() => {
    const r = (${editor}).querySelector('.milkdown-image-block .hm-image-resize-handle.is-right').getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })()`)
  const mouse = (type, x, y) => send('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1
  })
  await mouse('mousePressed', rightHandle.x, rightHandle.y)
  for (let step = 1; step <= 8; step += 1) {
    await mouse('mouseMoved', rightHandle.x - (60 * step) / 8, rightHandle.y)
    await sleep(16)
  }
  const badgeDuringDrag = await evaluate(`(() => {
    const b = (${editor}).querySelector('.milkdown-image-block .hm-image-resize-badge')
    return { visible: b?.classList.contains('is-visible'), text: b?.textContent || '' }
  })()`)
  assert.equal(badgeDuringDrag.visible, true, 'live size badge shows while dragging')
  assert.match(badgeDuringDrag.text, /\d+% · \d+×\d+/, `badge text: ${badgeDuringDrag.text}`)
  await mouse('mouseReleased', rightHandle.x - 60, rightHandle.y)
  await sleep(600)

  const afterDrag = await firstImageBlock(evaluate)
  assert.ok(afterDrag.ratio < 0.9, `right-handle drag shrunk ratio: ${afterDrag.ratio}`)
  assert.equal(await warnings(evaluate), '', 'no sync warning after drag')

  // 3. Undo restores ratio and rendered height to 1.00.
  const mod = process.platform === 'darwin' ? 4 : 2
  await pressKey(send, { key: 'z', code: 'KeyZ', modifiers: mod })
  await sleep(500)
  const afterUndo = await firstImageBlock(evaluate)
  assert.equal(afterUndo.ratio, 1, `undo restored ratio to 1: ${JSON.stringify(afterUndo)}`)
  const heightAfterUndo = await evaluate(`(() => {
    const img = (${editor}).querySelector('.milkdown-image-block img')
    const r = img.getBoundingClientRect(); return { height: r.height, origin: Math.min(img.naturalWidth, img.closest('.milkdown-image-block').getBoundingClientRect().width) * img.naturalHeight / img.naturalWidth }
  })()`)
  assert.ok(Math.abs(heightAfterUndo.height - heightAfterUndo.origin) < 2, `rendered height restored on undo: ${JSON.stringify(heightAfterUndo)}`)

  // 3b. Corner handle: tiny drag within ±3% snaps to 1.00; larger drag shrinks and undoes cleanly.
  const cornerSnapPoint = await evaluate(`(() => {
    const block = (${editor}).querySelector('.milkdown-image-block')
    const img = block.querySelector('img')
    const imgRect = img.getBoundingClientRect()
    const cornerRect = block.querySelector('.hm-image-resize-handle.is-corner').getBoundingClientRect()
    return {
      x: cornerRect.x + cornerRect.width / 2,
      y: cornerRect.y + cornerRect.height / 2,
      smallDy: -Math.max(2, Math.min(5, imgRect.height * 0.015)),
      bigDx: -Math.max(24, imgRect.width * 0.14),
      bigDy: -Math.max(18, imgRect.height * 0.14)
    }
  })()`)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cornerSnapPoint.x, y: cornerSnapPoint.y, button: 'none' })
  await mouse('mousePressed', cornerSnapPoint.x, cornerSnapPoint.y)
  await mouse('mouseMoved', cornerSnapPoint.x, cornerSnapPoint.y + cornerSnapPoint.smallDy)
  await mouse('mouseReleased', cornerSnapPoint.x, cornerSnapPoint.y + cornerSnapPoint.smallDy)
  await sleep(300)
  const afterSnap = await firstImageBlock(evaluate)
  assert.equal(afterSnap.ratio, 1, `small drag near 100% snapped to 1.00: ${JSON.stringify(afterSnap)}`)

  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cornerSnapPoint.x, y: cornerSnapPoint.y, button: 'none' })
  await mouse('mousePressed', cornerSnapPoint.x, cornerSnapPoint.y)
  for (let step = 1; step <= 6; step += 1) {
    await mouse('mouseMoved', cornerSnapPoint.x + (cornerSnapPoint.bigDx * step) / 6, cornerSnapPoint.y + (cornerSnapPoint.bigDy * step) / 6)
    await sleep(16)
  }
  await mouse('mouseReleased', cornerSnapPoint.x + cornerSnapPoint.bigDx, cornerSnapPoint.y + cornerSnapPoint.bigDy)
  await sleep(500)
  const afterCornerDrag = await firstImageBlock(evaluate)
  assert.ok(afterCornerDrag.ratio < 0.9, `corner drag shrunk ratio: ${afterCornerDrag.ratio}`)
  await pressKey(send, { key: 'z', code: 'KeyZ', modifiers: mod })
  await sleep(400)
  assert.equal((await firstImageBlock(evaluate)).ratio, 1, 'undo after corner drag restored ratio to 1')

  // 4. Right-click context menu preset `50%` (plus CSS token check & undo/redo sync).
  const center = await evaluate(`(() => {
    const r = (${editor}).querySelector('.milkdown-image-block img').getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })()`)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: center.x, y: center.y, button: 'none' })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: center.x, y: center.y, button: 'right', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: center.x, y: center.y, button: 'right', clickCount: 1 })
  await waitFor(evaluate, `Boolean(document.querySelector('.block-ctxmenu [data-image-resize="0.5"]'))`, 'context menu 50% preset')
  const presetStyles = await evaluate(`(() => {
    const label = document.querySelector('.block-menu-resize-label')
    const btn = document.querySelector('.block-menu-resize-btn')
    const probe = document.createElement('span')
    probe.style.color = 'var(--panel-muted)'
    document.body.appendChild(probe)
    const muted = getComputedStyle(probe).color
    probe.remove()
    return {
      labelColor: getComputedStyle(label).color,
      muted,
      btnRadius: getComputedStyle(btn).borderRadius
    }
  })()`)
  assert.equal(presetStyles.labelColor, presetStyles.muted, `resize label uses the panel's muted text (--panel-muted): ${JSON.stringify(presetStyles)}`)
  assert.equal(presetStyles.btnRadius, '5px', `resize preset uses --control-radius-sm: ${JSON.stringify(presetStyles)}`)
  const presetBtn = await evaluate(`(() => {
    const r = document.querySelector('.block-ctxmenu [data-image-resize="0.5"]').getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })()`)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: presetBtn.x, y: presetBtn.y, button: 'none' })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: presetBtn.x, y: presetBtn.y, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: presetBtn.x, y: presetBtn.y, button: 'left', clickCount: 1 })
  await sleep(600)

  const afterPreset = await firstImageBlock(evaluate)
  assert.equal(afterPreset.ratio, 0.5, `preset set ratio to 0.5: ${JSON.stringify(afterPreset)}`)
  const heightAfterPreset = await evaluate(`(() => {
    const img = (${editor}).querySelector('.milkdown-image-block img')
    const r = img.getBoundingClientRect(); return { height: r.height, origin: Math.min(img.naturalWidth, img.closest('.milkdown-image-block').getBoundingClientRect().width) * img.naturalHeight / img.naturalWidth }
  })()`)
  assert.ok(Math.abs(heightAfterPreset.height - heightAfterPreset.origin * 0.5) < 2, `height halved: ${JSON.stringify(heightAfterPreset)}`)
  assert.equal(await warnings(evaluate), '', 'no sync warning after preset')

  // Undo & redo the preset (tests incremental AttrStep sync in both directions).
  await pressKey(send, { key: 'z', code: 'KeyZ', modifiers: mod })
  await sleep(400)
  const presetUndone = await evaluate(`(() => {
    const img = (${editor}).querySelector('.milkdown-image-block img')
    const r = img.getBoundingClientRect(); return { height: r.height, origin: Math.min(img.naturalWidth, img.closest('.milkdown-image-block').getBoundingClientRect().width) * img.naturalHeight / img.naturalWidth }
  })()`)
  assert.ok(Math.abs(presetUndone.height - presetUndone.origin) < 2, `undo after preset restored height: ${JSON.stringify(presetUndone)}`)
  await pressKey(send, { key: 'z', code: 'KeyZ', modifiers: mod | 8 })
  await sleep(400)
  const presetRedone = await evaluate(`(() => {
    const img = (${editor}).querySelector('.milkdown-image-block img')
    const r = img.getBoundingClientRect(); return { height: r.height, origin: Math.min(img.naturalWidth, img.closest('.milkdown-image-block').getBoundingClientRect().width) * img.naturalHeight / img.naturalWidth }
  })()`)
  assert.ok(Math.abs(presetRedone.height - presetRedone.origin * 0.5) < 2, `redo after preset halved height: ${JSON.stringify(presetRedone)}`)

  // 5. Save and cold reopen keeps 0.50 ratio cleanly.
  await waitFor(evaluate, `(() => { const b = document.querySelector('.hm-save-fab'); if (!b) return false; b.click(); return true })()`, 'save button')
  await waitFor(evaluate, `!document.querySelector('.hm-save-fab')`, 'saved')
  const saved = await readFile(file, 'utf8')
  assert.match(saved, /!\[0\.50\]\([^)\n]+\)/, `saved markdown has 0.50 ratio: ${JSON.stringify(saved)}`)

  await stopBuiltElectron(app)
  app = null

  app = await launch()
  const reopened = app.evaluate
  await waitFor(reopened, `Boolean(globalThis.__hmSourceReprintHarness?.view() && (${editor})?.querySelector('.milkdown-image-block img')?.parentElement.style.getPropertyValue('--hm-img-w'))`, 'reopened image')
  await sleep(600)
  const reopenedAttrs = await firstImageBlock(reopened)
  assert.equal(reopenedAttrs.ratio, 0.5, `reopened ratio kept: ${JSON.stringify(reopenedAttrs)}`)
  assert.equal(await warnings(reopened), '', 'no warning after reopen')

  // 6. The corner handle sits on the picture's corner (the <img> has a
  //    vertical margin, so the wrapper is taller than the picture).
  const corner = await reopened(`(() => {
    const block = (${editor}).querySelector('.milkdown-image-block')
    const img = block.querySelector('img').getBoundingClientRect()
    const handle = block.querySelector('.hm-image-resize-handle.is-corner').getBoundingClientRect()
    return { imgRight: img.right, imgBottom: img.bottom, right: handle.right, bottom: handle.bottom }
  })()`)
  assert.ok(Math.abs(corner.imgBottom - corner.bottom) <= 8 && corner.bottom <= corner.imgBottom + 0.5, `corner handle on the picture's bottom edge: ${JSON.stringify(corner)}`)
  assert.ok(Math.abs(corner.imgRight - corner.right) <= 8 && corner.right <= corner.imgRight + 0.5, `corner handle on the picture's right edge: ${JSON.stringify(corner)}`)

  // 7. A linked image: no size presets in its context menu, link kept.
  const linkedPoint = await reopened(`(() => {
    const img = [...(${editor}).querySelectorAll('img')].find((i) => /linked\.png/.test(i.getAttribute('src') || ''))
    img.scrollIntoView({ block: 'center' })
    const r = img.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)
  await sleep(200)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await app.send('Input.dispatchMouseEvent', { type, button: 'right', clickCount: 1, ...linkedPoint })
  }
  await waitFor(reopened, `Boolean(document.querySelector('.block-ctxmenu [data-image-menu]'))`, 'image context menu on the linked image')
  assert.equal(await reopened(`document.querySelectorAll('[data-image-resize]').length`), 0, 'no size presets for a linked image')
  await reopened(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  const linked = await reopened(`(() => {
    let found = null
    globalThis.__hmSourceReprintHarness.view().state.doc.descendants((node) => {
      if (!found && node.type.name === 'image' && /linked\.png/.test(node.attrs.src)) found = node.marks.map((m) => m.type.name + ':' + (m.attrs.href || ''))
    })
    return found
  })()`)
  assert.deepEqual(linked, ['link:https://example.com/'], `linked image keeps its link: ${JSON.stringify(linked)}`)

  console.log('PASS image paste resize: pasted image gets side/corner handles with live badge and 100% snap, undo/redo restores height, context menu 50% preset works with theme tokens, save + cold reopen preserves 0.50 ratio, the corner handle sits on the picture, a linked image offers no presets and keeps its link')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
