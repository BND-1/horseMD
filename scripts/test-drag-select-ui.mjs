// Selecting across code blocks and tables with the mouse (user report
// 2026-12-12: pressed above a code block, released below a table, only the
// code was selected). editor-drag-select.js + editor-block-range.js, with real
// mouse, key and IME input:
//   1. a drag from / to text, code, table, picture, formula, divider, raw HTML,
//      the gaps between them, both ways: whole blocks,
//      the same while dragging and after the release, tinted;
//   2. a drag that stays in one block is what it always was;
//   3. Backspace, typing, IME, Enter, cut, paste replace the blocks; the
//      clipboard has all of them; undo brings them back;
//   4. a right-click on it keeps it; dragging it, or a picture, moves it;
//   5. over a folded section; double click + drag; back into the block it started in; the page's
//      edge scrolls; reading mode.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { MOD_MODIFIER, pressKey } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-drag-select-'))
const CODE = '```shell\nperf stat -e cycles\n\nelapsed 1.003 s\n```'
const TABLE = '| 事件 | 结果 |\n| ---- | ---- |\n| cycles | 11 |\n| instr |  |'
const REST = `![图](p.svg)

- 项目 one

  \`\`\`js
  let a = 1
  \`\`\`

  | a | b |
  | --- | --- |
  | 1 | 2 |

***

<div>网页块</div>

$$
x^2
$$

结尾一段 end
`
const SOURCE = `上面一段 above\n\n${CODE}\n\n${TABLE}\n\n中间一段 middle\n\n${REST}`
const file = join(root, 'a.md')
await writeFile(file, SOURCE)
await writeFile(join(root, 'p.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><rect width="200" height="60" fill="#789"/></svg>')
const folded = join(root, 'folded.md')
await writeFile(folded, '上面一段 above\n\n## 折叠的\n\n里面一段 inner\n\n```js\nlet hidden = 1\n```\n\n## 下一个\n\n```shell\nperf stat\n```\n\n结尾一段 end\n')
const long = join(root, 'long.md')
await writeFile(long, Array.from({ length: 50 }, (_, i) => `段落 ${i}\n\n\`\`\`js\nlet a${i} = 1\n\`\`\`\n\n| h${i} | k |\n| --- | --- |\n| v${i} |  |\n`).join('\n'))

const port = 29200 + process.pid % 300
const editor = "[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)"
const H = 'globalThis.__hmSourceReprintHarness'
let app
let send
let ev
const until = async (fn, label) => { for (let i = 0; i < 120; i += 1) { const value = await fn(); if (value) return value; await sleep(60) } throw new Error(label) }
const open = async (path, height) => {
  if (app) await stopBuiltElectron(app)
  app = await launchBuiltElectron({ profileDir: await mkdtemp(join(root, 'profile-')), port, appArgs: [path, '--horsemd-input-trace'] })
  send = app.send
  ev = app.evaluate
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Emulation.setDeviceMetricsOverride', { width: 1180, height, deviceScaleFactor: 1, mobile: false })
  await until(() => ev(`(${editor})?.dataset.horsemdReady === 'true' && !!${H}`).catch(() => false), 'editor did not open')
  await sleep(900)
  await ev(`(() => {
    globalThis.__clip = null
    for (const type of ['copy', 'cut']) window.addEventListener(type, (event) => {
      const got = globalThis.__clip = {}
      const set = event.clipboardData.setData.bind(event.clipboardData)
      event.clipboardData.setData = (kind, value) => { got[kind.split('/')[1]] = value; return set(kind, value) }
    }, true)
    return true
  })()`)
}
const mouse = (type, [x, y], extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra })
// A place: 'code' (a spot of SPOTS), or a selector / "text with @fx,fy (parts of the
// box) or +x,y (pixels from its top left corner).
const SPOTS = {
  above: '"上面一段+20,12', gap: '.milkdown-code-block+60,-6', toolbar: '.milkdown-code-block+260,14',
  code: '.cm-line+50,8', code3: '.cm-line#2+60,8', cell: '"cycles+20,14', emptyCell: '"instr@1.5,0.5', beside: 'table+420,60', belowTable: 'table@0.5,1+300,12',
  middle: '"中间一段+20,12', image: '.milkdown-image-block@0.5,0.4', item: '"项目+20,12', itemCode: 'li .cm-line+30,8', itemTable: 'li table+20,50',
  hr: 'hr@0.5,0.5', html: '.hm-html-block+30,10', math: '.preview-panel@0.5,0.5', end: '"结尾一段+20,12', below: '"结尾一段+300,60'
}
const at = (name) => ev(`(() => {
  const [, what, index, fx, fy, dx, dy] = ${JSON.stringify(SPOTS[name] || name)}.match(/^(.*?)(?:#(\\d+))?(?:@([\\d.]+),([\\d.]+))?(?:\\+(-?[\\d.]+),(-?[\\d.]+))?$/)
  const root = ${editor}
  const list = what[0] === '"' ? [...root.querySelectorAll('p, td, th')].filter((n) => n.offsetHeight && n.textContent.startsWith(what.slice(1))) : [...root.querySelectorAll(what)].filter((n) => n.getBoundingClientRect().height)
  const box = list[Number(index || 0)].getBoundingClientRect()
  const centred = fx == null && dx == null
  return [box.left + box.width * Number(fx ?? (centred ? 0.5 : 0)) + Number(dx || 0), box.top + box.height * Number(fy ?? (centred ? 0.5 : 0)) + Number(dy || 0)]
})()`)
const state = () => ev(`(() => {
  const view = ${H}.view()
  const { selection, doc } = view.state
  const { from, to } = selection
  const found = []
  doc.descendants((node, pos, parent) => {
    if (node.isInline || !(node.isTextblock || node.isLeaf)) return !node.isInline
    const start = node.isLeaf ? pos : pos + 1
    const end = node.isLeaf ? pos + 1 : pos + node.nodeSize - 1
    const name = node.isLeaf ? node.type.name.replace('-block', '') : node.type.name === 'code_block' ? 'code:' + node.textContent.slice(0, 4) : parent.type.name.startsWith('table_') ? 'cell:' + node.textContent : node.firstChild?.type.name === 'html' ? 'html' : node.textContent.slice(0, 4)
    if (!selection.empty && (to > start && from < end || from <= start && to >= end)) found.push(name + (from <= start && to >= end ? '' : '~'))
    return false
  })
  return { kind: selection.constructor.name.replace(/\\d+\$/, ''), blocks: found.join(' ').replace(/(段) +$/, '$1'), tint: [...view.dom.querySelectorAll('.hm-in-range')].map((n) => n.className.match(/milkdown-(\\w+)-block/)[1]).join(' '), focus: view.hasFocus(), dom: !getSelection().isCollapsed, text: String(getSelection()), from, to, before: selection.$from.parent.textContent.slice(0, selection.$from.parentOffset), rest: selection.$to.parent.textContent.slice(selection.$to.parentOffset) }
})()`)
const drag = async (from, to, { clicks = 1, through = [], hold = 0, wait = 0 } = {}) => {
  const path = [await at(from)]
  for (const place of [...through, to]) path.push(await at(place))
  await mouse('mouseMoved', path[0], { button: 'none', buttons: 0 })
  for (let i = 1; i <= clicks; i += 1) {
    await mouse('mousePressed', path[0], { clickCount: i })
    if (i < clicks) await mouse('mouseReleased', path[0], { clickCount: i })
  }
  await sleep(wait)
  if (hold) { await sleep(hold); await mouse('mouseMoved', [path[0][0] + 4, path[0][1]]); await sleep(60) }
  for (let leg = 1; leg < path.length; leg += 1) {
    const [a, b] = [path[leg - 1], path[leg]]
    for (let i = 1; i <= 10; i += 1) { await mouse('mouseMoved', [a[0] + (b[0] - a[0]) * i / 10, a[1] + (b[1] - a[1]) * i / 10], { clickCount: clicks }); await sleep(16) }
    await sleep(40)
  }
  const during = await state()
  await mouse('mouseReleased', path.at(-1), { clickCount: clicks })
  await sleep(160)
  return { during, after: await state() }
}
const key = async (name, code = name, modifiers = 0) => { await pressKey(send, { key: name, code, modifiers }); await sleep(90) }
// As a key press would: a slow (covered) window draws one frame a second, and
// after such a drag the browser no longer takes a script's cut for the user's.
const command = async (name) => { const { result } = await send('Runtime.evaluate', { expression: `document.execCommand('${name}')`, userGesture: true }); assert.notEqual(result?.value ?? result?.result?.value, false, `${name} is available`) }
const type = async (text) => { for (const char of text) { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: char, text: char }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: char }); await sleep(12) } await sleep(60) }
const ime = async (keys, commit) => {
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'KeyZ', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 })
  for (let i = 1; i <= keys.length; i += 1) { await send('Input.imeSetComposition', { text: keys.slice(0, i), selectionStart: i, selectionEnd: i }); await sleep(60) }
  await send('Input.insertText', { text: commit })
  await sleep(240)
}
// Table padding and an empty line's spelling aside.
const tidy = (text) => text.replace(/ +\|/g, ' |').replace(/-+(?= \|)/g, '-').replace(/<br \/>\n\n/g, '')
const markdown = async () => tidy(await ev(`${H}.serialize(${H}.liveDoc())`))
let original
const undoAll = async () => {
  for (let i = 0; i < 6 && (await markdown()) !== original; i += 1) await key('z', 'KeyZ', MOD_MODIFIER)
  assert.equal(await markdown(), original, 'undo gives the document back')
}
const away = async () => { const point = await at('"结尾一段+300,12'); await mouse('mousePressed', point); await mouse('mouseReleased', point); await sleep(420) }
let checks = 0

