// A workspace folder on a network share while the share comes and goes (user
// report 2026-12-28: after the connection dropped, or HorseMD or the Mac was
// restarted, the folder "was gone" and had to be added again: macOS had
// mounted the share as <name>-1, later as <name>). Real app; a folder that is
// renamed plays the share, HORSEMD_TEST_MOUNTS the system's mount table.
import assert from 'node:assert/strict'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

// A share keeps its address on Windows: only the last part (a folder that is
// not there, a kill) runs there.
const windows = process.platform === 'win32'
// Not under /private/var/folders: HorseMD takes no workspace folder there.
const base = join(realpathSync(windows ? tmpdir() : '/tmp'), `horsemd-share-places-${process.pid}`)
const profileDir = join(tmpdir(), `horsemd-share-places-profile-${process.pid}`)
const table = join(base, 'mounts.txt')
const aside = join(base, 'server')
const W = join(base, 'Volumes', 'work')
const W1 = join(base, 'Volumes', 'work-1')
const port = Number(process.env.CDP_PORT || 9750 + (process.pid % 40))
const inspectPort = port + 200
let app = null
let at = null

// The share is mounted at `place` (null: not connected).
const mount = async (place) => {
  if (at !== place) await rename(at || aside, place || aside)
  at = place
  await writeFile(table, `/dev/disk3s1 on / (apfs, local)\n${place ? `//me@mini.local/work on ${place} (smbfs, nodev, nosuid, mounted by me)\n` : ''}`)
}
const start = async (cleanProfile, appArgs = []) => {
  app = await launchBuiltElectron({
    profileDir,
    port,
    cleanProfile,
    appArgs: [`--inspect=${inspectPort}`, ...appArgs],
    env: windows ? process.env : { ...process.env, HORSEMD_TEST_MOUNTS: table }
  })
  await app.send('Runtime.enable')
  await app.evaluate(`window.__hmPlacesPollMs = 300; window.__alerts = []; window.alert = (text) => { window.__alerts.push(text) }; window.dispatchEvent(new Event('focus'))`)
}
const state = () => app.evaluate(`(() => {
  const s = JSON.parse(localStorage.getItem('minimd.session.v1') || '{}')
  const rows = [...document.querySelectorAll('.sidebar[data-variant=workspace] .tree-row')].filter((n) => n.offsetParent)
  return {
    rows: rows.map((n) => n.dataset.path),
    away: rows.filter((n) => n.classList.contains('is-away')).map((n) => n.dataset.path),
    note: document.querySelector('.tree-away')?.textContent || '',
    connect: Boolean(document.querySelector('.tree-connect')),
    tabs: [...document.querySelectorAll('.tab')].filter((n) => n.offsetParent).map((n) => n.textContent.trim()),
    active: document.querySelector('.tab.active')?.textContent.trim() || '',
    roots: s.folderRoots, open: s.openPaths, recents: (s.recents || []).map((r) => r.path)
  }
})()`)
const waitFor = async (check, message, ms = 12000) => {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) throw new Error(`${message}: ${JSON.stringify(await state())}`)
    await sleep(100)
  }
}
// An expression in the main process.
const inMain = async (expression) => {
  const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  const answer = new Promise((resolve) => { socket.onmessage = (event) => resolve(JSON.parse(event.data)) })
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }))
  const { result } = await answer
  socket.close()
  return result?.result?.value
}
const slashes = (path) => String(path).replace(/\\/g, '/')
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const click = async (node) => {
  const point = await waitFor(() => app.evaluate(`(() => { const n = ${node}; if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 } })()`), `nothing to click: ${node}`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point })
}
const row = (path) => `[...document.querySelectorAll('.sidebar[data-variant=workspace] .tree-row')].find((n) => n.dataset.path === ${JSON.stringify(path)})`
const shot = async (name) => {
  if (!process.env.SHOTS) return
  const answer = await app.send('Page.captureScreenshot', { format: 'png' })
  await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((answer.result || answer).data, 'base64'))
}

