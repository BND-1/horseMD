// How long a document takes to open. Three ways, each in a throwaway profile:
//   cold   the app starts with the file (spawn → text on screen → editable);
//          the profile has been used before (no welcome document)
//   warm   the app is running, its editor code loaded, the file is opened
//   switch from another tab back to the already mounted one, and the frame
//          after it (late = the longest of the following 0.6 s)
// The build must carry the hm:* marks: VITE_HM_OPEN_MARKS=1 npm run build.
// usage: node scripts/perf/bench-open.mjs <label> <entrypoint> <runs> <doc.md>…
//   Two builds: `old,new` and their entrypoints `a.cjs,b.cjs` — run in turns,
//   so whatever else the machine does is in both.
//   PROFILE=1 writes a CPU profile of the warm open per document.
//   An entrypoint may be a packaged app's executable (HorseMD.exe).
//   VISIBLE=1 shows the window (Windows draws ~1 frame a second in a covered one).
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { connectCdp, sleep } from '../lib/cdp.mjs'

const [labelArg, entryArg, runsArg, ...docs] = process.argv.slice(2)
const builds = labelArg.split(',').map((label, i) => ({ label, entry: entryArg.split(',')[i] }))
const runs = Number(runsArg)
const packaged = (entry) => /\.exe$|\/MacOS\/[^/]+$/.test(entry)
const electron = builds.every(({ entry }) => packaged(entry)) ? null : (await import('electron')).default
const root = join(tmpdir(), `hm-bench-open-${process.pid}`)
mkdirSync(root, { recursive: true })

const children = new Set()
process.on('exit', () => { for (const child of children) try { child.kill('SIGKILL') } catch { /* gone */ } })
async function launch(files, profile, entry) {
  const port = 9600 + Math.floor(Math.random() * 300)
  const started = Date.now()
  const child = spawn(packaged(entry) ? entry : electron, [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, ...(packaged(entry) ? [] : [entry]), ...(process.env.VISIBLE ? [] : ['--horsemd-test-background']), ...files],
    { stdio: 'ignore', env: { ...process.env, HORSEMD_TEST_RUN: '1' } })
  children.add(child); child.on('exit', () => children.delete(child))
  const app = await connectCdp({ port, attempts: 400, intervalMs: 50 })
  return { app, child, started }
}
const quit = async ({ app, child }) => {
  try { app.ws.close() } catch { /* gone */ }
  child.kill('SIGTERM')
  for (let i = 0; i < 50 && child.exitCode == null && child.signalCode == null; i += 1) await sleep(100)
  if (child.exitCode == null && child.signalCode == null) child.kill('SIGKILL')
}
// The marks of the editor that shows a document of `chars` characters.
const marks = (app, chars) => app.evaluate(`(() => {
  const at = {}
  for (const m of performance.getEntriesByType('mark')) if (m.name.startsWith('hm:') && (m.detail == null || m.detail === ${chars})) at[m.name.slice(3)] ??= performance.timeOrigin + m.startTime
  return { origin: performance.timeOrigin, ...at }
})()`)
const waitReady = async (app, chars) => {
  for (let i = 0; i < 1200; i += 1) {
    const m = await marks(app, chars).catch(() => null)
    if (m?.ready && m.shown && m.created) return m
    await sleep(50)
  }
  throw new Error('not ready')
}

// TIMELINE=1: every style recalc and layout while the file opens, and the
// JS call that forced it.
const timeline = process.env.TIMELINE === '1'
const startTrace = async (app) => {
  app.events = []
  app.ws.addEventListener('message', (event) => {
    const m = JSON.parse(event.data)
    if (m.method === 'Tracing.dataCollected') app.events.push(...m.params.value)
    if (m.method === 'Tracing.tracingComplete') app.traceDone?.()
  })
  await app.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.stack', transferMode: 'ReportEvents' })
}
const stopTrace = async (app, title) => {
  const done = new Promise((resolve) => { app.traceDone = resolve })
  await app.send('Tracing.end'); await done
  const total = {}; const forced = {}
  for (const e of app.events) {
    if (!e.dur || !['Layout', 'UpdateLayoutTree', 'RecalculateStyles', 'Paint', 'PrePaint', 'FunctionCall', 'EvaluateScript', 'ParseHTML', 'MinorGC', 'MajorGC', 'Commit', 'Layerize'].includes(e.name)) continue
    const row = total[e.name] ??= { n: 0, ms: 0 }; row.n += 1; row.ms += e.dur / 1000
    if (e.name !== 'Layout' && e.name !== 'UpdateLayoutTree') continue
    const stack = e.args?.beginData?.stackTrace || []
    const key = `${e.name} ` + (stack.length ? stack.slice(0, 5).map((f) => `${f.functionName || '(anon)'}:${f.lineNumber}`).join(' < ') : '(not forced)')
    const f = forced[key] ??= { n: 0, ms: 0 }; f.n += 1; f.ms += e.dur / 1000
  }
  console.log(`--- ${title}`)
  if (process.env.TRACE_OUT) writeFileSync(`${process.env.TRACE_OUT}-${title.replace(/\W+/g, '-')}.json`, JSON.stringify(app.events))
  for (const [k, v] of Object.entries(total).sort((a, b) => b[1].ms - a[1].ms)) console.log(`${k} ×${v.n} ${v.ms.toFixed(1)} ms`)
  for (const [k, v] of Object.entries(forced).sort((a, b) => b[1].ms - a[1].ms).slice(0, 14)) if (v.ms > 1) console.log(`   ${v.ms.toFixed(1)} ms ×${v.n} ${k}`)
}

