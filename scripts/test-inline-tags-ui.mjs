// Inline HTML tags and the selection toolbar (user report 2026-11-27):
//   1. Delete / Backspace inside a <kbd> keep it ONE key (Delete in
//      <kbd>En|ter</kbd> wrote <kbd>En</kbd><kbd>er</kbd>); deleting the `+`
//      between two keys still keeps them two;
//   2. right-click inside <u> → 去掉下划线, inside <kbd> → 去掉 <kbd>: the
//      tag goes, the text stays;
//   3. Mod+U: a selection gets <u>, the caret inside removes it from the run,
//      a selection holding a <kbd> is left alone;
//   4. the selection toolbar stays while the selection lasts (it faded after
//      1 s); its button size follows Settings (medium 28 px by default).
// Every step: the source reads back as the editor's document, no warning.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { enableSelectionToolbar, launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { MOD_MODIFIER, pressKey } from './lib/human-input.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-inline-tags-'))
const LINES = {
  a: '甲 <kbd>Enter</kbd> 尾一。',
  b: '乙 <kbd>Tab</kbd> 尾二。',
  c: '丙 <kbd>Ctrl</kbd>+<kbd>V</kbd> 尾三。',
  d: '丁 <u>下划线文字</u> 尾四。',
  e: '戊 <kbd>Esc</kbd> 尾五。',
  f: '己 普通文字可以加下划线 尾六。',
  g: '庚 前面<kbd>K</kbd>后面 尾七。',
  h: '辛 一段用来选中的文字，看工具栏会不会自己消失。'
}
const DOC = ['# 标签', '', ...Object.values(LINES).flatMap((l) => [l, '']), ''].join('\n')
const file = join(root, 'tags.md')
await fs.writeFile(file, DOC)
const app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 9810 + Math.floor(Math.random() * 30), appArgs: [file, '--horsemd-input-trace'] })
const ev = (expression) => app.evaluate(expression)
const pm = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const key = (name, modifiers = 0) => pressKey(app.send, { key: name, modifiers })
const mouse = (type, point, extra = {}) => app.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1, ...extra })
const pointAt = (text, offset, dx = 0) => ev(`((text, offset, dx) => {
  const walker = document.createTreeWalker(${pm}, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) { const node = walker.currentNode; const at = node.nodeValue.indexOf(text); if (at < 0) continue
    node.parentElement.scrollIntoView({ block: 'center' })
    const range = document.createRange(); range.setStart(node, at + offset); range.collapse(true); const r = range.getClientRects()[0]
    return r ? { x: Math.round(r.left + dx), y: Math.round(r.top + r.height / 2) } : null }
  return null })(${JSON.stringify(text)}, ${offset}, ${dx})`)
