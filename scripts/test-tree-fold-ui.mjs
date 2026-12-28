// 全部展开 / 全部折叠 in the workspace's title (user report 2026-12-27: now
// and then the button did nothing). Real clicks in the real app, with every
// folder read slowed down in main the way a network share answers:
//   - the button answers at once and the tree opens while the rest is read;
//   - a click during that stops it and folds the tree, and it stays folded;
//   - one root folded + a subfolder open in the other (the old rule offered
//     to expand): one click folds, the folded root stays folded;
//   - roots without a folder in them: a click folds / opens the roots;
//   - a folder folded by the user while the tree opens stays folded;
//   - a tree of more than 1500 folders stops there and says so.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const tempBase = process.platform === 'darwin' ? homedir() : tmpdir()
const root = await realpath(await mkdtemp(join(tempBase, '.horsemd-tree-fold-')))
const port = 29500 + process.pid % 90
const inspectPort = 9460 + process.pid % 150
const [A, B, F, G, H] = ['A', 'B', 'F', 'G', 'H'].map((name) => join(root, name))
for (let i = 0; i < 6; i += 1) for (let j = 0; j < 5; j += 1) {
  await mkdir(join(A, `s${i}`, `t${j}`), { recursive: true })
  await writeFile(join(A, `s${i}`, `t${j}`, 'x.md'), '# x\n')
}
await mkdir(join(B, 'u'), { recursive: true })
await writeFile(join(B, 'u', 'b.md'), '# b\n')
for (const flat of [F, G]) { await mkdir(flat); await writeFile(join(flat, 'only.md'), '# only\n') }

let app = null
const mainEval = async (expression) => {
  const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description || 'main eval failed')
  return reply.result?.result?.value
}
const slowReads = (ms) => mainEval(`(() => {
  const { ipcMain } = require('electron')
  const real = globalThis.__realReadDir || (globalThis.__realReadDir = ipcMain._invokeHandlers.get('fs:readDir'))
  globalThis.__reads = 0
  ipcMain.removeHandler('fs:readDir')
  ipcMain.handle('fs:readDir', async (...args) => { globalThis.__reads += 1; if (${ms}) await new Promise((r) => setTimeout(r, ${ms})); return real(...args) })
  return true })()`)
