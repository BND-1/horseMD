// Automatic sync (无感同步: Settings › Sync › 自动同步, hooks/useAutoSync.js)
// in the real app against a local S3 server. A round of every folder
// (globalThis.__hmAutoSyncTick) or what a save triggers
// (globalThis.__hmAutoSyncSaved(path)) is run directly instead of waiting:
// - on by default (5 min fallback); the status bar shows the cloud item;
// - nothing changed → "已是最新", no write request reaches the cloud, the
//   manifest is asked for once and not downloaded again, and NOTHING shows
//   同步中 while it checks (status bar, the folder's spinner, its buttons);
// - a real transfer shows 同步中; 双向同步 clicked during a check starts right
//   after it (no "正在同步" error);
// - edited + new files → uploaded, "上传 2"; a save → its folder syncs;
// - a local deletion runs automatically ("删除 1");
// - a mass deletion pauses: cloud untouched, an attention box under the
//   folder + ONE toast, status bar 需要确认; its「查看要删除的文件…」runs it
//   after the confirm;
// - the cloud copy gone: the box says 本地有 N 个文件，云端是空的 and offers
//   only「用本地文件重新上传」(+ stop), which re-uploads after the confirm;
// - a cloud error → "同步失败" line, ONE toast per error streak, status bar
//   同步出错;
// - the interval persists across a restart; the switch stops the timers.
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const tempBase = process.platform === 'darwin' ? homedir() : tmpdir()
const root = await realpath(await mkdtemp(join(tempBase, '.horsemd-auto-sync-ui-')))
const notes = join(root, 'notes')
const profileDir = join(root, 'profile')

let fail = false
let delay = 0 // ms before every answer, so a check lasts long enough to be seen
let writes = 0
let manifestReads = [] // status of every GET of the manifest
const modified = new Map()
const store = new Map()
const etags = new Map()
let etagCounter = 0
const server = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', async () => {
    if (delay) await sleep(delay)
    const url = new URL(req.url, 'http://x')
    const key = decodeURIComponent(url.pathname)
    if (fail) { res.writeHead(500, { 'content-type': 'application/xml' }); return res.end('<Error><Code>InternalError</Code></Error>') }
    if (req.method === 'PUT') {
      writes += 1
      const source = req.headers['x-amz-copy-source']
      if (source) {
        const from = decodeURIComponent(source)
        if (!store.has(from)) { res.writeHead(404); return res.end('<Error><Code>NoSuchKey</Code></Error>') }
        store.set(key, store.get(from))
        etags.set(key, etags.get(from))
        res.writeHead(200, { 'content-type': 'application/xml' })
        return res.end(`<CopyObjectResult><ETag>"${etags.get(key)}"</ETag></CopyObjectResult>`)
      }
      if (req.headers['if-none-match'] === '*' && store.has(key)) { res.writeHead(412); return res.end() }
      if (req.headers['if-match'] && req.headers['if-match'] !== `"${etags.get(key)}"`) { res.writeHead(412); return res.end() }
      store.set(key, Buffer.concat(chunks))
      etags.set(key, String(++etagCounter))
      modified.set(key, new Date().toUTCString())
      res.writeHead(200, { etag: `"${etags.get(key)}"` })
      return res.end()
    }
    if (req.method === 'GET') {
      if (url.searchParams.get('list-type') === '2') {
        res.writeHead(200, { 'content-type': 'application/xml' })
        return res.end('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>')
      }
      if (!store.has(key)) { res.writeHead(404, { 'content-type': 'application/xml' }); return res.end('<Error><Code>NoSuchKey</Code></Error>') }
      const same = req.headers['if-none-match'] === `"${etags.get(key)}"`
      if (key.endsWith('/manifest.json')) manifestReads.push(same ? 304 : 200)
      if (same) { res.writeHead(304, { etag: `"${etags.get(key)}"` }); return res.end() }
      res.writeHead(200, { etag: `"${etags.get(key)}"`, 'content-type': 'application/octet-stream', ...(modified.has(key) ? { 'last-modified': modified.get(key) } : {}) })
      return res.end(store.get(key))
    }
    if (req.method === 'DELETE') { writes += 1; store.delete(key) }
    res.writeHead(204); res.end()
  })
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const endpoint = `http://127.0.0.1:${server.address().port}`
const cloudNotes = () => [...store.keys()].filter((key) => key.endsWith('.md') && !key.includes('/.horsemd/')).map((key) => key.split('/').pop()).sort()

