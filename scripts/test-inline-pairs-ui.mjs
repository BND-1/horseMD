// Inline Markdown renders the same however it was typed (user report
// 2026-12-12, editor-inline-pairs.js). Real editor, real keys, mouse and IME.
//   1. every syntax × the order its characters were typed in × the way the
//      caret leaves it: the editor shows what reading the same Markdown gives,
//      and text typed next is outside it;
//   2. typed in order, what no input rule covered (bold around code, `_` in
//      bold, links, images) or converted wrongly (`2 * 3 * 4`);
//   3. caret still inside: styled, delimiters shown; inline code at once;
//   4. an IME composes inside a pair: nothing moves until the word is in;
//   5. undo gives the characters back, and they stay as they are;
//   6. in a heading, list, quote, table cell; literal text of the file is
//      left alone; a save with the caret inside; the file, reopened, is the
//      same document.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { MOD_MODIFIER, pressKey } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-inline-pairs-'))
const file = join(root, 'pairs.md')
const SOURCE = `# 标题

- 列表

> 引用

| 头一 | 头二 |
| :-- | --- |
| 格 | b |

字面 \\*星\\* 与 \\\`码\\\` 与 \\[文](x.md) 尾

1\\*2 与 3\\*4

打字处

试验处
`
await writeFile(file, SOURCE)
const port = 29600 + process.pid % 300
const editor = "[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)"
const warning = /检测到富文本与源码不一致|保存已暂停|原文件未被覆盖|无法安全映射/
let app
const start = async (profile) => {
  app = await launchBuiltElectron({ profileDir: join(root, profile), port, appArgs: [file, '--horsemd-input-trace'] })
  await app.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await until(() => app.evaluate(`(${editor})?.dataset.horsemdReady === 'true' && !!globalThis.__hmSourceReprintHarness`).catch(() => false), 'editor did not open')
  await sleep(500)
}
const until = async (fn, label, tries = 100) => { for (let i = 0; i < tries; i += 1) { const value = await fn(); if (value) return value; await sleep(60) } throw new Error(label) }
const ev = (expression) => app.evaluate(expression)
const key = async (name, modifiers = 0) => { await pressKey(app.send, { key: name, modifiers }); await sleep(12) }
const times = async (name, count) => { for (let i = 0; i < count; i += 1) await key(name) }
const type = async (text) => {
  for (const char of text) {
    await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: char, text: char })
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: char })
    await sleep(10)
  }
}
const ime = async (keys, commit) => {
  for (let i = 1; i <= keys.length; i += 1) {
    await app.send('Input.imeSetComposition', { text: keys.slice(0, i), selectionStart: i, selectionEnd: i })
    await sleep(60)
  }
  await app.send('Input.insertText', { text: commit })
  await sleep(260)
}
// What a block holds, as text with its marks; the same for a parse of `raw`.
const SIGNATURE = `((block) => {
  const runs = []
  block.forEach((node) => {
    const marks = node.marks.map((m) => m.type.name + (m.attrs.href ? '(' + m.attrs.href + ')' : '') + (m.attrs.tag || '')).sort().join('+')
    const text = node.text ?? '<' + node.type.name + ' ' + (node.attrs.src || node.attrs.value || '') + '>'
    const last = runs.at(-1)
    if (last && last[0] === marks) last[1] += text
    else runs.push([marks, text])
  })
  return block.type.name + (block.attrs.src ? ' ' + block.attrs.src : '') + ': ' + runs.map(([marks, text]) => (marks ? '{' + marks + '}' : '') + '[' + text + ']').join('')
})`
const read = (raw) => ev(`(${SIGNATURE})(globalThis.__hmSourceReprintHarness.parse(${JSON.stringify(raw)}).firstChild)`)
const live = () => ev(`(() => { const v = globalThis.__hmSourceReprintHarness.view(); let last; v.state.doc.forEach((node) => { if (node.childCount || node.type.name === 'image-block') last = node }); return (${SIGNATURE})(last) })()`)
const caret = () => ev(`globalThis.__hmSourceReprintHarness.view().state.selection.$from.parentOffset`)
// An empty last paragraph with the caret in it.
const fresh = async () => {
  await ev(`(() => {
    const v = globalThis.__hmSourceReprintHarness.view()
    let from = 0
    v.state.doc.forEach((node, offset) => { if (!from && node.textContent.startsWith('打字处')) from = offset + node.nodeSize })
    const tr = v.state.tr.replaceWith(from, v.state.doc.content.size, v.state.schema.nodes.paragraph.create())
    const { TextSelection } = { TextSelection: v.state.selection.constructor }
    tr.setSelection(TextSelection.near ? TextSelection.near(tr.doc.resolve(from + 1)) : TextSelection.create(tr.doc, from + 1)).setStoredMarks([])
    v.focus(); v.dispatch(tr)
    return true
  })()`)
  await sleep(30)
}
const caretIn = async (text, at = 'end') => {
  await ev(`(() => {
    const v = globalThis.__hmSourceReprintHarness.view()
    let pos = -1
    v.state.doc.descendants((node, p) => { if (pos < 0 && node.isTextblock && node.textContent.startsWith(${JSON.stringify(text)})) pos = p + 1 + (${JSON.stringify(at)} === 'end' ? node.content.size : ${Number(at) || 0}) })
    if (pos < 0) throw new Error('no block ' + ${JSON.stringify(text)})
    v.focus(); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(pos))))
    return true
  })()`)
  await sleep(40)
}
const save = async () => {
  await until(() => ev("(() => { const b = document.querySelector('.hm-save-fab'); b?.click(); return Boolean(b) })()"), 'no save button (the tab is not dirty)')
  await until(() => ev("!document.querySelector('.hm-save-fab')"), 'not saved')
  assert.doesNotMatch(await ev('document.body.innerText'), warning)
  return readFile(file, 'utf8')
}
let checks = 0
const same = async (raw, note) => {
  const expected = await read(raw)
  let got
  // A click is read back asynchronously.
  for (let i = 0; i < 30; i += 1) { got = await live(); if (got === expected) break; await sleep(40) }
  assert.equal(got, expected, `${raw} — ${note}`)
  checks += 1
}

