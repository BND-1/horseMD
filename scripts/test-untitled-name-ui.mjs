// An unsaved document is named after its text (user request 2026-12-16, #172;
// lib/document-title.js): the tab shows the first level-1 heading, else the
// first sentence of the first line, never 未命名 once there is text; the
// save dialog suggests that name and the user may change it; once saved the
// file name stays when the heading changes; a restored session names its
// unsaved documents the same way. Real keys and clicks, built app.
// Run: npm run build && node scripts/test-untitled-name-ui.mjs
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { MOD_MODIFIER, pressKey, typeTextLikeUser } from './lib/human-input.mjs'
import { sleep } from './lib/cdp.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-untitled-name-'))
await mkdir(join(root, 'saved'), { recursive: true })
const profileDir = join(root, 'profile')
const inspectPort = 9440 + Math.floor(Math.random() * 30)
const port = 29700 + (process.pid % 200)

async function mainEval(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  return reply.result?.result?.value
}

const editor = "[...document.querySelectorAll('.ProseMirror')].find((e) => e.offsetParent)"
let app
const launch = (clean) => launchBuiltElectron({
  profileDir, cleanProfile: clean, port,
  appArgs: ['--lang=zh-CN', '--horsemd-input-trace', `--inspect=${inspectPort}`]
})
const waitFor = async (fn, label, tries = 150) => {
  let last
  for (let i = 0; i < tries; i++) { last = await fn(); if (last) return last; await sleep(80) }
  throw new Error(`${label} (last: ${JSON.stringify(last)})`)
}
const activeTitle = () => app.evaluate(`document.querySelector('.tab.active .tab-title')?.textContent || ''`)
const titles = () => app.evaluate(`[...document.querySelectorAll('.tab .tab-title')].map((n) => n.textContent)`)
async function clickAt(selector) {
  const box = await waitFor(() => app.evaluate(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) return null; const r = n.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null })()`), `no ${selector}`)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await app.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 })
  }
  await sleep(150)
}
async function newDocument() {
  const before = (await titles()).length
  // 新建文件 from the command palette (menu accelerators do not reach a
  // background test window).
  await app.evaluate(`[...document.querySelectorAll('button')].find((n) => /command palette|命令面板/i.test(n.title || n.getAttribute('aria-label') || ''))?.click()`)
  await waitFor(() => app.evaluate(`Boolean(document.querySelector('.palette input'))`), 'command palette did not open')
  await app.evaluate(`document.querySelector('.palette input').focus()`)
  await app.send('Input.insertText', { text: '新建文件' })
  await sleep(300)
  await app.evaluate(`[...document.querySelectorAll('.palette-item')].find((n) => n.querySelector('.pi-title')?.textContent.trim() === '新建文件')?.click()`)
  await waitFor(async () => (await titles()).length === before + 1 && app.evaluate(`!!(${editor}) && (${editor}).textContent.trim() === ''`), 'new tab did not open', 300)
    .catch(async (e) => { throw new Error(`${e.message}: tabs ${JSON.stringify(await titles())}, palette ${await app.evaluate(`!!document.querySelector('.palette')`)}`) })
  await sleep(400)
  const box = await app.evaluate(`(() => { const r = (${editor}).getBoundingClientRect(); return { x: r.x + 40, y: r.y + 20 } })()`)
  for (const type of ['mousePressed', 'mouseReleased']) {
    await app.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 })
  }
  await sleep(200)
}
const send = (...args) => app.send(...args)

try {
  app = await launch(true)
  await app.send('Runtime.enable')
  await mainEval(`(() => {
    const { dialog } = require('electron')
    const path = require('path')
    globalThis.__hmSaveAsAsked = []
    dialog.showSaveDialog = async (...args) => {
      const opts = args.find((a) => a && typeof a === 'object' && 'defaultPath' in a) || {}
      globalThis.__hmSaveAsAsked.push(opts.defaultPath)
      return { canceled: false, filePath: ${JSON.stringify(join(root, 'saved'))} + '/' + path.basename(opts.defaultPath || 'x.md') }
    }
    return 1
  })()`)

  // 1) A new document with no text: 未命名.
  await newDocument()
  assert.equal(await activeTitle(), '未命名')
  console.log('  ✓ empty new document: 未命名')

  // 2) A new document starts on its title line (the empty H1 placeholder):
  //    what is typed there is the level-1 heading, the whole of it the name;
  //    / is not a file name character.
  await typeTextLikeUser(send, '周报 A/B')
  await waitFor(async () => (await activeTitle()) === '周报 A-B', 'tab not named after the H1')
  assert.equal(await app.evaluate(`(${editor}).querySelector('h1')?.textContent`), '周报 A/B')
  console.log('  ✓ title line: 周报 A-B')

  // 3) Body text below it does not change the name.
  await pressKey(send, { key: 'Enter', text: '\r' })
  await typeTextLikeUser(send, '今天开会讨论了三件事。第一件是预算')
  await sleep(900)
  assert.equal(await activeTitle(), '周报 A-B')
  console.log('  ✓ body text under the heading leaves the name')

  // 4) Save: the dialog suggests that name; the tab then shows the file name.
  await clickAt('.hm-save-fab')
  const saved = join(root, 'saved', '周报 A-B.md')
  const text = await waitFor(async () => (await readFile(saved, 'utf8').catch(() => '')) || null, 'document was not saved under the suggested name', 60).catch(async (error) => {
    const asked = await mainEval('JSON.stringify(globalThis.__hmSaveAsAsked)')
    const fab = await app.evaluate(`!!document.querySelector('.hm-save-fab') + ' ' + [...document.querySelectorAll('[class*=toast]')].map((n) => n.textContent).join(' | ')`).catch((e) => String(e))
    throw new Error(`${error.message}; dialog asked: ${asked}; save button still there: ${fab}`)
  })
  assert.deepEqual((await mainEval('globalThis.__hmSaveAsAsked')).map((p) => basename(p)), ['周报 A-B.md'])
  assert.match(text, /^# 周报 A\/B\n\n今天开会讨论了三件事。第一件是预算\n?$/)
  await waitFor(async () => (await activeTitle()) === '周报 A-B.md', 'tab did not take the file name')
  console.log('  ✓ save dialog suggested 周报 A-B.md; tab shows the file name')

  // 5) Saved: editing the heading no longer renames anything.
  await typeTextLikeUser(send, ' 改')
  await sleep(900)
  assert.equal(await activeTitle(), '周报 A-B.md')
  console.log('  ✓ a saved file keeps its name when the heading changes')

  // 6) No heading: the first sentence of the text. Typed in source mode,
  //    the name follows the source text too.
  await newDocument()
  await clickAt('.status-btn[title*="源码"], .status-btn[title*="Source"]')
  await waitFor(() => app.evaluate(`!!document.querySelector('textarea.source-editor')`), 'source mode did not open')
  await sleep(400)
  await clickAt('textarea.source-editor')
  await typeTextLikeUser(send, '今天开会讨论了三件事。第一件是预算')
  await waitFor(async () => (await activeTitle()) === '今天开会讨论了三件事', 'tab not named after the first sentence')
  console.log('  ✓ source mode, body text only: 今天开会讨论了三件事')

  // 7) A long first line: at most 40 characters.
  await pressKey(send, { key: 'Enter', text: '\r' })
  await pressKey(send, { key: 'Enter', text: '\r' })
  await app.evaluate(`(() => { const ta = document.querySelector('textarea.source-editor'); ta.setSelectionRange(0, ta.value.length) })()`)
  await app.send('Input.insertText', { text: '一'.repeat(100) })
  await waitFor(async () => (await activeTitle()) === '一'.repeat(40), 'long text not cut to 40 characters')
  console.log('  ✓ 100 characters of text → a 40-character name')

  // 8) Restart: the unsaved document comes back under the same name.
  // The session reaches the disk 2 s + 1 ms per 100 characters after a
  // change to an unsaved text (lib/session-snapshot.js diskDelay).
  await sleep(4000)
  await stopBuiltElectron(app)
  app = await launch(false)
  await app.send('Runtime.enable')
  await waitFor(async () => (await titles()).includes('一'.repeat(40)) || null, 'restored unsaved document lost its name').catch(async (e) => { throw new Error(`${e.message}: ${JSON.stringify(await titles())}`) })
  console.log('  ✓ restored after a restart under the same name')

  console.log('PASS untitled name: first H1, else the first sentence; save suggests it; saved files keep their name; restored the same')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
