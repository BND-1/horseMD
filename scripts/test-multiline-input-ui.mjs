// Text with line breaks that arrives as ONE input (voice input on the Air,
// 2026-12-22: four dictated lines into a list item, only the first reached
// the document; the rest stayed on screen and a source switch dropped them).
// Chromium split the item itself and put the lines in new <li> elements
// outside the item's contentDOM, which Milkdown's list item view ignores.
// editor-multiline-input.js inserts such text line by line, each break an
// Enter press. Each case inserts three lines through CDP Input.insertText (an
// input tool's one insertText) with the caret set as a command sets it; then:
// every line is in the document, the screen shows nothing the document does
// not hold, no pause, saved and cold reopened the same, LF and CRLF.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-multiline-input-'))
const port = 29400 + process.pid % 90
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null

const DOC = [
  '# 标题',
  '',
  '段落甲乙。',
  '',
  '1. 前一项。',
  '2. 然后，{==进行了盲测==}{>><<}。',
  '3. 列表甲乙。',
  '',
  '- 圆点甲乙。',
  '',
  '- [ ] 任务甲乙。',
  '',
  '> 引用甲乙。',
  '',
  '## 标题甲乙',
  '',
  '| a | b |',
  '| --- | --- |',
  '| 格甲乙 | 2 |',
  '',
  '结尾。',
  ''
].join('\n')

// [tag, where the caret goes (text, offset after it), the kind of block]
const CASES = [
  ['P', '段落甲', 'paragraph'],
  ['C', '{>>', 'list item, inside an empty comment (the Air case)'],
  ['L', '列表甲', 'ordered list item'],
  ['B', '圆点甲', 'bullet list item'],
  ['T', '任务甲', 'task list item'],
  ['Q', '引用甲', 'quote'],
  ['H', '标题甲', 'heading'],
  ['G', '格甲', 'table cell']
]
const linesOf = (tag) => [`${tag}一：`, `${tag}二。`, `${tag}三`]

const open = async (file) => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${Math.random().toString(36).slice(2)}`), port, appArgs: [file, '--horsemd-input-trace'] })
  for (let i = 0; i < 120; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('结尾'))`)) break
    await sleep(100)
  }
  await sleep(500)
}
// The caret as a command puts it (the Air: 批注 › 高亮 left it in `{>>|<<}`).
const caretAfter = (text) => app.evaluate(`(() => {
  const v = globalThis.__hmSourceReprintHarness.view(); let at = -1
  v.state.doc.descendants((n, p) => { if (at < 0 && n.isText) { const i = n.text.indexOf(${JSON.stringify(text)}); if (i >= 0) at = p + i + ${text.length} } })
  if (at < 0) return false
  v.focus()
  v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(at))))
  return true })()`)
const docText = () => app.evaluate(`(() => { const d = globalThis.__hmSourceReprintHarness.liveDoc(); return d.textBetween(0, d.content.size, '\\n', '\\n') })()`)
const domText = () => app.evaluate(`${editor}.innerText`)
const blocks = () => app.evaluate(`JSON.stringify((() => {
  const out = []
  const walk = (n, depth) => {
    if (n.isTextblock) { if (n.content.size) out.push('  '.repeat(depth) + n.type.name + ':' + n.textContent); return }
    out.push('  '.repeat(depth) + n.type.name + (n.attrs.checked != null ? '[' + n.attrs.checked + ']' : ''))
    n.forEach((c) => walk(c, depth + 1))
  }
  globalThis.__hmSourceReprintHarness.liveDoc().forEach((n) => walk(n, 0))
  return out })())`).then(JSON.parse)
