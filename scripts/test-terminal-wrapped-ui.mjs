// A path an Agent broke over two rows, double-clicked in the terminal panel
// (user 2026-12-27: only the clicked row was copied). Real clicks, the real
// clipboard; the Agent is a stand-in that draws and copies as Claude Code in
// herdr does: a sidebar, its own line breaks, the mouse, OSC 52 with the
// clicked row's part. Also a program without the mouse (xterm's own selection).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const [mac, windows] = [process.platform === 'darwin', process.platform === 'win32']
const root = await realpath(await mkdtemp(join(tmpdir(), 'horsemd-wrapped-ui-')))
const folder = join(root, 'demo示例相关内容', '05-项目', '2026-12-春季学期-AI入门培训')
await mkdir(folder, { recursive: true })
const page = join(folder, '进度表-张小明.html')
await writeFile(page, '')
await writeFile(join(root, 'doc.md'), '# 稿子\n\n一段。\n')
const url = 'https://example.com/a/very/long/path/that/does/not/fit/in/one/line/of/a/narrow/window/index.html?x=1&y=2'
await writeFile(join(root, 'agent.mjs'), `
const page = ${JSON.stringify(page)}, url = ${JSON.stringify(url)}, mouse = process.argv[2] === 'mouse'
const wide = (c) => /[\\u2e80-\\u9fff\\uff00-\\uff60]/.test(c) ? 2 : 1
const cols = process.stdout.columns, side = mouse ? 12 : 0, room = cols - side - 4
// Cut at \`room\` cells, wherever that is.
const cut = (text) => { const out = ['']; let w = 0; for (const c of text) { if (w + wide(c) > room) { out.push(''); w = 0 } out[out.length - 1] += c; w += wide(c) } return out }
const lines = ['网页做好了：', '', ...cut(page), '', ...cut(url), '', '页面里有什么']
const E = '\\x1b'
const link = (text) => mouse && lines.slice(2 + cut(page).length + 1, -2).includes(text) ? E + ']8;;' + url + E + '\\\\' + text + E + ']8;;' + E + '\\\\' : text
process.stdout.write(E + '[2J' + E + '[H' + lines.map((l, i) => (mouse ? '○ side' + String(i % 10) + '    │' : '') + '  ' + link(l)).join('\\r\\n') + '\\r\\nready' + '\\r\\n')
if (mouse) {
  process.stdin.setRawMode(true)
  process.stdout.write(E + '[?1000h' + E + '[?1006h')
  let last = '', at = 0
  process.stdin.on('data', (data) => {
    if (String(data) === 'q') { process.stdout.write(E + '[?1000l' + E + '[?1006l'); process.exit() }
    for (const [, x, y] of String(data).matchAll(/\\x1b\\[<0;(\\d+);(\\d+)M/g)) {
      const key = x + ',' + y
      if (key === last && Date.now() - at < 700 && lines[y - 1]) process.stdout.write(E + ']52;c;' + Buffer.from(lines[y - 1]).toString('base64') + E + '\\\\')
      last = key; at = Date.now()
    }
  })
}
`)
const env = { ...process.env, LANG: 'en_US.UTF-8' }
const paste = () => (windows
  ? Buffer.from(execFileSync('powershell.exe', ['-NoProfile', '-Command', '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string](Get-Clipboard -Raw)))']).toString().trim(), 'base64').toString()
  : execFileSync(mac ? 'pbpaste' : 'xclip', mac ? [] : ['-o', '-selection', 'clipboard'], { env }).toString())
const before = mac ? paste() : null // the user's: put back at the end

let app
const js = (code) => app.evaluate(code)
const until = async (code, what, ms = 20000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  throw new Error(`${what}\n${await js(screen).catch(() => '')}\n${await js(`document.querySelector('.hm-assistant')?.innerText.slice(0, 600)`).catch(() => '')}`)
}
const screen = `(() => { const t = document.querySelector('.hm-terminal')?.__hmTerminal; if (!t) return ''; const b = t.buffer.active; return Array.from({ length: t.rows }, (_, i) => b.getLine(b.viewportY + i)?.translateToString(true) || '').join('\\n') })()`
const mouse = (type, point, more = {}) => app.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', ...more })
const type = async (text) => {
  await app.send('Input.insertText', { text })
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' })
}
// The middle of the n-th row that shows `text`.
const place = (text) => until(`(() => { const t = document.querySelector('.hm-terminal').__hmTerminal, r = document.querySelector('.xterm-screen').getBoundingClientRect(), y = ${screen}.split('\\n').findIndex((l) => l.includes(${JSON.stringify(text)})); if (y < 0) return null; const b = t.buffer.active, line = b.getLine(b.viewportY + y); let from = 0; while (line.translateToString(true, from + 1).includes(${JSON.stringify(text)})) from += 1; return { x: r.left + (from + 1.5) * r.width / t.cols, y: r.top + (y + 0.5) * r.height / t.rows } })()`, `a row with ${text}`)
const doubleClick = async (text) => {
  const point = await place(text)
  await mouse('mouseMoved', point, { button: 'none' })
  await sleep(windows ? 1200 : 150)
  for (const clickCount of [1, 2]) { await mouse('mousePressed', point, { clickCount }); await mouse('mouseReleased', point, { clickCount }) }
}
// Node reads no mouse from a Windows console (Claude Code does): there the
// clicks are seen on their way out and the program's answer is given for it.
const answer = async (row) => {
  if (!windows) return
  await until(`window.__sent?.filter((d) => /^\\x1b\\[<0;\\d+;\\d+M$/.test(d)).length === 2`, 'both clicks are sent to the program')
  await js(`window.__sent = []; document.querySelector('.hm-terminal').__hmTerminal.write('\\x1b]52;c;${Buffer.from(row).toString('base64')}\\x07')`)
}
const copied = async (text, what) => {
  for (let i = 0; i < 50; i += 1) { if (paste() === text) return; await sleep(100) }
  assert.equal(paste(), text, what)
}
const parts = async (text) => (await js(screen)).split('\n').map((line) => line.replace(/^.*│/, '').trim()).filter((line) => line.length > 3 && text.includes(line))
const status = `document.querySelector('.hm-terminal-status').innerText`