const stats = (v) => { const s = v.filter(Number.isFinite).sort((a, b) => a - b).map(Math.round); return s.length ? `${s[s.length >> 1]}${s.length > 2 ? ` (${s[0]}–${s[s.length - 1]})` : ''}` : '-' }
const only = (process.env.ONLY || 'cold,warm,switch').split(',')
const NOTE = '# Note\n\nA short note.\n'
try {
  for (const doc of docs) {
    const name = basename(doc)
    const chars = readFileSync(doc, 'utf8').length
    const rows = Object.fromEntries(builds.map(({ label }) => [label, {}]))
    for (let run = 0; run < runs; run += 1) for (const { label, entry } of builds) {
      const put = (key, value) => (rows[label][key] ??= []).push(value)
      const dir = join(root, `${name}-${label}-${run}`); mkdirSync(dir, { recursive: true })
      const file = join(dir, name); copyFileSync(doc, file)
      const note = join(dir, 'note.md'); writeFileSync(note, NOTE)
      const profile = join(dir, 'profile')
      // First start: the profile gets its session (the note) and is used once.
      let s = await launch([note], profile, entry)
      await waitReady(s.app, NOTE.length)
      await sleep(1500)
      if (only.includes('warm') || only.includes('switch')) {
        const cpu = process.env.PROFILE === '1' && run === 0
        if (cpu) { await s.app.send('Profiler.enable'); await s.app.send('Profiler.setSamplingInterval', { interval: 200 }); await s.app.send('Profiler.start') }
        if (timeline && run === 0) await startTrace(s.app)
        const t = await s.app.evaluate(`(() => { const t = performance.timeOrigin + performance.now(); window.dispatchEvent(new CustomEvent('hm:open-document', { detail: ${JSON.stringify({ path: file })} })); return t })()`)
        const m = await waitReady(s.app, chars)
        if (timeline && run === 0) { await sleep(800); await stopTrace(s.app, `${name} open`) }
        if (cpu) { const stopped = await s.app.send('Profiler.stop'); writeFileSync(join(process.env.PROFILE_DIR || '.', `${label}-${name}.cpuprofile`), JSON.stringify(stopped.result?.profile ?? stopped.profile)) }
        for (const key of ['mount', 'created', 'shown', 'ready']) put(`warm.${key}`, m[key] - t)
        await sleep(2500)
        const click = (text) => s.app.evaluate(`(async () => {
          const tab = [...document.querySelectorAll('.tab')].find((n) => n.textContent.includes(${JSON.stringify(text)}))
          const frame = () => new Promise((r) => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0) }))
          const t = performance.now(); tab.click()
          await frame()
          const first = performance.now() - t
          let late = 0
          for (let last = performance.now(); performance.now() - t < 600;) { await frame(); const now = performance.now(); late = Math.max(late, now - last); last = now }
          return { first, late }
        })()`)
        for (let i = 0; i < 3; i += 1) {
          await click('note'); await sleep(400)
          if (timeline && run === 0 && i === 0) await startTrace(s.app)
          const back = await click(name.replace('.md', ''))
          if (timeline && run === 0 && i === 0) await stopTrace(s.app, `${name} switch`)
          put('switch', back.first); put('switch.late', back.late)
        }
        await s.app.evaluate(`(() => { const tab = [...document.querySelectorAll('.tab')].find((n) => n.textContent.includes(${JSON.stringify(name.replace('.md', ''))})); tab.querySelector('.tab-close, button')?.click() })()`)
        await sleep(700)
      }
      await quit(s)
      if (only.includes('cold')) {
        s = await launch([file], profile, entry)
        const m = await waitReady(s.app, chars)
        put('cold.page', m.origin - s.started); put('cold.main', m.main - s.started)
        for (const key of ['mount', 'created', 'shown', 'ready']) put(`cold.${key}`, m[key] - s.started)
        await quit(s)
      }
    }
    console.log(`${name} (${chars} chars)`)
    for (const { label } of builds) console.log(`   ${label.padEnd(6)}` + Object.entries(rows[label]).map(([k, v]) => `${k} ${stats(v)}`).join('  '))
  }
} finally { rmSync(root, { recursive: true, force: true }) }
