// A shortcut set in Settings › 快捷键 runs its command for every command that
// has no key path of its own (user report 2026-12-24: 高亮加评论 bound to ⌘D on
// the Air did nothing; 12 commands — history, 最近删除, upload all images,
// show files / 批注, every review command — were saved and never run).
// Real key events (CDP), the binding stored as Settings stores it:
//   1. ⌘ / Ctrl+D (高亮加评论) over a selected word writes {==word==} once;
//   2. the same key in the find bar's input does nothing to the document;
//   3. an app command (显示批注) bound to Mod+Alt+K opens the 批注 panel, also
//      with the caret in the find input;
//   4. a command with its own listener (Mod+Shift+B, sidebar) still toggles
//      once, not twice.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const isMac = process.platform === 'darwin'
const MOD = isMac ? 4 : 2
const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-keys-generic-'))
const doc = join(root, 'review.md')
await fs.writeFile(doc, '# 批注\n\nhello world 正文\n')

async function waitFor(fn, label, ms = 10000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await sleep(100)
  }
  throw new Error(`timed out: ${label} (last: ${JSON.stringify(last)})`)
}

const app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 9600 + Math.floor(Math.random() * 200), appArgs: [doc, '--horsemd-input-trace'] })
const send = app.send.bind(app)
const key = async (k, code, vk, modifiers) => {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers })
  await sleep(300)
}
const pm = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const docText = () => app.evaluate(`${pm}.textContent`)

try {
  await waitFor(() => app.evaluate(`Boolean(${pm}?.textContent.includes('hello'))`), 'document open', 20000)
  // As Settings › 快捷键 saves them (the app adopts a stored change live).
  await app.evaluate(`(() => {
    const key = 'horsemd.keybindings.v1'
    const next = JSON.stringify({ version: 1, overrides: { 'review.highlight': ['Mod+D'], 'view.review': ['Mod+Alt+K'] } })
    localStorage.setItem(key, next)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
  })()`)
  await sleep(400)

  // 1. Select "hello" (a click before it, Shift+→ five times), then ⌘ / Ctrl+D.
  const at = await app.evaluate(`(() => {
    const p = [...${pm}.querySelectorAll('p')].find((n) => n.textContent.includes('hello'))
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    const node = walker.nextNode()
    const r = document.createRange(); r.setStart(node, 0); r.setEnd(node, 1)
    const b = r.getBoundingClientRect()
    return { x: b.left + 1, y: b.top + b.height / 2 }
  })()`)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 })
  await sleep(200)
  for (let i = 0; i < 5; i++) await key('ArrowRight', 'ArrowRight', 39, 8)
  await waitFor(() => app.evaluate(`getSelection().toString() === 'hello'`), 'the word is selected')
  await key('d', 'KeyD', 68, MOD)
  await waitFor(async () => (await docText()).includes('{==hello==}') || Boolean(await app.evaluate(`${pm}.querySelector('[class*=review]')`)), 'the word is highlighted for a comment')
  await sleep(600)
  const markdown = await app.evaluate(`(async () => {
    const btn = [...document.querySelectorAll('.status-btn')].find((n) => /源码|Source|⌘\\/|Ctrl\\+\\//.test(n.title || n.textContent || ''))
    btn.click()
    for (let i = 0; i < 50; i++) {
      const t = [...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)
      if (t) { const v = t.value; btn.click(); return v }
      await new Promise((r) => setTimeout(r, 100))
    }
    return null
  })()`)
  assert.ok(markdown?.includes('{==hello==}'), `⌘D wrote the highlight: ${JSON.stringify(markdown)}`)
  assert.equal(markdown.split('{==').length - 1, 1, 'once, not twice')
  await waitFor(() => app.evaluate(`![...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent) && Boolean(${pm})`), 'back to rich text')
  await sleep(400)
  // Close a comment card the command may have opened.
  await key('Escape', 'Escape', 27, 0)

  // 2. In the find bar's input the document command is not run.
  await key('f', 'KeyF', 70, MOD)
  await waitFor(() => app.evaluate(`document.activeElement?.tagName === 'INPUT'`), 'find bar input focused')
  const before = await docText()
  await key('d', 'KeyD', 68, MOD)
  assert.equal(await docText(), before, 'a document command is not taken from a text field')

  // 3. An app command works from there too.
  const mode = () => app.evaluate(`[...document.querySelectorAll('.activity-bar button')].filter((b) => b.classList.contains('active') || b.getAttribute('aria-pressed') === 'true').map((b) => b.title || b.getAttribute('aria-label')).join('|')`)
  await key('k', 'KeyK', 75, MOD | 1)
  await waitFor(async () => /批注|Review|Comments/i.test(await mode()), '显示批注 opened the panel')

  // 4. Own listener: Mod+Shift+B toggles the sidebar exactly once.
  await key('Escape', 'Escape', 27, 0)
  const pane = () => app.evaluate(`document.querySelector('.pane-left')?.classList.contains('collapsed') ? 'collapsed' : 'open'`)
  const was = await pane()
  await key('B', 'KeyB', 66, MOD | 8)
  assert.notEqual(await pane(), was, 'Mod+Shift+B toggled the sidebar once')
  console.log('PASS generic keybindings: ⌘/Ctrl+D 高亮加评论 once, not from a text field; 显示批注 from the find input; own listeners fire once')
} finally {
  await stopBuiltElectron(app).catch(() => {})
  await fs.rm(root, { recursive: true, force: true }).catch(() => {})
}