try {
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 29700 + process.pid % 90, appArgs: [join(root, 'doc.md')], env: windows ? process.env : { ...process.env, HOME: root, SHELL: '/bin/bash', HISTFILE: '/dev/null' } })
  await until(`[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)?.dataset.horsemdReady === 'true'`, 'editor ready')
  await js(`(() => { const key = 'horsemd.settings.v1', old = localStorage.getItem(key), next = JSON.stringify({ ...JSON.parse(old || '{}'), terminalEnabled: true }); localStorage.setItem(key, next); window.dispatchEvent(new StorageEvent('storage', { key, oldValue: old, newValue: next, storageArea: localStorage })) })()`)
  await sleep(windows ? 2500 : 400)
  for (const kind of ['keyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type: kind, key: '`', code: 'Backquote', modifiers: 2, windowsVirtualKeyCode: 192 })
  await until(`document.querySelector('[data-terminal-host=here] [data-terminal-shell]')`, 'the picker')
  await js(`document.querySelector('[data-terminal-host=here] [data-terminal-shell]').click()`)
  await until(`/[$%>#]\\s*$/.test(${screen}.trim())`, 'a prompt', 40000)
  await js(`document.querySelector('.hm-terminal').__hmTerminal.focus()`)
  const run = (how) => type(`${windows ? '& ' : ''}"${process.execPath}" "${join(root, 'agent.mjs')}" ${how}`)

  // An Agent with the mouse, beside a sidebar: every row of both, by itself.
  await run('mouse')
  await until(`/^ready$/m.test(${screen})`, 'drawn')
  await until(`document.querySelector('.hm-terminal').__hmTerminal.modes.mouseTrackingMode === 'vt200'`, 'takes the mouse')
  await js(`window.__sent = []; document.querySelector('.hm-terminal').__hmTerminal.onData((d) => window.__sent.push(d))`)
  for (const [whole, said] of [[page, '进度表-张小明.html'], [url, '完整网址']]) {
    const rows = await parts(whole)
    assert.ok(rows.length >= 2, `on several rows: ${rows}`)
    for (const row of rows) {
      await js(`window.api.copyText('nothing yet')`)
      await copied('nothing yet')
      await doubleClick(row.slice(0, 12))
      await answer(row)
      await copied(whole, `double click on ${row}`)
      await until(`${status}.includes(${JSON.stringify(said)})`, 'said')
      assert.equal(await js(`document.querySelectorAll('.hm-terminal-copied').length >= ${rows.length - 1}`), true, 'the other rows are marked')
      if (process.env.SHOTS && row === rows[0]) await writeFile(join(process.env.SHOTS, `wrapped-${whole === url ? 'url' : 'path'}.png`), Buffer.from((await app.send('Page.captureScreenshot')).result.data, 'base64'))
      await sleep(1700)
      assert.equal(await js(`document.querySelectorAll('.hm-terminal-copied').length`), 0, 'marks go')
    }
  }
  // A word on one row is that word, and says nothing.
  await until(`!${status}.includes('已复制')`, 'said for a moment only')
  await doubleClick('页面里有什么')
  await answer('页面里有什么')
  await copied('页面里有什么')
  assert.ok(!(await js(status)).includes('已复制'))

  // Without the mouse: selected by xterm, copied with the keys.
  await app.send('Input.insertText', { text: 'q' })
  await until(`document.querySelector('.hm-terminal').__hmTerminal.modes.mouseTrackingMode === 'none'`, 'the mouse is free')
  await sleep(500)
  await run('plain')
  await until(`/^ready$/m.test(${screen}) && !${screen}.includes('side0')`, 'drawn')
  await sleep(300)
  for (const row of await parts(page)) {
    await js(`window.api.copyText('nothing yet')`)
    await doubleClick(row.slice(0, 12))
    if (mac) await js(`document.execCommand('copy')`)
    else for (const kind of ['keyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type: kind, key: 'c', code: 'KeyC', modifiers: 2, windowsVirtualKeyCode: 67 })
    await copied(page, `selected here: ${row}`)
  }
  console.log('terminal wrapped copies in the app: ok')
} finally {
  if (before !== null) execFileSync('pbcopy', [], { input: before, env })
  if (app) await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