const SYNTAX = [
  ['`', 'perf', '`'], ['**', '粗体', '**'], ['__', 'bold', '__'], ['*', 'it', '*'], ['_', 'it', '_'], ['***', 'both', '***'], ['~~', 'del', '~~'],
  ['==', 'hi', '=='], ['$', 'x^2', '$'], ['[', '文字', '](https://a.cn)'], ['<u>', 'un', '</u>'], ['<kbd>', 'K', '</kbd>'], ['**', 'a_b', '**']
]
const ORDERS = {
  // Both delimiters, then the text between them.
  middle: async (open, text, close) => { await type(`前 ${open}${close}`); await times('ArrowLeft', close.length); await type(text) },
  // The opening delimiter last.
  opening: async (open, text, close) => { await type(`前 ${text}${close}`); await times('ArrowLeft', text.length + close.length); await type(open) },
  // A blank kept them apart.
  blank: async (open, text, close) => { await type(`前 ${open}${text} ${close}`); await times('ArrowLeft', close.length); await key('Backspace') },
  // Pasted between them.
  paste: async (open, text, close) => {
    await type(`前 ${open}${close}`); await times('ArrowLeft', close.length)
    await ev(`(() => { const data = new DataTransfer(); data.setData('text/plain', ${JSON.stringify(text)}); (${editor}).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return true })()`)
  }
}
const LEAVES = {
  right: () => times('ArrowRight', 22),
  end: () => key('End'),
  enter: async () => { await key('End'); await key('Enter') },
  click: async () => {
    const point = await ev(`(() => { const r = [...(${editor}).querySelectorAll('p')].find((p) => p.textContent.startsWith('打字处')).getBoundingClientRect(); return { x: r.left + 6, y: r.top + r.height / 2 } })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point })
  }
}

try {
  await start('profile')

  // 1.
  for (const [open, text, close] of SYNTAX) {
    const raw = `前 ${open}${text}${close}`
    for (const [order, fill] of Object.entries(ORDERS)) {
      // `<kbd>K </kbd>` is a key with a blank in it, `$x $` a formula.
      if (order === 'blank' && /^[<$[`]/.test(open)) continue
      for (const [leave, go] of Object.entries(LEAVES)) {
        await fresh()
        await fill(open, text, close)
        await go()
        await same(raw, `${order}, left by ${leave}`)
        if (leave === 'right' || leave === 'end') {
          await type('z')
          const after = await live()
          assert.ok(after.endsWith('[z]') || after.endsWith('>z]'), `${raw} — ${order}, ${leave}: text typed next is outside: ${after}`)
        }
      }
    }
  }

  // 2.
  for (const raw of ['前 **用 `npm` 装** 后', '前 **a_b** 后', '前 __a_b__ 后', '前 ___both___ 后', '前 *斜 **粗** 体* 后', 'Note:**重点** 后', 'the **b**old', '前 [文字](https://a.cn) 后', '前 [**粗** 字](a.md "题") 后', '前 ![图](p.png) 后',
    '前 [字](我的 笔记.md) 后', '2 * 3 * 4', '前 ** b ** 后', '前 ~~ b ~~ 后', '前 *it* 与 _it_ 与 **粗体** 与 `码` 与 ~~del~~ 与 ==hi== 与 $x^2$。', '价 $3，1~2天', 'snake_case_name', 'a `x`y`z` b']) {
    await fresh()
    await type(raw)
    await same(raw, 'typed in order')
  }
  // Left as typed: a link with no address yet, a path.
  for (const raw of ['[x]()', 'src/**/foo/**']) { await fresh(); await type(raw); assert.equal(await live(), `paragraph: [${raw}]`) }
  // A picture alone on its line is the block it reopens as; the caret goes on below.
  await fresh()
  await type('![图](p.png)')
  await until(async () => (await live()) === 'image-block p.png: ', 'the typed image did not become a block')
  await sleep(150)
  await type('下')
  assert.equal(await live(), 'paragraph: [下]')

  // 3.
  await fresh()
  await ORDERS.middle('**', '粗体', '**')
  const look = await ev(`(() => { const p = (${editor}).lastElementChild; const s = p.querySelector('.hm-pair-strong'); return { text: p.textContent, styled: s?.textContent, weight: s && getComputedStyle(s).fontWeight, delimiters: [...p.querySelectorAll('.hm-pair-delimiter')].map((n) => n.textContent).join(' ') } })()`)
  assert.deepEqual(look, { text: '前 **粗体**', styled: '粗体', weight: '700', delimiters: '** **' })
  await fresh()
  await ORDERS.middle('`', 'perf', '`')
  assert.equal(await live(), await read('前 `perf`'), 'inline code is made while the caret is in it')
  await type(' stat')
  await same('前 `perf stat`', 'typing goes on inside the code')
  await key('ArrowRight'); await type(' 后')
  await same('前 `perf stat` 后', '→ leaves the code')
  await fresh()
  await ORDERS.opening('`', 'perf', '`')
  await type('x')
  await same('前 `xperf`', 'the opening backtick typed last: the caret is inside')

  // 4.
  await fresh()
  await type('前 ****'); await times('ArrowLeft', 2)
  await ime('cuti', '粗体')
  assert.equal(await live(), 'paragraph: [前 **粗体**]')
  await ime('zi', '字')
  await key('End')
  await same('前 **粗体字**', 'two words composed inside')
  await fresh()
  await type('前 ``'); await times('ArrowLeft', 1)
  await ime('ma', '码')
  await same('前 `码`', 'a word composed between backticks')
  await ime('zi', '字')
  await same('前 `码字`', 'the next one goes inside too')
  await key('ArrowRight'); await ime('hou', '后')
  await same('前 `码字`后', 'and after → outside')
  await fresh()
  await type('前 ****'); await times('ArrowLeft', 2)
  await app.send('Input.imeSetComposition', { text: 'cu', selectionStart: 2, selectionEnd: 2 }); await sleep(80)
  await app.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 }); await sleep(260)
  await key('End')
  assert.equal(await live(), 'paragraph: [前 ****]', 'a cancelled word leaves the delimiters')

  // 5.
  await fresh()
  await ORDERS.middle('**', '粗体', '**')
  await sleep(700)
  await key('End')
  await same('前 **粗体**', 'before undo')
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: MOD_MODIFIER }); await sleep(120)
  assert.equal(await live(), 'paragraph: [前 **粗体**]', 'undo gives the characters back')
  await times('ArrowLeft', 2); await type('字'); await key('End'); await sleep(60)
  assert.equal(await live(), 'paragraph: [前 **粗体字**]', 'and they stay as they are')

  // 6.
  await fresh()
  await type('末')
  for (const [block, open, text, close] of [['标题', '**', '粗', '**'], ['列表', '`', 'ls -l', '`'], ['引用', '==', '亮', '=='], ['格', '[', 'a|b', '](x.md)'], ['打字处', '*', '斜', '*']]) {
    await caretIn(block)
    await type(` ${open}${close}`); await times('ArrowLeft', close.length); await type(text); await key('End')
  }
  // Typing beside and inside literal text of the file, then away from it.
  await caretIn('字面', 5); await type('月')
  await caretIn('1*2', 'end'); await type('*5')
  await key('ArrowLeft')
  // A save with the caret inside a pair.
  await caretIn('末'); await type(' ****'); await times('ArrowLeft', 2); await type('存')
  const saved = await save()
  assert.equal(saved, `# 标题 **粗**

- 列表 \`ls -l\`

> 引用 ==亮==

| 头一 | 头二 |
| :-- | --- |
| 格 [a\\|b](x.md) | b |

字面 \\*星月\\* 与 \\\`码\\\` 与 \\[文](x.md) 尾

1\\*2 与 3*4*5

打字处 *斜*

末 **存**
`)
  await type('档'); await key('ArrowRight')
  assert.equal(await live(), await read('末 **存档**'), 'typing goes on in bold after the save')
  assert.equal((await save()).endsWith('末 **存档**\n'), true)
  // The source view with the caret inside a pair: what a save writes (it showed
  // `\\==源\\==`), and the same document back in rich mode.
  await type(' ===='); await times('ArrowLeft', 2); await type('源')
  const toggleSource = () => ev("(() => { const b = [...document.querySelectorAll('.status-btn')].find((n) => n.offsetParent && /源码|Source|Ctrl\\+\\/|⌘\\//.test(n.title || n.textContent || '')); b?.click(); return Boolean(b) })()")
  const sourceText = () => ev("[...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)?.value ?? null")
  assert.ok(await toggleSource())
  const shown = await until(sourceText, 'no source view')
  assert.ok(shown.endsWith('末 **存档 ==源==**\n'), shown.slice(-40))
  assert.ok(await toggleSource())
  await until(async () => (await sourceText()) === null, 'still in source mode')
  assert.equal(await live(), await read('末 **存档 ==源==**'), 'back in rich mode')
  assert.equal(await save(), shown, 'saved as the source view showed it')
  assert.doesNotMatch(await ev('document.body.innerText'), warning)
  const before = await ev(`JSON.stringify(globalThis.__hmSourceReprintHarness.view().state.doc.toJSON())`)
  await stopBuiltElectron(app)
  await start('profile2')
  assert.equal(await ev(`JSON.stringify(globalThis.__hmSourceReprintHarness.view().state.doc.toJSON())`), before, 'the reopened file is the same document')
  console.log(`PASS inline Markdown: ${checks} typed results equal what reading the Markdown gives, IME, undo, literal text, save inside, reopen`)
} finally {
  await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true })
}
