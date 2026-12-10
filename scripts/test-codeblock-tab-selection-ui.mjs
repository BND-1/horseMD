// #199: in a code block, Tab with code selected replaced the selection with a
// tab character (the selected code was gone), while Shift-Tab moved it left.
// Now a selection moves right by one indent unit (Typora / CodeMirror 5,
// VS Code); an empty caret still inserts a tab where it is (#39). Real mouse
// clicks and keys, then the saved file.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey } from './lib/human-input.mjs'

const SHIFT = 8
const root = await mkdtemp(join(tmpdir(), 'hm-codeblock-tab-'))
const file = join(root, 'tab.md')
const code = ['server:', '  port: 8080', '  host: localhost']
await writeFile(file, ['# Tab', '', '```yaml', ...code, '```', '', 'after', ''].join('\n'), 'utf8')

const app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: Number(process.env.CDP_PORT || 16200 + (process.pid % 40)), appArgs: [file, '--horsemd-input-trace'] })
const send = (method, params) => app.send(method, params)
const waitFor = async (check, message, attempts = 150) => {
  for (let index = 0; index < attempts; index += 1) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(message)
}
// The document's only code block (found by place, not text: the bug deleted
// the text).
const CODE_EDITOR = `[...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)?.querySelector('.cm-editor')`
const lines = () => app.evaluate(`[...(${CODE_EDITOR}?.querySelectorAll('.cm-line') || [])].map((line) => line.textContent)`)
// A point in line `index` of the code block: `at` 'start' | 'end' | a substring
// (its middle).
const pointIn = (index, at) => app.evaluate(`(() => {
  const ed = ${CODE_EDITOR}
  const line = ed.querySelectorAll('.cm-line')[${index}]
  line.scrollIntoView({ block: 'center' })
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
  const texts = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) texts.push(node)
  const at = ${JSON.stringify(at)}
  const range = document.createRange()
  if (at === 'start' || at === 'end') {
    const rect = line.getBoundingClientRect()
    const textRect = texts.length ? (() => { const r = document.createRange(); r.setStart(texts[0], 0); r.setEnd(texts.at(-1), texts.at(-1).length); return r.getBoundingClientRect() })() : rect
    return { x: Math.round(at === 'start' ? textRect.left + 1 : rect.right - 4), y: Math.round(rect.top + rect.height / 2) }
  }
  let offset = 0
  const full = line.textContent
  const target = full.indexOf(at) + Math.floor(at.length / 2)
  for (const node of texts) {
    if (target <= offset + node.length) { range.setStart(node, target - offset); range.setEnd(node, target - offset + 1); break }
    offset += node.length
  }
  const rect = range.getBoundingClientRect()
  return { x: Math.round(rect.left + 1), y: Math.round(rect.top + rect.height / 2) }
})()`)
const click = async ({ x, y }, clickCount = 1) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount })
  await sleep(150)
}
const noMismatch = async (step) => {
  const toasts = await app.evaluate(`[...document.querySelectorAll('.toast, .hm-toast')].map((node) => node.textContent).join(' | ')`)
  assert.ok(!/不一致|mismatch/i.test(toasts), `${step}: rich/source warning: ${toasts}`)
}

try {
  await waitFor(async () => (await lines().catch(() => [])).length === 3, 'code block did not render')

  // 1. Select the three lines (click at the start of the first, Shift+↓ ×2,
  //    Shift+End), Tab: every line moves right by the same unit, nothing lost.
  await click(await pointIn(0, 'start'))
  await pressKey(send, { key: 'Home' })
  await pressKey(send, { key: 'ArrowDown', modifiers: SHIFT })
  await pressKey(send, { key: 'ArrowDown', modifiers: SHIFT })
  await pressKey(send, { key: 'End', modifiers: SHIFT })
  await pressKey(send, { key: 'Tab' })
  await sleep(200)
  const indented = await lines()
  const unit = indented[0].slice(0, indented[0].length - code[0].length)
  assert.match(unit, /^(\t| +)$/, `first line indented by one unit: ${JSON.stringify(indented)}`)
  assert.deepEqual(indented, code.map((line) => unit + line), 'Tab moves every selected line right, keeping the code')

  // 2. Shift-Tab with the same selection moves them back.
  await pressKey(send, { key: 'Tab', modifiers: SHIFT })
  await sleep(200)
  assert.deepEqual(await lines(), code, 'Shift-Tab moves them back')

  // 3. A selection inside one line (double-click a word): that line moves
  //    right, the word stays.
  await click(await pointIn(1, 'port'), 2)
  const selected = await app.evaluate(`getSelection().toString()`)
  assert.equal(selected, 'port', 'double-click selected the word')
  await pressKey(send, { key: 'Tab' })
  await sleep(200)
  assert.deepEqual(await lines(), [code[0], unit + code[1], code[2]], 'Tab with a word selected indents its line')

  // 4. An empty caret still inserts a tab where it is (#39).
  await click(await pointIn(2, 'localhost'))
  await pressKey(send, { key: 'Tab' })
  await sleep(200)
  const caretTab = (await lines())[2]
  assert.ok(caretTab.indexOf('\t') > code[2].indexOf('localhost') && caretTab.replace('\t', '') === code[2], `a tab at the caret, mid-line: ${JSON.stringify(caretTab)}`)
  await noMismatch('editing')

  // 5. Saved bytes.
  await waitFor(() => app.evaluate("!!document.querySelector('.hm-save-fab')"), 'no save button')
  await app.evaluate("document.querySelector('.hm-save-fab').click()")
  await waitFor(() => app.evaluate("!document.querySelector('.status-dot.mod')"), 'save did not finish')
  await noMismatch('save')
  const saved = await readFile(file, 'utf8')
  assert.equal(saved, ['# Tab', '', '```yaml', code[0], unit + code[1], caretTab, '```', '', 'after', ''].join('\n'), 'saved Markdown')
  console.log(`PASS code-block Tab (#199): a selection across lines and a word selection indent by ${JSON.stringify(unit)}, Shift-Tab undoes it, an empty caret inserts a tab mid-line (#39), saved bytes exact, no warning`)
} finally {
  await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