const shareComesAndGoes = async () => {
  // 1) The folder at <name>-1, two documents open, a subfolder open.
  await start(true, [W1])
  await waitFor(async () => (await state()).rows.includes(join(W1, 'a.md')), 'the folder did not load')
  await click(row(join(W1, 'sub')))
  await waitFor(async () => (await state()).rows.includes(join(W1, 'sub', 'c.md')), 'sub did not open')
  await sleep(300)
  await click(row(join(W1, 'a.md')))
  await waitFor(async () => /a\.md/.test((await state()).active), 'a.md did not open')
  await click(row(join(W1, 'b.md')))
  await waitFor(async () => same((await state()).open, [join(W1, 'a.md'), join(W1, 'b.md')]), 'b.md did not open')

  // 2) The connection drops: everything stays, the folder says so.
  await mount(null)
  const dropped = await waitFor(async () => { const s = await state(); return s.away.length && s }, 'not marked')
  assert.deepEqual(dropped.away, [W1])
  assert.ok(dropped.connect, 'a button that connects it')
  assert.ok(dropped.rows.includes(join(W1, 'sub', 'c.md')), `the tree stays: ${dropped.rows}`)
  await sleep(2500)
  assert.equal(await app.evaluate(`Boolean(document.querySelector('.hm-file-pulse'))`), false, 'nobody changed a file')
  await shot('dropped')
  await click(`document.querySelector('.tree-connect')`)
  await waitFor(() => inMain(`globalThis.__hmTestShellCalls.includes('url:smb://me@mini.local/work')`), 'the system was not asked to connect')
  const still = await state()
  assert.deepEqual(still.tabs, dropped.tabs, 'documents stay open')
  assert.ok(still.rows.includes(join(W1, 'sub', 'c.md')), `the tree stays: ${still.rows}`)

  // 3) An edit made meanwhile, then the share at <name>: all of it follows.
  await click(`[...document.querySelectorAll('.tab')].find((n) => /a\\.md/.test(n.textContent))`)
  await sleep(500)
  await click(`[...document.querySelectorAll('.ProseMirror p')].find((n) => n.offsetParent && /alpha/.test(n.textContent))`)
  await app.send('Input.insertText', { text: 'X' })
  await sleep(600)
  await mount(W)
  const followed = await waitFor(async () => { const s = await state(); return same(s.roots, [W]) && !s.away.length && s }, 'the folder did not follow')
  assert.deepEqual(followed.open, [join(W, 'a.md'), join(W, 'b.md')])
  assert.ok(followed.rows.includes(join(W, 'sub', 'c.md')), 'the open subfolder stays open')
  assert.ok(followed.recents.every((path) => path.startsWith(`${W}/`)), `recents: ${followed.recents}`)
  await waitFor(() => app.evaluate(`(() => { const b = document.querySelector('.hm-save-fab'); b?.click(); return Boolean(b) })()`), 'the edit is gone')
  await waitFor(async () => /X/.test(await readFile(join(W, 'a.md'), 'utf8')), 'the edit was not saved to the new address')
  await writeFile(join(W, 'sub', 'new.md'), '# new\n')
  await waitFor(async () => (await state()).rows.includes(join(W, 'sub', 'new.md')), 'the tree is not read again')
  await sleep(700)
  await stopBuiltElectron(app)

  // 4) A start while it is somewhere else again (the report).
  await mount(W1)
  await start(false)
  const restarted = await waitFor(async () => { const s = await state(); return s.tabs.length === 2 && same(s.open, [join(W1, 'a.md'), join(W1, 'b.md')]) && s }, 'start at another address')
  assert.deepEqual(restarted.roots, [W1])
  assert.match(restarted.active, /a\.md/)
  await waitFor(async () => (await state()).rows.includes(join(W1, 'a.md')), 'tree after the start')
  await sleep(700)
  await stopBuiltElectron(app)

  // 5) A start before the share is connected: nothing is forgotten, also not
  //    by a second one; then it comes back by itself, at either address.
  await mount(null)
  for (let i = 0; i < 2; i += 1) {
    await start(false)
    const waiting = await waitFor(async () => { const s = await state(); return s.away.length && s }, 'start without the share')
    assert.deepEqual(waiting.roots, [W1])
    await sleep(900)
    assert.deepEqual((await state()).open, [join(W1, 'a.md'), join(W1, 'b.md')], 'the documents stay in the session')
    assert.deepEqual(await app.evaluate('window.__alerts'), [])
    await shot(`start-away-${i}`)
    if (i === 0) await stopBuiltElectron(app)
  }
  await mount(W)
  await waitFor(async () => { const s = await state(); return s.tabs.length >= 2 && s.rows.includes(join(W, 'a.md')) && same(s.roots, [W]) }, 'did not come back')
  await waitFor(async () => same([...(await state()).open].sort(), [join(W, 'a.md'), join(W, 'b.md')]), 'the documents did not come back')
  assert.match((await state()).active, /a\.md/, 'the one that was in front')
  assert.deepEqual((await state()).away, [])
  await shot('back')
  await stopBuiltElectron(app)
}

try {
  await rm(base, { recursive: true, force: true })
  await mkdir(join(aside, 'sub'), { recursive: true })
  await mkdir(join(base, 'Volumes'))
  await writeFile(join(aside, 'a.md'), '# A\n\nalpha\n')
  await writeFile(join(aside, 'b.md'), '# B\n\nbeta\n')
  await writeFile(join(aside, 'sub', 'c.md'), '# C\n')
  await mount(W1)

  if (!windows) await shareComesAndGoes()

  // 6) A folder added just before the power goes is in the workspace after.
  const local = join(base, 'local')
  await mkdir(local)
  await writeFile(join(local, 'l.md'), '# L\n')
  await start(windows, [local])
  await waitFor(async () => (await state()).roots?.includes(slashes(local)), 'local folder not added')
  await sleep(4000)
  app.child.kill('SIGKILL')
  await sleep(1500)
  await start(false)
  await waitFor(async () => (await state()).rows.map(slashes).includes(slashes(join(local, 'l.md'))), 'the folder added before the kill is gone')
  // … and one that is deleted says so, without an address to connect to.
  await rm(local, { recursive: true })
  const gone = await waitFor(async () => { const s = await state(); return s.away.map(slashes).includes(slashes(local)) && s }, 'a deleted folder is not marked')
  assert.equal(gone.connect, false)
  assert.match(gone.note, /找不到|not found/)
  console.log(`PASS share places UI: ${windows ? '' : 'dropped, another address, start elsewhere, start without it, '}kill, deleted folder`)
} catch (error) {
  console.error('FAIL', error)
  process.exitCode = 1
} finally {
  if (app) await stopBuiltElectron(app).catch(() => {})
  await rm(base, { recursive: true, force: true })
  await rm(profileDir, { recursive: true, force: true })
}
