// The folder watcher process dies the way it did on the Air (2026-12-05
// 02:56: libuv abort() in a kqueue watch took the whole app down): HorseMD
// keeps running, the watcher comes back, and the tree shows a file made while
// nobody watched and one made after. On macOS / Windows the folder is one
// recursive watch (FSEvents / ReadDirectoryChangesW), no watch per file.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

// Not realpath: /private/var/folders is a restricted watch root (macOS tmpdir).
const root = await mkdtemp(join(tmpdir(), 'horsemd-watch-host-'))
const folder = join(root, '笔记')
await mkdir(folder)
await writeFile(join(folder, 'a.md'), '# a\n')
const app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 29840 + process.pid % 50, appArgs: [folder, '--horsemd-input-trace'] })
const waitFor = async (check, message, attempts = 150) => {
  for (let i = 0; i < attempts; i += 1) { const value = await check(); if (value) return value; await sleep(100) }
  throw new Error(message)
}
const rows = () => app.evaluate("[...document.querySelectorAll('.sidebar .tree-row[data-path]')].map((n) => n.getAttribute('data-path').split(/[\\\\/]/).pop())")
const shows = async (name) => {
  try { await waitFor(async () => (await rows()).includes(name), 'x') } catch { throw new Error(`the tree does not show ${name}: ${JSON.stringify(await rows())}`) }
}
let traceFile = null
const watchTrace = async () => (await readFile(traceFile, 'utf8').catch(() => '')).split('\n').filter(Boolean)
  .map((line) => { try { return JSON.parse(line) } catch { return null } }).filter((e) => e?.kind === 'watch')

try {
  await shows('a.md')
  traceFile = (await app.evaluate('window.api.getInputTraceInfo()'))?.path
  assert.ok(traceFile, 'no input trace')
  const first = await waitFor(async () => (await watchTrace()).find((e) => e.step === 'watch-host-started'), 'no watch-host-started in the trace')
  const mode = await waitFor(async () => (await watchTrace()).find((e) => e.step === 'watch-folder'), 'no watch-folder in the trace')
  assert.equal(mode.native, process.platform !== 'linux', `recursive watch on ${process.platform}`)
  assert.notEqual(first.pid, app.child.pid, 'the watcher runs in its own process')
  await writeFile(join(folder, 'b.md'), '# b\n')
  await shows('b.md')

  // The abort: SIGABRT on macOS / Linux, TerminateProcess on Windows.
  process.kill(first.pid, process.platform === 'win32' ? undefined : 'SIGABRT')
  await waitFor(async () => (await watchTrace()).some((e) => e.step === 'watch-host-exited'), 'no watch-host-exited')
  await writeFile(join(folder, 'while-down.md'), '# missed\n')
  const second = await waitFor(async () => (await watchTrace()).filter((e) => e.step === 'watch-host-started')[1], 'the watcher was not started again', 200)
  assert.notEqual(second.pid, first.pid)
  // HorseMD itself is still there and answering.
  assert.equal(app.child.exitCode, null, 'HorseMD exited')
  assert.equal(app.child.signalCode, null, 'HorseMD was killed')
  assert.equal(await app.evaluate('1 + 1'), 2)
  await shows('while-down.md')
  await writeFile(join(folder, 'after.md'), '# after\n')
  await shows('after.md')
  console.log(`PASS watcher process crash: HorseMD keeps running (pid ${app.child.pid}), the watcher (pid ${first.pid} → ${second.pid}) comes back and the tree shows files made while it was down and after; ${mode.native ? 'one recursive watch' : 'chokidar'} on ${process.platform}`)
} finally {
  await stopBuiltElectron(app, { removeProfile: true })
}
