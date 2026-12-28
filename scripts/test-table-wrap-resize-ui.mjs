// Column edges can be dragged with 宽表自动换行 on (#215, Windows): the table
// stays as wide as the text and only the two columns beside the edge change.
// Real mouse: the edge follows the pointer, the others keep their width, no
// column under 25 px, the table's own right edge is fixed; the parts hold in a
// narrower window, a new column gets its part, the switch turned off and on,
// undo; a table dragged while it scrolled fits; read-only: nothing; not a byte
// of the file changes for it (LF + CRLF).
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const windows = process.platform === 'win32'
const mac = process.platform === 'darwin'
const root = await mkdtemp(join(tmpdir(), 'horsemd-table-wrap-'))
const long = '一段比较长的说明文字，用来把这一列撑宽，看它在正文宽度里怎么折行。'.repeat(2)
const DOC = ['# 表', '', '| 名称 | 说明 | 链接 |', '| --- | --- | --- |', `| 甲 | ${long} | https://example.com/${'averylongpath'.repeat(6)} |`, '| 乙 | 短 | x |', '', '| a | b |', '| --- | --- |', '| 1 | 2 |', '', '尾。', ''].join('\n')
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app
const js = (code) => app.evaluate(code)
const until = async (code, what, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { const value = await js(code); if (value) return value } throw new Error(what) }
const setting = (values) => js(`(() => { const key = 'horsemd.settings.v1', old = localStorage.getItem(key), next = JSON.stringify({ ...JSON.parse(old || '{}'), ...${JSON.stringify(values)} }); localStorage.setItem(key, next); window.dispatchEvent(new StorageEvent('storage', { key, oldValue: old, newValue: next, storageArea: localStorage })) })()`)
const table = async (index = 0) => JSON.parse(await js(`(() => { const t = ${editor}.querySelectorAll('table.children')[${index}], w = t.closest('.table-wrapper'), h = t.rows[0]; return JSON.stringify({ width: t.getBoundingClientRect().width, room: w.clientWidth, over: w.scrollWidth - w.clientWidth, columns: [...h.cells].map((c) => c.getBoundingClientRect().width), stored: [...h.cells].map((c) => c.getAttribute('data-colwidth')), spill: [...t.querySelectorAll('td, th')].filter((c) => c.scrollWidth > c.clientWidth + 1).length }) })()`))
const near = (a, b, by = 1.5) => Math.abs(a - b) <= by
const fits = (t, what) => { assert.ok(near(t.width, t.room, 2) && t.over <= 1, `${what}: as wide as the text ${JSON.stringify(t)}`); assert.equal(t.spill, 0, `${what}: no text over a cell's edge ${JSON.stringify(t)}`) }
const mouse = (type, x, y, more = {}) => app.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1, ...more })
const edge = (column, index = 0) => js(`(() => { const t = ${editor}.querySelectorAll('table.children')[${index}]; t.rows[0].scrollIntoView({ block: 'center' }); const b = t.rows[0].cells[${column}].getBoundingClientRect(); return { x: b.right - 1, y: b.top + b.height / 2 } })()`)
const settle = () => sleep(windows ? 1500 : 250)
const drag = async (column, dx, index = 0, during) => {
  const { x, y } = await edge(column, index)
  await mouse('mouseMoved', x, y); await sleep(80)
  const shown = await js(`Boolean(document.querySelector('.hm-col-edge'))`)
  await mouse('mousePressed', x, y)
  for (const part of [0.1, 0.5, 1]) { await mouse('mouseMoved', x + dx * part, y, { button: 'left', buttons: 1 }); await sleep(40) }
  if (during) await during()
  await mouse('mouseReleased', x + dx, y)
  await settle()
  return shown
}
const press = async (key, code, vk, modifiers) => { for (const type of ['rawKeyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers, ...(mac && key === 'z' && type === 'rawKeyDown' ? { commands: ['undo'] } : {}) }) }
const MOD = mac ? 4 : 2

try {
  for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const file = join(root, `${name}.md`)
    const source = DOC.replaceAll('\n', eol)
    await writeFile(file, source)
    app = await launchBuiltElectron({ profileDir: join(root, name), port: 29700 + process.pid % 90, appArgs: [file, '--horsemd-input-trace'] })
    await until(`${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('尾')`, 'ready', 40_000)
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await setting({ tableAutoWrap: true })
    await until(`document.body.classList.contains('hm-table-auto-wrap')`, 'on')
    await settle()
    const before = await table()
    fits({ ...before, spill: 0 }, 'before')

    let live
    assert.equal(await drag(0, 90, 0, async () => { live = await table(); assert.equal(await js(`document.querySelectorAll('.hm-table-insert-layer [data-show=true], [class*=table-insert][data-show=true]').length`), 0, 'no + where the edge was') }), true, 'the edge shows that it can be dragged')
    const wider = await table()
    for (const [t, what] of [[live, 'while dragging'], [wider, 'after']]) {
      fits(t, what)
      assert.ok(near(t.columns[0], before.columns[0] + 90, 3), `${what}: the edge is under the pointer ${JSON.stringify([before, t])}`)
      assert.ok(near(t.columns[2], before.columns[2]), `${what}: the third column stays ${JSON.stringify([before, t])}`)
    }
    assert.ok(wider.stored.every(Boolean), 'every column has its part')
    assert.equal(await js(`Boolean(document.querySelector('.hm-save-fab'))`), false, 'widths are not in the file: nothing to save')
    if (process.env.SHOTS && name === 'LF') await writeFile(join(process.env.SHOTS, 'wrap-resized.png'), Buffer.from((await app.send('Page.captureScreenshot')).result.data, 'base64'))

    // Far beyond: neither column goes.
    await drag(1, -900)
    const least = await table()
    fits({ ...least, spill: 0 }, 'far left')
    assert.ok(least.columns.every((w) => w >= 24), JSON.stringify(least))
    await drag(1, 200)

    // The table's own edge.
    const fixed = await table()
    assert.equal(await drag(2, 60), false, 'its right edge is no edge to drag')
    assert.deepEqual((await table()).columns, fixed.columns)

    // Undo: one step.
    await js(`${editor}.focus()`)
    await press('z', 'KeyZ', 90, MOD)
    await settle()
    assert.ok(near((await table()).columns[1], least.columns[1]), 'one undo takes one drag back')

    // A narrower window: the same parts.
    await drag(1, 200)
    const wide = await table()
    await app.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 820, deviceScaleFactor: 1, mobile: false })
    await settle()
    const narrow = await table()
    assert.ok(narrow.width < wide.width - 50, 'narrower')
    fits({ ...narrow, spill: 0 }, 'narrow')
    narrow.columns.forEach((w, i) => assert.ok(near(w / narrow.width, wide.columns[i] / wide.width, 0.01), `part ${i}`))
    await app.send('Emulation.clearDeviceMetricsOverride')
    await settle()

    // Off: the widths in pixels, as ever; on again: the parts.
    await setting({ tableAutoWrap: false }); await settle()
    const off = await table()
    off.columns.forEach((w, i) => assert.ok(near(w, wide.columns[i], 2), `off, column ${i} ${JSON.stringify([off, wide])}`))
    // There one column alone gets wider; with the switch on it still fits.
    await drag(0, 120, 1)
    await drag(0, 300)
    assert.ok((await table()).width > wide.width + 200, 'a table that scrolls grows')
    await setting({ tableAutoWrap: true }); await settle()
    fits({ ...await table(), spill: 0 }, 'on again')
    fits(await table(1), 'the second table')
    await drag(0, 80, 1)
    fits(await table(1), 'the second table, dragged')

    // A column added: a part like the others', nothing pushed out.
    const { x, y } = await js(`(() => { ${editor}.querySelectorAll('table.children')[0].rows[2].scrollIntoView({ block: 'center' }); const b = ${editor}.querySelectorAll('table.children')[0].rows[2].cells[0].getBoundingClientRect(); return { x: b.left + 14, y: b.top + b.height / 2 } })()`)
    await mouse('mousePressed', x, y, { button: 'right' }); await mouse('mouseReleased', x, y, { button: 'right' })
    await until(`Boolean(document.querySelector('[data-table-action=colRight]'))`, 'the table menu')
    await js(`document.querySelector('[data-table-action=colRight]').click()`)
    await settle()
    const more = await table()
    assert.equal(more.columns.length, 4)
    fits({ ...more, spill: 0 }, 'a new column')
    assert.ok(more.columns[1] > 40, JSON.stringify(more))
    await js(`${editor}.focus()`)
    await press('z', 'KeyZ', 90, MOD); await settle()
    assert.equal((await table()).columns.length, 3)

    // The file: only what is typed.
    const end = await js(`(() => { [...${editor}.querySelectorAll('p')].at(-1).scrollIntoView({ block: 'center' }); const b = [...${editor}.querySelectorAll('p')].at(-1).getBoundingClientRect(); return { x: b.left + 200, y: b.top + b.height / 2 } })()`)
    await mouse('mousePressed', end.x, end.y); await mouse('mouseReleased', end.x, end.y)
    await app.send('Input.insertText', { text: '好' })
    await sleep(600)
    await until(`Boolean(document.querySelector('.hm-save-fab'))`, 'to be saved')
    await js(`document.querySelector('.hm-save-fab').click()`)
    let saved = ''
    for (let i = 0; i < 100 && !saved.includes('好'); i += 1) { await sleep(100); saved = await readFile(file, 'utf8') }
    assert.equal(saved, source.replace('尾。', '尾。好'))

    // Read-only.
    await setting({ readingMode: true }); await settle()
    const still = await table()
    assert.equal(await drag(0, 60), false)
    assert.deepEqual((await table()).columns, still.columns)
    await stopBuiltElectron(app); app = null
  }
  console.log('PASS table wrap resize: with 宽表自动换行 a dragged edge divides the width between two columns, the table never leaves the text; window, switch, undo, new column, file bytes, read-only (LF + CRLF)')
} finally {
  if (app) await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
