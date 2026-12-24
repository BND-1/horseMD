// A table row with more or fewer cells than the header (user report
// 2026-12-23: rows an AI joined with a literal `\n`, one row of 19 cells
// under a 3-column header). GFM, GitHub and Typora give every row the
// header's width: extra cells ignored, missing ones empty. The editor kept
// the ragged rows (19 squeezed columns), and the first keystroke let
// prosemirror-tables pad every row and the header to 19, which the save
// wrote out: 27 lines changed for one typed character, no warning.
// remark-table-columns.js cuts / pads rows in the parse. Checked here, by
// real file bytes: the editor table is the header's width and so is the
// screen; nothing dirty on open; a key in a cell changes only that cell; a
// key in a padded cell rewrites only that row; the ignored cells stay in
// the file; a cold reopen reads the same; and a table printed from scratch
// writes cells without escapes they do not need (`HAL_NAND_Reset`, `x*y`;
// Typora), LF and CRLF.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-table-ragged-'))
const port = 29400 + process.pid % 90
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null

const DOC = [
  '# 标题',
  '',
  '| 版本 | 日期 | 说明 |',
  '| ---- | ---------- | ------------ |',
  '| v2 | 12-13 | 用 HAL_NAND_Reset，a\\|b |\\n| v1 | 12-12 | 乙 |',
  '| v0 | 12-10 |',
  '| va | 12-09 | 首版         |',
  '',
  '| a | b |',
  '|:-- | --: |',
  '| x | y | z | w |',
  '',
  '尾。',
  ''
].join('\n')

const open = async (file) => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${Math.random().toString(36).slice(2)}`), port, appArgs: [file, '--horsemd-input-trace'] })
  for (let i = 0; i < 120; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('尾'))`)) break
    await sleep(100)
  }
  await sleep(600)
}
const shape = () => app.evaluate(`JSON.stringify((() => {
  const tables = []
  globalThis.__hmSourceReprintHarness.liveDoc().descendants((n) => { if (n.type.name === 'table') { const rows = []; n.forEach((r) => { const cells = []; r.forEach((c) => cells.push(c.textContent)); rows.push(cells) }); tables.push(rows); return false } })
  return tables })())`).then(JSON.parse)
const domColumns = () => app.evaluate(`JSON.stringify([...${editor}.querySelectorAll('table')].map((t) => [...t.querySelectorAll('tr')].map((tr) => tr.children.length)).filter((rows) => rows.length))`).then(JSON.parse)
const caretIn = (rowStart, cellIndex, at = 'end') => app.evaluate(`(() => {
  const v = globalThis.__hmSourceReprintHarness.view(); let pos = -1
  v.state.doc.descendants((n, p) => {
    if (pos >= 0 || n.type.name !== 'table_row' || !n.firstChild || n.firstChild.textContent !== ${JSON.stringify(rowStart)}) return
    let q = p + 1
    for (let i = 0; i < ${cellIndex}; i++) q += n.child(i).nodeSize
    const cell = n.child(${cellIndex})
    pos = ${JSON.stringify(at)} === 'end' ? q + cell.nodeSize - 2 : q + 2
  })
  if (pos < 0) return false
  v.focus(); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(pos))))
  return true })()`)
