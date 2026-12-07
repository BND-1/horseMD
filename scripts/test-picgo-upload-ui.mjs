// #193: image host = the PicGo app (Settings › 文件与图片 › 图床上传命令
// `picgo` or `http://127.0.0.1:36677/upload`) failed with HTTP 500 on every
// paste. PicGo's POST /upload reads `{"list": [...]}` entries as FILE PATHS
// (or http URLs); HorseMD sent a base64 data URI, PicGo found no such file
// and answered 500 "All uploads failed" (PicGo 3.0.5 / PicGo-Core 3.2.2,
// reproduced 2026-12-06). Now the image is written to a temp file and its
// path is sent (Typora); a server on another machine gets the file as
// multipart `files` (PicGo-Core 3.x).
//
// The stand-in server follows PicGo-Core's /upload rules (src/lib/Server/
// routes.ts + the path transformer: an entry is read as a file unless it is
// an http URL). HM_PICGO_BIN=<…/node_modules/picgo/bin/picgo> runs the same checks
// against a real `picgo server` with a test uploader plugin.
//
// Checked: the request (pure), the app's upload IPC (path sent, same bytes,
// temp file removed; `picgo` keyword; PicGo's failure reason shown; a
// non-loopback endpoint gets form data), and a paste into the editor that
// ends as the returned URL.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { networkInterfaces, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import {
  imageMime, isLoopbackEndpoint, picgoUploadRequest, picgoUploadResult, safeUploadName
} from '../src/main/picgo-upload.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

// ---- 1. pure ---------------------------------------------------------------
assert.equal(isLoopbackEndpoint('http://127.0.0.1:36677/upload'), true)
assert.equal(isLoopbackEndpoint('http://localhost:36677/upload?key=x'), true)
assert.equal(isLoopbackEndpoint('http://[::1]:36677/upload'), true)
assert.equal(isLoopbackEndpoint('http://127.8.0.1/upload'), true)
assert.equal(isLoopbackEndpoint('http://192.168.1.20:36677/upload'), false)
assert.equal(isLoopbackEndpoint('https://picgo.example.com/upload'), false)
assert.equal(isLoopbackEndpoint('not a url'), false)
assert.equal(imageMime('a.JPG'), 'image/jpeg')
assert.equal(imageMime('a'), 'image/png')
assert.equal(safeUploadName('C:\\x\\截图 1.png'), '截图 1.png')
assert.equal(safeUploadName('a:b?.png'), 'a_b_.png')
assert.equal(safeUploadName(''), 'image.png')
{
  const req = picgoUploadRequest({ endpoint: 'http://127.0.0.1:36677/upload', filePath: '/tmp/x/a.png', name: 'a.png', bytes: PNG })
  assert.equal(req.kind, 'paths')
  assert.deepEqual(JSON.parse(req.body), { list: ['/tmp/x/a.png'] })
  assert.ok(!String(req.body).includes('data:'), 'no data URI')
  const form = picgoUploadRequest({ endpoint: 'http://10.0.0.2:36677/upload', name: '图 "1".png', bytes: PNG, boundary: 'B' })
  assert.equal(form.kind, 'form')
  assert.equal(form.headers['Content-Type'], 'multipart/form-data; boundary=B')
  const text = form.body.toString('latin1')
  assert.ok(text.startsWith('--B\r\nContent-Disposition: form-data; name="files"; filename="'), text.slice(0, 80))
  assert.ok(form.body.includes(Buffer.from('filename="图 _1_.png"', 'utf8')))
  assert.ok(form.body.includes(PNG))
  assert.ok(text.endsWith('\r\n--B--\r\n'))
}
assert.equal(picgoUploadResult(200, '{"success":true,"result":["https://i.example/a.png"]}'), 'https://i.example/a.png')
assert.match(picgoUploadResult(500, '{"success":false,"result":[],"message":"All uploads failed"}').message, /^PicGo: All uploads failed — check the uploader .*\(HTTP 500\)$/)
assert.match(picgoUploadResult(400, '{"success":false,"message":"Invalid JSON body"}').message, /Invalid JSON body \(HTTP 400\)/)
assert.match(picgoUploadResult(502, 'Bad Gateway').message, /HTTP 502: Bad Gateway/)
assert.equal(picgoUploadResult(200, 'done\nhttps://i.example/b.png\n'), 'https://i.example/b.png')
assert.ok(picgoUploadResult(200, '{}') instanceof Error)

