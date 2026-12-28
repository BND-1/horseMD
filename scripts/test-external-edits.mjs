// Files changed, moved and deleted by another program: the pure parts.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findMovedFile, renumberedKey, volumeAway } from '../src/main/moved-file.js'
import { registerWatcherIpc } from '../src/main/watchers.js'
import { BUSY_MS, DONE_MS, createExternalEdits } from '../src/renderer/src/lib/external-edits.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const root = await mkdtemp(join(tmpdir(), 'hm-moved-'))
const at = (...parts) => join(root, ...parts)
const put = async (parts, text) => { await mkdir(at(...parts.slice(0, -1)), { recursive: true }); await writeFile(at(...parts), text); return at(...parts) }

try {
  // 1. Names that differ only in their number.
  assert.equal(renumberedKey('第09集-零下'), renumberedKey('第10集-零下'))
  assert.notEqual(renumberedKey('第09集-零下'), renumberedKey('第09集-查寝'))
  for (const name of ['第1章', '01', 'v2', '期末周', '']) assert.equal(renumberedKey(name), '', `${name}: nothing telling`)

  // 2. The user's case: folders renumbered, the files written anew.
  const old = at('期末周', '第09集-零下', '剧本.md')
  const fresh = await put(['期末周', '第10集-零下', '剧本.md'], '新稿')
  await put(['期末周', '第09集-查寝', '剧本.md'], '别的一集')
  await put(['期末周', '_存档', '第09集-零下-剧本v1.md'], '旧稿')
  assert.deepEqual(await findMovedFile(old, '旧稿'), { path: fresh, exact: false })
  // Two that fit: no guess.
  await put(['期末周', '第11集-零下', '剧本.md'], '又一份')
  assert.equal(await findMovedFile(old, '旧稿'), null)
  // One of them holds the same bytes: that one.
  const same = await put(['期末周', '第12集-零下', '剧本.md'], '旧稿')
  assert.deepEqual(await findMovedFile(old, '旧稿'), { path: same, exact: true })

  // 3. A folder higher up renamed.
  const deep = await put(['b', '新名字', 'x', 'y.md'], '内容')
  assert.deepEqual(await findMovedFile(at('b', '老名字', 'x', 'y.md'), '内容'), { path: deep, exact: true })

  // 4. Renamed in its folder; moved one down; same name but another text: no.
  const renamed = await put(['c', 'neu.md'], '正文')
  assert.deepEqual(await findMovedFile(at('c', 'alt.md'), '正文'), { path: renamed, exact: true })
  const down = await put(['d', '旧稿', 'v4.md'], '第四版')
  await put(['d', 'v5.md'], '第五版')
  assert.deepEqual(await findMovedFile(at('d', 'v4.md'), '第四版'), { path: down, exact: true })
  assert.equal(await findMovedFile(at('d', 'v4.md'), '另一个内容'), null)
  assert.equal(await findMovedFile(at('d', 'empty.md'), ''), null, 'an empty document fits everything')

  // 5. A drive that is away says nothing about the file.
  const no = async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }) }
  const yes = async () => ({})
  assert.equal(await volumeAway('/Volumes/share/a.md', { platform: 'darwin', stat: no }), true)
  assert.equal(await volumeAway('/Volumes/share/a.md', { platform: 'darwin', stat: yes }), false)

  // 6. The watcher: missing after a while, not for delete + write, back again.
  const handlers = new Map()
  const sent = []
  let away = false
  registerWatcherIpc({ handle: (name, fn) => handlers.set(name, fn) }, {
    sendToRenderer: (channel, payload) => sent.push({ channel, ...payload }),
    missingMs: 700, isVolumeAway: async () => away, isNetworkPath: async () => false
  })
  const waitFor = async (check, what) => { for (let i = 0; i < 80; i += 1) { if (check()) return; await sleep(100) } throw new Error(`timeout: ${what} ${JSON.stringify(sent)}`) }
  const file = await put(['w', 'f.md'], 'one')
  await handlers.get('watch:file')(null, file)
  await sleep(1300)
  await rename(file, `${file}.gone`)
  await waitFor(() => sent.some((m) => m.channel === 'file:missing'), 'missing')
  assert.equal(sent.filter((m) => m.channel === 'file:missing').length, 1)
  sent.length = 0
  await mkdir(at('w'), { recursive: true })
  await writeFile(file, 'two')
  await waitFor(() => sent.some((m) => m.channel === 'file:changed' && m.mtimeMs > 0), 'back')
  // Still watched afterwards.
  await sleep(1500)
  sent.length = 0
  await writeFile(file, 'three!')
  await waitFor(() => sent.some((m) => m.channel === 'file:changed'), 'changed after it came back')
  // Back and gone again at once: the new watcher has not looked yet.
  await sleep(1200)
  sent.length = 0
  await rename(file, `${file}.gone`)
  await waitFor(() => sent.some((m) => m.channel === 'file:missing'), 'missing (2)')
  await rename(`${file}.gone`, file)
  await waitFor(() => sent.some((m) => m.channel === 'file:changed'), 'back (2)')
  sent.length = 0
  await rename(file, `${file}.gone`)
  await waitFor(() => sent.some((m) => m.channel === 'file:missing'), 'missing right after it came back')
  await rename(`${file}.gone`, file)
  await waitFor(() => sent.some((m) => m.channel === 'file:changed'), 'back (3)')
  // Its folder renamed; the drive away: silent.
  await sleep(1200)
  sent.length = 0
  away = true
  await rename(at('w'), at('w2'))
  await sleep(3200)
  assert.deepEqual(sent.filter((m) => m.channel === 'file:missing'), [], 'a drive that is away is not a missing file')
  away = false
  await waitFor(() => sent.some((m) => m.channel === 'file:missing'), 'missing once the drive is there')
  await handlers.get('watch:unfile')(null, file)

  // 7. The notice's phases.
  let timers = []
  let clock = 0
  const edits = createExternalEdits({
    now: () => clock,
    setTimer: (fn, ms) => { const t = { fn, at: clock + ms }; timers.push(t); return t },
    clearTimer: (t) => { timers = timers.filter((x) => x !== t) }
  })
  const advance = (ms) => { clock += ms; for (const t of timers.filter((x) => x.at <= clock)) { timers = timers.filter((x) => x !== t); t.fn() } }
  let said = 0
  edits.subscribe(() => { said += 1 })
  edits.changed('a')
  advance(BUSY_MS - 1)
  edits.changed('a')
  advance(BUSY_MS - 1)
  assert.equal(edits.phase('a'), 'busy', 'each change starts the wait again')
  assert.equal(said, 1)
  advance(1)
  assert.equal(edits.phase('a'), 'done')
  advance(DONE_MS)
  assert.equal(edits.phase('a'), '')
  assert.equal(timers.length, 0)
  console.log('PASS external edits: moved files found (renumbered, renamed, moved), missing / back / drive away, notice phases')
} finally {
  await rm(root, { recursive: true, force: true })
}
