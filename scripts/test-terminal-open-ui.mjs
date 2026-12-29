// A file address in the terminal, opened with ⌘ + click (Ctrl elsewhere; user
// 2026-12-28), in the real app with real mouse input.
//   1. this computer's shell, after a cd: a line and words under the pointer;
//      Markdown → a tab, a picture / sound → a look (Esc goes back, nothing is
//      typed), a page → the system, a program → only shown, nothing there → said;
//      a click without the key is what it always was;
//   2. an Agent that has the mouse, beside a sidebar: a path and a URL on two
//      rows are one; it sees every click but these;
//   3. another computer (a stand-in `ssh`): the shared folder's own file, a
//      copy to look at only with words that say so.
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const windows = process.platform === 'win32'
const mac = process.platform === 'darwin'
const root = await realpath(await mkdtemp(join(tmpdir(), 'hm-open-ui-')))
const [home, there, share, stubs] = ['home', 'there', 'mnt', 'bin'].map((name) => join(root, name))
const work = join(home, 'work')
const deep = join(work, '第10集（改）', '很长的文件夹名字-用来换行-folder-with-a-long-name')
const received = join(root, 'received.bin')
for (const dir of [deep, stubs, join(there, 'team', 'docs'), join(share, 'docs')]) await mkdir(dir, { recursive: true })
const page = join(deep, '剧本-终稿-final.md')
await writeFile(page, '# 剧本\n\n第一场。\n')
await writeFile(join(root, 'doc.md'), '# 稿子\n\n一段。\n')
await writeFile(join(work, 'notes.md'), '# 笔记\n')
await writeFile(join(work, 'p.png'), await readFile('build/icons/256x256.png'))
await writeFile(join(work, 'broken.mp4'), 'no film')
await writeFile(join(work, 'page.html'), '<h1>x</h1>')
await writeFile(join(work, 'run.bin'), Buffer.from([1, 0, 2, 0]))
{ // One second of silence.
  const rate = 8000
  const wav = Buffer.alloc(44 + rate, 128)
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + rate, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(rate, 40)
  await writeFile(join(work, 's.wav'), wav)
}
const url = 'https://example.com/a/very/long/path/that/does/not/fit/in/one/line/of/a/narrow/window/index.html?x=1&y=2'
await writeFile(join(root, 'show.mjs'), `console.log(${JSON.stringify('改好了：notes.md，p.png，s.wav\n看 broken.mp4 和 page.html\n./run.bin 与 none.md 还有 and/or')})`)
await writeFile(join(root, 'agent.mjs'), `
import { appendFileSync } from 'node:fs'
const wide = (c) => /[\\u2e80-\\u9fff\\uff00-\\uff60]/.test(c) ? 2 : 1
const room = process.stdout.columns - 16
const cut = (text) => { const out = ['']; let w = 0; for (const c of text) { if (w + wide(c) > room) { out.push(''); w = 0 } out[out.length - 1] += c; w += wide(c) } return out }
const lines = ['写好了：', ...cut(${JSON.stringify(page)}), '', ...cut(${JSON.stringify(url)}), '', '页面里有什么', 'ready']
const E = '\\x1b'
process.stdout.write(E + '[2J' + E + '[H' + lines.map((l, i) => '○ side' + String(i % 10) + '    │  ' + l).join('\\r\\n') + E + '[?1000h' + E + '[?1006h')
process.stdin.setRawMode(true)
process.stdin.on('data', (data) => { if (String(data) === 'q') { process.stdout.write(E + '[?1000l' + E + '[?1006l\\r\\n'); process.exit() } appendFileSync(${JSON.stringify(received)}, data) })
`)
if (!windows) {
  await writeFile(join(stubs, 'ssh'), `#!/bin/bash
for last; do :; done
[ "\${@: -2:1}" = hm-test-mini ] || exit 255
export HOME=${there}
if [ "$1" = -t ]; then stty -echo; printf 'other computer\\r\\n见 ~/team/docs/稿.md 和\\r\\n~/private.md 以及 ~/shot.png\\r\\n还有 ~/nothing.md\\r\\n'; exec cat > /dev/null; fi
exec /bin/sh -c "$last"
`)
  await chmod(join(stubs, 'ssh'), 0o755)
  await writeFile(join(home, '.zshrc'), `export PATH="${stubs}:$PATH"\nPS1='%% '\n`)
  const when = new Date(1_760_000_000_000)
  for (const dir of [join(there, 'team', 'docs'), join(share, 'docs')]) { await writeFile(join(dir, '稿.md'), '# 共享的稿\n'); await utimes(join(dir, '稿.md'), when, when) }
  await writeFile(join(there, 'private.md'), '# 只在那边\n\n**一段**文字。\n\n- 一\n- 二\n')
  await writeFile(join(there, 'shot.png'), await readFile('build/icons/256x256.png'))
}
const mounts = join(root, 'mounts')
await writeFile(mounts, `//me@mini.local/team on ${share} (smbfs, nodev, nosuid, mounted by me)\n`)

