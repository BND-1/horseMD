// Start-up with a big session (a user's: 107 open files, 56 unsaved
// documents): process start → first document on screen → everything restored.
// Build with VITE_HM_OPEN_MARKS=1 (lib/open-marks.js).
// usage: node scripts/perf/bench-restore.mjs <label> <entrypoint> <runs> [files] [untitled]
//   PROFILE=<out.cpuprofile>  CPU profile of the first run's renderer
//   ACTIVE=<index>            the file that was active (default: none, the
//                             last one comes up, as when a draft was active)
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { connectCdp, sleep } from '../lib/cdp.mjs'

const [label, entry, runsArg, filesArg = '107', untitledArg = '56'] = process.argv.slice(2)
const bin = process.env.HM_TEST_APP_EXE || (await import('electron')).default
const root = join(tmpdir(), `hm-bench-restore-${process.pid}`)
mkdirSync(join(root, 'docs'), { recursive: true })
const para = (i, n) => Array.from({ length: n }, (_, j) => `第 ${i}-${j} 段，产品经理需要理解用户在真实场景中的目标与阻碍，**然后**把它们翻译成可以验证的方案，数据只是辅助判断的证据。`).join('\n\n')
const files = Array.from({ length: Number(filesArg) }, (_, i) => {
  const path = join(root, 'docs', `doc-${String(i).padStart(3, '0')}.md`)
  // 2.8 MB over 107 files; a few are large.
  writeFileSync(path, `# 文档 ${i}\n\n${para(i, i % 12 === 5 ? 700 : 110)}\n`)
  return path
})
const untitled = Array.from({ length: Number(untitledArg) }, (_, i) => ({ title: '未命名', content: `# 草稿 ${i}\n\n${para(i, 120)}\n` }))
const active = process.env.ACTIVE != null ? files[Number(process.env.ACTIVE)] : null

async function launch(profile) {
  const port = 9600 + Math.floor(Math.random() * 300)
  const started = Date.now()
  const child = spawn(bin, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, ...(entry === '-' ? [] : [entry]), '--horsemd-test-background'],
    { stdio: 'ignore', env: { ...process.env, HORSEMD_TEST_RUN: '1' } })
  const app = await connectCdp({ port, attempts: 400, intervalMs: 25 })
  return { app, child, started }
}
const quit = async ({ app, child }) => {
  try { app.ws.close() } catch { /* gone */ }
  child.kill('SIGTERM')
  for (let i = 0; i < 80 && child.exitCode == null && child.signalCode == null; i += 1) await sleep(100)
  if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL')
}
try {
  for (let run = 0; run < Number(runsArg); run += 1) {
    const profile = join(root, `profile-${run}`)
    let s = await launch(profile)
    await sleep(1500)
    await s.app.evaluate(`(() => {
      const session = ${JSON.stringify(JSON.stringify({ folderRoots: [], theme: 'light', lang: 'zh', recents: [], sidebarOpen: true, sidebarMode: 'files', openPaths: files, untitled, activePath: active }))}
      Storage.prototype.setItem.call(localStorage, 'minimd.session.v1', session)
      localStorage.setItem('horsemd.onboarded.v1', '1')
      Storage.prototype.setItem = () => {}
      return true
    })()`)
    await s.app.evaluate('window.api.flushStorage?.()')
    await sleep(2500)
    await quit(s)
    s = await launch(profile)
    if (process.env.PROFILE && run === 0) { await s.app.send('Profiler.enable'); await s.app.send('Profiler.setSamplingInterval', { interval: 500 }); await s.app.send('Profiler.start') }
    const out = { firstDoc: null, allTabs: null, idle: null }
    for (let i = 0; i < 2400; i += 1) {
      const m = await s.app.evaluate(`(() => {
        const marks = performance.getEntriesByType('mark').filter((x) => x.name === 'hm:shown')
        const editor = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent && n.textContent.length > 50)
        return { tabs: document.querySelectorAll('.tab').length, shown: editor && marks.length ? performance.timeOrigin + marks[0].startTime : null, title: document.querySelector('.tab.active')?.textContent || '' }
      })()`).catch(() => null)
      if (m?.shown && !out.firstDoc) { out.firstDoc = Math.round(m.shown - s.started); out.active = m.title }
      if (m?.tabs >= files.length + untitled.length && !out.allTabs) out.allTabs = Date.now() - s.started
      if (out.firstDoc && out.allTabs) break
      await sleep(20)
    }
    if (process.env.PROFILE && run === 0) { await sleep(500); const p = await s.app.send('Profiler.stop'); writeFileSync(process.env.PROFILE, JSON.stringify(p.result?.profile ?? p.profile)) }
    console.log(label, JSON.stringify(out))
    await quit(s)
  }
} finally { rmSync(root, { recursive: true, force: true }) }
