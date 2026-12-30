// An empty line inside a paragraph is an empty line everywhere (user report
// 2026-12-30: Shift+Enter twice, no gap on the user's Hugo site; the file said
// `&#10;`). Real keys, saved bytes, what a standard Markdown parser makes of
// them, a cold reopen; LF + CRLF. What the file held before stays as written.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { micromark } from 'micromark'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'
import { sleep } from './lib/cdp.mjs'

const shift = { key: 'Enter', code: 'Enter', modifiers: 8 }
const back = { key: 'Backspace', code: 'Backspace' }
const undo = { key: 'z', code: 'KeyZ', modifiers: process.platform === 'darwin' ? 4 : 2 }
const bold = { key: 'b', code: 'KeyB', modifiers: process.platform === 'darwin' ? 4 : 2 }
// at: the text the caret is put behind; keys; the paragraph as saved; its <br>s.
const CASES = [
  { name: 'once', text: 'one', at: 'one', keys: [shift, 'two'], want: 'one\ntwo' },
  { name: 'twice', text: 'one', at: 'one', keys: [shift, shift, 'two'], want: 'one  \n\\\ntwo', br: 2 },
  { name: 'three times', text: 'one', at: 'one', keys: [shift, shift, shift, 'two'], want: 'one  \n\\\n\\\ntwo', br: 3 },
  { name: 'in the middle', text: 'onetwo', at: 'one', keys: [shift, shift], want: 'one  \n\\\ntwo', br: 2 },
  { name: 'beside a break of the file', text: 'one\ntwo', at: 'one', keys: [shift], want: 'one  \n\\\ntwo', br: 2 },
  { name: 'the text between two breaks deleted', text: 'one\nx\ntwo', at: 'x', keys: [back], want: 'one  \n\\\ntwo', br: 2 },
  { name: 'the empty line taken back', text: 'one', at: 'one', keys: [shift, shift, back, 'two'], want: 'one  \ntwo', br: 1 },
  { name: 'text typed in the empty line', text: 'one', at: 'one', keys: [shift, shift, 'two', shift, 'three'], want: 'one  \n\\\ntwo\nthree', br: 2 },
  { name: 'undo', text: 'one\ntwo', at: 'one', keys: [shift, undo, '!'], want: 'one!\ntwo' },
  { name: 'in bold text', text: 'one', at: 'one', keys: [' ', bold, 'b', shift, shift, 'c', bold], want: null, br: 2 },
  { name: 'in a quote', text: '> one', at: 'one', keys: [shift, shift, 'two'], want: '> one  \n> \\\n> two', br: 2 },
  { name: 'in a list item', text: '- one', at: 'one', keys: [shift, shift, 'two'], want: '- one  \n  \\\n  two', br: 2 },
  { name: 'a line of `\\` in the file, typed beside it', text: 'one\n\\\ntwo', at: 'two', keys: ['!'], want: 'one\n\\\ntwo!', br: 1 },
  { name: '`&#10;` in the file, typed beside it', text: 'one\n&#10;two', at: 'one', keys: ['!'], want: 'one!\n&#10;two' },
  { name: 'the file writes breaks with a backslash', before: 'a\\\nb\n\n', text: 'one', at: 'one', keys: [shift, shift, 'two'], want: 'one\\\n\\\ntwo', br: 2 }
]
const only = process.env.CASE
for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  if (process.env.EOL && process.env.EOL !== eolName) continue
  const root = await mkdtemp(join(tmpdir(), 'horsemd-empty-line-'))
  const files = []
  for (const [index, item] of CASES.entries()) {
    if (only && !item.name.includes(only)) continue
    const file = join(root, `c${index}.md`)
    await writeFile(file, `${item.before || ''}${item.text}\n\nlast\n`.replaceAll('\n', eol))
    files.push({ ...item, file })
  }
  const pm = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
  let port = 29730 + process.pid % 30
  const open = async (list, work) => {
    const app = await launchBuiltElectron({ profileDir: join(root, `p${port}`), port: port++, appArgs: [...list.map((item) => item.file), '--horsemd-input-trace'] })
    const js = (text) => app.evaluate(text)
    const until = async (text, what) => { for (let i = 0; i < 120; i += 1) { if (await js(`Boolean(${text})`)) return; await sleep(50) } throw new Error(`${eolName} ${what}`) }
    try {
      for (const item of list) {
        const base = item.file.split(/[\\/]/).at(-1)
        const tab = `[...document.querySelectorAll('.tab')].find((n) => n.textContent.includes(${JSON.stringify(base)}))`
        await until(tab, `${item.name}: no tab`)
        await js(`(${tab}).click()`)
        await until(`(${tab}).classList.contains('active') && (${pm})?.textContent.includes('last') && (${pm}).isContentEditable`, `${item.name}: not open`)
        await sleep(350)
        await work(app, js, until, item)
      }
    } finally { await stopBuiltElectron(app) }
  }
  const lines = `(${pm}).innerText`
  try {
    await open(files, async (app, js, until, item) => {
      const send = app.send.bind(app)
      const spot = await js(`(() => { const walk = document.createTreeWalker(${pm}, 4); while (walk.nextNode()) { const at = walk.currentNode.data.indexOf(${JSON.stringify(item.at)}); if (at < 0) continue; const r = document.createRange(); r.setStart(walk.currentNode, at + ${item.at.length - 1}); r.setEnd(walk.currentNode, at + ${item.at.length}); const b = r.getBoundingClientRect(); return { x: b.right - 1, y: b.top + b.height / 2 } } })()`)
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 })
      await sleep(80)
      for (const key of item.keys) { if (typeof key === 'string') await typeTextLikeUser(send, key); else await pressKey(send, key); await sleep(60) }
      item.shown = await js(lines)
      await until(`document.querySelector('.hm-save-fab')`, `${item.name}: nothing to save`)
      await js(`document.querySelector('.hm-save-fab').click()`)
      await until(`!document.querySelector('.hm-save-fab')`, `${item.name}: not saved`)
      const saved = await readFile(item.file, 'utf8')
      if (eol === '\r\n') assert.equal(/(^|[^\r])\n/.test(saved), false, `${eolName} ${item.name}: line endings`)
      const text = saved.replaceAll('\r\n', '\n')
      if (item.want != null) assert.equal(text, `${item.before || ''}${item.want}\n\nlast\n`, `${eolName} ${item.name}`)
      else assert.doesNotMatch(text, /&#/, `${eolName} ${item.name}`)
      const html = micromark(text.slice((item.before || '').length))
      assert.equal((html.match(/<br/g) || []).length, item.br || 0, `${eolName} ${item.name}: breaks in other programs: ${html}`)
      assert.equal(await js(`Boolean(document.querySelector('.toast.error, .toast-error'))`), false, `${item.name}: a warning`)
    })
    // Closed and opened again it looks the same.
    await open(files, async (_app, js, _until, item) => assert.equal(await js(lines), item.shown, `${eolName} ${item.name}: reopened`))
    console.log(`ok   ${eolName}: ${files.length} cases`)
  } finally { await rm(root, { recursive: true, force: true }) }
}
console.log('PASS an empty line inside a paragraph is written as hard breaks and is there in every Markdown program')
