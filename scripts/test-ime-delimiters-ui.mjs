// Delimiters typed through an input method (PR #213, 2026-12-22; Windows
// with an input method installed, even in English mode, composes every key:
// compositionstart → compositionupdate "`" → insertCompositionText →
// commit). Three plugins took the composed `` ` `` / `>` over while Chromium
// was still composing it (editor-inline-code.js, editor-html-input.js,
// editor-autolink.js): their own transaction redrew the text, the
// composition was lost and its commit arrived as a plain insertText — one
// key, two characters (`` `` ``, `<b>x</b>>`, `<https://a.com>>`). Now none
// of them acts while ProseMirror composes; the inline-pairs plugin converts
// the pair once the composition ends (`<https://…>` added there).
// Every character here is composed (Input.imeSetComposition + insertText,
// the sequence the PR's trace shows); each line is checked in the editor,
// in the saved bytes and after a cold reopen, LF and CRLF.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-ime-delimiters-'))
const port = 29490 + process.pid % 9
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null

// [typed, saved line, the paragraph as [text, marks] runs]
const LINES = [
  ['`', '`', [['`', '']]],
  ['``', '``', [['``', '']]],
  ['`ab`', '`ab`', [['ab', 'inlineCode']]],
  ['用 `npm i` 装', '用 `npm i` 装', [['用 ', ''], ['npm i', 'inlineCode'], [' 装', '']]],
  ['<b>x</b>', '<b>x</b>', [['x', 'html_span']]],
  ['见 <https://a.com>', '见 <https://a.com>', [['见 ', ''], ['https://a.com', 'link']]]
]

const open = async (file) => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${Math.random().toString(36).slice(2)}`), port, appArgs: [file, '--horsemd-input-trace'] })
  for (let i = 0; i < 120; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('结尾'))`)) break
    await sleep(100)
  }
  await sleep(500)
}
const caretAtEnd = async (text) => {
  const at = await app.evaluate(`(() => {
    const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n
    while ((n = w.nextNode())) {
      const i = n.data.lastIndexOf(${JSON.stringify(text)}); if (i < 0) continue
      const r = document.createRange(); const last = i + ${text.length} - 1; r.setStart(n, last); r.setEnd(n, last + 1)
      const b = r.getBoundingClientRect(); return { x: b.right - 1, y: b.top + b.height / 2 }
    }
    return null })()`)
  assert.ok(at, `「${text}」 is on screen`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  await sleep(250)
}
// One key through an input method: composed, then committed.
const composeKey = async (char) => {
  await app.send('Input.imeSetComposition', { text: char, selectionStart: 1, selectionEnd: 1 })
  await sleep(25)
  await app.send('Input.insertText', { text: char })
  await sleep(60)
}
const runs = () => app.evaluate(`JSON.stringify((() => {
  const out = []
  globalThis.__hmSourceReprintHarness.liveDoc().forEach((n) => {
    if (n.type.name === 'paragraph' && !n.content.size) return
    const parts = []
    n.forEach((t) => parts.push([t.text ?? '', t.marks.map((m) => m.type.name).join('+')]))
    out.push(parts)
  })
  return out })())`).then(JSON.parse)
const failure = () => app.evaluate(`JSON.stringify(globalThis.__hmLastSyncFailure ? { reason: __hmLastSyncFailure.reason } : null)`)
const save = async () => {
  await sleep(700)
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  for (let i = 0; i < 40; i += 1) { await sleep(100); if (!(await app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`))) break }
  await sleep(200)
}

try {
  const expectedRuns = [[['标题', '']], [['上文。', '']], ...LINES.map(([, , parts]) => parts), [['结尾。', '']], [['x = 1', '']]]
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const spell = (text) => text.replace(/\n/g, eol)
    const file = join(root, `ime-${eolName}.md`)
    await writeFile(file, spell('# 标题\n\n上文。\n\n结尾。\n'))
    await open(file)
    await caretAtEnd('上文。')
    for (const [typed] of LINES) {
      await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(150)
      for (const char of typed) await composeKey(char)
      await sleep(250)
    }
    const got = await runs()
    LINES.forEach(([typed, , parts], i) => assert.deepEqual(got[i + 2], parts, `「${typed}」 composed key by key (${eolName})`))
    assert.deepEqual(got, expectedRuns.slice(0, -1), `the document (${eolName})`)
    assert.equal(await failure(), 'null', `no pause (${eolName})`)
    assert.equal(await app.evaluate(`document.querySelectorAll('.toast').length`), 0, `no toast (${eolName})`)
    // ```js + space through the input method still makes a code block
    // (Milkdown's code-block rule stays; only its inline-code rule is off).
    await caretAtEnd('结尾。')
    await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(150)
    for (const char of '```js ') await composeKey(char)
    await sleep(300)
    const fence = await app.evaluate(`JSON.stringify((() => { const d = globalThis.__hmSourceReprintHarness.liveDoc(); let n = null; d.forEach((c) => { if (!(c.type.name === 'paragraph' && !c.content.size)) n = c }); return [n.type.name, n.attrs.language ?? null, n.textContent] })())`)
    assert.deepEqual(JSON.parse(fence), ['code_block', 'js', ''], `\`\`\`js + space makes a code block (${eolName})`)
    await app.send('Input.insertText', { text: 'x = 1' }); await sleep(300)
    await save()
    const saved = await readFile(file, 'utf8')
    assert.equal(saved, spell(`# 标题\n\n上文。\n\n${LINES.map(([, line]) => line).join('\n\n')}\n\n结尾。\n\n\`\`\`js\nx = 1\n\`\`\`\n`), `saved bytes (${eolName})`)
    await stopBuiltElectron(app); app = null
    await open(file)
    assert.deepEqual(await runs(), expectedRuns, `a cold reopen reads the same (${eolName})`)
    await stopBuiltElectron(app); app = null
    console.log(`ok   ${LINES.length} lines typed through an input method, one character per key (${eolName})`)
  }
  console.log('PASS IME delimiters: a composed ` / > is one character (inline code, HTML tag, <https://…>), the pair converts, saved as typed, ```js + space still a code block, cold reopen; LF + CRLF')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