let app
const js = (code) => app.evaluate(code)
const front = `[...document.querySelectorAll('.hm-terminal')].find((n) => n.offsetParent)`
const screen = `(() => { const t = ${front}?.__hmTerminal; if (!t) return ''; const b = t.buffer.active; return Array.from({ length: t.rows }, (_, i) => b.getLine(b.viewportY + i)?.translateToString(true) || '').join('\\n') })()`
const shot = async (name) => { if (process.env.SHOTS) await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((await app.send('Page.captureScreenshot')).result.data, 'base64')) }
const until = async (code, what, ms = windows ? 30_000 : 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  await shot('open-failed')
  throw new Error(`${what}\n${await js(`document.querySelector('.hm-assistant')?.innerText.slice(0, 500)`).catch(() => '')}\n--- ${await js(screen).catch(() => '')}`)
}
const mouse = (type, point, more = {}) => app.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1, ...more })
const KEY = mac ? 4 : 2
const holding = async (down) => {
  const key = mac ? { key: 'Meta', code: 'MetaLeft', windowsVirtualKeyCode: 91 } : { key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17 }
  await app.send('Input.dispatchKeyEvent', { type: down ? 'rawKeyDown' : 'keyUp', ...key, modifiers: down ? KEY : 0 })
}
// The middle of `text` where the terminal shows it.
const place = (text) => until(`(() => { const t = ${front}.__hmTerminal, r = ${front}.querySelector('.xterm-screen').getBoundingClientRect(), b = t.buffer.active; for (let y = 0; y < t.rows; y += 1) { const line = b.getLine(b.viewportY + y); if (!line?.translateToString(true).includes(${JSON.stringify(text)})) continue; let from = 0; while (line.translateToString(true, from + 1).includes(${JSON.stringify(text)})) from += 1; return { x: r.left + (from + 1.5) * r.width / t.cols, y: r.top + (y + 0.5) * r.height / t.rows } } return null })()`, `${text} on the screen`)
const click = async (text, held = true) => {
  const point = await place(text)
  await mouse('mouseMoved', point, { button: 'none' })
  await sleep(windows ? 400 : 60)
  if (held) await holding(true)
  const modifiers = held ? KEY : 0
  await mouse('mousePressed', point, { modifiers })
  await mouse('mouseReleased', point, { modifiers })
  if (held) await holding(false)
}
const type = async (text) => {
  await js(`${front}.__hmTerminal.focus()`)
  await app.send('Input.insertText', { text })
  for (const kind of ['keyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type: kind, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(kind === 'keyDown' ? { text: '\r' } : {}) })
}
const escape = async () => { for (const kind of ['rawKeyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type: kind, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await until(`!document.querySelector('.hm-image-lightbox')`, 'closed with Esc') }
const status = `[...document.querySelectorAll('.hm-terminal-status')].find((n) => n.offsetParent)?.innerText || ''`
const activeTab = `document.querySelector('.tab.active')?.title || ''`
const traced = async () => (await readFile((await js(`window.api.getInputTraceInfo?.()`))?.path || '', 'utf8').catch(() => '')).split('\n').filter((line) => line.includes('"step":"address"')).map((line) => JSON.parse(line))
const lastOpen = async (count) => { for (let i = 0; i < 80; i += 1) { const all = await traced(); if (all.length >= count) return all[count - 1]; await sleep(80) } await shot('open-failed'); throw new Error(`nothing was opened: ${count}\n${JSON.stringify(await traced())}\n${await js(status)}`) }
let opened = 0
const openShell = async (selector) => {
  await until(`document.querySelector(${JSON.stringify(selector)})`, selector)
  await js(`document.querySelector(${JSON.stringify(selector)}).click()`)
}

try {
  app = await launchBuiltElectron({
    profileDir: join(root, 'profile'), port: 29600 + process.pid % 90, appArgs: [join(root, 'doc.md')],
    env: windows ? process.env : { ...process.env, HOME: home, SHELL: '/bin/zsh', ZDOTDIR: home, PATH: `${stubs}:${process.env.PATH}`, HERDR_SOCKET_PATH: '/nonexistent', ...(mac ? { HORSEMD_TEST_MOUNTS: mounts } : {}) }
  })
  await app.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await until(`[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)?.dataset.horsemdReady === 'true'`, 'editor ready', 40_000)
  await js(`(() => { const key = 'horsemd.settings.v1', old = localStorage.getItem(key), next = JSON.stringify({ ...JSON.parse(old || '{}'), terminalEnabled: true, terminalComputers: [{ id: 'c1', name: '小主机', host: 'hm-test-mini' }] }); localStorage.setItem(key, next); window.dispatchEvent(new StorageEvent('storage', { key, oldValue: old, newValue: next, storageArea: localStorage })) })()`)
  await until(`document.querySelector('[data-assistant-toggle=terminal]')`, 'the terminal is on')
  await js(`document.querySelector('[data-assistant-toggle=terminal]').click()`)

  // ---- 1. a shell of this computer ----
  await openShell('[data-terminal-host=here] [data-terminal-shell]')
  await until(`/[$%>#]\\s*$/.test(${screen}.trim())`, 'a prompt', 40_000)
  // Windows does not say where a shell is: opened in the document's folder.
  if (windows) for (const name of ['notes.md', 'p.png', 's.wav', 'broken.mp4', 'page.html', 'run.bin']) await writeFile(join(root, name), await readFile(join(work, name)))
  else await type(`cd ${work}`)
  await type(`${windows ? '& ' : ''}"${process.execPath}" "${join(root, 'show.mjs')}"`)
  await until(`/run\\.bin/.test(${screen})`, 'shown')
  const base = windows ? root : work

  const foot = await js(`document.querySelector('.hm-terminal-foot').offsetHeight`)
  await mouse('mouseMoved', await place('notes.md'), { button: 'none' })
  await until(`document.querySelectorAll('.hm-terminal-address').length === 1`, 'a line under it')
  assert.match(await js(`document.querySelector('.hm-terminal-over').innerText`), /(⌘|Ctrl) \+ 点击打开 notes\.md/)
  assert.equal(await js(`document.querySelector('.hm-terminal-foot').offsetHeight`), foot, 'the foot keeps its height')
  // As wide as the name.
  const wide = await js(`(() => { const t = ${front}.__hmTerminal; return document.querySelector('.hm-terminal-address').offsetWidth / (${front}.querySelector('.xterm-screen').getBoundingClientRect().width / t.cols) })()`)
  assert.ok(Math.abs(wide - 8) < 0.3, `8 cells: ${wide}`)
  await holding(true)
  await until(`${front}.classList.contains('hm-open-key')`, 'the key is seen')
  await shot('open-hover')
  await holding(false)
  await mouse('mouseMoved', await place('and/or'), { button: 'none' })
  await until(`!document.querySelector('.hm-terminal-address, .hm-terminal-over')`, 'no line under and/or')

  // Without the key nothing is opened.
  await click('notes.md', false)
  await sleep(400)
  assert.equal((await traced()).length, 0)
  await click('notes.md')
  await until(`${activeTab} === ${JSON.stringify(join(base, 'notes.md'))}`, 'a tab')
  assert.equal((await lastOpen(opened += 1)).did, 'tab')

  await click('p.png')
  await until(`document.querySelector('.hm-image-lightbox img')?.naturalWidth === 256`, 'the picture')
  assert.equal(await js(`document.querySelector('.hm-look-name').innerText`), 'p.png')
  assert.ok(await js(`!document.querySelector('.hm-image-lightbox').contains(document.querySelector('.hm-terminal'))`))
  opened += 1
  await shot('open-picture')
  await escape()
  assert.ok(await js(`document.activeElement.classList.contains('xterm-helper-textarea')`), 'back in the terminal')
  await click('s.wav')
  await until(`document.querySelector('[data-look=audio] audio')?.duration > 0.9`, 'sound')
  opened += 1
  await escape()
  await click('broken.mp4')
  await until(`document.querySelector('.hm-look-failed')?.innerText.includes('显示不了')`, 'said that it cannot be shown')
  opened += 1
  await js(`document.querySelector('.hm-lightbox-close').click()`)
  await click('page.html')
  assert.deepEqual([(await lastOpen(opened += 1)).did, (await lastOpen(opened)).file], ['app', 'app'])
  await until(`${status}.includes('默认应用')`, 'said')
  await click('run.bin')
  assert.equal((await lastOpen(opened += 1)).did, 'reveal')
  await until(`${status}.includes('不直接打开')`, 'said why')
  await click('none.md')
  assert.equal((await lastOpen(opened += 1)).code, 'missing')
  await until(`${status}.includes('没有找到 none.md')`, 'said')

  // ---- 2. an Agent with the mouse ----
  await type(`${windows ? '& ' : ''}"${process.execPath}" "${join(root, 'agent.mjs')}"`)
  // Windows' console keeps the mouse mode to itself.
  await until(`/ready/.test(${screen}) && (${windows} || ${front}.__hmTerminal.modes.mouseTrackingMode === 'vt200')`, 'the agent is there')
  const rows = (await js(screen)).split('\n').map((line) => line.replace(/^.*│/, '').trim())
  const parts = (whole) => rows.filter((line) => line.length > 1 && whole.includes(line))
  assert.ok(parts(page).length > 1 && parts(url).length > 1, rows.join('\n'))
  await mouse('mouseMoved', await place(parts(page)[1].slice(0, 6)), { button: 'none' })
  await until(`document.querySelectorAll('.hm-terminal-address').length === ${parts(page).length}`, 'a line under every row')
  await shot('open-rows')
  for (const row of parts(page)) {
    await js(`document.querySelector('.tab').click()`)
    await click(row.slice(0, 6))
    assert.equal((await lastOpen(opened += 1)).did, 'tab', row)
    await until(`${activeTab} === ${JSON.stringify(page)}`, `opened from ${row}`)
  }
  // Node reads no mouse from a Windows console.
  assert.equal(await readFile(received, 'utf8').catch(() => ''), '', 'the program saw none of these clicks')
  await click('页面里有什么', false)
  if (!windows) {
    for (let i = 0; i < 40 && !(await readFile(received, 'utf8').catch(() => '')).endsWith('m'); i += 1) await sleep(50)
    assert.match(await readFile(received, 'utf8'), /^\x1b\[<0;\d+;\d+M\x1b\[<0;\d+;\d+m$/, 'any other click is its own')
    // With the key where no address is: its own too.
    await rm(received)
    await click('页面里有什么')
    for (let i = 0; i < 40 && !(await readFile(received, 'utf8').catch(() => '')); i += 1) await sleep(50)
    assert.match(await readFile(received, 'utf8'), /^\x1b\[</)
  }
  await app.send('Input.insertText', { text: 'q' })

  // ---- 3. another computer ----
  if (mac) {
    await js(`document.querySelector('[data-terminal-new]').click()`)
    await openShell('[data-terminal-host=hm-test-mini] [data-terminal-shell]')
    await until(`${screen}.includes('nothing.md')`, 'the other computer')
    await click('稿.md')
    assert.deepEqual((({ did, copy, remote }) => ({ did, copy, remote }))(await lastOpen(opened += 1)), { did: 'tab', copy: false, remote: true })
    await until(`${activeTab} === ${JSON.stringify(join(share, 'docs', '稿.md'))}`, 'the shared file itself')
    const tabs = await js(`document.querySelectorAll('.tab').length`)
    await click('private.md')
    await until(`document.querySelector('.hm-look-page strong')?.innerText === '一段'`, 'the copy, as Markdown')
    assert.match(await js(`document.querySelector('.hm-look-bar').innerText`), /private\.md[\s\S]*小主机 上文件的副本，只能看[\s\S]*在访达中显示/)
    assert.ok(!(await js(`document.querySelector('.hm-look-bar').innerText`)).includes('默认应用'))
    assert.equal(await js(`document.querySelectorAll('.tab').length`), tabs, 'no tab for a copy')
    opened += 1
    await shot('open-copy')
    await escape()
    await click('shot.png')
    await until(`document.querySelector('.hm-image-lightbox img')?.naturalWidth === 256`, 'the picture from there')
    opened += 1
    await escape()
    await click('nothing.md')
    assert.equal((await lastOpen(opened += 1)).code, 'missing')
    await until(`${status}.includes('在 小主机 上没有找到 nothing.md')`, 'said')
  }
  console.log('terminal addresses in the app: ok')
} finally {
  if (app) await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
