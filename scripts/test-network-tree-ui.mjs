// The file tree follows changes another machine makes in a folder on a
// network share (user report 2026-12-10: the Air shows the mini's folder
// through SMB, an agent on the mini creates files, the Air's tree never
// showed them — the system reports no change made by another machine).
// Real app: HORSEMD_TEST_NETWORK_PATHS makes one workspace folder count as
// on a share; both folders' watchers are stopped, so only the tree's own
// re-reading can show a change. The share folder follows (new, deleted,
// renamed files; a folder opened again; the window coming to the front;
// the quick-open list), the local one does not (it keeps the watcher only),
// and a share that is away for a moment leaves the tree as it was.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import electronPath from 'electron'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const root = join(tmpdir(), `horsemd-network-tree-${process.pid}`)
const net = join(root, 'net')
const loc = join(root, 'loc')
const port = Number(process.env.CDP_PORT || 9690 + (process.pid % 50))
let app = null

const waitFor = async (check, message, ms = 10000) => {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error(message)
    await sleep(100)
  }
}
const click = async (point) => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point })
  await sleep(250)
}
const rowExpr = (label) => `[...document.querySelectorAll('.sidebar[data-variant=workspace] .tree-row, .tree-row')].find((n) => n.offsetParent && n.querySelector('.tree-label')?.textContent === ${JSON.stringify(label)})`
const centerOf = (expr) => app.evaluate(`(() => { const n = ${expr}; if (!n) return null; n.scrollIntoView?.({ block: 'center' }); const r = n.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
const labels = () => app.evaluate(`[...document.querySelectorAll('.tree-row')].filter((n) => n.offsetParent).map((n) => n.querySelector('.tree-label')?.textContent)`)
const shows = async (label) => (await labels()).includes(label)
const clickRow = async (label) => {
  const point = await waitFor(() => centerOf(rowExpr(label)), `tree row ${label} not found: ${JSON.stringify(await labels())}`)
  await click({ x: point.x - 20, y: point.y })
}
// Seconds until `label` shows (or is gone, `present` false).
const timeUntil = async (label, present = true, ms = 8000) => {
  const start = Date.now()
  await waitFor(async () => (await shows(label)) === present, `${label} ${present ? 'never showed' : 'never went'}: ${JSON.stringify(await labels())}`, ms)
  return (Date.now() - start) / 1000
}
const paletteTitles = async (query) => {
  const opened = await app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((n) => /command palette|命令面板/i.test(n.title || n.getAttribute('aria-label') || '')); b?.click(); return Boolean(b) })()`)
  assert.ok(opened, 'palette button')
  await waitFor(() => app.evaluate(`Boolean(document.querySelector('.palette input'))`), 'palette did not open')
  await app.evaluate(`document.querySelector('.palette input').focus()`)
  await app.send('Input.insertText', { text: query })
  await sleep(300)
  const titles = await app.evaluate(`[...document.querySelectorAll('.palette-item .pi-title')].map((n) => n.textContent)`)
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await waitFor(() => app.evaluate(`!document.querySelector('.palette input')`), 'palette did not close')
  return titles
}

