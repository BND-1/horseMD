// Files dropped on the side panel are for the terminal or the conversation in
// it, never opened as documents (user 2026-12-28: from WeChat or the desktop
// they were opened in the editor). Real drags of the system's files (CDP) and
// of the file tree's rows; another computer is played by a stand-in `ssh`.
//   1. beside the panel everything opens as before;
//   2. terminal: nothing open → said; this computer → the paths as they are,
//      one paste, no Enter; another one → a copy with the same name and bytes,
//      a folder too, or the place in the shared folder; a failure is said;
//   3. conversation: no service → said; attached from anywhere on the panel;
//      a file it cannot read is refused; copied files pasted.
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { startMockAi } from './lib/mock-ai-server.mjs'

const onWindows = process.platform === 'win32'
// Not a real path on macOS: /private/… is no folder a workspace may hold.
const root = await mkdtemp(join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'horsemd-panel-drop-'))
const real = await realpath(root)
const home = join(real, 'home')
const there = join(real, 'there')
const ws = join(root, 'ws')
const out = join(root, '桌面 (1)') // where things are dragged from
const stubs = join(real, 'bin')
const received = join(real, 'received.bin')
const got = async () => { await sleep(300); return readFile(received, 'utf8').catch(() => '') }
for (const dir of [home, stubs, join(there, 'shared'), join(ws, 'sub'), join(out, '资料 夹', '里面')]) await mkdir(dir, { recursive: true })
await writeFile(join(real, 'agent.mjs'), `import { createWriteStream } from 'node:fs'
process.stdin.setRawMode(true)
process.stdin.pipe(createWriteStream(${JSON.stringify(received)}))
process.stdout.write('\\x1b[?2004hagent here\\r\\n')
`)
if (!onWindows) {
  await writeFile(join(stubs, 'ssh'), `#!/bin/bash
for last; do :; done
host="\${@: -2:1}"
[ "$host" = hm-test-mini ] || exit 255
export HOME=${there}
if [ "$1" = -t ]; then stty raw -echo; printf '\\033[?2004hother computer\\r\\n'; exec cat > ${received}; fi
exec /bin/sh -c "$last"
`)
  await chmod(join(stubs, 'ssh'), 0o755)
  await writeFile(join(home, '.zshrc'), `export PATH="${stubs}:$PATH"\nPS1='%% '\n`)
}
const word = join(out, "合同 v2 (终稿)'$x.zip")
const bytes = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7) % 256))
await writeFile(word, bytes)
const picture = join(out, '截图.png')
await writeFile(picture, await readFile('build/icons/64x64.png'))
const note = join(out, '笔记.md')
await writeFile(note, '# 笔记\n\n带上雨衣。\n')
const folder = join(out, '资料 夹')
await writeFile(join(folder, 'a.md'), '# a\n')
await writeFile(join(folder, '里面', 'b.md'), '# b\n')
await writeFile(join(ws, 'doc.md'), '# 文档\n\n正文。\n')
await writeFile(join(ws, 'tree.md'), '# 树\n')
await writeFile(join(there, 'shared', 'tree.md'), '# 树\n')

