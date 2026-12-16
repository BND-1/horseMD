// Unsaved untitled documents survive a crash, also one right after the start.
// While the last session was being restored (files open one by one, the
// untitled documents come back after them) the app saved a session that did
// not hold them yet — their only copy. Killed then, they were gone; the same
// for a quit before the restore was done. And text typed into an untitled
// document reached the disk only when Chromium wrote localStorage back
// (minutes for a large session).
//  1. SIGKILL in the middle of a (slowed down) restore: the next start has
//     every file and every untitled document.
//  2. A normal close in the middle of it: the same; text typed into a new
//     untitled document meanwhile is there too.
//  3. Text typed into an untitled document of a large session survives a
//     SIGKILL a few seconds later.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { diskDelay, pendingRestore, sameUntitled, withPendingRestore } from '../src/renderer/src/lib/session-snapshot.js'

// ---- the pure part
assert.equal(pendingRestore({ openPaths: [], untitled: [{ title: 'a', content: ' \n' }] }), null, 'nothing to restore')
assert.equal(pendingRestore(undefined), null)
{
  const pending = pendingRestore({ openPaths: ['/a.md', '/b.md'], untitled: [{ title: 'u', content: 'text' }], activePath: '/b.md' })
  const merged = withPendingRestore({ theme: 'x', openPaths: ['/a.md', '/new.md'], untitled: [{ title: 'v', content: 'new' }], activePath: null }, pending)
  assert.deepEqual(merged, { theme: 'x', openPaths: ['/a.md', '/b.md', '/new.md'], untitled: [{ title: 'u', content: 'text' }, { title: 'v', content: 'new' }], activePath: '/b.md' })
  assert.equal(withPendingRestore(merged, null), merged, 'restored: the snapshot as it is')
  assert.equal(sameUntitled(merged.untitled, merged.untitled.map((entry) => ({ ...entry }))), true)
  assert.equal(sameUntitled(merged.untitled, pending.untitled), false)
  assert.ok(diskDelay([{ content: 'a' }]) < 2100 && diskDelay([{ content: 'a'.repeat(1e7) }]) === 15000)
}

// ---- the app
const root = await mkdtemp(join(tmpdir(), 'horsemd-session-kill-'))
const profileDir = join(root, 'profile')
const port = 29960 + process.pid % 30
const inspectPort = 9760 + process.pid % 60
const FILES = Array.from({ length: 6 }, (_, i) => join(root, `file-${i + 1}.md`))
for (const [i, file] of FILES.entries()) await writeFile(file, `# 文件 ${i + 1}\n\n正文\n`)
const UNTITLED = Array.from({ length: 4 }, (_, i) => ({ title: `未命名 ${i + 1}`, content: `# 没保存的第 ${i + 1} 篇\n\n内容 ${i + 1}\n` }))
const waitFor = async (fn, label, attempts = 150) => {
  for (let i = 0; i < attempts; i += 1) { const v = await fn().catch(() => null); if (v) return v; await sleep(100) }
  throw new Error(label)
}
let app
const launch = async ({ clean = false } = {}) => {
  app = await launchBuiltElectron({ profileDir, port, cleanProfile: clean, appArgs: [`--inspect=${inspectPort}`] })
  return app
}
const main = async (expression) => {
  const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (event) => resolve(JSON.parse(event.data)), { once: true })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, returnByValue: true } }))
  })
  ws.close()
  assert.ok(!reply.result?.exceptionDetails, JSON.stringify(reply.result?.exceptionDetails))
  return reply.result?.result?.value
}
const tabs = () => app.evaluate(`[...document.querySelectorAll('.tab')].map((n) => n.querySelector('.tab-title, .tab-name')?.textContent || n.textContent)`)
const saved = () => app.evaluate(`(() => { const s = JSON.parse(localStorage.getItem('minimd.session.v1') || '{}'); return { files: s.openPaths || [], untitled: (s.untitled || []).map((u) => u.content), active: s.activePath } })()`)
// A slow disk: `ms` for each file, one after another (the app asks for
// several at once), then the window starts again: a restore that takes as
// long as one with many files.
const restartSlowly = async (ms) => {
  await main(`(() => {
    const { ipcMain, BrowserWindow } = require('electron')
    const read = ipcMain._invokeHandlers.get('fs:readFile')
    let disk = Promise.resolve()
    ipcMain._invokeHandlers.set('fs:readFile', async (...args) => { disk = disk.then(() => new Promise((done) => setTimeout(done, ${ms}))); await disk; return read(...args) })
    BrowserWindow.getAllWindows()[0].webContents.reload()
    return true
  })()`)
  await sleep(400)
  await waitFor(() => app.evaluate(`document.querySelectorAll('.tab').length >= 1 && document.querySelectorAll('.tab').length < ${FILES.length}`), 'the slow restore started')
}
const kill = async () => {
  const exited = new Promise((resolve) => app.child.once('exit', resolve))
  app.child.kill('SIGKILL')
  await exited
  await sleep(500)
}
const everything = async (label, extra = []) => {
  const want = [...UNTITLED.map((u) => u.content), ...extra]
  const state = await waitFor(async () => {
    const s = await saved()
    return (await tabs()).length >= FILES.length + want.length && s.files.length === FILES.length && s
  }, `${label}: every tab is back: ${JSON.stringify(await tabs())}`)
  assert.deepEqual(state.files, FILES, `${label}: the files, in order`)
  assert.deepEqual(state.untitled, want, `${label}: the untitled documents, in order`)
  assert.equal((await tabs()).length, FILES.length + want.length, `${label}: nothing twice: ${JSON.stringify(await tabs())}`)
}

