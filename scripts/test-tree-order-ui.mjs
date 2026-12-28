// The files of the workspace in the order a person drags them into (user
// request 2026-12-26). Real presses; the browser starts the drag itself.
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey } from './lib/human-input.mjs'

// Not a real path: /private/… is no folder a workspace may hold.
const root = await mkdtemp(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'horsemd-tree-order-'))
const ws = join(root, 'ws')
const other = join(root, 'other')
const port = Number(process.env.CDP_PORT || 9900 + (process.pid % 60))
const exists = (p) => access(p).then(() => true, () => false)
let app = null
let drag = null

const start = async (appArgs = []) => {
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port, appArgs, cleanProfile: false })
  app.ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.method === 'Input.dragIntercepted') drag = message.params.data
  })
  await app.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await app.send('Input.setInterceptDrags', { enabled: true })
  await app.evaluate(`window.__alerts = []; window.alert = (m) => { window.__alerts.push(String(m)) }`)
}
const rows = () => app.evaluate(`[...document.querySelectorAll('.sidebar[data-variant=workspace] .tree-row')].map((n) => ' '.repeat(Math.round((parseFloat(n.style.paddingLeft) - 8) / 14)) + n.querySelector('.tree-label')?.textContent)`)
const waitRows = async (expected, what) => {
  let now
  for (let i = 0; i < 80; i += 1) {
    now = await rows()
    if (JSON.stringify(now) === JSON.stringify(expected)) return
    await sleep(100)
  }
  assert.deepEqual(now, expected, what)
}
const box = async (label) => {
  const b = await app.evaluate(`(() => { const n = [...document.querySelectorAll('.sidebar[data-variant=workspace] .tree-row')].find((r) => r.querySelector('.tree-label')?.textContent === ${JSON.stringify(label)}); if (!n) return null; n.scrollIntoView({ block: 'nearest' }); const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, pad: parseFloat(n.style.paddingLeft) } })()`)
  assert.ok(b, `no row ${label}`)
  return b
}
const mouse = (type, x, y, extra = {}) => app.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra })
const click = async (label, button = 'left') => {
  const b = await box(label)
  const x = b.x + b.pad + 40; const y = b.y + b.h / 2
  await mouse('mouseMoved', x, y, { button: 'none', buttons: 0 })
  await mouse('mousePressed', x, y, { button, buttons: button === 'right' ? 2 : 1 })
  await mouse('mouseReleased', x, y, { button })
  await sleep(200)
}
// `where`: 'before' | 'after' | 'into'; `left`: the pointer at the row's left edge.
const dragTo = async (label, target, where, { left = false, look, hold = 0 } = {}) => {
  drag = null
  const a = await box(label)
  const from = [a.x + a.pad + 40, a.y + a.h / 2]
  await mouse('mouseMoved', ...from, { button: 'none', buttons: 0 })
  await mouse('mousePressed', ...from); await sleep(200)
  for (const d of [3, 6, 10, 14]) { await mouse('mouseMoved', from[0] + d, from[1] + d / 3); await sleep(30) }
  await sleep(80)
  const data = drag
  if (!data) { await mouse('mouseReleased', ...from); return false }
  let to
  if (target === null) {
    to = await app.evaluate(`(() => { const r = document.querySelector('.sidebar[data-variant=workspace] .tree').getBoundingClientRect(); return [r.left + 60, r.bottom - 6] })()`)
  } else {
    const b = await box(target)
    to = [left ? b.x + 4 : b.x + b.pad + 40, b.y + b.h * ({ before: 0.12, after: 0.9, into: 0.5 })[where]]
  }
  for (const type of ['dragEnter', 'dragOver', 'dragOver']) { await app.send('Input.dispatchDragEvent', { type, x: to[0], y: to[1], data }); await sleep(40) }
  if (hold) await sleep(hold)
  if (look) look(await app.evaluate(`(() => { const n = document.querySelector('.tree-row.drop-before, .tree-row.drop-after, .tree-row.drag-over'); if (n) return { row: n.querySelector('.tree-label').textContent, kind: n.className.match(/drop-before|drop-after|drag-over/)[0], left: n.style.getPropertyValue('--drop-left') }; return document.querySelector('.tree-drop-end') ? { kind: 'end' } : null })()`))
  if (process.env.SHOTS && look) await writeFile(join(process.env.SHOTS, `tree-${label}-${where || 'end'}.png`), Buffer.from((await app.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
  await app.send('Input.dispatchDragEvent', { type: 'drop', x: to[0], y: to[1], data })
  await mouse('mouseReleased', ...to)
  await sleep(300)
  return true
}
const menu = async (label) => {
  await click(label, 'right')
  return app.evaluate(`[...document.querySelectorAll('.context-menu button')].map((n) => n.textContent)`)
}
const closeMenu = () => pressKey(app.send, { key: 'Escape' })

try {
  await mkdir(join(ws, 'sub'), { recursive: true })
  await mkdir(join(ws, 'empty'))
  await mkdir(other)
  for (const name of ['v4.md', 'v11.md', 'v5.md', 'sub/1.md', 'sub/2.md']) await writeFile(join(ws, name), `# ${name}\n`)
  await writeFile(join(other, 'o.md'), '# o\n')
  await start([ws])

  // By name, numbers as numbers.
  await waitRows(['ws', ' empty', ' sub', ' v4.md', ' v5.md', ' v11.md'], 'by name')
  assert.equal((await menu('v4.md')).some((text) => /名称排序|by name/.test(text)), false)
  await closeMenu()

  // 1. A file to the top, above the folders; the line shows the place.
  let line
  assert.ok(await dragTo('v11.md', 'empty', 'before', { look: (l) => { line = l } }), 'no drag began')
  assert.deepEqual(line, { row: 'empty', kind: 'drop-before', left: '22px' })
  await waitRows(['ws', ' v11.md', ' empty', ' sub', ' v4.md', ' v5.md'], 'v11 on top')
  // Where it stands already: no line, nothing changes.
  await dragTo('v11.md', 'empty', 'before', { look: (l) => { line = l } })
  assert.equal(line, null)
  // A folder between two files; to the end by the empty space below.
  await dragTo('sub', 'v4.md', 'after')
  await waitRows(['ws', ' v11.md', ' empty', ' v4.md', ' sub', ' v5.md'], 'a folder between files')
  await dragTo('empty', null, '', { look: (l) => { line = l } })
  assert.deepEqual(line, { kind: 'end' })
  await waitRows(['ws', ' v11.md', ' v4.md', ' sub', ' v5.md', ' empty'], 'to the end')
  assert.deepEqual((await readdir(ws)).sort(), ['empty', 'sub', 'v11.md', 'v4.md', 'v5.md'], 'nothing written into the folder')

  // 2. The middle of a folder moves it in, as before; a drag resting on a
  //    closed folder opens it; between its rows is a place in it.
  await dragTo('v5.md', 'empty', 'into', { look: (l) => { line = l }, hold: 1100 })
  assert.equal(line.kind, 'drag-over')
  await waitRows(['ws', ' v11.md', ' v4.md', ' sub', ' empty', '  v5.md'], 'moved in')
  assert.ok(await exists(join(ws, 'empty', 'v5.md')))
  await click('sub')
  await waitRows(['ws', ' v11.md', ' v4.md', ' sub', '  1.md', '  2.md', ' empty', '  v5.md'], 'sub open')
  await dragTo('v4.md', '2.md', 'before')
  await waitRows(['ws', ' v11.md', ' sub', '  1.md', '  v4.md', '  2.md', ' empty', '  v5.md'], 'between two files of another folder')
  assert.ok(await exists(join(ws, 'sub', 'v4.md')))
  await dragTo('2.md', 'sub', 'after')
  await waitRows(['ws', ' v11.md', ' sub', '  2.md', '  1.md', '  v4.md', ' empty', '  v5.md'], 'first in an open folder')
  // Under the last entry: in the folder, or with the pointer at the left after it.
  await dragTo('v11.md', 'v4.md', 'after', { left: true, look: (l) => { line = l } })
  assert.equal(line.left, '22px')
  await waitRows(['ws', ' sub', '  2.md', '  1.md', '  v4.md', ' v11.md', ' empty', '  v5.md'], 'after the folder, not in it')
  // A folder never goes into itself.
  await dragTo('sub', '1.md', 'after', { look: (l) => { line = l } })
  assert.equal(line, null)
  // A name that is taken: said, nothing moved, no order made of it.
  await writeFile(join(ws, 'empty', 'v11.md'), 'x')
  await waitRows(['ws', ' sub', '  2.md', '  1.md', '  v4.md', ' v11.md', ' empty', '  v5.md', '  v11.md'], 'made by another program')
  await dragTo('v5.md', 'v5.md', 'before')
  await app.evaluate(`window.__alerts.length = 0`)
  await click('empty')
  await dragTo('v11.md', 'empty', 'into')
  assert.equal(await app.evaluate(`window.__alerts.length`), 1)
  assert.ok(await exists(join(ws, 'v11.md')))
  await rm(join(ws, 'empty', 'v11.md'))

  // 3. Files an agent makes, renames and deletes in an arranged folder.
  await writeFile(join(ws, 'sub', '3.md'), '# 3\n')
  await waitRows(['ws', ' sub', '  2.md', '  3.md', '  1.md', '  v4.md', ' v11.md', ' empty'], 'a new file goes after 2.md')
  await rename(join(ws, 'sub', '3.md'), join(ws, 'sub', 'v6.md'))
  await waitRows(['ws', ' sub', '  2.md', '  1.md', '  v4.md', '  v6.md', ' v11.md', ' empty'], 'renamed outside')
  await rm(join(ws, 'sub', 'v6.md'))
  await waitRows(['ws', ' sub', '  2.md', '  1.md', '  v4.md', ' v11.md', ' empty'], 'deleted outside')

  // 4. Alt + arrows on the row that has the focus.
  await click('empty')
  await click('empty')
  await pressKey(app.send, { key: 'ArrowUp', code: 'ArrowUp', modifiers: 1 })
  await waitRows(['ws', ' sub', '  2.md', '  1.md', '  v4.md', ' empty', ' v11.md'], 'one up')
  await pressKey(app.send, { key: 'ArrowUp', code: 'ArrowUp', modifiers: 1 })
  await waitRows(['ws', ' empty', ' sub', '  2.md', '  1.md', '  v4.md', ' v11.md'], 'one more: the row kept the focus')
  await pressKey(app.send, { key: 'ArrowDown', code: 'ArrowDown', modifiers: 1 })
  await waitRows(['ws', ' sub', '  2.md', '  1.md', '  v4.md', ' empty', ' v11.md'], 'down again')

  // 5. Still so after a restart.
  await sleep(700)
  await stopBuiltElectron(app)
  await start([other])
  await waitRows(['ws', ' sub', ' empty', ' v11.md', 'other', ' o.md'], 'after a restart')
  // 6. The folders of the workspace themselves; their files are not listed again.
  await dragTo('other', 'ws', 'before', { look: (l) => { line = l } })
  assert.deepEqual(line, { row: 'ws', kind: 'drop-before', left: '8px' })
  await waitRows(['other', ' o.md', 'ws', ' sub', ' empty', ' v11.md'], 'folders of the workspace')
  await dragTo('other', 'v11.md', 'after')
  await waitRows(['ws', ' sub', ' empty', ' v11.md', 'other', ' o.md'], 'behind the last one')
  assert.ok(await exists(join(other, 'o.md')))
  // 7. Back to the order by name.
  const items = await menu('v11.md')
  const back = items.find((text) => /名称排序|by name/.test(text))
  assert.match(back, /ws/)
  await app.evaluate(`document.querySelector('[data-sort-by-name]').click()`)
  await waitRows(['ws', ' empty', ' sub', ' v11.md', 'other', ' o.md'], 'by name again')
  await click('sub')
  await waitRows(['ws', ' empty', ' sub', '  2.md', '  1.md', '  v4.md', ' v11.md', 'other', ' o.md'], 'the folder inside keeps its own')
  assert.deepEqual(await app.evaluate('window.__alerts'), [])
  console.log('PASS tree order UI: drag between rows / into / out, workspace folders, Alt + arrows, files made outside, restart, back to by name')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