const failure = () => app.evaluate(`JSON.stringify(globalThis.__hmLastSyncFailure ? { reason: __hmLastSyncFailure.reason } : null)`)
const dirty = () => app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`)
const save = async () => {
  await sleep(700)
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  for (let i = 0; i < 40; i += 1) { await sleep(100); if (!(await dirty())) break }
  await sleep(200)
}

try {
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const spell = (text) => text.replace(/\n/g, eol)
    const file = join(root, `ragged-${eolName}.md`)
    await writeFile(file, spell(DOC))
    await open(file)
    const expectedShape = [
      [['版本', '日期', '说明'], ['v2', '12-13', '用 HAL_NAND_Reset，a|b'], ['v0', '12-10', ''], ['va', '12-09', '首版']],
      [['a', 'b'], ['x', 'y']]
    ]
    assert.deepEqual(await shape(), expectedShape, `every row has the header's width (${eolName})`)
    assert.deepEqual(await domColumns(), [[3, 3, 3, 3], [2, 2]], `the screen shows the header's width (${eolName})`)
    assert.ok(!(await app.evaluate(`${editor}.textContent.includes('v1')`)), 'the ignored cells are not shown (GFM, Typora)')
    assert.equal(await dirty(), false, `opening changes nothing (${eolName})`)

    // A key in a cell: only that cell changes (authored padding kept).
    assert.ok(await caretIn('va', 2, 'start'), 'caret in 首版')
    await app.send('Input.insertText', { text: 'X' }); await sleep(600)
    assert.deepEqual((await shape())[0].map((row) => row.length), [3, 3, 3, 3], `one key does not widen the table (${eolName})`)
    await save()
    let expected = DOC.replace('| va | 12-09 | 首版         |', '| va | 12-09 | X首版         |')
    assert.equal(await readFile(file, 'utf8'), spell(expected), `only the typed cell changed (${eolName})`)

    // A key in a padded cell: only that row is written again.
    assert.ok(await caretIn('v0', 2), 'caret in the padded cell')
    await app.send('Input.insertText', { text: 'Y' }); await sleep(600)
    await save()
    expected = expected.replace('| v0 | 12-10 |', '| v0 | 12-10 | Y |')
    assert.equal(await readFile(file, 'utf8'), spell(expected), `a padded cell rewrites only its row, the ignored cells stay (${eolName})`)

    // The second table: a key in its first row keeps the ignored `| z | w |`.
    assert.ok(await caretIn('x', 1), 'caret in y')
    await app.send('Input.insertText', { text: 'Z' }); await sleep(600)
    await save()
    expected = expected.replace('| x | y | z | w |', '| x | yZ | z | w |')
    assert.equal(await readFile(file, 'utf8'), spell(expected), `extra cells stay in the file (${eolName})`)

    // A table typed from scratch is printed by the serializer: no escape a
    // cell does not need.
    const tail = await app.evaluate(`(() => { const v = globalThis.__hmSourceReprintHarness.view(); let at = -1; v.state.doc.descendants((n, p) => { if (n.isTextblock && n.textContent === '尾。') at = p + n.nodeSize - 1 }); v.focus(); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(at)))); return at })()`)
    assert.ok(tail > 0, 'caret after 尾。')
    await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(150)
    await typeTextLikeUser(app.send, '| HAL_NAND_Reset | x*y |', { delayMs: 30 }); await sleep(150)
    await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(600)
    assert.equal(await failure(), 'null', `no pause (${eolName})`)
    await save()
    const saved = await readFile(file, 'utf8')
    assert.ok(saved.includes(spell('| HAL_NAND_Reset | x*y |\n| --- | --- |')), `a new table is saved as typed (${eolName}): ${JSON.stringify(saved.slice(saved.indexOf('尾')))}`)
    assert.equal(await failure(), 'null', `no pause (${eolName})`)
    assert.equal(await app.evaluate(`document.querySelectorAll('.toast').length`), 0, `no toast (${eolName})`)
    const before = await shape()
    await stopBuiltElectron(app); app = null
    await open(file)
    assert.deepEqual(await shape(), before, `a cold reopen reads the same (${eolName})`)
    assert.equal(await dirty(), false, `reopening changes nothing (${eolName})`)
    await stopBuiltElectron(app); app = null
    console.log(`ok   ragged tables: header width, one cell changed per key, padded cell → its row, ignored cells kept, new table unescaped, reopen (${eolName})`)
  }
  console.log('PASS ragged tables: rows cut / padded to the header (GFM, Typora); opening changes nothing; a key changes only its cell (no 19-column padding); a padded cell rewrites only its row; ignored cells stay in the file; a new table saves HAL_NAND_Reset / x*y as typed; cold reopen; LF + CRLF')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