// ---- 2. a PicGo server -----------------------------------------------------
const root = await mkdtemp(join(tmpdir(), 'horsemd-picgo-'))
const received = []
const picgoAnswer = (items) => items.length
  ? { status: 200, body: { success: true, result: items.map((i) => i.url), items } }
  : { status: 500, body: { success: false, result: [], items: [], message: 'All uploads failed' } }

// PicGo-Core's rules: list entries are http URLs or readable files; form data
// field `files`.
async function standIn(req, body) {
  const type = req.headers['content-type'] || ''
  if (type.includes('multipart/form-data')) {
    const boundary = type.match(/boundary=(.+)$/)[1]
    const parts = body.toString('latin1').split(`--${boundary}`).slice(1, -1)
    const items = []
    for (const part of parts) {
      const at = part.indexOf('\r\n\r\n')
      const head = Buffer.from(part.slice(0, at), 'latin1').toString('utf8')
      const name = head.match(/name="files"; filename="([^"]*)"/)?.[1]
      const bytes = Buffer.from(part.slice(at + 4, -2), 'latin1')
      if (!name) continue
      received.push({ kind: 'form', name, bytes })
      items.push({ url: `https://img.example.test/${encodeURIComponent(name)}` })
    }
    if (!items.length) return { status: 400, body: { success: false, message: 'No files in "files" field' } }
    return picgoAnswer(items)
  }
  const json = JSON.parse(body.toString('utf8') || '{}')
  const items = []
  for (const entry of json.list || []) {
    if (/^https?:\/\//.test(entry)) continue
    try {
      const bytes = await readFile(entry)
      received.push({ kind: 'path', path: entry, bytes })
      items.push({ url: `https://img.example.test/${encodeURIComponent(basename(entry))}` })
    } catch { /* "All uploads failed" below, as PicGo */ }
  }
  return picgoAnswer(items)
}

const listen = (host, port) => new Promise((resolve, reject) => {
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const answer = req.url.startsWith('/fail')
      ? { status: 500, body: { success: false, result: [], items: [], message: 'All uploads failed' } }
      : await standIn(req, Buffer.concat(chunks))
    res.writeHead(answer.status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(answer.body))
  })
  server.once('error', reject)
  server.listen(port, host, () => resolve(server))
})