const failure = () => app.evaluate(`JSON.stringify(globalThis.__hmLastSyncFailure ? { reason: __hmLastSyncFailure.reason } : null)`)
const save = async () => {
  await sleep(700)
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  for (let i = 0; i < 40; i += 1) { await sleep(100); if (!(await app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`))) break }
  await sleep(200)
}
// A line of the screen the document does not hold (the bug): every line the
// test inserted, counted on screen and in the document.
const hidden = async (tags) => {
  const [dom, doc] = [await domText(), await docText()]
  const count = (s, needle) => s.split(needle).length - 1
  return tags.flatMap(linesOf).filter((line) => count(dom, line) !== count(doc, line) || count(doc, line) !== 1)
}

try {
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const file = join(root, `multiline-${eolName}.md`)
    await writeFile(file, DOC.replace(/\n/g, eol))
    await open(file)
    for (const [tag, at, kind] of CASES) {
      assert.ok(await caretAfter(at), `caret after「${at}」`)
      await sleep(200)
      await app.send('Input.insertText', { text: linesOf(tag).join(tag === 'G' ? '\r\n' : '\n') })
      await sleep(500)
      assert.deepEqual(await hidden([tag]), [], `${kind}: every inserted line is in the document and shown once (${eolName})`)
    }
    const doc = await blocks()
    const has = (line) => assert.ok(doc.includes(line), `block ${JSON.stringify(line)} in ${JSON.stringify(doc, null, 1)}`)
    // Each break is an Enter at that place.
    has('paragraph:段落甲P一：'); has('paragraph:P二。'); has('paragraph:P三乙。')
    has('    paragraph:然后，{==进行了盲测==}{>>C一：'); has('    paragraph:C二。'); has('    paragraph:C三<<}。')
    has('    paragraph:列表甲L一：'); has('    paragraph:L二。'); has('    paragraph:L三乙。')
    has('    paragraph:圆点甲B一：'); has('    paragraph:B二。'); has('    paragraph:B三乙。')
    has('    paragraph:任务甲T一：'); has('    paragraph:T二。'); has('    paragraph:T三乙。')
    has('  paragraph:引用甲Q一：'); has('  paragraph:Q二。'); has('  paragraph:Q三乙。')
    has('heading:标题甲H一：'); has('heading:H二。'); has('heading:H三乙')
    assert.ok(doc.some((line) => line.endsWith(':格甲G一：\nG二。\nG三乙')), `a table cell takes the lines with line breaks: ${JSON.stringify(doc.filter((l) => l.includes('格甲')))}`)
    assert.equal(doc.filter((line) => line.trim() === 'list_item[false]').length, 3, 'the task item became three task items')
    // A command's Enter: a keypress of \r with no keydown (a dictation
    // "new line"), which the browser turns into insertParagraph.
    assert.ok(await caretAfter('P三'), 'caret after「P三」')
    await sleep(200)
    await app.send('Input.dispatchKeyEvent', { type: 'char', text: '\r', unmodifiedText: '\r' })
    await sleep(300)
    await app.send('Input.insertText', { text: 'N行' })
    await sleep(400)
    assert.ok((await blocks()).includes('paragraph:N行乙。'), 'a newline with no keydown is an Enter')
    // Replacing a selection.
    await app.evaluate(`(() => {
      const v = globalThis.__hmSourceReprintHarness.view(); let at = -1
      v.state.doc.descendants((n, p) => { if (at < 0 && n.isText) { const i = n.text.indexOf('前一项'); if (i >= 0) at = p + i } })
      v.focus(); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.create(v.state.doc, at, at + 3))) })()`)
    await sleep(200)
    await app.send('Input.insertText', { text: 'S一\nS二' })
    await sleep(500)
    const afterReplace = await blocks()
    assert.ok(afterReplace.includes('    paragraph:S一') && afterReplace.includes('    paragraph:S二。'), `a selection is replaced: ${JSON.stringify(afterReplace)}`)
    assert.ok(!(await docText()).includes('前一项'), 'the selected text is gone')
    assert.equal(await failure(), 'null', `no pause (${eolName})`)
    assert.equal(await app.evaluate(`document.querySelectorAll('.toast').length`), 0, `no toast (${eolName})`)
    const before = await blocks()
    await save()
    const saved = await readFile(file, 'utf8')
    for (const tag of CASES.map(([t]) => t)) for (const line of linesOf(tag)) assert.ok(saved.includes(line), `saved file holds「${line}」(${eolName})`)
    if (eol === '\r\n') assert.ok(!/[^\r]\n/.test(saved), 'CRLF file stays CRLF')
    await stopBuiltElectron(app); app = null
    await open(file)
    assert.deepEqual(await blocks(), before, `a cold reopen reads the same (${eolName})`)
    await stopBuiltElectron(app); app = null
    console.log(`ok   ${CASES.length} kinds of block + an Enter with no keydown + a replaced selection: every line in the document, saved, reopened the same (${eolName})`)
  }
  // Markdown that arrives this way (a phone keyboard's clipboard, 2027-01-02)
  // is pasted: blocks, not characters with backslashes.
  const MD = ['开头一段。', '', '## 第一部分', '', '### 小节 / 说明（先看）', '', '1. **加粗的名字（括号）**——后面的话', '   - 子项甲，共 12 个', '   - 子项乙：AB12-C3', '', '2. 其他', '   - **Name-x**：开源', '', '| a | b |', '| --- | --- |', '| 1 | 2 |', '', '> 引用', '', '```js', 'let a = 1', '```', '', '结束。'].join('\n')
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const file = join(root, `markdown-${eolName}.md`)
    await writeFile(file, ['第一段。', '', '第二段。', '', '- 项目', '', '结尾。', ''].join(eol))
    await open(file)
    assert.ok(await caretAfter('第二段。'))
    await pressKey(app.send, { key: 'Enter', code: 'Enter', keyCode: 13 }); await sleep(300)
    await app.send('Input.insertText', { text: MD.replace(/\n/g, eol) }); await sleep(600)
    const doc = await blocks()
    for (const line of ['heading:第一部分', 'heading:小节 / 说明（先看）', '    paragraph:加粗的名字（括号）——后面的话', '        paragraph:子项乙：AB12-C3', 'code_block:let a = 1', '  paragraph:引用']) assert.ok(doc.includes(line), `block ${JSON.stringify(line)} in ${JSON.stringify(doc, null, 1)}`)
    // One marked line on an empty line; the same inside a text is typing.
    assert.ok(await caretAfter('结束。'))
    await pressKey(app.send, { key: 'Enter', code: 'Enter', keyCode: 13 }); await sleep(300)
    await app.send('Input.insertText', { text: '## 一行标题' }); await sleep(400)
    assert.ok((await blocks()).includes('heading:一行标题'), 'one line with a marker on an empty line')
    assert.ok(await caretAfter('第一段'))
    await app.send('Input.insertText', { text: '# 不是标题' }); await sleep(400)
    assert.ok((await blocks()).includes('paragraph:第一段# 不是标题。'), 'inside a text it is text')
    assert.equal(await failure(), 'null', `no pause (${eolName})`)
    const before = await blocks()
    await save()
    const saved = await readFile(file, 'utf8')
    assert.ok(saved.includes(MD.replace(/\n/g, eol)), `the Markdown is in the file as it was (${eolName}): ${saved}`)
    assert.ok(!saved.includes('\\') && !saved.includes('\u200b'), 'no backslash, no invisible character')
    await stopBuiltElectron(app); app = null
    await open(file)
    assert.deepEqual(await blocks(), before, `Markdown input: a cold reopen reads the same (${eolName})`)
    await stopBuiltElectron(app); app = null
    console.log(`ok   Markdown typed in as one input is pasted (${eolName})`)
  }
  console.log('PASS multi-line input: text with line breaks in one insertText (voice input) goes in line by line, each break an Enter — paragraph, list / task / comment in a list item, quote, heading, table cell; nothing on screen that the document lacks; no pause; cold reopen; LF + CRLF')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