const ai = await startMockAi()
let app = null
let intercepted = null
const js = (code) => app.evaluate(code)
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const front = `[...document.querySelectorAll('.hm-terminal')].find((n) => n.offsetParent)`
const screen = `(() => { const t = ${front}?.__hmTerminal; if (!t) return ''; const b = t.buffer.active; return Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true) || '').join('\\n').trim() })()`
const shot = async (name) => {
  if (process.env.SHOTS) await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((await app.send('Page.captureScreenshot')).result.data, 'base64'))
}
const until = async (code, what, ms = onWindows ? 30_000 : 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  await shot('failed')
  throw new Error(`${what}\n${await js(`document.querySelector('.hm-assistant')?.innerText.slice(0, 900)`)}\n--- ${await js(screen)}\n--- ${JSON.stringify(await got())}`)
}
const place = (selector) => until(`(() => { const n = [...document.querySelectorAll(${JSON.stringify(selector)})].find((n) => n.offsetParent); if (!n) return null; const b = n.getBoundingClientRect(); return b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null })()`, selector)
const mouse = (type, at, more = {}) => app.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1, ...more })
const click = async (selector) => { const at = await place(selector); await mouse('mouseMoved', at, { button: 'none' }); await sleep(onWindows ? 300 : 40); const now = await place(selector); await mouse('mousePressed', now); await mouse('mouseReleased', now); await sleep(200) }
const tabs = () => js(`[...document.querySelectorAll('.tab')].map((n) => n.title)`)
const setting = (values) => js(`(() => { const key = 'horsemd.settings.v1', old = localStorage.getItem(key), next = JSON.stringify({ ...JSON.parse(old || '{}'), ...${JSON.stringify(values)} }); localStorage.setItem(key, next); window.dispatchEvent(new StorageEvent('storage', { key, oldValue: old, newValue: next, storageArea: localStorage })) })()`)
const inPanel = `document.querySelector('.hm-assistant .hm-drop-open-overlay strong')?.innerText || ''`
const wholeWindow = `Boolean([...document.querySelectorAll('.hm-drop-open-overlay')].find((n) => !n.closest('.hm-assistant')))`
// Drags over `selector` and lets go; `words`: what the panel says meanwhile.
const drop = async (data, selector, words) => {
  const at = await place(selector)
  await app.send('Input.dispatchDragEvent', { type: 'dragEnter', ...at, data })
  await app.send('Input.dispatchDragEvent', { type: 'dragOver', ...at, data })
  await sleep(onWindows ? 1200 : 150)
  assert.equal(await js(inPanel), words || '', `over ${selector}`)
  assert.equal(await js(wholeWindow), !words, `the window's own words over ${selector}`)
  if (!words) assert.ok(await js(`(document.querySelector('.hm-assistant')?.offsetWidth || 0) === 0 || document.querySelector('.hm-drop-open-overlay').getBoundingClientRect().right <= document.querySelector('.hm-assistant').getBoundingClientRect().left`), 'the panel is left out')
  await shot(`over-${words || 'document'}`)
  await app.send('Input.dispatchDragEvent', { type: 'drop', ...at, data })
  await sleep(150)
  await until(`!document.querySelector('.hm-drop-open-overlay')`, 'the words are gone')
}
const files = (...paths) => ({ items: [], files: paths, dragOperationsMask: 1 })
const treeRow = async (name) => {
  intercepted = null
  const at = await until(`(() => { const n = [...document.querySelectorAll('.tree-row')].find((r) => r.querySelector('.tree-label')?.textContent === ${JSON.stringify(name)}); const b = n?.getBoundingClientRect(); return b && { x: b.left + 60, y: b.top + b.height / 2 } })()`, name)
  await mouse('mouseMoved', at, { button: 'none' })
  await mouse('mousePressed', at); await sleep(200)
  for (const d of [3, 6, 10, 14]) { await mouse('mouseMoved', { x: at.x + d, y: at.y + d / 3 }, { buttons: 1 }); await sleep(30) }
  await sleep(150)
  assert.ok(intercepted, 'the row is dragged')
  return intercepted
}
const said = (text) => until(`[...document.querySelectorAll('.hm-terminal-status')].find((n) => n.offsetParent)?.innerText.includes(${JSON.stringify(text)})`, text)
// What came in since `from`, and that nothing pressed Enter.
let from = 0
const pasted = async () => {
  let now = ''
  for (let i = 0; i < 60 && !now.endsWith('\x1b[201~'); i += 1) now = (await got()).slice(from)
  assert.match(now, /^\x1b\[200~[^\r\n\x1b]+ \x1b\[201~$/, JSON.stringify(now))
  from += now.length
  return now.slice(6, -7)
}
const asWord = (path) => (onWindows ? (/[\s&()';,]/.test(path) ? `"${path}"` : path) : path.replace(/[^\p{L}\p{N}_./:@%+=,~-]/gu, '\\$&'))

try {
  app = await launchBuiltElectron({
    profileDir: join(root, 'profile'), port: Number(process.env.CDP_PORT || 29500 + process.pid % 90), appArgs: [ws, join(ws, 'doc.md')],
    env: onWindows ? process.env : { ...process.env, HOME: home, SHELL: '/bin/zsh', ZDOTDIR: home, PATH: `${stubs}:${process.env.PATH}`, HERDR_SOCKET_PATH: '/nonexistent' }
  })
  app.ws.addEventListener('message', (event) => { const message = JSON.parse(event.data); if (message.method === 'Input.dragIntercepted') intercepted = message.params.data })
  await app.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await app.send('Input.setInterceptDrags', { enabled: true })
  await until(`${editor}?.dataset.horsemdReady === 'true'`, 'editor ready', 20_000)
  await setting({ aiEnabled: true, terminalEnabled: true, terminalComputers: [{ id: 'mini', host: 'hm-test-mini', name: '我的 mini', local: ws, remote: join(there, 'shared') }] })
  await click('[data-assistant-toggle=terminal]')
  await until(`document.querySelector('.hm-terminal-picker')`, 'picker')

  // 1. Beside the panel: opened, as before.
  await drop(files(note), '.pane-center', '')
  await until(`[...document.querySelectorAll('.tab')].some((n) => n.title.endsWith('笔记.md'))`, 'opened in the editor')
  const open = await tabs()

  // 2. No terminal yet: said, nothing opened.
  await drop(files(word), '.hm-terminal-picker', '还没有打开终端')
  await until(`document.body.innerText.includes('先打开一个终端')`, 'said')
  // This computer: paths as they are, wherever on the panel they are let go.
  await click('[data-terminal-host=here] [data-terminal-shell]')
  await until(onWindows ? `/PS .*>/.test(${screen}.replace(/\\n/g, ''))` : `${screen}.includes('%')`, 'prompt')
  await app.send('Input.insertText', { text: `${onWindows ? '& ' : ''}"${process.execPath}" "${join(real, 'agent.mjs')}"` })
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  await until(`${screen}.includes('agent here')`, 'the program runs')
  await drop(files(word), '.hm-terminal', '放进终端输入框')
  assert.equal(await pasted(), asWord(word))
  await said('已填入路径')
  await drop(files(folder, picture), '.hm-terminal-foot', '放进终端输入框')
  assert.equal(await pasted(), `${asWord(folder)} ${asWord(picture)}`)
  await drop(files(picture), '.hm-assistant-head', '放进终端输入框')
  assert.equal(await pasted(), asWord(picture))
  await said('图片已填入')
  assert.ok(await js(`Boolean(document.activeElement.closest('.hm-terminal'))`), 'the keys go to the terminal')
  await drop(await treeRow('tree.md'), '.hm-terminal', '放进终端输入框')
  assert.equal(await pasted(), asWord(join(ws, 'tree.md')))
  await mouse('mouseReleased', { x: 5, y: 5 })
  assert.deepEqual(await tabs(), open, 'nothing opened')
  assert.ok((await readdir(ws)).includes('tree.md'), 'not moved')

  // Another computer.
  if (!onWindows) {
    from = 0
    await rm(received)
    await click('[data-terminal-new]')
    await click('[data-terminal-host=hm-test-mini] [data-terminal-shell]')
    await until(`${screen}.includes('other computer')`, 'connected')
    const store = join(there, '.cache', 'horsemd', 'files')
    const unquoted = (text) => text.replace(/\\(.)/g, '$1')
    await drop(files(word), '.hm-terminal', '放进终端输入框')
    const copy = unquoted(await pasted())
    assert.ok(copy.startsWith(`${store}/drop-`), copy)
    assert.equal(basename(copy), basename(word), 'its name')
    assert.ok((await readFile(copy)).equals(bytes), 'its bytes')
    await said('已复制到 我的 mini')
    await shot('copied')
    await drop(files(folder, picture), '.hm-terminal', '放进终端输入框')
    const both = await pasted()
    const [, dir, image] = /^(.+\/资料\\ 夹) (\/\S+\/image-[\d-]+\.png)$/.exec(both) || []
    assert.ok(dir, both)
    assert.equal(await readFile(join(unquoted(dir), '里面', 'b.md'), 'utf8'), '# b\n')
    assert.deepEqual((await readdir(unquoted(dir))).sort(), ['a.md', '里面'].sort(), 'no files of macOS beside them')
    assert.ok((await readFile(image)).equals(await readFile(picture)))
    // In the shared folder it is there already.
    const before = (await readdir(store)).length
    await drop(await treeRow('tree.md'), '.hm-terminal', '放进终端输入框')
    assert.equal(await pasted(), join(there, 'shared', 'tree.md'))
    await mouse('mouseReleased', { x: 5, y: 5 })
    await said('已填入路径')
    await drop(files(join(ws, 'doc.md')), '.hm-terminal', '放进终端输入框') // in the share, not there yet
    assert.ok(unquoted(await pasted()).endsWith('/doc.md'))
    assert.equal((await readdir(store)).length, before + 1, 'only the missing one was copied')
    // It cannot be stored: said, nothing typed.
    await rm(store, { recursive: true }); await writeFile(store, 'x')
    await drop(files(word), '.hm-terminal', '放进终端输入框')
    await said('没有传成功')
    assert.equal((await got()).length, from, 'nothing inserted')
    assert.deepEqual(await tabs(), open, 'nothing opened')
    if (process.platform === 'darwin') {
      // A file copied in Finder (or a chat program) and pasted. The user's own
      // clipboard text is put back.
      await rm(store)
      const mine = execFileSync('pbpaste', [], { env: { ...process.env, LANG: 'en_US.UTF-8' } })
      try {
        execFileSync('osascript', ['-e', `set the clipboard to (POSIX file "${note}")`])
        for (const type of ['keyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type, key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: 4, ...(type === 'keyDown' ? { commands: ['paste'] } : {}) })
        const path = unquoted(await pasted())
        assert.ok(path.startsWith(`${store}/drop-`) && path.endsWith('/笔记.md'), path)
      } finally { execFileSync('pbcopy', [], { input: mine, env: { ...process.env, LANG: 'en_US.UTF-8' } }) }
    }
  }

  // Windows keeps the folder a shell stands in from being removed.
  if (onWindows) { await js(`window.confirm = () => true`); await click('[data-pane-tab-close]'); await until(`document.querySelector('.hm-terminal-picker')`, 'closed'); await sleep(1500) }

  // 3. The conversation.
  const chips = () => js(`[...document.querySelectorAll('[data-chip=file], [data-chip=folder]')].map((n) => n.querySelector('.hm-chat-chip-label').innerText)`)
  await click('.hm-assistant-tab')
  await until(`document.querySelector('.hm-assistant-empty')`, 'no service')
  await drop(files(note), '.hm-assistant-empty', '还没有 AI 服务')
  await js(`window.api.aiSave({ service: 'custom', name: 'Mock', baseUrl: ${JSON.stringify(ai.url)}, model: 'mock', key: 'sk-good' })`)
  await until(`document.querySelector('.hm-chat-composer textarea')`, 'the field')
  await drop(files(note), '.hm-chat-composer textarea', '加到这个对话')
  await until(`document.querySelectorAll('[data-chip=file]').length === 1`, 'attached')
  await drop(files(folder), '.hm-chat-list', '加到这个对话')
  await until(`document.querySelector('[data-chip=folder] .hm-chat-chip-count')?.innerText === '2 篇'`, 'a folder, on the conversation itself')
  await click('[data-chat-history-button]')
  await drop(await treeRow('tree.md'), '.hm-assistant-body', '加到这个对话')
  await mouse('mouseReleased', { x: 5, y: 5 })
  await until(`document.querySelectorAll('[data-chip=file]').length === 2 && document.querySelector('.hm-chat-composer')`, 'from the tree, with the history open')
  await drop(files(word), '.hm-chat-list', '加到这个对话')
  await until(`document.body.innerText.includes('读不了。可以添加')`, 'cannot be read: said')
  assert.deepEqual(await chips(), ['笔记.md', '资料 夹', 'tree.md'])
  await shot('chat')
  await click('.hm-chat-composer textarea')
  await app.send('Input.insertText', { text: '要带什么' })
  await click('.hm-chat-send')
  await until(`document.querySelector('.hm-chat-answer')?.dataset.state === 'done'`, 'answered')
  assert.ok(JSON.stringify(ai.requests.at(-1).body).includes('带上雨衣'), 'sent with the question')
  assert.deepEqual(await tabs(), open, 'nothing opened')
  // Panel closed: the whole window opens again.
  await click('[data-assistant-close]')
  await drop(files(join(folder, 'a.md')), '.pane-center', '')
  await until(`document.querySelectorAll('.tab').length === ${open.length + 1}`, 'opened')
  console.log('panel drop: PASS')
} finally {
  if (app) await stopBuiltElectron(app)
  ai.close()
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}
