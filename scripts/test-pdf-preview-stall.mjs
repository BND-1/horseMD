// The PDF preview must always end: with a file, as superseded, or with an
// error — never stay on「正在生成预览…」(user report 2026-12-14: seen when the
// font size is changed quickly, about 1 run in 9 of the churn test).
//
// Found: an option changed while the print page was waiting for its fonts
// destroyed that page's window, and Electron's executeJavaScript never
// settles then. The next preview waits for the one before it, so every later
// preview hung, until HorseMD was restarted. And a picture whose server
// accepts the connection but never answers held the preview for ever (the
// 12 s limit only began after the page had loaded, pictures included).
//
// Runs the real service (src/main/pdf-export.js) in a bare Electron main
// process; every stage is cancelled on purpose, no timing luck. HM_PDF_SRC:
// the src folder of another checkout, to see the old code fail.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import electronPath from 'electron'

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="30"><rect width="80" height="30" fill="#c86b35"/></svg>'
const hits = new Map()
const server = http.createServer((request, response) => {
  const count = (hits.get(request.url) || 0) + 1
  hits.set(request.url, count)
  if (request.url.startsWith('/good')) {
    response.setHeader('content-type', 'image/svg+xml')
    response.end(svg)
  } else if (request.url.startsWith('/part')) {
    // Headers and the first bytes, then nothing.
    response.writeHead(200, { 'content-type': 'image/png', 'content-length': '5000' })
    response.write('xx')
  } else if (request.url.startsWith('/late') && count === 1) {
    // Refused when the app fetches it; silent when the page asks again.
    response.writeHead(503)
    response.end()
  }
  // Anything else: no answer at all.
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const base = `http://127.0.0.1:${server.address().port}`

const root = await mkdtemp(join(tmpdir(), 'horsemd-pdf-stall-'))
const resultFile = join(root, 'result.json')
const main = join(root, 'main.mjs')
const serviceUrl = pathToFileURL(resolve(process.env.HM_PDF_SRC || 'src', 'main/pdf-export.js')).href
await writeFile(main, `
import { app } from 'electron'
import { writeFileSync } from 'node:fs'
const { createPdfExportService } = await import(${JSON.stringify(serviceUrl)})
app.dock?.hide?.()
app.on('window-all-closed', () => {})
const hooks = {}
app.on('web-contents-created', (_event, contents) => {
  for (const stage of ['loadFile', 'executeJavaScript', 'printToPDF']) {
    const original = contents[stage].bind(contents)
    contents[stage] = (...args) => {
      const work = original(...args)
      const hook = hooks[stage]
      hooks[stage] = null
      hook?.(contents)
      return work
    }
  }
})
const rows = []
const record = (name, result, ms) => { rows.push({ name, result, ms }); writeFileSync(${JSON.stringify(resultFile)}, JSON.stringify({ rows })) }
const outcome = (work, ms) => {
  const started = Date.now()
  return Promise.race([
    work.then((value) => ({ kind: value.ok ? 'ok' : value.stale ? 'stale' : 'other', bytes: value.data?.length || 0, warnings: value.warnings }), (error) => ({ kind: 'error', message: String(error?.message || error) })),
    new Promise((done) => setTimeout(() => done({ kind: 'HANG' }), ms))
  ]).then((value) => ({ ...value, ms: Date.now() - started }))
}
const text = '<h1>标题</h1>' + '<p>正文 hello world</p>'.repeat(400)
const textSource = { html: text, headings: [], title: 't', images: [] }
const picturesSource = (paths) => ({
  html: '<h1>图片</h1>' + paths.map((_path, index) => '<p><img src="horsemd-pdf-resource-' + String(index).padStart(4, '0') + '"></p>').join(''),
  headings: [], title: 't',
  images: paths.map((path, index) => ({ placeholder: 'horsemd-pdf-resource-' + String(index).padStart(4, '0'), src: ${JSON.stringify(base)} + path }))
})
app.whenReady().then(async () => {
  const service = createPdfExportService({ getMainWindow: () => null })
  let id = 0
  const preview = (sender, source, fontSizePt = 11) => service.createPreview({ sender }, { source, options: { fontSizePt } })
  const newSender = () => ({ id: ++id, once() {} })

  // An option changed while the preview is at each of its stages.
  for (const stage of ['loadFile', 'executeJavaScript', 'printToPDF']) {
    for (const delay of [null, 0, 2]) {
      const sender = newSender()
      let second = null
      const started = new Promise((done) => {
        hooks[stage] = () => {
          const go = () => { second = preview(sender, textSource, 12); done() }
          if (delay == null) go(); else setTimeout(go, delay)
        }
      })
      const first = outcome(preview(sender, textSource), 10000)
      await started
      const name = 'changed at ' + stage + (delay == null ? '' : ' + ' + delay + ' ms')
      record(name + ': superseded', await first)
      record(name + ': newest', await outcome(second, 10000))
      record(name + ': after it', await outcome(preview(sender, textSource, 13), 10000))
    }
  }
  // Pictures whose server does not answer.
  for (const [name, paths] of [
    ['no answer', ['/never/1.png']],
    ['stops half way', ['/part/1.png']],
    ['silent for the page only', ['/late/1.png']],
    ['one dead between good ones', ['/good/1.svg', '/never/2.png', '/good/2.svg', '/good/3.svg']],
    ['a dead host', Array.from({ length: 12 }, (_value, index) => '/never/host-' + index + '.png')]
  ]) record('pictures: ' + name, await outcome(preview(newSender(), picturesSource(paths)), 30000))
  // The print page's process dies. While printing comes last: Electron 34
  // refuses every later print of the app then ("Printing failed", a bare
  // program too) — an error the user sees, not a preview without end.
  for (const stage of ['executeJavaScript', 'printToPDF']) {
    const sender = newSender()
    hooks[stage] = (contents) => contents.forcefullyCrashRenderer()
    record('crash at ' + stage, await outcome(preview(sender, textSource), 10000))
    if (stage === 'executeJavaScript') record('after that crash', await outcome(preview(sender, textSource), 10000))
  }
  writeFileSync(${JSON.stringify(resultFile)}, JSON.stringify({ rows, done: true }))
  app.exit(0)
}).catch((error) => { console.error(error); app.exit(1) })
`)

const child = spawn(electronPath, [main, `--user-data-dir=${join(root, 'profile')}`], {
  env: { ...process.env, HORSEMD_TEST_RUN: '1' }, stdio: ['ignore', 'pipe', 'pipe']
})
let output = ''
child.stdout.on('data', (chunk) => { output += chunk })
child.stderr.on('data', (chunk) => { output += chunk })
const ended = new Promise((done) => child.once('exit', done))
const timer = setTimeout(() => child.kill('SIGKILL'), 540000)
await ended
clearTimeout(timer)
server.closeAllConnections?.()
server.close()

try {
  const { rows, done } = JSON.parse(await readFile(resultFile, 'utf8'))
  for (const row of rows) console.log(`${row.name} → ${row.result.kind}${row.result.message ? ` (${row.result.message})` : ''}, ${row.result.ms} ms`)
  assert.equal(done, true, `the run did not finish\n${output.slice(-2000)}`)
  const byName = new Map(rows.map((row) => [row.name, row.result]))
  const hanging = rows.filter((row) => row.result.kind === 'HANG').map((row) => row.name)
  assert.deepEqual(hanging, [], 'previews that never ended')
  for (const [name, result] of byName) {
    if (name.endsWith(': superseded')) assert.equal(result.kind, 'stale', name)
    else if (name.startsWith('crash at')) assert.equal(result.kind, 'error', name)
    else {
      assert.equal(result.kind, 'ok', name)
      assert.ok(result.bytes > 1000, `${name}: ${result.bytes} bytes`)
    }
  }
  const staged = (name) => byName.get(`pictures: ${name}`).warnings
  assert.equal(staged('one dead between good ones').stagedImages, 3, 'the good pictures are printed')
  assert.equal(staged('one dead between good ones').failedImages, 1, 'the missing one is reported')
  assert.equal(staged('a dead host').failedImages, 12)
  const asked = [...hits.keys()].filter((url) => url.startsWith('/never/host-')).length
  assert.equal(asked, 3, 'a dead image host is given up after three pictures')
  assert.ok(byName.get('pictures: a dead host').ms < 24000, 'and does not cost 12 s a picture')
  console.log('PASS the PDF preview always ends: changed at every stage, crashed page, silent image servers')
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
}
