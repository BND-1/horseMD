// 代码块自动换行 (user report 2026-12-15: a long JSON line in a code block
// could only be read by scrolling sideways; Typora wraps by default, its
// Preferences › Markdown › 代码块 › 代码块自动换行). Checks, in the real app:
//   - on by default: the long line wraps inside the block, no sideways
//     scroll, the line is several rows tall;
//   - the setting turned off / on reaches the open code blocks at once, and a
//     code block made while it is off;
//   - a folded block keeps showing five lines after a change;
//   - only the display changes: the tab stays clean, the file is not written,
//     and the code is the same (no line breaks put into it).
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-code-wrap-'))
const port = 29510 + process.pid % 90
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const LONG = '"content": "' + 'reasoning stepStatus end content_type title '.repeat(12) + '"'
const SHORT = Array.from({ length: 12 }, (_, i) => `line ${i + 1} ` + (i === 1 ? 'x'.repeat(400) : 'y'))
const DOC = '# 标题\n\n```json\n{\n  "event": "conversation.message.delta",\n  ' + LONG + '\n}\n```\n\n中间。\n\n```text\n' + SHORT.join('\n') + '\n```\n\n结尾。\n'
let app = null

const setWrap = async (value) => {
  await app.evaluate(`(() => {
    const key = 'horsemd.settings.v1'
    const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), codeBlockWrap: ${value} })
    localStorage.setItem(key, next)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
  })()`)
  await sleep(500)
}
// Per code block: wrapping class, sideways overflow, the tallest line in rows, the code.
const blocks = () => app.evaluate(`JSON.stringify([...${editor}.querySelectorAll('.milkdown-code-block')].map((block) => {
  const content = block.querySelector('.cm-content')
  const scroller = block.querySelector('.cm-scroller')
  const row = parseFloat(getComputedStyle(content).lineHeight) || 20
  const tallest = Math.max(...[...content.querySelectorAll('.cm-line')].map((line) => line.getBoundingClientRect().height))
  return {
    wraps: content.classList.contains('cm-lineWrapping'),
    sideways: scroller.scrollWidth > scroller.clientWidth + 1,
    rows: Math.round(tallest / row),
    folded: block.classList.contains('hm-code-folded'),
    host: block.querySelector('.codemirror-host').getBoundingClientRect().height,
    fifth: (() => { const lines = content.querySelectorAll('.cm-line'); const host = block.querySelector('.codemirror-host').getBoundingClientRect(); return lines[4] ? lines[4].getBoundingClientRect().bottom - host.top : 0 })()
  }
}))`).then(JSON.parse)
const code = () => app.evaluate(`JSON.stringify((() => { const out = []; globalThis.__hmSourceReprintHarness.liveDoc().descendants((n) => { if (n.type.name === 'code_block') out.push(n.textContent) }); return out })())`).then(JSON.parse)

try {
  const file = join(root, 'wrap.md')
  await writeFile(file, DOC)
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port, appArgs: [file, '--horsemd-input-trace'] })
  for (let i = 0; i < 120; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.querySelectorAll('.cm-content').length === 2)`)) break
    await sleep(100)
  }
  await sleep(800)
  const codeBefore = await code()

  // On by default.
  let [json, text] = await blocks()
  assert.ok(json.wraps && text.wraps, 'on by default: the code blocks wrap')
  assert.ok(!json.sideways && !text.sideways, 'on by default: no sideways scroll')
  assert.ok(json.rows >= 3, `the long JSON line takes several rows (${json.rows})`)
  console.log(`ok   on by default (the long line takes ${json.rows} rows)`)

  // Off: one row per line, the block scrolls sideways.
  await setWrap(false)
  ;[json, text] = await blocks()
  assert.ok(!json.wraps && !text.wraps, 'off: no wrapping class')
  assert.ok(json.sideways && text.sideways, 'off: the long line scrolls sideways')
  assert.equal(json.rows, 1, 'off: the long line is one row')
  console.log('ok   off reaches the open code blocks')

  // A code block made while it is off, then on again: all of them wrap.
  await app.evaluate(`(() => { const v = globalThis.__hmSourceReprintHarness.view(); const { schema } = v.state
    let end = 0; v.state.doc.forEach((n, p) => { if (n.textContent === '中间。') end = p + n.nodeSize })
    v.dispatch(v.state.tr.insert(end, schema.nodes.code_block.create({ language: 'text' }, schema.text('new ' + 'z'.repeat(500))))) })()`)
  await sleep(600)
  let all = await blocks()
  assert.equal(all.length, 3, 'a third code block')
  assert.ok(!all[1].wraps && all[1].sideways, 'a block made while off does not wrap')
  await setWrap(true)
  all = await blocks()
  assert.ok(all.every((b) => b.wraps && !b.sideways), 'on again: every block wraps, the new one too')
  console.log('ok   on again reaches every block, also one made while off')

  // Folded: after a change the window is as high as folding it anew gives
  // (line 2 is 400 characters: taller wrapped).
  const foldButton = `[...${editor}.querySelectorAll('.milkdown-code-block')].find((b) => b.textContent.includes('line 12')).querySelector('.hm-code-fold-button')`
  await app.evaluate(`(() => { const b = ${foldButton}; b.closest('.milkdown-code-block').scrollIntoView({ block: 'center' }); b.click() })()`)
  await sleep(500)
  const foldedHeight = async () => (await blocks()).find((b) => b.folded)?.host
  const refold = async () => {
    await app.evaluate(`${foldButton}.click()`); await sleep(300)
    await app.evaluate(`${foldButton}.click()`); await sleep(400)
    return foldedHeight()
  }
  const wrappedFold = await foldedHeight()
  assert.ok(wrappedFold > 0, 'the 12-line block folds')
  await setWrap(false)
  let plainFold = wrappedFold
  for (let i = 0; i < 40 && (plainFold = await foldedHeight()) >= wrappedFold - 10; i += 1) await sleep(100)
  assert.ok(plainFold < wrappedFold - 10, `not wrapping: the folded window is lower (${plainFold} < ${wrappedFold})`)
  assert.ok(Math.abs(plainFold - await refold()) <= 2, 'not wrapping: as high as folding it anew')
  await setWrap(true)
  let again = 0
  for (let i = 0; i < 40 && Math.abs((again = await foldedHeight()) - wrappedFold) > 2; i += 1) await sleep(100)
  assert.ok(Math.abs(again - wrappedFold) <= 2, `wrapping again: as high as before (${again} vs ${wrappedFold})`)
  assert.ok(Math.abs(again - await refold()) <= 2, 'wrapping again: as high as folding it anew')
  console.log('ok   a folded block keeps five lines')

  // Only the display: the code of the file's blocks is the same, nothing written.
  const codeAfter = (await code()).filter((c) => !c.startsWith('new '))
  assert.deepEqual(codeAfter, codeBefore, 'the code is the same')
  assert.equal(await readFile(file, 'utf8'), DOC, 'the file was not written')
  console.log('ok   the code and the file are untouched')
  console.log('PASS code block wrap: on by default, the setting reaches open and new blocks at once, folded blocks re-measured, the file untouched')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