// A real `picgo server` (HM_PICGO_BIN) with an uploader plugin that records
// what PicGo read and answers a fake URL. One home for every instance.
let picgoHome = null
async function preparePicgoHome() {
  const home = join(root, 'picgo-home')
  const plugin = join(home, 'node_modules', 'picgo-plugin-hmtest')
  await mkdir(plugin, { recursive: true })
  await writeFile(join(plugin, 'package.json'), '{"name":"picgo-plugin-hmtest","version":"1.0.0","main":"index.js"}')
  await writeFile(join(plugin, 'index.js'), `const fs = require('fs')
module.exports = (ctx) => ({ register () { ctx.helper.uploader.register('hmtest', { handle: async (ctx) => {
  for (const img of ctx.output) {
    const buf = img.buffer || Buffer.from(img.base64Image || '', 'base64')
    fs.appendFileSync(process.env.HM_PICGO_LOG, JSON.stringify({ name: img.fileName, bytes: buf.toString('base64') }) + '\\n')
    img.imgUrl = 'https://img.example.test/' + encodeURIComponent(img.fileName)
  }
  return ctx
} }) } })`)
  await writeFile(join(home, 'package.json'), '{"name":"picgo-plugins","dependencies":{"picgo-plugin-hmtest":"1.0.0"}}')
  await writeFile(join(home, 'config.json'), '{"picBed":{"uploader":"hmtest","current":"hmtest"},"picgoPlugins":{"picgo-plugin-hmtest":true}}')
  await writeFile(join(home, 'uploads.log'), '')
  return home
}
async function realPicgo(host, port) {
  picgoHome ||= await preparePicgoHome()
  // `--port` / `--host`, not `-p`: the root command's `-p` is --proxy.
  // Run through node: on Windows .bin/picgo.cmd cannot be spawned without a shell.
  const child = spawn(process.execPath, [process.env.HM_PICGO_BIN, '-c', join(picgoHome, 'config.json'), 'server', '--port', String(port), '--host', host, '-i'], {
    cwd: picgoHome, env: { ...process.env, HM_PICGO_LOG: join(picgoHome, 'uploads.log') }, stdio: 'ignore'
  })
  let up = false
  for (let i = 0; i < 100 && !up; i++) {
    up = await fetch(`http://${host}:${port}/heartbeat`, { method: 'POST' }).then((r) => r.ok).catch(() => false)
    if (!up) await sleep(100)
  }
  assert.ok(up, `picgo server on ${host}:${port} did not start`)
  // Wait for the exit: Windows will not remove a running process's cwd.
  return { close: () => new Promise((resolve) => { if (child.exitCode !== null) return resolve(); child.once('exit', resolve); child.kill() }) }
}
const useReal = Boolean(process.env.HM_PICGO_BIN)
// What the server read, oldest first: { name, bytes, kind?, path? }.
const uploads = async () => useReal
  ? (await readFile(join(picgoHome, 'uploads.log'), 'utf8')).split('\n').filter(Boolean).map((l) => { const j = JSON.parse(l); return { name: j.name, bytes: Buffer.from(j.bytes, 'base64') } })
  : received.map((r) => ({ ...r, name: r.name || basename(r.path) }))
const start = async (host, port) => useReal ? realPicgo(host, port) : listen(host, port)

const free = async (port) => {
  const probe = createServer()
  return new Promise((resolve) => { probe.once('error', () => resolve(false)); probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true))) })
}

