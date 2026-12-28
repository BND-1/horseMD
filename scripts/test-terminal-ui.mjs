// The terminal panel (docs/ai-and-agent-prd.md §4) in the real app: a real
// shell of this computer, and another computer played by a stand-in `ssh`
// that runs the command here with its own home folder and its own `herdr` —
// the user's real ones are never touched.
//   1. off by default; Settings: turn on, add a computer, test it;
//   2. this computer's shell: typing, Chinese, size, a paste cannot end the
//      bracketed paste, the program gets Ctrl keys, closing a busy one asks;
//   3. a herdr session over ssh: found, the same folder first, 填入批注 saves
//      the document, maps the path and never presses Enter; a file that is
//      not there is not filled; an attached session offers to take over;
//      herdr itself opens whole, each running one;
//   2b. what a program copies (OSC 52) is in the clipboard, a question for it
//      gets no answer; a trackpad's distance reaches the program row by row;
//   5. text selected in the document waits as a chip and goes in with the
//      first words typed to an Agent: once, not after ×, not before a command,
//      never in a plain shell; the terminal's own theme;
//   4. the panel hidden and shown again: the same terminal;
//   6. several at once in tabs: each goes on, has its size, name and program.
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

// Windows has no herdr and no shell scripts to play the other computer: there
// this file checks PowerShell in the panel (win() below).
const onWindows = process.platform === 'win32'
const root = await realpath(await mkdtemp(join(tmpdir(), 'horsemd-terminal-ui-')))
const home = join(root, 'home') // this computer
const there = join(root, 'there') // the other one's home
const docs = join(home, 'docs')
const stubs = join(root, 'bin')
const received = join(root, 'received.bin')
for (const dir of [docs, join(there, 'work'), join(there, '.local', 'bin'), join(home, '.local', 'bin'), stubs]) await mkdir(dir, { recursive: true })
const script = async (file, text) => { if (onWindows) return; await writeFile(file, text); await chmod(file, 0o755) }
await script(join(stubs, 'ssh'), `#!/bin/bash
for last; do :; done
host="\${@: -2:1}"
[ "$host" = hm-test-mini ] || { echo "ssh: Could not resolve hostname $host" >&2; exit 255; }
export HOME=${there}
exec /bin/sh -c "$last"
`)
// Runs in node, as Gemini CLI does: that is the name the system gives it.
await writeFile(join(root, 'agent.mjs'), `import { createWriteStream } from 'node:fs'
process.stdin.setRawMode(true)
process.stdin.pipe(createWriteStream(${JSON.stringify(received)}))
process.stdout.write('\\x1b[?2004hclaude here\\r\\n')
`)
await script(join(stubs, 'claude'), `#!/bin/bash\nexec ${process.execPath} ${root}/agent.mjs\n`)
await script(join(home, '.local', 'bin', 'herdr'), '#!/bin/sh\necho "no server" >&2\nexit 1\n')
const agents = { result: { agents: [
  { agent: 'codex', agent_status: 'blocked', cwd: join(there, 'other'), terminal_id: 'term_other', terminal_title_stripped: '别的活' },
  { agent: 'claude', agent_status: 'idle', cwd: join(there, 'work'), foreground_cwd: join(there, 'work'), terminal_id: 'term_work', terminal_title_stripped: '改稿子' }
] } }
await writeFile(join(root, 'agents.json'), JSON.stringify(agents))
await script(join(there, '.local', 'bin', 'herdr'), `#!/bin/bash
if [ "$1 $2" = "agent list" ]; then cat ${root}/agents.json; exit 0; fi
if [ "$1 $2" = "session list" ]; then echo '{"sessions":[{"name":"default","running":true},{"name":"side","running":true},{"name":"old","running":false}]}'; exit 0; fi
if [ -z "$1" ] || [ "$1 $2" = "session attach" ]; then stty raw -echo; printf '\\033[?2004hwhole herdr %s %s\\r\\n' "$3" "$COLORTERM"; exec cat > ${received}; fi
if [ "$3" = term_other ] && [ "$4" != --takeover ]; then echo "terminal already has an attached client"; exit 1; fi
stty raw -echo
printf '\\033[?2004hattached %s %s\\r\\n' "$3" "$4"
exec cat > ${received}
`)
for (const dir of [home, there]) await writeFile(join(dir, '.zshrc'), `export PATH="${stubs}:$PATH"\nPS1='%% '\nunsetopt zle_bracketed_paste 2>/dev/null\n`)