let app = null
const launch = (cleanProfile = true) => launchBuiltElectron({ profileDir, port: 9473, cleanProfile, appArgs: [notes, '--horsemd-input-trace'] })
const openSync = () => app.evaluate(`(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const visible = (element) => element && element.getBoundingClientRect().width > 0
  if (!document.querySelector('.sync-auto-row')) {
    const settings = [...document.querySelectorAll('button')].filter(visible).find((button) => /settings|设置/i.test(button.title || button.textContent || ''))
    settings.click()
    await sleep(400)
    ;[...document.querySelectorAll('.settings-nav-item')].filter(visible).find((button) => /cloud sync|云同步/i.test(button.textContent || '')).click()
  }
  for (let i = 0; i < 40 && !document.querySelector('.sync-auto-row'); i += 1) await sleep(100)
  return !!document.querySelector('.sync-auto-row')
})()`)
const ui = () => app.evaluate(`({
  // The last result under the folder: a line, or — when it waits for the
  // user — the attention box with the choices.
  line: (document.querySelector('.sync-auto-line') || document.querySelector('.sync-attention'))?.textContent || '',
  warn: !!document.querySelector('.sync-auto-line.warn, .sync-attention'),
  attention: [...document.querySelectorAll('.sync-attention button')].map((b) => b.textContent.trim()),
  active: document.querySelector('.sync-auto-row .settings-segmented-option.active')?.textContent || '',
  state: document.querySelector('.sync-auto-state')?.textContent || '',
  on: document.querySelector('.sync-auto .hm-toggle')?.getAttribute('aria-checked') === 'true',
  status: document.querySelector('.hm-sync-status')?.textContent || '',
  // Every toast fired (fireToast → 'hm:toast'); the page shows one at a time.
  toasts: (globalThis.__testToasts || []).slice(),
  tick: typeof globalThis.__hmAutoSyncTick === 'function'
})`)
const tick = () => app.evaluate('globalThis.__hmAutoSyncTick()')
// Everything that says "a sync is running", seen at any moment from now on.
const watchBusy = () => app.evaluate(`(() => {
  globalThis.__busyWatch?.observer.disconnect()
  const seen = new Set()
  const look = () => {
    const status = document.querySelector('.hm-sync-status')
    if (status?.classList.contains('busy')) seen.add('status: ' + status.textContent.trim())
    if (document.querySelector('.sidebar-cloud-status.busy')) seen.add('cloud title')
    if (document.querySelector('.sync-state-icon.syncing')) seen.add('spinner')
    if (document.querySelector('.sync-progress-line')) seen.add('progress line')
    if (document.querySelector('.sync-icon-actions button:disabled')) seen.add('buttons disabled')
  }
  const observer = new MutationObserver(look)
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
  look()
  globalThis.__busyWatch = { observer, seen }
})()`)
const busySeen = () => app.evaluate(`[...globalThis.__busyWatch.seen].sort()`)
// HM_AUTO_SYNC_SHOT=<dir>: PNGs of the settings block and the status bar.
const shot = async (name) => {
  if (!process.env.HM_AUTO_SYNC_SHOT) return
  await new Promise((resolve) => setTimeout(resolve, 400))
  const image = await app.send('Page.captureScreenshot', { format: 'png' })
  const { writeFile } = await import('node:fs/promises')
  await writeFile(join(process.env.HM_AUTO_SYNC_SHOT, `${name}.png`), Buffer.from(image.data ?? image.result?.data ?? '', 'base64'))
}
const saved = (path) => app.evaluate(`globalThis.__hmAutoSyncSaved(${JSON.stringify(path)})`)
// A button of the attention box, then the plan's confirm (and wait for it).
const attentionAction = (label) => app.evaluate(`(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const button = [...document.querySelectorAll('.sync-attention button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)})
  if (!button) return { clicked: false }
  button.click()
  for (let i = 0; i < 40 && !document.querySelector('.sync-plan-preview .settings-action-btn'); i += 1) await sleep(100)
  const confirm = document.querySelector('.sync-plan-preview .settings-action-btn')
  const note = document.querySelector('.sync-plan-preview')?.textContent || ''
  confirm?.click()
  for (let i = 0; i < 80 && !/同步完成|Sync complete/.test(document.querySelector('.sync-notice')?.textContent || ''); i += 1) await sleep(100)
  return { clicked: true, confirmed: !!confirm, note }
})()`)
const toastCount = (state, re) => state.toasts.filter((t) => re.test(t)).length
const recordToasts = () => app.evaluate(`(() => {
  if (globalThis.__testToasts) return
  globalThis.__testToasts = []
  window.addEventListener('hm:toast', (e) => globalThis.__testToasts.push(typeof e.detail === 'string' ? e.detail : e.detail?.msg || ''))
})()`)
const waitFor = async (check, message, ms = 15000) => {
  const started = Date.now()
  let state = null
  while (Date.now() - started < ms) {
    state = await ui()
    if (check(state)) return state
    await sleep(150)
  }
  throw new Error(`${message}: ${JSON.stringify(state)}`)
}