const servers = []
const skipped = []
let app = null
try {
  const port = 36700 + (process.pid % 200)
  servers.push(await start('127.0.0.1', port))
  const endpoint = `http://127.0.0.1:${port}/upload`

  // 0.14.9's request (a data URI in list) is what PicGo refuses.
  const old = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ list: [`data:image/png;base64,${PNG.toString('base64')}`] }) })
  assert.equal(old.status, 500)
  assert.equal((await old.json()).message, 'All uploads failed')

  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 29500 + (process.pid % 90), appArgs: ['--horsemd-input-trace'] })
  const upload = (command, name, bytes) => app.evaluate(`window.api.uploadImage(${JSON.stringify(command)}, ${JSON.stringify(name)}, new Uint8Array(${JSON.stringify([...bytes])}))`)
  const lastUpload = async () => (await uploads()).at(-1)

  // a) explicit loopback URL: a path, the same bytes, the temp file removed.
  const a = await upload(endpoint, '截图 1.png', PNG)
  assert.equal(a.ok, true, JSON.stringify(a))
  assert.equal(a.url, `https://img.example.test/${encodeURIComponent('截图 1.png')}`)
  const ua = await lastUpload()
  assert.equal(ua.name, '截图 1.png')
  assert.ok(ua.bytes.equals(PNG), 'PicGo read the image bytes')
  if (!useReal) {
    assert.equal(ua.kind, 'path')
    await sleep(300)
    assert.equal(existsSync(ua.path), false, 'the temp file is removed')
  }

  // b) PicGo's own reason is shown (a request PicGo refuses: no uploader
  //    answer for the stand-in's /fail; for the real server, an unknown
  //    uploader named in the query).
  const b = await upload(useReal ? `${endpoint}?uploader=hm-no-such-uploader` : `http://127.0.0.1:${port}/fail`, 'x.png', PNG)
  assert.equal(b.ok, false)
  assert.match(b.error, /^PicGo: .+\(HTTP (400|500)\)$/, b.error)

  // c) `picgo` = http://127.0.0.1:36677/upload (when that port is free here).
  if (await free(36677)) {
    servers.push(await start('127.0.0.1', 36677))
    const c = await upload('picgo', 'kw.png', PNG)
    assert.equal(c.ok, true, JSON.stringify(c))
    assert.equal(c.url, 'https://img.example.test/kw.png')
    assert.equal((await lastUpload()).name, 'kw.png')
  } else skipped.push('`picgo` keyword (port 36677 busy)')

  // d) another machine: form data with the file.
  const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)
  if (lan) {
    const lanPort = port + 1
    servers.push(await start(lan.address, lanPort))
    const d = await upload(`http://${lan.address}:${lanPort}/upload`, '远程.png', PNG)
    assert.equal(d.ok, true, JSON.stringify(d))
    const ud = await lastUpload()
    if (!useReal) assert.equal(ud.kind, 'form')
    assert.equal(ud.name, '远程.png')
    assert.ok(ud.bytes.equals(PNG), 'the form carries the image bytes')
  } else skipped.push('form data (no LAN address)')

  // e) a paste into the editor ends as the uploaded URL.
  await app.evaluate(`(() => {
    const key = 'horsemd.settings.v1'
    const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), imageUploadCommand: ${JSON.stringify(endpoint)} })
    localStorage.setItem(key, next)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
  })()`)
  await sleep(500)
  const editor = "[...document.querySelectorAll('.milkdown .ProseMirror')].find((n) => n.offsetParent)"
  for (let i = 0; i < 60 && !(await app.evaluate(`Boolean(${editor})`)); i++) await sleep(150)
  await app.evaluate(`(() => { const e = ${editor}; e.focus(); const p = [...e.querySelectorAll('p')].pop() || e; const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r) })()`)
  await sleep(300)
  await app.evaluate(`(() => {
    const bytes = new Uint8Array(${JSON.stringify([...PNG])})
    const data = new DataTransfer(); data.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }))
    ;(document.activeElement || ${editor}).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })()`)
  let src = null
  for (let i = 0; i < 80 && !src; i++) {
    src = await app.evaluate(`[...(${editor}).querySelectorAll('img')].map((i) => i.getAttribute('src')).find((s) => /img\\.example\\.test/.test(s || '')) || null`)
    if (!src) await sleep(150)
  }
  assert.match(String(src), /^https:\/\/img\.example\.test\/pasted(-\d+)?\.png$/, `pasted image src: ${src}`)
  const toasts = await app.evaluate(`[...document.querySelectorAll('.hm-toast-msg')].map((n) => n.textContent).filter((t) => /失败|failed/i.test(t))`)
  assert.deepEqual(toasts, [], 'no failure toast')

  console.log(`PASS picgo upload (#193, ${useReal ? 'real `picgo server`' : 'PicGo-Core rules stand-in'}): 0.14.9's data URI refused (500); a temp-file path in {list}, same bytes${useReal ? '' : ', temp file removed'}; PicGo's reason on failure; \`picgo\` keyword; form data for another machine; a paste ends as the uploaded URL${skipped.length ? `; SKIPPED: ${skipped.join(', ')}` : ''}`)
} finally {
  if (app) await stopBuiltElectron(app)
  for (const s of servers) await new Promise((resolve) => { const r = s.close(resolve); if (r?.then) r.then(resolve) })
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
