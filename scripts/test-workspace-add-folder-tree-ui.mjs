// Adding a folder to the workspace leaves the tree as the user left it (user
// report 2026-12-15: every folder the user had folded opened again, and open
// subfolders closed). Real clicks on the tree; folders are added the way
// main does it for a launch / second instance (`open-folder`):
//   - the new folder opens, the others keep their state;
//   - an open subfolder stays open, a folded root stays folded;
//   - also when the active document is inside the folded folder (opening a
//     document reveals it once, not again on every later change).
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

// The workspace refuses macOS's temp folders (/private/var/folders, a system
// tree): there the folders go in the home folder, as in test-cloud-space-ui.
const tempBase = process.platform === 'darwin' ? homedir() : tmpdir()
const root = await realpath(await mkdtemp(join(tempBase, '.horsemd-add-folder-')))
const port = 29400 + process.pid % 90
const inspectPort = 9300 + process.pid % 150
const A = join(root, 'A')
const B = join(root, 'B')
const C = join(root, 'C')
await mkdir(join(A, 'sub'), { recursive: true })
await mkdir(B, { recursive: true })
await mkdir(C, { recursive: true })
await writeFile(join(A, 'top.md'), '# top\n')
await writeFile(join(A, 'sub', 'deep.md'), '# deep\n')
await writeFile(join(B, 'b.md'), '# b\n\n结尾。\n')
await writeFile(join(C, 'c.md'), '# c\n')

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
const addFolder = async (dir) => {
  await mainEval(`(() => { const { BrowserWindow } = require('electron'); const w = BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('hmWindow=')); w.webContents.send('open-folder', ${JSON.stringify(dir)}); return true })()`)
  await until(() => row(dir).then(Boolean), `${dir} is in the tree`)
  await sleep(600)
}
const until = async (fn, label) => { for (let i = 0; i < 100; i += 1) { if (await fn()) return; await sleep(100) } throw new Error(`timed out: ${label}`) }
const tree = `.sidebar[data-variant="workspace"]`
// The tree may spell a Windows path with '/' (folder roots are kept so).
const rowOf = (path) => `[...document.querySelectorAll('${tree} .tree-row[data-path]')].find((r) => r.dataset.path.replace(/\\\\/g, '/').toLowerCase() === ${JSON.stringify(path.replace(/\\/g, '/').toLowerCase())})`
const row = (path) => app.evaluate(`Boolean(${rowOf(path)})`)
const open = (path) => app.evaluate(`Boolean(${rowOf(path)}?.querySelector('.chevron-expanded'))`)
const click = async (path) => {
  const at = await app.evaluate(`(() => { const r = ${rowOf(path)}; r.scrollIntoView({ block: 'center' }); const b = r.getBoundingClientRect(); return { x: b.left + Math.min(60, b.width / 2), y: b.top + b.height / 2 } })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  await sleep(500)
}
const state = async () => ({
  A: await open(A), sub: await open(join(A, 'sub')), deep: await row(join(A, 'sub', 'deep.md')),
  B: await open(B), C: await open(C), c: await row(join(C, 'c.md'))
})

try {
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port, appArgs: [A, '--horsemd-input-trace', `--inspect=${inspectPort}`] })
  await until(() => row(A), 'the first folder is in the tree')
  await sleep(500)
  await addFolder(B)
  assert.ok(await open(A) && await open(B), 'two folders, both open')

  // The user's arrangement: A's subfolder open, b.md the active document, B folded.
  await click(join(A, 'sub'))
  assert.ok(await row(join(A, 'sub', 'deep.md')), 'the subfolder opened')
  await click(join(B, 'b.md'))
  await until(() => app.evaluate(`[...document.querySelectorAll('.ProseMirror')].some((n) => n.offsetParent && n.textContent.includes('结尾'))`), 'b.md opened')
  await sleep(500)
  await click(B)
  assert.equal(await open(B), false, 'B folded')

  await addFolder(C)
  assert.deepEqual(await state(), { A: true, sub: true, deep: true, B: false, C: true, c: true },
    'after adding C: A and its subfolder stay open, B stays folded, C is open')
  console.log('ok   a third folder: the others keep their state, the new one opens')

  // Fold A too and add a fourth folder: still nothing reopens, A's open
  // subfolder is still open inside it.
  await click(A)
  const D = join(root, 'D')
  await mkdir(D)
  await writeFile(join(D, 'd.md'), '# d\n')
  await addFolder(D)
  assert.deepEqual({ A: await open(A), B: await open(B), C: await open(C), D: await open(D) }, { A: false, B: false, C: true, D: true }, 'after adding D')
  await click(A)
  assert.ok(await open(join(A, 'sub')) && await row(join(A, 'sub', 'deep.md')), "A opened again: its subfolder is still open")
  console.log('ok   a fourth folder with two folded: nothing reopens; a reopened folder shows its subfolders as left')
  console.log('PASS workspace add folder: the tree keeps what the user folded and opened; the new folder opens')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