try {
  await rm(root, { recursive: true, force: true })
  await mkdir(join(net, 'sub'), { recursive: true })
  await mkdir(join(loc, 'sub2'), { recursive: true })
  await writeFile(join(net, 'a.md'), '# A\n')
  await writeFile(join(net, 'sub', 'b.md'), '# B\n')
  await writeFile(join(loc, 'c.md'), '# C\n')
  await writeFile(join(loc, 'sub2', 'd.md'), '# D\n')

  app = await launchBuiltElectron({
    profileDir: join(root, 'profile'),
    port,
    appArgs: [net],
    env: { ...process.env, HORSEMD_TEST_NETWORK_PATHS: net }
  })
  await app.send('Runtime.enable')
  await waitFor(() => shows('a.md'), 'the share folder did not load', 20000)
  // A launch names one folder; the second one comes the way Explorer's
  // "Open with HorseMD" does: another launch, handed to this instance.
  const second = spawn(electronPath, [`--user-data-dir=${join(root, 'profile')}`, 'out/main/index.cjs', '--horsemd-test-background', loc], {
    env: { ...process.env, HORSEMD_TEST_RUN: '1' },
    stdio: 'ignore'
  })
  await new Promise((resolve) => second.on('exit', resolve))
  await waitFor(async () => (await shows('a.md')) && (await shows('c.md')), `workspace tree did not load: ${JSON.stringify(await labels().catch(() => null))}`, 20000)
  assert.deepEqual(await app.evaluate(`window.api.networkPaths(${JSON.stringify([net, loc])})`), [true, false])
  await clickRow('sub')
  await clickRow('sub2')
  await waitFor(async () => (await shows('b.md')) && (await shows('d.md')), 'subfolders did not open')

  // Only the tree's own reading can show a change from now on.
  await app.evaluate(`Promise.all([window.api.watchStop(${JSON.stringify(net)}), window.api.watchStop(${JSON.stringify(loc)})])`)
  await sleep(1000)

  // 1) A file created in an open folder on the share shows; in the local
  //    folder it does not (no watcher there now, and it is not re-read).
  await writeFile(join(net, 'sub', 'new-net.md'), '# new\n')
  await writeFile(join(loc, 'sub2', 'new-loc.md'), '# new\n')
  const created = await timeUntil('new-net.md')
  await sleep(Math.max(0, 6000 - created * 1000))
  assert.equal(await shows('new-loc.md'), false, 'the local folder is not re-read')

  // 2) The quick-open list follows without listing the workspace again.
  assert.ok((await paletteTitles('new-net')).includes('new-net.md'), 'quick open lists the new file')

  // 3) Deleted and renamed files.
  await rm(join(net, 'sub', 'b.md'))
  await rename(join(net, 'a.md'), join(net, 'a2.md'))
  const deleted = await timeUntil('b.md', false)
  await timeUntil('a2.md')
  assert.equal(await shows('a.md'), false, 'the old name is gone')
  const afterRename = await paletteTitles('a2')
  assert.ok(afterRename.includes('a2.md') && !afterRename.includes('a.md'), `quick open follows the rename: ${afterRename}`)

  // 4) A folder opened again shows what it holds now at once.
  await clickRow('sub')
  await waitFor(async () => !(await shows('new-net.md')), 'sub did not close')
  await writeFile(join(net, 'sub', 'while-closed.md'), '# x\n')
  await sleep(500)
  await clickRow('sub')
  const reopened = await timeUntil('while-closed.md', true, 1500)

  // 5) The share away for a moment (a laptop asleep): the tree stays.
  await rename(net, `${net}-away`)
  await sleep(4000)
  for (const name of ['a2.md', 'new-net.md', 'while-closed.md']) assert.ok(await shows(name), `${name} still shown while the share is away: ${JSON.stringify(await labels())}`)
  await rename(`${net}-away`, net)
  await writeFile(join(net, 'back.md'), '# back\n')
  await timeUntil('back.md')

  // 6) Coming to the front reads at once (polling made slow first).
  await app.evaluate(`window.__hmNetworkTreePollMs = 600000`)
  await sleep(3500) // the tick already scheduled runs once more
  await writeFile(join(net, 'focus.md'), '# focus\n')
  await sleep(3500)
  assert.equal(await shows('focus.md'), false, 'not shown before the window comes to the front')
  await app.evaluate(`window.dispatchEvent(new Event('focus'))`)
  const front = await timeUntil('focus.md', true, 1500)

  console.log(`PASS network tree: a folder on a share follows another machine's changes (new ${created.toFixed(1)} s, deleted ${deleted.toFixed(1)} s, renamed; quick open too), a folder opened again is read at once (${reopened.toFixed(1)} s), the tree stays while the share is away, coming to the front reads at once (${front.toFixed(1)} s); a local folder is not re-read`)
} finally {
  if (app) await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