try {
  await open(file, 1500)
  original = await markdown()

  // 1.
  const [C, T, M, I, L, E] = ['code:perf', 'cell:事件 cell:结果 cell:cycles cell:11 cell:instr cell:', '中间一段', 'image', '项目 o code:let  cell:a cell:b cell:1 cell:2', '结尾一段']
  const ALL = `${C} ${T} ${M} ${I} ${L} hr html code:x^2`
  const cases = [
    ['gap', 'belowTable', `${C} ${T}`], ['toolbar', 'belowTable', `${C} ${T}`], ['code', 'belowTable', `${C} ${T}`], ['code3', 'cell', `${C} ${T}`],
    ['code', 'emptyCell', `${C} ${T}`], ['code3', 'above', `上面一段~ ${C}`], ['code3', 'gap', C], ['code', 'middle', `${C} ${T} ${M}~`], ['above', 'code3', `上面一段~ ${C}`], ['above', 'belowTable', `上面一段~ ${C} ${T}`],
    ['cell', 'code', `${C} ${T}`], ['cell', 'above', `上面一段~ ${C} ${T}`], ['cell', 'middle', `${T} ${M}~`], ['belowTable', 'gap', `${C} ${T}`], ['belowTable', 'code3', `${C} ${T}`], ['middle', 'cell', `${T} ${M}~`], ['middle', 'code', `${C} ${T} ${M}~`],
    ['middle', 'image', `${M}~ ${I}`], ['end', 'image', `${I} ${L} hr html code:x^2 ${E}~`], ['end', 'code', `${ALL} ${E}~`], ['code', 'end', `${ALL} ${E}~`], ['below', 'code', `${ALL} ${E}`], ['below', 'above', `上面一段~ ${ALL} ${E}`],
    ['itemCode', 'itemTable', 'code:let  cell:a cell:b cell:1 cell:2'], ['itemCode', 'item', '项目 o~ code:let '], ['itemTable', 'middle', `${M}~ ${I} ${L}`], ['cell', 'itemCode', `${T} ${M} ${I} 项目 o code:let `],
    ['end', 'hr', `hr html code:x^2 ${E}~`], ['end', 'html', `html code:x^2 ${E}~`], ['end', 'math', `code:x^2 ${E}~`], ['math', 'end', `code:x^2 ${E}~`], ['math', 'html', 'html code:x^2']
  ]
  for (const [from, to, expected] of cases) {
    const { during, after } = await drag(from, to)
    const label = `${from} → ${to}`
    assert.equal(after.blocks, expected, label)
    assert.deepEqual([during.blocks, during.from, during.to], [after.blocks, after.from, after.to], `${label}: the same while dragging`)
    // All of one block's code is a selection in its own editor.
    const own = expected === C
    assert.ok(after.kind === 'TextSelection' && after.focus === !own && after.dom, `${label}: the document has the selection and the focus`)
    const tint = own ? '' : expected.split(' ').filter((name) => /^code:|^image|^cell:(事件|a)$/.test(name)).map((name) => name.replace(/:.*/, '').replace('cell', 'table')).join(' ')
    assert.equal(after.tint, tint, `${label}: tinted blocks`)
    await sleep(120)
    assert.equal((await state()).blocks, expected, `${label}: it stays`)
    checks += 1
    await away()
    assert.equal((await state()).tint, '', 'a click takes the tint away')
  }

  // The selection covers the place of the press: to Chromium a press on selected
  // text, and it began to drag that text — at once on Windows, on macOS when the
  // button had been down for a moment before the first move.
  for (const [from, to, expected] of [['"上面一段+20,12', 'belowTable', `上面一段~ ${C} ${T}`], ['"中间一段+22,12', 'code', `${C} ${T} ${M}~`], ['"结尾一段+20,12', 'image', `${I} ${L} hr html code:x^2 ${E}~`],
    // In a cell the table cancels that drag itself (editor-table-cell-drag.js).
    ['cell', 'middle', `${T} ${M}~`], ['cell', 'above', `上面一段~ ${C} ${T}`]]) {
    const { after } = await drag(from, to, { wait: 400 })
    assert.equal(after.blocks, expected, `${from} → ${to}, after a moment`)
    await away()
  }

  await undoAll() // the press below the text added an empty line

  // 2.
  let { after } = await drag('code', 'code3')
  assert.match(after.text.replace(/\s+/g, ' '), /cycles elaps/, 'inside the code: its own selection')
  assert.equal(after.tint, '')
  await away();
  ({ after } = await drag('"cycles+20,14', '"11+20,14'))
  assert.equal(after.kind, 'CellSelection', 'across cells: cells')
  await away();
  ({ after } = await drag('"上面一段+2,12', '"上面一段+40,12'))
  assert.equal(after.kind + after.tint, 'TextSelection')
  assert.ok(after.text.length > 0 && after.text.length < 8, 'in a line: some of its text')
  await away()

  // 3.
  const head = '上面一段 above'
  const tail = `中间一段 middle\n\n${REST}`
  const edits = {
    Backspace: ['', () => key('Backspace')],
    Delete: ['', () => key('Delete')],
    Enter: ['', () => key('Enter')],
    typing: ['new', () => type('new')],
    IME: ['新字', async () => { await ime('xin', '新'); await ime('zi', '字') }],
    cut: ['', () => command('cut')],
    paste: ['贴上', () => ev(`(() => { const data = new DataTransfer(); data.setData('text/plain', '贴上'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); return true })()`)]
  }
  for (const [name, [left, edit]] of Object.entries(edits)) {
    for (const [from, to] of [['gap', 'belowTable'], ['cell', 'code'], ['above', 'belowTable'], ['code', 'middle']]) {
      const { after: { before, rest } } = await drag(from, to)
      await edit()
      await sleep(80)
      // What is left of the text above and below, each its own paragraph.
      const start = from === 'above' ? `${before}${left}` : [head, to === 'middle' ? '' : left].filter(Boolean).join('\n\n')
      const end = to === 'middle' ? `${left}${rest}\n\n${REST}` : tail
      assert.equal(await markdown(), tidy(`${start}\n\n${end}`), `${name} on ${from} → ${to}`)
      await undoAll()
      await away()
      checks += 1
    }
  }
  // The clipboard: all of the blocks, in every flavour.
  await drag('gap', 'belowTable')
  await command('copy')
  const clip = await ev('globalThis.__clip')
  assert.equal(tidy(clip.markdown), tidy(`${CODE}\n\n${TABLE}\n`))
  assert.equal(clip.plain.replace(/\n+/g, '\n').trim(), 'perf stat -e cycles\nelapsed 1.003 s\n事件\t结果\ncycles\t11\ninstr')
  assert.match(clip.html, /<pre[^>]*data-language="shell"[\s\S]*elapsed 1\.003 s[\s\S]*<table[\s\S]*instr/)
  await away()
  // From text to text too: the code, not the editor around it (its buttons'
  // words and line numbers were pasted with it).
  await drag('above', 'middle')
  await command('copy')
  const across = await ev('globalThis.__clip')
  assert.match(across.plain, /above\n+perf stat -e cycles\n\nelapsed 1\.003 s\n+事件\t结果\ncycles\t11\ninstr/)
  assert.match(across.html, /above<\/p><pre[^>]*data-language="shell"[^>]*><code[^>]*>perf stat -e cycles\n\nelapsed 1\.003 s<\/code><\/pre>/)
  assert.doesNotMatch(across.html + across.plain, /<button|复制|折叠代码/)
  await away()

  // 4.
  for (const place of ['code', 'cell', '"中间一段+4,12']) {
    await drag('code', 'middle')
    const before = await state()
    const point = await at(place)
    await mouse('mousePressed', point, { button: 'right', buttons: 2 })
    await mouse('mouseReleased', point, { button: 'right' })
    await until(() => ev(`!!document.querySelector('[data-context-copy]')`), 'no context menu')
    const open = await state()
    assert.deepEqual([open.from, open.to, open.tint], [before.from, before.to, before.tint], `a right-click on ${place} keeps the selection`)
    await ev(`document.querySelector('[data-context-copy]').click()`)
    await sleep(200)
    assert.ok((await ev('globalThis.__clip.markdown')).startsWith('```shell\nperf stat'), `复制 from the menu on ${place}`)
    await away()
  }
  // The picture moves: no second copy of its file.
  await drag('image', '"上面一段+2,20')
  await sleep(300)
  assert.ok((await markdown()).startsWith(tidy(`![图](p.svg)\n\n${head}`)), 'a dragged picture moves')
  assert.equal((await markdown()).split('p.svg').length, 2)
  assert.equal(existsSync(join(root, 'assets')), false, 'no copy in the image folder')
  await undoAll()
  await away()
  // The selection, dragged by its text (macOS drags text after a short hold).
  await drag('"中间一段+66,12', 'code')
  await drag('"中间一段+6,12', '"结尾一段+300,12', { hold: 300 })
  await sleep(300)
  const moved = await markdown()
  assert.ok(moved.startsWith(`${head}\n\n`) && moved.indexOf('perf stat') > moved.indexOf('x^2') && moved.indexOf('cycles | 11') > moved.indexOf('perf stat') && moved.split('perf stat').length === 2, `the blocks moved below: ${moved}`)
  await undoAll()
  await away();

  // 5.
  ({ after } = await drag('above', 'code', { clicks: 2 }))
  assert.equal(after.blocks, `上面一段${after.from === 1 ? '' : '~'} ${C}`, 'a double click: from the word')
  assert.ok(after.from < 5 && after.from !== 3)
  await away();
  ({ after } = await drag('middle', 'cell', { clicks: 3 }))
  assert.equal(after.blocks, `${T} ${M}`, 'a triple click: all of the paragraph')
  await away();
  ({ after } = await drag('code', 'code3', { through: ['middle'] }))
  assert.equal(after.tint, '')
  assert.match(after.text, /elapse|\w{2}/, 'back in the code it started in: its own selection')
  await away();
  ({ after } = await drag('cell', '"11+20,14', { through: ['middle'] }))
  assert.ok(after.kind === 'CellSelection' || !after.blocks.includes(M), `back in the table: ${JSON.stringify(after)}`)
  await away()
  assert.equal(await readFile(file, 'utf8'), SOURCE, 'nothing was written')

  // Reading mode: selecting and copying work, keys do nothing.
  await key('r', 'KeyR', MOD_MODIFIER | 8)
  await sleep(400);
  ({ after } = await drag('gap', 'belowTable'))
  assert.equal(after.blocks, `${C} ${T}`, 'reading mode')
  await command('copy')
  assert.equal(tidy(await ev('globalThis.__clip.markdown')), tidy(`${CODE}\n\n${TABLE}\n`))
  await key('Backspace')
  assert.equal(await markdown(), original)

  // Over a folded section: it stays folded, wherever the pointer passes.
  await open(folded, 1100)
  const hidden = () => ev(`document.querySelectorAll('.hm-fold-hidden').length`)
  const heading = await at('h2+10,12')
  await mouse('mousePressed', heading)
  await mouse('mouseReleased', heading)
  await sleep(450)
  await ev(`${H}.view().dom.dispatchEvent(new CustomEvent('hm-heading-fold', { detail: { action: 'toggle' } }))`)
  await until(hidden, 'the section did not fold')
  for (const [from, to] of [['above', '.cm-line+50,8'], ['.cm-line+50,8', 'above'], ['above', 'h2#1+40,12'], ['end', 'above']]) {
    const { after: over } = await drag(from, to)
    assert.equal(await hidden(), 2, `${from} → ${to}: the fold stays`)
    assert.ok(over.from < 12 && over.blocks.includes('折叠'), `${from} → ${to}: ${over.blocks}`)
    await away()
  }

  await open(long, 760)
  const scroll = () => ev(`(${editor}).closest('.editor-scroll').scrollTop`)
  const box = await ev(`(() => { const r = (${editor}).closest('.editor-scroll').getBoundingClientRect(); return [r.top, r.bottom] })()`)
  const start = await at('.cm-line+50,8')
  await mouse('mousePressed', start)
  for (let i = 1; i <= 8; i += 1) { await mouse('mouseMoved', [start[0], start[1] + (box[1] - 5 - start[1]) * i / 8]); await sleep(16) }
  await until(async () => (await scroll()) > 500, 'the page did not scroll at its edge')
  const far = await state()
  assert.ok(far.tint.split(' ').length > 6 && far.from < 12, 'the selection follows the scrolling page')
  await mouse('mouseMoved', [start[0], (box[0] + box[1]) / 2])
  await sleep(80)
  const still = await scroll()
  await sleep(300)
  assert.equal(await scroll(), still, 'away from the edge it stands still')
  await mouse('mouseReleased', [start[0], (box[0] + box[1]) / 2])
  console.log(`PASS drag selection: ${checks} drags and edits over code, tables, pictures, formulas, dividers and HTML`)
} finally {
  await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true })
}