try {
  await launch({ clean: true })
  await sleep(800)
  // The last session, as a user with files and unsaved documents leaves it.
  await app.evaluate(`(() => {
    localStorage.setItem('horsemd.onboarded.v1', '1')
    addEventListener('pagehide', () => localStorage.setItem('minimd.session.v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('minimd.session.v1') || '{}'), openPaths: ${JSON.stringify(FILES)}, untitled: ${JSON.stringify(UNTITLED)}, activePath: ${JSON.stringify(FILES[1])} })))
    return true
  })()`)
  await main(`require('electron').BrowserWindow.getAllWindows()[0].webContents.reload()`)
  await sleep(1000)
  await everything('the prepared session')

  // 1. Killed in the middle of the restore, the saved session on disk.
  await restartSlowly(1200)
  await sleep(1500)
  const during = await saved()
  assert.ok((await tabs()).length < FILES.length, 'still restoring')
  assert.deepEqual([during.files, during.untitled, during.active], [FILES, UNTITLED.map((u) => u.content), FILES[1]], 'the session saved during the restore holds everything')
  await main(`require('electron').session.defaultSession.flushStorageData()`)
  await sleep(700)
  await kill()
  await launch()
  await everything('after a kill during the restore')
  console.log('  ✓ killed while restoring: every file and untitled document is back')

  // 2. Closed in the middle of it, with a new untitled document.
  await restartSlowly(1200)
  const added = '# 恢复时新写的\n\n字\n'
  await app.evaluate(`document.querySelector('.tab-new, [data-new-tab]')?.click()`)
  await sleep(700)
  const typedNew = await app.evaluate(`(() => { const view = globalThis.__hmSourceReprintHarness?.view(); if (!view || view.state.doc.textContent) return false; view.focus(); return true })()`)
  if (typedNew) await app.send('Input.insertText', { text: '恢复时新写的' })
  await sleep(900)
  const closing = await saved()
  assert.ok((await tabs()).length < FILES.length + UNTITLED.length, 'still restoring')
  const extra = closing.untitled.slice(UNTITLED.length)
  assert.deepEqual(closing.untitled.slice(0, UNTITLED.length), UNTITLED.map((u) => u.content))
  assert.equal(extra.length, typedNew ? 1 : 0, `the new document is saved too: ${JSON.stringify(extra)} ${added.length}`)
  const exited = new Promise((resolve) => app.child.once('exit', resolve))
  await app.evaluate(`window.confirm = () => true`)
  await main(`require('electron').app.quit()`).catch(() => {})
  await Promise.race([exited, sleep(10000)])
  await sleep(500)
  await launch()
  await everything('after closing during the restore', extra)
  console.log(`  ✓ closed while restoring: the same${typedNew ? ', and the document written meanwhile' : ''}`)

  // 3. A large session: what is typed reaches the disk within seconds.
  const big = '很长的一篇没保存的文档。'.repeat(20000)
  await app.evaluate(`(() => {
    addEventListener('pagehide', () => { const s = JSON.parse(localStorage.getItem('minimd.session.v1')); s.openPaths = []; s.activePath = null; s.untitled = [{ title: '短', content: '短文\\n' }, { title: '长', content: ${JSON.stringify(big)} }]; localStorage.setItem('minimd.session.v1', JSON.stringify(s)) })
    return true
  })()`)
  await main(`require('electron').BrowserWindow.getAllWindows()[0].webContents.reload()`)
  await sleep(1500)
  // Use up Chromium's write budget first, as an hour of writing does.
  const type = async (text) => {
    await app.evaluate(`(() => { const view = globalThis.__hmSourceReprintHarness.view(); view.focus(); view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.atEnd(view.state.doc))) })()`)
    await app.send('Input.insertText', { text })
  }
  await app.evaluate(`[...document.querySelectorAll('.tab')].find((n) => n.textContent.includes('短'))?.click()`)
  await waitFor(() => app.evaluate(`globalThis.__hmSourceReprintHarness?.view().state.doc.textContent.startsWith('短文')`), 'the short document is shown')
  for (let i = 0; i < 12; i += 1) { await type(String(i % 10)); await sleep(900) }
  await type('最后几个字')
  await sleep(700 + diskDelay([{ content: big }]) + 1500)
  await kill()
  await launch()
  const after = await waitFor(async () => { const s = await saved(); return s.untitled.length === 2 && s }, 'both documents are back')
  assert.ok(after.untitled[0].includes('最后几个字'), `the last words typed before the kill: ${JSON.stringify(after.untitled[0])}`)
  console.log('  ✓ text typed into an untitled document of a large session is on disk seconds later')
  await stopBuiltElectron(app, { removeProfile: true })
  console.log('PASS session restore: a kill or a close during the restore loses no tab, typed text of untitled documents survives a kill')
} catch (error) {
  try { await stopBuiltElectron(app, { removeProfile: true }) } catch { /* gone */ }
  throw error
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {})
}