const tree = '.sidebar[data-variant="workspace"]'
const same = (path) => JSON.stringify(path.replace(/\\/g, '/').toLowerCase())
const rowOf = (path) => `[...document.querySelectorAll('${tree} .tree-row[data-path]')].find((r) => r.dataset.path.replace(/\\\\/g, '/').toLowerCase() === ${same(path)})`
const isOpen = (path) => app.evaluate(`Boolean(${rowOf(path)}?.querySelector('.chevron-expanded'))`)
const state = () => app.evaluate(`(() => { const b = document.querySelector('${tree} .tree-fold-all'); return { action: b.dataset.foldAction, busy: b.classList.contains('is-busy'), title: b.title, rows: document.querySelectorAll('${tree} .tree-row').length, open: document.querySelectorAll('${tree} .tree-row .chevron-expanded').length } })()`)
const until = async (fn, label, ms = 15000) => { const end = Date.now() + ms; for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error(`timed out: ${label} ${JSON.stringify(await state())}`); await sleep(40) } }
const press = async (expr) => {
  const at = await app.evaluate(`(() => { const n = ${expr}; n.scrollIntoView({ block: 'nearest' }); const b = n.getBoundingClientRect(); return { x: b.left + Math.min(60, b.width / 2), y: b.top + b.height / 2 } })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
}
const button = () => press(`document.querySelector('${tree} .tree-fold-all')`)
const settled = (ms) => until(async () => !(await state()).busy, 'the run ends', ms)
const addFolder = async (dir) => {
  await mainEval(`(() => { const { BrowserWindow } = require('electron'); const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('hmWindow=')); w.webContents.send('open-folder', ${JSON.stringify(dir)}); return true })()`)
  await until(() => app.evaluate(`Boolean(${rowOf(dir)})`), `${dir} is in the tree`)
  await sleep(500)
}
const shot = async (name) => {
  if (!process.env.SHOTS) return
  const reply = await app.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 420, height: 520, scale: 2 } })
  await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((reply.result || reply).data, 'base64'))
}
const launch = async (dirs, profile) => {
  app = await launchBuiltElectron({ profileDir: join(root, profile), port, appArgs: [dirs[0], '--horsemd-input-trace', `--inspect=${inspectPort}`] })
  await until(() => app.evaluate(`Boolean(${rowOf(dirs[0])})`), 'the first folder')
  for (const dir of dirs.slice(1)) await addFolder(dir)
}
const report = []

try {
  await launch([A, B], 'p1')
  // A share: 150 ms a folder, 38 folders.
  await slowReads(150)
  assert.equal((await state()).action, 'expand')
  let start = Date.now()
  await button()
  await until(async () => (await state()).busy, 'the button answers')
  report.push(`answers after ${Date.now() - start} ms`)
  await until(async () => (await state()).open > 2, 'folders open while others are read')
  const first = Date.now() - start
  assert.ok((await state()).busy, 'the first folders show before the last is read')
  await shot('busy')
  await settled()
  report.push(`first folders ${first} ms, all ${Date.now() - start} ms`)
  assert.equal((await state()).open, 2 + 6 + 30 + 1, 'every folder is open')
  assert.equal((await state()).action, 'collapse')
  await shot('open')
  await button()
  await until(async () => (await state()).open === 2, 'folded to the roots')
  assert.equal((await state()).action, 'expand')

  // The reported state: B folded, a subfolder of A open.
  await press(rowOf(B)); await press(rowOf(join(A, 's0')))
  await until(async () => (await isOpen(join(A, 's0'))) && !(await isOpen(B)), 'one root folded, a subfolder open')
  assert.equal((await state()).action, 'collapse', 'a folder is open: the button folds')
  await button()
  await until(async () => !(await isOpen(join(A, 's0'))), 'the subfolder folded')
  assert.deepEqual([await isOpen(A), await isOpen(B)], [true, false], 'the roots stay as they were')
  await stopBuiltElectron(app); app = null

  // A click while it opens; a folder folded by the user while it opens.
  await launch([A, B], 'p2')
  await slowReads(250)
  await button()
  await until(async () => (await state()).open > 2, 'opening')
  await button()
  await until(async () => { const s = await state(); return !s.busy && s.open === 2 }, 'stopped and folded')
  await sleep(1500)
  assert.equal((await state()).open, 2, 'it stays folded')
  assert.ok(await mainEval('globalThis.__reads') < 38, 'the rest is not read')
  await button()
  await until(() => isOpen(join(A, 's1')), 'opening again')
  await press(rowOf(join(A, 's1')))
  await settled()
  assert.equal(await isOpen(join(A, 's1')), false, 'the folder folded meanwhile stays folded')
  assert.equal(await isOpen(join(A, 's2', 't4')), true, 'the others are open')
  await stopBuiltElectron(app); app = null

  // Folders with files only.
  await launch([F, G], 'p3')
  assert.equal((await state()).action, 'fold-roots')
  await button()
  await until(async () => (await state()).open === 0, 'the roots fold')
  await button()
  await until(async () => (await state()).open === 2, 'the roots open')
  await stopBuiltElectron(app); app = null

  // Very many folders.
  for (let i = 0; i < 40; i += 1) await Promise.all(Array.from({ length: 45 }, async (_, j) => { const d = join(H, `d${i}`, `e${j}`); await mkdir(d, { recursive: true }); await writeFile(join(d, 'x.md'), '# x\n') }))
  await launch([H], 'p4')
  start = Date.now()
  await button()
  await until(async () => (await state()).busy, 'started')
  await settled(40000)
  report.push(`1500 of 1841 folders in ${Date.now() - start} ms`)
  assert.equal((await state()).open, 1500)
  await until(() => app.evaluate(`document.body.innerText.includes('1500')`), 'the limit is said')
  await shot('limit')
  start = Date.now()
  await button()
  await until(async () => (await state()).open === 1, 'folded')
  report.push(`folded in ${Date.now() - start} ms`)
  console.log(`PASS tree-fold-ui: ${report.join('; ')}`)
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
