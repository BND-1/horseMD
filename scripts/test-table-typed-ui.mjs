// A table typed line by line in the rich editor (user report 2026-12-15:
// `| 序号 | 功能 |`, Enter, `| --- | --- |` stayed two paragraphs, a blank
// line apart in the file). Typora: Enter at the end of `| a | b |` makes the
// table. Real keys, the saved bytes, a cold reopen, LF and CRLF:
//   - the header line + Enter: a table, the caret in its first empty cell;
//   - a header line and a delimiter row already two paragraphs: Enter at the
//     end of the delimiter row joins them, aligned as written;
//   - a `|` inside inline code does not split a cell;
//   - undo gives the typed line back;
//   - not a table: no leading `|`, one cell, the caret inside the line.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-table-typed-'))
const port = 29600 + process.pid % 90
const mod = process.platform === 'darwin' ? 4 : 2
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null

const open = async (file) => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${Math.random().toString(36).slice(2)}`), port, appArgs: [file, '--horsemd-input-trace'] })
  for (let i = 0; i < 120; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('结尾'))`)) break
    await sleep(100)
  }
  await sleep(500)
}
// The caret at the end / start of `text` with a real click.
const caretAt = async (text, side = 'end') => {
  const at = await app.evaluate(`(async () => {
    const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; let hit = null
    while ((n = w.nextNode())) { const i = n.data.lastIndexOf(${JSON.stringify(text)}); if (i >= 0) { hit = [n, i]; break } }
    if (!hit) return null
    hit[0].parentElement.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 150))
    const r = document.createRange(); const i = hit[1]; const last = i + ${text.length} - 1
    if (${JSON.stringify(side)} === 'end') r.setStart(hit[0], last), r.setEnd(hit[0], last + 1); else r.setStart(hit[0], i), r.setEnd(hit[0], i + 1)
    const b = r.getBoundingClientRect(); return { x: ${JSON.stringify(side)} === 'end' ? b.right - 1 : b.left + 1, y: b.top + b.height / 2 } })()`)
  assert.ok(at, `「${text}」 is on screen`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  await sleep(250)
}
const enter = async () => { await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(250) }
const type = async (text) => { await typeTextLikeUser(app.send, text, { delayMs: 50 }); await sleep(200) }
// The top-level blocks: tables as rows of cell texts (+ alignments), others as their text.
const blocks = () => app.evaluate(`JSON.stringify((() => {
  const out = []
  globalThis.__hmSourceReprintHarness.liveDoc().forEach((n) => {
    if (n.type.name === 'table') {
      const rows = []; const align = []
      n.forEach((row, _o, r) => { const cells = []; row.forEach((cell) => { cells.push(cell.textContent); if (r === 0) align.push(cell.attrs.alignment) }); rows.push(cells) })
      out.push({ table: rows, align })
    } else if (!(n.type.name === 'paragraph' && !n.content.size)) out.push(n.type.name + ':' + n.textContent)
  })
  return out
})())`).then(JSON.parse)
const caret = () => app.evaluate(`(() => { const { $from } = globalThis.__hmSourceReprintHarness.view().state.selection
  let cell = null, row = -1, col = -1
  for (let d = $from.depth; d > 0; d--) { const n = $from.node(d); if (/^table_(cell|header)$/.test(n.type.name)) { cell = n.type.name; col = $from.index(d - 1); row = $from.index(d - 2) } }
  return JSON.stringify({ cell, row, col, parent: $from.parent.type.name }) })()`).then(JSON.parse)
const failure = () => app.evaluate(`JSON.stringify(globalThis.__hmLastSyncFailure ? { reason: __hmLastSyncFailure.reason } : null)`)
const save = async () => {
  await sleep(700)
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  for (let i = 0; i < 40; i += 1) { await sleep(100); if (!(await app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`))) break }
  await sleep(200)
}
// No pause, the saved bytes, the same document after a cold reopen.
const check = async (name, file, expected) => {
  assert.equal(await failure(), 'null', `${name}: no pause`)
  assert.equal(await app.evaluate(`document.querySelectorAll('.toast').length`), 0, `${name}: no toast`)
  await save()
  assert.equal(await readFile(file, 'utf8'), expected, `${name}: the saved bytes`)
  const live = await blocks()
  await stopBuiltElectron(app); app = null
  await open(file)
  assert.deepEqual(await blocks(), live, `${name}: reopened the same`)
  await stopBuiltElectron(app); app = null
}

const START = '# 标题\n\n上文。\n\n结尾。\n'
try {
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const spell = (text) => text.replace(/\n/g, eol)

    // 1. The report: the header line, Enter → the table; the caret in its first cell.
    let file = join(root, `typed-${eolName}.md`)
    await writeFile(file, spell(START))
    await open(file)
    await caretAt('上文。')
    await enter()
    await type('| 序号 | 功能 |')
    await enter()
    assert.deepEqual(await blocks(), ['heading:标题', 'paragraph:上文。', { table: [['序号', '功能'], ['', '']], align: [null, null] }, 'paragraph:结尾。'], `header line + Enter is a table (${eolName})`)
    assert.deepEqual(await caret(), { cell: 'table_cell', row: 1, col: 0, parent: 'paragraph' }, `the caret is in the first empty cell (${eolName})`)
    await type('1')
    await pressKey(app.send, { key: 'Tab', code: 'Tab' }); await sleep(200)
    await type('目录')
    await check(`typed table (${eolName})`, file, spell('# 标题\n\n上文。\n\n| 序号 | 功能 |\n| --- | --- |\n| 1 | 目录 |\n\n结尾。\n'))
    console.log(`ok   header line + Enter (${eolName})`)

    // 2. Two paragraphs already (what the editor made before): Enter at the end of the delimiter row.
    file = join(root, `two-${eolName}.md`)
    await writeFile(file, spell('# 标题\n\n| 序号 | 功能 |\n\n| :-- | --: |\n\n结尾。\n'))
    await open(file)
    await caretAt('--: |')
    await enter()
    assert.deepEqual(await blocks(), ['heading:标题', { table: [['序号', '功能'], ['', '']], align: ['left', 'right'] }, 'paragraph:结尾。'], `delimiter row + Enter joins the header line (${eolName})`)
    assert.deepEqual(await caret(), { cell: 'table_cell', row: 1, col: 0, parent: 'paragraph' }, `the caret is in the first empty cell (${eolName})`)
    await type('a')
    await check(`delimiter row (${eolName})`, file, spell('# 标题\n\n| 序号 | 功能 |\n| :--- | ---: |\n| a |  |\n\n结尾。\n'))
    console.log(`ok   header line + delimiter row + Enter (${eolName})`)
  }

  // 3. A `|` in inline code stays in its cell; marks stay.
  let file = join(root, 'code.md')
  await writeFile(file, START)
  await open(file)
  await caretAt('上文。')
  await enter()
  await type('| `a|b` | **粗** |')
  await enter()
  assert.deepEqual((await blocks())[2], { table: [['a|b', '粗'], ['', '']], align: [null, null] }, 'a pipe in inline code does not split a cell')
  const marks = await app.evaluate(`JSON.stringify((() => { const t = globalThis.__hmSourceReprintHarness.liveDoc().child(2).firstChild; return [t.child(0).firstChild.firstChild.marks.map((m) => m.type.name), t.child(1).firstChild.firstChild.marks.map((m) => m.type.name)] })())`)
  assert.equal(marks, JSON.stringify([['inlineCode'], ['strong']]), 'inline code and bold stay in the header cells')
  await type('x')
  await check('inline code in a cell', file, '# 标题\n\n上文。\n\n| `a\\|b` | **粗** |\n| --- | --- |\n| x |  |\n\n结尾。\n')
  console.log('ok   a pipe in inline code, bold in a header cell')

  // 4. Undo gives the line back; Enter makes the table again.
  file = join(root, 'undo.md')
  await writeFile(file, START)
  await open(file)
  await caretAt('上文。')
  await enter()
  await type('| a | b |')
  await enter()
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: mod }); await sleep(300)
  assert.deepEqual(await blocks(), ['heading:标题', 'paragraph:上文。', 'paragraph:| a | b |', 'paragraph:结尾。'], 'undo: the typed line is back')
  await enter()
  assert.deepEqual((await blocks())[2], { table: [['a', 'b'], ['', '']], align: [null, null] }, 'Enter again: the table')
  await stopBuiltElectron(app); app = null
  console.log('ok   undo gives the line back')

  // 5. Not a table: Enter makes a new paragraph as before.
  for (const [line, side, expected] of [
    ['a | b', 'end', ['paragraph:a | b', 'paragraph:x']],
    ['| a |', 'end', ['paragraph:| a |', 'paragraph:x']],
    ['| a | b |', 'middle', ['paragraph:| a ', 'paragraph:x| b |']]
  ]) {
    file = join(root, 'not.md')
    await writeFile(file, `# 标题\n\n${line}\n\n结尾。\n`)
    await open(file)
    if (side === 'middle') await caretAt('| b |', 'start')
    else await caretAt(line)
    await enter()
    await type('x')
    assert.deepEqual((await blocks()).slice(1, 3), expected, `not a table: ${line} (${side})`)
    assert.equal(await failure(), 'null', `not a table: ${line}: no pause`)
    await stopBuiltElectron(app); app = null
  }
  console.log('ok   no leading pipe, one cell, the caret inside the line: a new paragraph')
  console.log('PASS typed tables: `| a | b |` + Enter is a table (Typora), a delimiter row joins the line above, saved byte for byte, LF + CRLF, undo gives the line back')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