const clickAt = async (text, offset, dx = 0) => {
  const p = await pointAt(text, offset, dx)
  assert.ok(p, `text on screen: ${text}`)
  for (const t of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(t, p)
  await sleep(250)
}
const selectText = async (text) => {
  const from = await pointAt(text, 0, 1)
  const to = await pointAt(text, text.length, -1)
  await mouse('mouseMoved', from, { button: 'none' })
  await mouse('mousePressed', from, { buttons: 1 })
  for (let i = 1; i <= 5; i++) await mouse('mouseMoved', { x: from.x + (to.x - from.x) * i / 5, y: to.y }, { buttons: 1 })
  await mouse('mouseReleased', to)
  await sleep(300)
  assert.equal(await ev('String(getSelection())'), text, 'mouse selection')
}
const rightClick = async (text, offset) => {
  const p = await pointAt(text, offset)
  for (const t of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(t, p, { button: 'right', buttons: t === 'mousePressed' ? 2 : 0 })
  await sleep(300)
}
const check = async (label, prefix, expected) => {
  await sleep(800)
  const state = await ev(`(() => { const h = globalThis.__hmSourceReprintHarness; const s = h.liveSource()
    return { source: s, equivalent: h.equivalent(s, h.liveDoc()), toasts: [...document.querySelectorAll('.hm-toast-msg')].map((n) => n.textContent) } })()`)
  assert.deepEqual(state.toasts.filter((t) => /不一致|无法安全/.test(t)), [], `${label}: no mismatch warning`)
  assert.equal(state.equivalent, true, `${label}: the source reads back as the editor's document`)
  const line = state.source.split('\n').find((l) => l.startsWith(prefix))
  assert.equal(line, expected, label)
  console.log(`  ✓ ${label}: ${line}`)
}

try {
  for (let i = 0; i < 80; i++) {
    if (await ev(`Boolean((${pm})?.pmViewDesc) && Boolean(globalThis.__hmSourceReprintHarness)`)) break
    await sleep(150)
  }
  await sleep(1000)

  // 1. Deletes inside a key.
  await clickAt('Enter', 2)
  await key('Delete')
  await check('Delete inside a key keeps one key', '甲', '甲 <kbd>Ener</kbd> 尾一。')
  await key('Backspace')
  await check('Backspace inside a key keeps one key', '甲', '甲 <kbd>Eer</kbd> 尾一。')
  await clickAt('Tab', 1)
  await key('Delete')
  await key('Delete')
  await check('two Deletes to the key end', '乙', '乙 <kbd>T</kbd> 尾二。')
  await clickAt('+', 1)
  await key('Backspace')
  await check('deleting the + between two keys keeps two keys', '丙', '丙 <kbd>Ctrl</kbd><kbd>V</kbd> 尾三。')

  // 2. Right-click removes the tag at the caret.
  await clickAt('下划线', 1)
  await rightClick('下划线', 1)
  assert.equal(await ev(`document.querySelector('[data-remove-html-span]')?.dataset.removeHtmlSpan || ''`), 'u', 'the menu offers 去掉下划线')
  assert.match(await ev(`document.querySelector('[data-remove-html-span] .block-menu-name')?.textContent || ''`), /去掉下划线|Remove underline/)
  await ev(`document.querySelector('[data-remove-html-span]').click()`)
  await check('right-click › 去掉下划线', '丁', '丁 下划线文字 尾四。')
  await clickAt('Esc', 1)
  await rightClick('Esc', 1)
  assert.equal(await ev(`document.querySelector('[data-remove-html-span]')?.dataset.removeHtmlSpan || ''`), 'kbd')
  await ev(`document.querySelector('[data-remove-html-span]').click()`)
  await check('right-click › 去掉 <kbd>', '戊', '戊 Esc 尾五。')
  await rightClick('普通文字', 1)
  assert.equal(await ev(`Boolean(document.querySelector('[data-remove-html-span]'))`), false, 'plain text: no remove-tag item')
  await key('Escape')
  await sleep(200)

  // 3. Mod+U.
  await selectText('普通文字')
  await key('u', MOD_MODIFIER)
  await check('Mod+U underlines the selection', '己', '己 <u>普通文字</u>可以加下划线 尾六。')
  await clickAt('普通文字', 2)
  await key('u', MOD_MODIFIER)
  await check('Mod+U with the caret inside removes it', '己', '己 普通文字可以加下划线 尾六。')
  {
    // From 面 (before the key) to 后 (after it): the key is in the middle.
    const from = await pointAt('前面', 1, 1)
    const to = await pointAt('后面', 1, -1)
    await mouse('mouseMoved', from, { button: 'none' })
    await mouse('mousePressed', from, { buttons: 1 })
    for (let i = 1; i <= 5; i++) await mouse('mouseMoved', { x: from.x + (to.x - from.x) * i / 5, y: to.y }, { buttons: 1 })
    await mouse('mouseReleased', to)
    await sleep(300)
    assert.equal(await ev('String(getSelection())'), '面K后', 'selection across the key')
  }
  await key('u', MOD_MODIFIER)
  await check('Mod+U over a <kbd> leaves it alone', '庚', '庚 前面<kbd>K</kbd>后面 尾七。')

  // 4. Selection toolbar: stays; size follows the setting.
  await enableSelectionToolbar(ev)
  await sleep(400)
  const toolbar = () => ev(`(() => { const t = [...document.querySelectorAll('.milkdown-toolbar')].find((n) => n.dataset.show === 'true' && getComputedStyle(n).display !== 'none' && getComputedStyle(n).visibility !== 'hidden' && parseFloat(getComputedStyle(n).opacity) > 0.5)
    if (!t) return null
    const item = t.querySelector('.toolbar-item').getBoundingClientRect(); return { item: Math.round(item.width), width: Math.round(t.getBoundingClientRect().width) } })()`)
  await selectText('一段用来选中的文字')
  let tb = await toolbar()
  assert.ok(tb, 'the toolbar shows on the selection')
  assert.equal(tb.item, 28, `medium toolbar buttons by default: ${JSON.stringify(tb)}`)
  const medium = tb.width
  await sleep(3000)
  assert.ok(await toolbar(), 'the toolbar is still there 3 s later')
  console.log(`  ✓ toolbar stays (medium: ${medium} px wide)`)
  for (const [size, px] of [['small', 24], ['large', 32]]) {
    await ev(`(() => { const raw = JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}'); raw.selectionToolbarSize = ${JSON.stringify(size)}; localStorage.setItem('horsemd.settings.v1', JSON.stringify(raw)); window.dispatchEvent(new StorageEvent('storage', { key: 'horsemd.settings.v1', newValue: JSON.stringify(raw) })) })()`)
    await sleep(500)
    tb = await toolbar()
    assert.ok(tb && tb.item === px, `${size} toolbar buttons: ${JSON.stringify(tb)}`)
    console.log(`  ✓ ${size}: ${tb.item} px buttons, ${tb.width} px wide`)
  }
  console.log('PASS inline tags + toolbar: deletes keep one <kbd>, right-click removes <u> / <kbd>, Mod+U toggles underline (not over a <kbd>), the toolbar stays and follows its size setting')
} finally {
  await stopBuiltElectron(app, { removeProfile: true })
  await fs.rm(root, { recursive: true, force: true })
}