const port = 29300 + process.pid % 90
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null
const js = (code) => app.evaluate(code)
const shot = async (name) => {
  if (!process.env.SHOTS) return
  const answer = await app.send('Page.captureScreenshot')
  await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from(answer.result.data, 'base64'))
}
const front = `[...document.querySelectorAll('.hm-terminal')].find((n) => n.offsetParent)`
const screen = `(() => { const t = (${front} || document.querySelector('.hm-terminal'))?.__hmTerminal; if (!t) return ''; const b = t.buffer.active; return Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true) || '').join('\\n').trim() })()`
const until = async (code, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  await shot('terminal-failed')
  throw new Error(`${what}\n--- panel\n${await js(`(document.querySelector('.hm-assistant-form') || document.querySelector('.hm-assistant') || document.body)?.innerText.slice(0, 1500)`)}\n--- terminal\n${await js(screen)}`)
}
const click = async (code, what = code) => {
  const find = `(() => { const n = ${code}; if (!n || n.disabled) return null; n.scrollIntoView({ block: 'nearest' }); const b = n.getBoundingClientRect(); return b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null })()`
  // Standing still: a slow machine is still laying the page out.
  let point = await until(find, what)
  // Two reads can fall into one frame there (the settings page slides in, one
  // frame a second): the pointer goes first, which draws a frame, then the
  // place is read again.
  for (;;) {
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, button: 'none' })
    await sleep(onWindows ? 250 : 30)
    const now = await until(find, what)
    if (now.x === point.x && now.y === point.y) break
    point = now
  }
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
  await sleep(150)
}
const one = (selector) => `document.querySelector(${JSON.stringify(selector)})`
const labelled = (scope, label) => `[...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((n) => n.innerText.trim() === ${JSON.stringify(label)})`
const key = async (name, code, modifiers = 0, vk = name.toUpperCase().charCodeAt(0), text) => {
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, modifiers, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) })
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers })
  await sleep(60)
}
const enter = () => key('Enter', 'Enter', 0, 13, '\r')
const type = (text) => app.send('Input.insertText', { text })
const field = async (name, text) => { await click(one(`.hm-assistant-form [name=${name}]`)); await js(`document.activeElement.select()`); await type(text) }
const paste = (text) => js(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(text)}); document.querySelector('.hm-terminal textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) })()`)
const confirms = (answer) => js(`window.__asked = null; window.confirm = (q) => { window.__asked = q; return ${answer} }`)
const closeTab = `document.querySelector('.hm-pane-tab.active [data-pane-tab-close]')`
const toggle = `document.querySelector('[data-assistant-toggle=terminal]')`

// The real clipboard, as another program sees it.
// It is the user's: its text is put back at the end.
const clipboardBefore = process.platform === 'darwin' ? execFileSync('pbpaste', [], { env: { ...process.env, LANG: 'en_US.UTF-8' } }) : null
const clipboard = () => (onWindows
  ? execFileSync('powershell.exe', ['-NoProfile', '-Command', '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((Get-Clipboard -Raw)))']).toString().trim()
  : execFileSync(process.platform === 'darwin' ? 'pbpaste' : 'xclip', process.platform === 'darwin' ? [] : ['-o', '-selection', 'clipboard'], { env: { ...process.env, LANG: 'en_US.UTF-8' } }).toString('base64'))
const base64 = (text) => Buffer.from(text).toString('base64')
const copied = async (text) => {
  for (let i = 0; i < 40; i += 1) { if (clipboard() === base64(text)) return; await sleep(100) }
  assert.equal(Buffer.from(clipboard(), 'base64').toString(), text, 'in the clipboard')
}
const wheel = async (deltas) => {
  const at = await js(`(() => { const t = ${front}.__hmTerminal; window.__keys = []; window.__listen?.dispose(); window.__listen = t.onData((d) => window.__keys.push(d)); const b = ${front}.querySelector('.xterm-screen').getBoundingClientRect(); for (const deltaY of ${JSON.stringify(deltas)}) t.element.dispatchEvent(new WheelEvent('wheel', { deltaY, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, bubbles: true, cancelable: true })); return { cell: b.height / t.rows, rows: t.rows } })()`)
  return { ...at, keys: await js(`window.__keys`) }
}

// Selects a block of the document, as a drag does.
const select = async (node) => {
  await js(`(() => { ${editor}.focus() })()`)
  await sleep(80) // ProseMirror puts its own selection back first
  await js(`(() => { getSelection().collapse(${editor}.querySelector('h1'), 0) })()`)
  await sleep(250)
  await js(`(() => { const e = ${editor}; const r = document.createRange(); r.selectNodeContents(e.querySelector(${JSON.stringify(node)})); getSelection().removeAllRanges(); getSelection().addRange(r) })()`)
  await sleep(300)
}
const chip = `[...document.querySelectorAll('.hm-terminal-foot [data-chip=selection]')].find((n) => n.offsetParent)`
const setting = (name, value) => js(`(() => { const key = 'horsemd.settings.v1', old = localStorage.getItem(key), next = JSON.stringify({ ...JSON.parse(old || '{}'), ${name}: ${JSON.stringify(value)} }); localStorage.setItem(key, next); window.dispatchEvent(new StorageEvent('storage', { key, oldValue: old, newValue: next, storageArea: localStorage })) })()`)

const openPanel = async () => {
  await js(`document.querySelector('.tab.active .tab-close').click()`)
  await until(`Boolean(${editor}?.offsetParent)`, 'document again')
  await key('`', 'Backquote', 2, 192)
}

async function win() {
  await openPanel()
  // The panel's code is loaded with its first opening.
  await until(`document.querySelectorAll('.hm-terminal-picker section').length === 1`, 'one computer')
  await click(one('[data-terminal-host=here] [data-terminal-shell]'))
  await until(`/PS .*docs>/.test(${screen}.replace(/\\n/g, ''))`, 'PowerShell in the folder of the document', 30000)
  await type('echo 中文$(1+1)')
  await enter()
  await until(`/^中文2$/m.test(${screen})`, 'PowerShell answers, Chinese right', 20000)
  await type('"w$($Host.UI.RawUI.WindowSize.Width)w"')
  await enter()
  await until(`Number(/^w(\\d+)w$/m.exec(${screen})?.[1]) === document.querySelector('.hm-terminal').__hmTerminal.cols`, 'the width', 20000)
  // Ctrl keys are the program's, not HorseMD's.
  const tabs = await js(`document.querySelectorAll('.tab').length`)
  for (const [name, code] of [['w', 'KeyW'], ['p', 'KeyP'], ['b', 'KeyB']]) await key(name, code, 2)
  assert.equal(await js(`document.querySelectorAll('.tab').length`), tabs, 'Ctrl+W does not close the document')
  assert.ok(!(await js(`Boolean(document.querySelector('.palette, .command-palette'))`)), 'Ctrl+P does not open HorseMD\'s')
  await key('c', 'KeyC', 2, 67)
  await sleep(500)
  // Annotations: one line, nothing run.
  await click(one('[data-fill=notes]'))
  await until(`document.querySelector('.hm-terminal-status').innerText.includes('回车') && ${screen}.replace(/\\n/g, '').includes('缩短一半')`, 'filled', 20000)
  assert.ok(!/CommandNotFound|ParserError|无法将/.test(await js(screen)), 'not run')
  await key('c', 'KeyC', 2, 67)
  await sleep(500)
  await type(`[Console]::Write("$([char]27)]52;c;${base64('复制 herdr ✓')}$([char]7)")`)
  await enter()
  await copied('复制 herdr ✓')
  // Text selected in the document: not into PowerShell, but to an Agent in it.
  await select('p')
  await until(chip, 'the chip')
  await click(front, 'the terminal')
  await type('echo pl')
  await type('ain')
  await enter()
  await until(`/^plain$/m.test(${screen})`, 'only what was typed', 20000)
  await type(`& "${process.execPath}" "${join(root, 'agent.mjs')}"`)
  await enter()
  await until(`/^claude here$/m.test(${screen})`, 'the Agent runs', 20000)
  await until(`document.querySelector('.hm-terminal-along')?.innerText`, 'said that it goes along', 20000)
  await type('短')
  await sleep(1500)
  const along = await readFile(received, 'utf8')
  assert.ok(along.includes('稿子 一.md 里的这一段') && along.endsWith('短'), JSON.stringify(along))
  // A picture: a file here, its path in the input.
  await js(`(() => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], 'image.png', { type: 'image/png' })); document.querySelector('.hm-terminal textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) })()`)
  await until(`document.querySelector('.hm-terminal-status').innerText.includes('图片已填入')`, 'the picture is in')
  await sleep(1000)
  const withPicture = (await readFile(received, 'utf8')).slice(along.length)
  const local = /([A-Za-z]:\\[^\x1b"]*image-[\d-]+\.png)/.exec(withPicture)?.[1]
  assert.ok(local, JSON.stringify(withPicture))
  assert.deepEqual([...await readFile(local)], [137, 80, 78, 71, 1, 2, 3])
  await rm(local)
  await confirms(true)
  await click(closeTab, 'close the tab')
  await click(one('[data-terminal-host=here] [data-terminal-shell]'))
  await until(`/PS .*docs>/.test(${screen}.replace(/\\n/g, ''))`, 'PowerShell again', 30000)
  await type('ping -t 127.0.0.1')
  await enter()
  await until(`/(127\\.0\\.0\\.1[^]*){3}/.test(${screen})`, 'ping runs', 20000)
  await confirms(false)
  await click(closeTab, 'close the tab')
  await until(`window.__asked?.toLowerCase().includes('ping')`, 'asks before closing a running program')
  // A second one beside it; the first goes on.
  await click(one('[data-terminal-new]'))
  await click(one('[data-terminal-host=here] [data-terminal-shell]'))
  await until(`/PS .*docs>/.test(${screen}.replace(/\\n/g, ''))`, 'a second PowerShell', 30000)
  await type('echo second$(1+1)')
  await enter()
  await until(`/^second2$/m.test(${screen})`, 'the second answers', 20000)
  assert.ok(!(await js(screen)).includes('127.0.0.1'))
  await confirms(true)
  await click(closeTab, 'close the second')
  assert.equal(await js(`window.__asked`), null, 'nothing runs in the second')
  await click(front, 'the first again')
  await key('c', 'KeyC', 2, 67)
  await sleep(800)
  await type('exit')
  await enter()
  await until(`document.querySelector('.hm-terminal-notice')`, 'the end is said', 20000)
}

async function posix(file) {
  await field('host', 'hm-test-nowhere')
  await click(labelled('.hm-assistant-form', '测试'))
  await until(`document.querySelector('.hm-assistant-form-foot .bad')`, 'unreachable is said')
  await field('host', 'hm-test-mini')
  await field('name', '我的 mini')
  await field('local', docs)
  await field('remote', join(there, 'work'))
  await click(labelled('.hm-assistant-form', '测试'))
  await until(`document.querySelector('.hm-assistant-form-foot').innerText.includes('2')`, 'two sessions found')
  await click(one('.hm-assistant-form [type=submit]'))
  await until(`document.querySelector('[data-computer=hm-test-mini]')`, 'computer saved')
  await shot('terminal-settings')
  await click(one('.hm-terminal-theme[data-terminal-theme=ghostty]'))
  await until(`document.querySelector('.hm-terminal-theme[data-terminal-theme=ghostty]').getAttribute('aria-pressed') === 'true'`, 'theme chosen')
  await sleep(300)
  await shot('terminal-themes')

  // 2. This computer's shell, in the document's folder.
  await openPanel()
  await until(`document.querySelectorAll('[data-terminal-host=hm-test-mini] [data-terminal-session]').length === 2`, 'sessions listed')
  assert.equal(await js(`document.querySelector('[data-terminal-host=hm-test-mini] [data-terminal-session]').dataset.terminalSession`), 'term_work', 'the same folder first')
  assert.ok(await js(`document.querySelector('[data-terminal-session=term_work]').innerText.includes('同一文件夹')`))
  await shot('terminal-picker')
  await click(one('[data-terminal-host=here] [data-terminal-shell]'))
  await until(`${screen}.includes('%')`, 'prompt')
  // 5. Its own colours, whatever HorseMD's are; back to HorseMD's at once.
  const back = () => js(`[getComputedStyle(document.querySelector('.hm-terminal-frame')).backgroundColor, document.querySelector('.hm-terminal').__hmTerminal.options.theme.background].join(' ')`)
  assert.equal(await back(), 'rgb(40, 44, 52) #282c34')
  await shot('terminal-ghostty')
  await setting('terminalTheme', '')
  await sleep(300)
  assert.ok(!(await back()).includes('#282c34'))
  // A plain shell gets no text of the document by itself.
  await select('p')
  await until(chip, 'the chip')
  await shot('terminal-chip-narrow')
  await click(one('.hm-terminal'))
  await type('echo pl')
  await type('ain')
  await enter()
  await until(`/^plain$/m.test(${screen})`, 'only what was typed')
  assert.ok(await js(`Boolean(${chip})`), 'the chip stays, for the button')
  // An Agent started by hand in that shell does.
  await type('claude')
  await enter()
  await until(`${screen}.includes('claude here')`, 'the Agent runs')
  await until(`document.querySelector('.hm-terminal-along')?.innerText`, 'said that it goes along')
  await click(one('.hm-terminal'))
  await type('短')
  await sleep(400)
  assert.match(await readFile(received, 'utf8'), /^\x1b\[200~.*稿子 一\.md 里的这一段：\r[^]+\r\x1b\[201~短$/)
  await confirms(true)
  await click(closeTab, 'close the tab')
  await click(one('[data-terminal-host=here] [data-terminal-shell]'))
  await until(`${screen}.includes('%')`, 'prompt again')
  await type('echo 中文$((1+1)) $PWD "[$HERDR_SOCKET_PATH]"')
  await enter()
  await until(`${screen}.replace(/\\n/g, '').includes('中文2 ${docs} []')`, 'the shell answers, in the folder, without herdr variables')
  const columns = async () => { await js(`document.querySelector('.hm-terminal').__hmTerminal.clear()`); await type('echo c$(tput cols)c'); await enter(); return Number((await until(`(/^c(\\d+)c$/m.exec(${screen}) || [])[1]`, 'columns'))) }
  if (process.platform === 'darwin') {
    // Whole pixels per cell: herdr needs them for an Agent's mouse.
    await type(`perl -e 'ioctl(STDIN,0x40087468,$b="\\0"x8);printf "px%dx%d.\\n",(unpack("S4",$b))[2,3]'`)
    await enter()
    const [, width, height] = (await until(`(/^px(\\d+)x(\\d+)\\.$/m.exec(${screen}) || null)`, 'the size in pixels'))
    const cells = await js(`(() => { const t = document.querySelector('.hm-terminal').__hmTerminal; return { cols: t.cols, rows: t.rows } })()`)
    assert.ok(width / cells.cols >= 6 && Number.isInteger(width / cells.cols) && Number.isInteger(height / cells.rows), `${width}x${height}`)
  }
  const before = await columns()
  assert.equal(before, await js(`document.querySelector('.hm-terminal').__hmTerminal.cols`))
  const handle = await js(`(() => { const b = document.querySelector('.hm-assistant-resizer').getBoundingClientRect(); return { x: b.left + b.width / 2, y: 300 } })()`)
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...handle, button: 'left', clickCount: 1 })
  for (const by of [60, 120, 160]) await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: handle.x - by, y: 300, button: 'left', buttons: 1 })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: handle.x - 160, y: 300, button: 'left', clickCount: 1 })
  await sleep(400)
  await click(one('.hm-terminal'))
  assert.ok(await columns() > before + 10, 'the program learns the new width')
  // An input method: letters stay in the terminal's own composition, the
  // chosen words arrive once.
  await js(`document.querySelector('.hm-terminal').__hmTerminal.clear()`)
  await type('echo ')
  await app.send('Input.imeSetComposition', { text: 'ni hao', selectionStart: 6, selectionEnd: 6 })
  await sleep(150)
  assert.ok(!(await js(screen)).includes('ni hao'), 'not sent while composing')
  await app.send('Input.insertText', { text: '你好世界' })
  await sleep(200)
  await enter()
  await until(`/^你好世界$/m.test(${screen})`, 'the composed words, once')
  // Ctrl+C is the program's; a paste cannot leave the bracketed paste.
  await type('cat -v')
  await enter()
  await sleep(400)
  await paste('a\u001b[201~b')
  await enter()
  await until(`${screen}.split('a[201~b').length === 3`, 'pasted as plain characters')
  assert.ok(!(await js(screen)).includes('^['), 'no escape reaches the program')
  await confirms(false)
  await click(closeTab, 'close the tab')
  await until(`window.__asked?.includes('cat')`, 'asks before closing a running program')
  assert.ok(await js(`Boolean(document.querySelector('.hm-terminal'))`))
  await click(one('.hm-terminal'))
  await key('c', 'KeyC', 2, 67)
  await sleep(300)
  await shot('terminal-shell')
  // 2b. Copying and scrolling belong to the program (herdr, Claude Code).
  await type(`clear; printf '\\e]52;c;${base64('复制 herdr ✓')}\\a\\e]52;c;?\\a\\e]52;c;***\\a'; echo done52`)
  await enter()
  await until(`/^done52$/m.test(${screen})`, 'printed')
  await copied('复制 herdr ✓')
  await js(`document.execCommand('copy')`)
  await copied('复制 herdr ✓')
  assert.ok(!(await js(screen)).includes('52;c'), 'a question for the clipboard gets no answer')
  if (process.platform === 'darwin') {
    const swipe = [3, 3, 3, 3, 8, 20, 45, 110, 120, 60, 20, 5, 2, 1]
    const total = swipe.reduce((sum, delta) => sum + delta, 0)
    await type(`printf '\\e[?1000h\\e[?1006h'; cat > /dev/null`)
    await enter()
    await until(`${front}.__hmTerminal.modes.mouseTrackingMode === 'vt200'`, 'the program takes the mouse')
    const down = await wheel(swipe)
    assert.ok(down.keys.every((data) => /^\x1b\[<65;\d+;\d+M$/.test(data)), 'one report each')
    // Less than a row is kept for the next event.
    const far = (turned) => Math.abs(turned.keys.length - total * 2 / turned.cell) < 2
    assert.ok(far(down), `as far as the fingers, twice (Ghostty): ${down.keys.length} rows of ${down.cell}`)
    assert.ok((await wheel(swipe.map((delta) => -delta))).keys.every((data) => data.startsWith('\x1b[<64;')), 'and back')
    // Option + drag selects here all the same.
    const line = await js(`(() => { const t = ${front}.__hmTerminal, b = ${front}.querySelector('.xterm-screen').getBoundingClientRect(), a = t.buffer.active; for (let i = 0; i < t.rows; i += 1) if (a.getLine(a.viewportY + i)?.translateToString(true) === 'done52') return { x: b.left, y: b.top + (i + 0.5) * b.height / t.rows, w: b.width / t.cols } })()`)
    const drag = (kind, column, more) => app.send('Input.dispatchMouseEvent', { type: kind, x: line.x + column * line.w, y: line.y, button: 'left', modifiers: 1, ...more })
    await drag('mousePressed', 0.2, { clickCount: 1 })
    for (const column of [2, 4, 5.8]) await drag('mouseMoved', column, { buttons: 1 })
    await drag('mouseReleased', 5.8, { clickCount: 1 })
    assert.equal(await js(`${front}.__hmTerminal.getSelection()`), 'done52')
    await js(`document.execCommand('copy')`)
    await copied('done52')
    await key('c', 'KeyC', 2, 67)
    // A full-screen program without the mouse (less): the arrow keys.
    await type(`printf '\\e[?1000l\\e[?1049h'; cat > /dev/null`)
    await enter()
    await until(`${front}.__hmTerminal.buffer.active.type === 'alternate'`, 'full screen')
    const arrows = await wheel(swipe)
    assert.ok(far(arrows), `${arrows.keys.length} arrow keys`)
    assert.ok(arrows.keys.every((data) => /^\x1b[O\[]B$/.test(data)), 'arrow keys')
    await key('c', 'KeyC', 2, 67)
    await type(`printf '\\e[?1049l'`)
    await enter()
    await until(`${front}.__hmTerminal.buffer.active.type === 'normal'`, 'back')
  }

  // 4. Hidden and shown: the same terminal.
  await js(`document.querySelector('.hm-terminal').__mark = 1`)
  await key('`', 'Backquote', 2, 192)
  await until(`!document.querySelector('.hm-assistant').offsetParent`, 'hidden')
  await key('`', 'Backquote', 2, 192)
  await until(`document.querySelector('.hm-terminal').offsetParent && document.querySelector('.hm-terminal').__mark === 1`, 'the same terminal')
  await type('exit')
  await enter()
  await until(`document.querySelector('.hm-terminal-notice')`, 'the end is said')
  await confirms(false)
  await click(closeTab, 'close the tab')
  assert.equal(await js(`window.__asked`), null, 'nothing runs: nothing asked')

  // 3. The other computer's session. An unsaved edit is saved first.
  await click(one('[data-terminal-session=term_work]'))
  await until(`${screen}.includes('attached term_work')`, 'attached')
  await until(`document.querySelector('.hm-terminal-status').innerText.includes('2')`, 'two notes')
  await js(`(() => { const e = ${editor}; e.focus(); const r = document.createRange(); r.selectNodeContents(e.querySelector('h1')); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r) })()`)
  await sleep(200)
  await type('二')
  await until(`document.querySelector('.hm-save-fab')`, 'unsaved')
  assert.ok(await js(`document.querySelector('.hm-save-fab').getBoundingClientRect().right <= document.querySelector('.hm-assistant').getBoundingClientRect().left`), 'the save button is not over the panel')
  await click(one('[data-fill=notes]'))
  await until(`document.querySelector('.hm-terminal-status').innerText.includes('回车')`, 'filled')
  assert.ok((await readFile(file, 'utf8')).startsWith('# 稿子二\n'), 'saved before the Agent is asked to read it')
  await sleep(300)
  const sent = await readFile(received, 'utf8')
  assert.ok(sent.startsWith('\u001b[200~') && sent.endsWith('\u001b[201~'), `one bracketed paste, no Enter: ${JSON.stringify(sent)}`)
  assert.ok(sent.includes(join(there, 'work', '稿子 一.md')) && !sent.includes(docs), 'the path there')
  assert.ok(/[\r\n]\u001b\[201~$/.test(sent) && !/只改|改完|不要另存/.test(sent), 'the notes only, the next line is the user\'s')
  assert.ok(sent.includes('缩短一半') && sent.includes('有点啰嗦') && sent.includes('补一个例子'))
  assert.ok(await js(`document.activeElement.closest('.hm-terminal') !== null`), 'the terminal has the focus: Enter sends')
  await shot('terminal-filled')
  // Selected text; then the file is gone there.
  await js(`(() => { const e = ${editor}; e.focus(); const r = document.createRange(); r.selectNodeContents(e.querySelector('h1')); getSelection().removeAllRanges(); getSelection().addRange(r) })()`)
  await sleep(250)
  await click(one('[data-fill=selection]'))
  await sleep(500)
  const more = (await readFile(received, 'utf8')).slice(sent.length)
  assert.ok(more.includes('稿子二') && more.endsWith('\u001b[201~'), JSON.stringify(more))
  // 5. By itself, with the first words.
  const got = async (from) => { await sleep(400); return (await readFile(received, 'utf8')).slice(from) }
  await enter()
  let from = (await got(0)).length
  await select('p')
  await until(chip, 'the chip')
  await shot('terminal-chip')
  await click(one('.hm-terminal'))
  assert.equal(await got(from), '', 'nothing before a word is typed')
  await app.send('Input.imeSetComposition', { text: 'gai duan', selectionStart: 8, selectionEnd: 8 })
  await sleep(150)
  await type('改短')
  await sleep(150)
  await type('一点')
  const typed = await got(from)
  assert.ok(typed.startsWith(`\x1b[200~${join(there, 'work', '稿子 一.md')} 里的这一段：\r`) && typed.endsWith('\r\x1b[201~改短一点') && typed.split('\x1b[200~').length === 2, JSON.stringify(typed))
  assert.ok(!(await js(`Boolean(${chip})`)), 'the chip is used up')
  await shot('terminal-along')
  from += typed.length
  // Into a draft: on a line of its own. Unsaved: said, and not saved behind the user's back.
  await js(`(() => { const e = ${editor}; e.focus(); const r = document.createRange(); r.selectNodeContents(e.querySelector('h1')); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r) })()`)
  await sleep(200)
  await type('三')
  await until(`document.querySelector('.hm-save-fab')`, 'unsaved')
  await select('h1')
  await click(one('.hm-terminal'))
  await type('和')
  const second = await got(from)
  assert.ok(second.startsWith('\x1b[200~\r') && second.includes('有修改还没保存') && second.includes('稿子二三') && second.endsWith('\x1b[201~和'), JSON.stringify(second))
  assert.ok((await readFile(file, 'utf8')).startsWith('# 稿子二\n'), 'the file is left alone')
  await enter()
  from += second.length + 1
  // Taken off, and before a command or a menu's number: only what was typed.
  await select('p')
  await click(`${chip}.querySelector('button')`)
  await click(one('.hm-terminal'))
  await type('不带')
  await enter()
  await select('p')
  await click(one('.hm-terminal'))
  await type('/')
  await type('compact')
  await enter()
  await type('1')
  await enter()
  assert.equal(await got(from), '不带\r/compact\r1\r')
  assert.ok(await js(`Boolean(${chip})`), 'still waiting')
  await setting('terminalSelection', false)
  await sleep(300)
  from += '不带\r/compact\r1\r'.length
  await type('关')
  assert.equal(await got(from), '关', 'turned off')
  await setting('terminalSelection', true)
  await enter()
  from += 2
  // The user's own words around it (Settings › 提示词).
  await setting('aiPrompts', { selection: '看看 {文件}：{文字}（别的不动）' })
  await select('p')
  await click(one('.hm-terminal'))
  await type('短')
  await until(`!${chip}`, 'went in')
  const mine = await got(from)
  assert.ok(mine.startsWith(`\x1b[200~看看 ${join(there, 'work')}`) && mine.endsWith('（别的不动）\r\x1b[201~短'), JSON.stringify(mine))
  from += mine.length
  await setting('aiPrompts', null)
  await enter()
  from += 1
  await select('p')
  // 6. Pictures: a file on the other computer, its path in the input.
  if (process.platform === 'darwin') {
    const picture = join(root, '截图 一.png')
    const original = await readFile('build/icons/64x64.png')
    await writeFile(picture, original)
    const copy = (what) => execFileSync('osascript', ['-e', `set the clipboard to ${what}`])
    const cmdV = async () => { for (const kind of ['keyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type: kind, key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 4, ...(kind === 'keyDown' ? { commands: ['paste'] } : {}) }) }
    const images = join(there, '.cache', 'horsemd', 'images')
    const inserted = async (what, count = 1) => {
      let now = ''
      for (let i = 0; i < 80 && !now.endsWith('\x1b[201~'); i += 1) { await sleep(100); now = await got(from) }
      const paths = /^\x1b\[200~(.+) \x1b\[201~$/.exec(now)?.[1].split(' ')
      assert.equal(paths?.length, count, `${what}: ${JSON.stringify(now)} ${await js(`document.querySelector('.hm-terminal-status').innerText + ' / ' + document.activeElement.className`)}`)
      from += now.length
      for (const path of paths) {
        assert.ok(path.startsWith(`${images}/image-`) && path.endsWith('.png'), `${what}: ${path}`)
        assert.deepEqual([...(await readFile(path)).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], what)
      }
      await until(`document.querySelector('.hm-terminal-status').innerText.includes('图片已填入') || ${chip}`, 'said')
      return paths
    }
    await click(one('.hm-terminal'))
    copy(`(read (POSIX file "${picture}") as «class PNGf»)`)
    await cmdV()
    await inserted('a screenshot, Cmd+V')
    await shot('terminal-image')
    await key('v', 'KeyV', 2, 86)
    await inserted('a screenshot, Ctrl+V')
    // The selected text still goes with the first words, after the picture.
    await type('看图')
    const words = await got(from)
    assert.ok(words.startsWith('\x1b[200~\r') && words.endsWith('\x1b[201~看图'), JSON.stringify(words))
    from += words.length
    copy(`(POSIX file "${picture}")`)
    await cmdV()
    const [fromFinder] = await inserted('a file copied in Finder')
    assert.ok((await readFile(fromFinder)).equals(original), 'its bytes')
    // An event that comes empty although the clipboard is full: read again.
    await js(`document.querySelector('.hm-terminal textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }))`)
    await inserted('after an empty event')
    // Text stays text; Ctrl+V stays the program's.
    copy('"只是文字"')
    await cmdV()
    assert.equal(await got(from), '\x1b[200~只是文字\x1b[201~')
    from += (await got(from)).length
    await key('v', 'KeyV', 2, 86)
    assert.equal(await got(from), '\x16')
    from += 1
    // Dropped: two at once; no tab opens.
    const tabs = await js(`document.querySelectorAll('.tab').length`)
    const at = await js(`(() => { const b = ${front}.getBoundingClientRect(); return { x: b.left + 80, y: b.top + 80 } })()`)
    await writeFile(join(root, 'b.png'), original)
    const data = { items: [], files: [picture, join(root, 'b.png')], dragOperationsMask: 1 }
    for (const kind of ['dragEnter', 'dragOver', 'drop']) { await app.send('Input.dispatchDragEvent', { type: kind, ...at, data }); await sleep(80) }
    await inserted('dropped', 2)
    assert.equal(await js(`document.querySelectorAll('.tab').length`), tabs)
    assert.ok(!(await js(`Boolean(document.querySelector('.hm-drop-open-overlay'))`)))
    // It cannot be stored there: said, nothing typed.
    await rm(images, { recursive: true }); await writeFile(images, 'x')
    copy(`(read (POSIX file "${picture}") as «class PNGf»)`)
    await cmdV()
    await until(`document.querySelector('.hm-terminal-status.bad')?.innerText.includes('没有传成功')`, 'a failure is said')
    assert.equal(await got(from), '')
    await enter()
    await select('p')
  }
  const filledSoFar = (await got(0)).length
  await rename(join(there, 'work', '稿子 一.md'), join(there, 'work', 'moved.md'))
  await click(one('[data-fill=notes]'))
  await until(`document.querySelector('.hm-terminal-status.bad')?.innerText.includes('稿子 一.md')`, 'missing there is said')
  assert.equal((await readFile(received, 'utf8')).length, filledSoFar, 'nothing filled')
  // A session somebody has open.
  await click(closeTab, 'close the tab')
  await until(`document.querySelector('[data-terminal-session=term_work]')?.innerText.includes('上次用过')`, 'remembered')
  await click(one('[data-terminal-session=term_other]'))
  await click(labelled('.hm-terminal-notice', '接管'), 'take over')
  await until(`${screen}.includes('attached term_other --takeover')`, 'taken over')
  // Not one Agent but herdr itself, with everything in it.
  await click(closeTab, 'close the tab')
  await until(`document.querySelectorAll('[data-terminal-host=hm-test-mini] [data-terminal-herdr]').length === 2`, 'the running herdrs, not the stopped one')
  assert.equal(await js(`document.querySelector('[data-terminal-host=here] [data-terminal-herdr]')`), null, 'none runs here')
  assert.ok(await js(`document.querySelector('[data-terminal-herdr=default]').innerText.includes('2 个会话')`))
  await shot('terminal-picker-herdr')
  await click(one('[data-terminal-herdr=side]'))
  await until(`${screen}.includes('whole herdr side truecolor')`, 'a named one')
  await click(closeTab, 'close the tab')
  await click(one('[data-terminal-herdr=default]'))
  await until(`${screen}.includes('whole herdr  truecolor')`, 'herdr itself')
  await click(one('.hm-terminal'))
  await rename(join(there, 'work', 'moved.md'), join(there, 'work', '稿子 一.md'))
  await click(one('[data-fill=notes]'))
  await until(`document.querySelector('.hm-terminal-status').innerText.includes('当前选中的窗格')`, 'filled into the pane in front')
  assert.ok((await readFile(received, 'utf8')).includes(join(there, 'work', '稿子 一.md')), 'the path there')
  // A dark theme redraws the running terminal.
  const colours = `JSON.stringify(document.querySelector('.hm-terminal').__hmTerminal.options.theme)`
  const light = await js(colours)
  await js(`document.querySelector('.hm-terminal') && (document.body.classList.remove('light'), document.body.classList.add('dark'))`)
  await until(`${colours} !== ${JSON.stringify(light)}`, 'theme followed')
  await shot('terminal-dark')

  // 6. Several at once.
  const tabs = () => js(`[...document.querySelectorAll('.hm-pane-tab')].map((n) => ({ title: n.querySelector('.hm-pane-tab-title').innerText, note: n.querySelector('small')?.innerText || '', active: n.classList.contains('active'), state: n.dataset.state || '' }))`)
  const pickTab = (index) => click(`document.querySelectorAll('.hm-pane-tab [role=tab]')[${index}]`, `tab ${index}`)
  const newShell = async () => {
    await click(one('[data-terminal-new]'))
    await click(one('[data-terminal-host=here] [data-terminal-shell]'))
    await until(`${screen}.includes('%')`, 'prompt')
    assert.ok(await js(`document.activeElement.closest('.hm-terminal') === ${front}`), 'the new one takes the keys')
  }
  await newShell()
  await type('for i in 1 2 3 4 5 6 7 8; do echo "tick$i"; sleep 0.4; done; printf "\\a"; cat')
  await enter()
  await until(`/^tick1$/m.test(${screen})`, 'the first runs')
  await newShell()
  assert.deepEqual((await tabs()).map(({ title, note }) => [title, note]), [['herdr', '我的 mini'], ['终端', ''], ['终端 2', '']])
  await type('echo second')
  await enter()
  await until(`/^second$/m.test(${screen})`, 'the second answers')
  assert.ok(!(await js(screen)).includes('tick'), 'each its own output')
  await until(`document.querySelectorAll('.hm-pane-tab')[1].dataset.state === 'new'`, 'the bell of a hidden one shows')
  await type(`printf '\\e]0;✳ 修测试\\a'`)
  await enter()
  await until(`document.querySelector('.hm-pane-tab.active .hm-pane-tab-title').innerText === '修测试'`, 'the name the program gives')
  await shot('terminal-tabs')
  // However many there are: the number can be read, + stays in reach.
  await js(`(() => { const list = document.querySelector('.hm-pane-tabs-list'); const tab = list.children[1]; for (let i = 0; i < 8; i += 1) list.append(tab.cloneNode(true)); list.lastElementChild.querySelector('.hm-pane-tab-title').innerText = '终端 12' })()`)
  assert.ok(await js(`(() => { const n = [...document.querySelectorAll('.hm-pane-tab-title')].at(-1); return n.scrollWidth <= n.clientWidth && document.querySelector('[data-terminal-new]').getBoundingClientRect().right <= innerWidth })()`), 'crowded tabs')
  await js(`(() => { const list = document.querySelector('.hm-pane-tabs-list'); while (list.children.length > 3) list.lastElementChild.remove() })()`)
  // Narrower meanwhile: the hidden one learns it when it is shown.
  const width = await js(`${front}.__hmTerminal.cols`)
  const edge = await js(`(() => { const b = document.querySelector('.hm-assistant-resizer').getBoundingClientRect(); return { x: b.left + b.width / 2, y: 300 } })()`)
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...edge, button: 'left', clickCount: 1 })
  for (const by of [40, 100]) await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edge.x + by, y: 300, button: 'left', buttons: 1 })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: edge.x + 100, y: 300, button: 'left', clickCount: 1 })
  await pickTab(1)
  await until(`/^tick8$/m.test(${screen})`, 'it went on while hidden')
  assert.equal((await tabs())[1].state, '', 'seen')
  await until(`${front}.__hmTerminal.cols < ${width}`, 'the new width')
  assert.ok(await js(`document.activeElement.closest('.hm-terminal') === ${front}`), 'the keys go to the one in front')
  // A session already open is shown, not attached twice.
  await click(one('[data-terminal-new]'))
  await until(`document.querySelector('[data-terminal-herdr=default]')?.innerText.includes('已打开')`, 'marked as open')
  await click(one('[data-terminal-herdr=default]'))
  assert.deepEqual((await tabs()).map(({ active }) => active), [true, false, false])
  assert.ok((await js(screen)).includes('whole herdr'))
  // Closing one asks about ITS program; the others stay.
  await confirms(false)
  await click(`document.querySelectorAll('[data-pane-tab-close]')[2]`, 'close the idle one')
  assert.equal(await js(`window.__asked`), null, 'nothing runs in that one')
  assert.equal((await tabs()).length, 2)
  await click(`document.querySelectorAll('[data-pane-tab-close]')[1]`, 'close the busy one')
  await until(`window.__asked?.includes('cat')`, 'asks')
  assert.equal((await tabs()).length, 2)
  await pickTab(1)
  await key('c', 'KeyC', 2, 67)
  await type('exit')
  await enter()
  await until(`document.querySelectorAll('.hm-pane-tab')[1].dataset.state === 'over'`, 'ended, still there to read')
  await click(closeTab, 'close')
  assert.deepEqual((await tabs()).map(({ title, active }) => [title, active]), [['herdr', true]])

  // 5. Quitting with a program running in this computer's terminal asks; the
  // program ends with HorseMD.
  await click(closeTab, 'close the tab')
  await click(one('[data-terminal-host=here] [data-terminal-shell]'))
  await until(`${screen}.includes('%')`, 'prompt')
  await type('echo pid$$; sleep 77')
  await enter()
  const pid = Number(await until(`(/^pid(\\d+)$/m.exec(${screen}) || [])[1]`, 'the pid'))
  await sleep(400)
  await confirms(false)
  app.child.kill('SIGTERM')
  await until(`window.__asked?.includes('sleep')`, 'asks before quitting')
  await sleep(300)
  assert.equal(app.child.exitCode, null, 'still open')
  await confirms(true)
  app.child.kill('SIGTERM')
  for (let i = 0; i < 100 && app.child.exitCode === null && app.child.signalCode === null; i += 1) await sleep(100)
  assert.ok(app.child.exitCode !== null || app.child.signalCode !== null, 'quits')
  await sleep(500)
  assert.throws(() => process.kill(pid, 0), 'the shell ended')
  app = null
}

try {
  const file = join(docs, '稿子 一.md')
  await writeFile(file, '# 稿子\n\n这里{==有点啰嗦==}{>>缩短一半<<}。\n\n第二处{>>补一个例子<<}\n')
  await writeFile(join(there, 'work', '稿子 一.md'), 'x')
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port, appArgs: [file], env: onWindows ? process.env : { ...process.env, HOME: home, SHELL: '/bin/zsh', ZDOTDIR: home, HERDR_SOCKET_PATH: '/nonexistent' } })
  await until(`${editor}?.dataset.horsemdReady === 'true'`, 'editor ready', 15000)
  assert.equal(await js(`Boolean(${toggle})`), false)
  await key('`', 'Backquote', 2, 192)
  assert.equal(await js(`Boolean(document.querySelector('.hm-assistant'))`), false, 'off: the shortcut does nothing')

  // 1. Settings.
  await click(`[...document.querySelectorAll('.activity-bar button')].pop()`, 'settings')
  await click(labelled('.settings-nav', 'AI 与 Agent'))
  if (process.platform === 'win32') await sleep(2500) // about one frame a second in a covered window there
  await click(one('[data-settings-assistant=terminal] .hm-toggle'))
  await click(one('[data-add-computer]'))
  await field('host', '-oProxyCommand=x')
  assert.ok(await js(`document.querySelector('.hm-assistant-form [type=submit]').disabled`), 'an option is no host')
  if (onWindows) { await click(labelled('.hm-assistant-form', '取消')); await win(); process.exitCode = 0 } else await posix(file)
  console.log('terminal panel: ok')
} finally {
  if (clipboardBefore) execFileSync('pbcopy', [], { input: clipboardBefore, env: { ...process.env, LANG: 'en_US.UTF-8' } })
  if (app) await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