try {
  await mkdir(notes, { recursive: true })
  for (let i = 0; i < 3; i += 1) await writeFile(join(notes, `note-${i}.md`), `# ${i}\n`)
  app = await launch()
  await recordToasts()
  await app.evaluate(`window.api.syncAddS3Connection({ name: '测试云', endpoint: ${JSON.stringify(endpoint)}, bucket: 'b', region: 'us-east-1', accessKeyId: 'k', secretAccessKey: 's', allowInsecure: true })`)
  assert.ok(await openSync(), 'sync settings did not open')
  // 开启同步 → connection → 连接并继续 → first upload confirmed.
  await app.evaluate(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    ;[...document.querySelectorAll('.sync-folder-row button')].find((button) => /enable sync|开启同步/i.test(button.textContent || ''))?.click()
    await sleep(800)
    const select = document.querySelector('.sync-workspace-item select')
    select.value = select.options[select.options.length - 1].value
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await sleep(200)
    ;[...document.querySelectorAll('.sync-workspace-item button')].find((button) => /连接并继续|Connect and continue/i.test(button.textContent || '')).click()
    for (let i = 0; i < 40 && !document.querySelector('.sync-workspace-item .settings-action-btn'); i += 1) await sleep(100)
    ;[...document.querySelectorAll('.sync-workspace-item .settings-action-btn')].at(-1).click()
    for (let i = 0; i < 80 && !/同步完成|Sync complete/.test(document.querySelector('.sync-notice')?.textContent || ''); i += 1) await sleep(100)
  })()`)
  assert.deepEqual(cloudNotes(), ['note-0.md', 'note-1.md', 'note-2.md'], 'first sync uploaded the notes')

  // On by default (5 min fallback).
  const on = await waitFor((s) => s.tick && s.on, 'auto sync is not on by default')
  assert.match(on.active, /5/)
  assert.match(on.state, /每 5 分钟检查 1 个文件夹 · 下次约 \d{2}:\d{2}|Checking 1 folder\(s\) every 5 min/, `state line: ${on.state}`)
  await waitFor((s) => /已同步 \d{2}:\d{2}|Synced \d{2}:\d{2}/.test(s.status), 'status bar shows the manual sync')
  await app.evaluate(`[...document.querySelectorAll('h2, h3, .settings-heading-row')].find((n) => /自动同步/.test(n.textContent))?.scrollIntoView({ block: 'center' })`)
  await shot('auto-sync-settings')

  // 1. Nothing changed. Slow answers: the check takes about half a second.
  await sleep(2200)
  const before = writes
  manifestReads = []
  delay = 250
  await watchBusy()
  await tick()
  const idle = await waitFor((s) => /已是最新|up to date/.test(s.line), 'no idle line')
  assert.equal(writes, before, 'an idle automatic sync writes nothing')
  assert.equal(idle.warn, false)
  await tick()
  // Two checks, or three: the app's own check 10 s after the start can fall in
  // here (a busy machine). One read each (a run used to read it twice).
  assert.ok(manifestReads.length >= 2 && manifestReads.length <= 3, `one manifest read per check: ${manifestReads}`)
  assert.ok(manifestReads.filter((status) => status === 200).length <= 1 && manifestReads.at(-1) === 304, `downloaded only when changed: ${manifestReads}`)
  await sleep(200)
  assert.deepEqual(await busySeen(), [], 'a check that finds nothing shows nothing')

  // 1b. 双向同步 while a check runs. The click plans first (about 2 × delay);
  // the check is started near the end of that, so the sync is asked for in
  // the middle of it: shown as syncing, run after it, no "正在同步" error.
  for (const offset of [300, 400, 500]) {
    await watchBusy()
    await app.evaluate(`[...document.querySelectorAll('.sync-icon-actions button')].find((b) => /双向同步|Two-way sync/.test(b.title || b.getAttribute('aria-label') || '')).click()`)
    await sleep(offset)
    await tick()
    let after = null
    for (let i = 0; i < 100; i += 1) {
      after = await app.evaluate(`({ error: document.querySelector('.sync-error')?.textContent || '', notice: document.querySelector('.sync-notice')?.textContent || '', busy: !!document.querySelector('.sync-state-icon.syncing'), seen: [...globalThis.__busyWatch.seen] })`)
      if (after.error || (!after.busy && after.seen.includes('spinner'))) break
      await sleep(100)
    }
    assert.equal(after.error, '', `a sync asked for during a check (${offset} ms)`)
    assert.ok(after.seen.includes('spinner') && after.seen.some((item) => /^status: .*(同步中|Syncing)/.test(item)), `the user's own sync is shown: ${after.seen}`)
    assert.match(after.notice, /同步完成|Sync complete/)
  }
  delay = 0

  // 2. Edited + new files are uploaded; a save syncs its folder.
  await writeFile(join(notes, 'note-0.md'), '# 0 edited\n')
  await writeFile(join(notes, 'new.md'), '# new\n')
  delay = 100
  await watchBusy()
  await tick()
  await waitFor((s) => /上传 2|uploaded 2/.test(s.line), 'edits were not uploaded')
  delay = 0
  const uploadSeen = await busySeen()
  assert.ok(uploadSeen.includes('spinner') && uploadSeen.some((item) => /^status: .*(同步中|Syncing)/.test(item)), `a transfer is shown: ${uploadSeen}`)
  assert.equal(String(store.get([...store.keys()].find((key) => key.endsWith('/note-0.md')))), '# 0 edited\n')
  assert.ok(cloudNotes().includes('new.md'))
  await writeFile(join(notes, 'note-0.md'), '# 0 saved\n')
  await saved(join(notes, 'note-0.md'))
  await waitFor((s) => /上传 1|uploaded 1/.test(s.line), 'a save did not sync its folder')
  assert.equal(String(store.get([...store.keys()].find((key) => key.endsWith('/note-0.md')))), '# 0 saved\n')

  // 3. A local deletion runs on its own.
  await rm(join(notes, 'note-1.md'))
  await tick()
  await waitFor((s) => /删除 1|deleted 1/.test(s.line), 'deletion did not sync')
  assert.ok(!cloudNotes().includes('note-1.md'), 'cloud file deleted')

  // 4. A mass deletion pauses until the user confirms it.
  for (let i = 0; i < 12; i += 1) await writeFile(join(notes, `bulk-${i}.md`), `# bulk ${i}\n`)
  await tick()
  await waitFor((s) => /上传 12|uploaded 12/.test(s.line), 'bulk files not uploaded')
  for (let i = 0; i < 12; i += 1) await rm(join(notes, `bulk-${i}.md`))
  await tick()
  const paused = await waitFor((s) => /这次同步要删除 12 个文件|would delete 12 files/.test(s.line), 'mass deletion did not pause')
  assert.deepEqual(paused.attention, ['查看要删除的文件…', '停止同步这个文件夹'], `attention choices: ${paused.attention}`)
  assert.equal(paused.warn, true)
  assert.ok(cloudNotes().includes('bulk-0.md'), 'cloud files not deleted unattended')
  assert.equal(toastCount(paused, /自动同步已暂停|is paused/), 1, `one toast: ${JSON.stringify(paused.toasts)}`)
  assert.match(paused.status, /需要确认|Needs review/)
  await shot('auto-sync-paused')
  await tick()
  await sleep(500)
  assert.equal(toastCount(await ui(), /自动同步已暂停|is paused/), 1, 'the same situation is not toasted again')
  const confirmed = await attentionAction('查看要删除的文件…')
  assert.ok(confirmed.clicked && confirmed.confirmed, 'the attention box opened the plan with a confirm')
  assert.match(confirmed.note, /删除 12 个文件|delete 12 files/)
  assert.ok(!cloudNotes().some((name) => name.startsWith('bulk-')), 'confirmed deletion ran')
  await tick()
  await waitFor((s) => /已是最新|up to date/.test(s.line), 'not idle after the confirmed sync')

  // 4b. The cloud copy is gone (cleared on the web / another device): the
  // folder says what is where and offers to upload it again — no download
  // choice when the cloud is empty; nothing is touched until confirmed.
  for (const key of [...store.keys()]) store.delete(key)
  await tick()
  const reset = await waitFor((s) => /本地有 3 个文件，云端是空的/.test(s.line), 'remote reset did not show what is where')
  assert.match(reset.line, /云端找不到这个文件夹的同步内容/)
  assert.deepEqual(reset.attention, ['用本地文件重新上传', '停止同步这个文件夹'], `reset choices: ${reset.attention}`)
  assert.match(reset.status, /需要确认|Needs review/)
  assert.equal(cloudNotes().length, 0, 'nothing uploaded before the user chose')
  await shot('auto-sync-remote-reset')
  const reuploaded = await attentionAction('用本地文件重新上传')
  assert.ok(reuploaded.clicked && reuploaded.confirmed, 're-upload asked for confirmation')
  assert.deepEqual(cloudNotes(), ['new.md', 'note-0.md', 'note-2.md'], 'files uploaded again')
  await tick()
  await waitFor((s) => /已是最新|up to date/.test(s.line) && !s.attention.length, 'not back to normal after the re-upload')

  // 5. Cloud errors: one toast per streak, the status bar shows it.
  fail = true
  await writeFile(join(notes, 'note-2.md'), '# 2 edited\n')
  await tick()
  const failed = await waitFor((s) => /同步失败|Sync failed/.test(s.line), 'no failure line')
  assert.equal(failed.warn, true)
  assert.match(failed.status, /同步出错|Sync error/)
  assert.ok(!/Error invoking remote method/.test(failed.line))
  await tick()
  await sleep(500)
  const failedToast = /自动同步失败|Auto sync of .* failed/
  assert.equal(toastCount(await ui(), failedToast), 1, 'one failure toast per streak')
  fail = false
  await tick()
  const recovered = await waitFor((s) => /上传 1|uploaded 1/.test(s.line), 'retry after the error did not upload')
  assert.match(recovered.status, /已同步|Synced/)
  fail = true
  await writeFile(join(notes, 'note-2.md'), '# 2 again\n')
  await tick()
  await waitFor((s) => toastCount(s, failedToast) === 2, 'a new error streak toasts again')
  fail = false
  await tick()
  await waitFor((s) => /上传 1|uploaded 1/.test(s.line), 'second recovery did not upload')

  // 6. The interval persists across a restart; the switch stops the timers.
  await app.evaluate(`[...document.querySelectorAll('.sync-auto-row .settings-segmented-option')].find((b) => /^15/.test(b.textContent)).click()`)
  await waitFor((s) => /15/.test(s.active), '15 min not chosen')
  // Windows: Chromium writes the safeStorage key into "Local State" 10–25 s
  // after a fresh profile starts; the test stops the app by terminating it,
  // so it waits for that write — or the restart makes a new key and the
  // saved credentials no longer decrypt (a real app quits normally).
  if (process.platform === 'win32') {
    const { readFile } = await import('node:fs/promises')
    for (let i = 0; i < 60; i += 1) {
      const state = await readFile(join(profileDir, 'Local State'), 'utf8').catch(() => '')
      if (state.includes('encrypted_key')) break
      await sleep(500)
    }
    // Being terminated, the app writes nothing on the way out: give the
    // changed setting its flush (settings.js, 400 ms; slower in a hidden window).
    await sleep(3000)
  }
  await stopBuiltElectron(app, { removeProfile: false })
  app = await launch(false)
  await recordToasts()
  await sleep(1500)
  assert.ok(await openSync())
  // Waits for the interval control to render with the saved value.
  await waitFor((s) => s.tick && s.on && /15/.test(s.active), '15 min not kept after a restart (or the timer is not running)')
  await app.evaluate(`document.querySelector('.sync-auto .hm-toggle').click()`)
  const off = await waitFor((s) => !s.tick && !s.on, 'the switch did not stop auto sync')
  assert.match(off.status, /自动同步已关闭|Auto sync off/)
  const toast = (await ui()).toasts.join(' | ')
  assert.ok(!/不一致|mismatch/i.test(toast), `unexpected toast: ${toast}`)
  console.log('PASS auto sync UI: on by default, idle writes / downloads / shows nothing, 双向同步 during a check, edits / saves / deletions sync, mass deletion pauses (one toast), one toast per error streak, status bar, setting persists')
} finally {
  if (app) await stopBuiltElectron(app)
  server.close()
  await rm(root, { recursive: true, force: true })
}
