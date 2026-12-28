// 插入文档 of a chat answer (user 2026-12-26: "the cursor is not in the text
// and it inserts all the same, I do not know where"), with real clicks:
//   - hovering says where in words and marks the place, changes nothing;
//   - the insert is brought into view, tinted, taken back by 撤销 in one step;
//   - no caret placed → the end; a caret → there, after its block, never over
//     selected text; saved bytes, LF + CRLF; reading mode; source mode;
//   - bubbles as wide as their text, one readable column in a wide panel;
//   - every icon button says what it does.
//   - a large document, whose off-screen heights are guesses, scrolls there too.
// PART=rich-LF | rich-CRLF | source | large | look runs one of them.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { toggleSource } from './lib/code-block-exit-test.mjs'
import { startMockAi } from './lib/mock-ai-server.mjs'

const PARTS = ['rich-LF', 'rich-CRLF', 'source', 'large', 'look']
const only = process.env.PART
const root = await mkdtemp(join(tmpdir(), 'horsemd-ai-insert-'))
const port = 29500 + process.pid % 400
const mod = process.platform === 'darwin' ? 4 : 2
const ai = await startMockAi()
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const source = `[...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)`
let app = null
const js = (code) => app.evaluate(code)
const shot = async (name) => {
  if (!process.env.SHOTS) return
  const answer = await app.send('Page.captureScreenshot')
  await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((answer.result || answer).data, 'base64'))
}
const until = async (code, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  await shot('failed')
  throw new Error(`${what}: ${await js(`JSON.stringify({ tip: document.querySelector('.hm-tip')?.innerText, layer: document.querySelector('.hm-spot-layer:not([hidden])')?.outerHTML, toast: document.querySelector('.hm-toast')?.innerText, focus: document.activeElement?.className, events: window.__hmEvents?.slice(-14), went: ${editor}?.textContent.includes('补充的第一段'), text: ${editor}?.innerText.slice(-80) })`)}`)
}
const move = (point) => app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
const mouse = async (point, count = 1) => {
  await move(point)
  for (let click = 1; click <= count; click += 1) for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: click })
  await sleep(140)
}
const at = async (code, what) => {
  const find = `(() => { const n = ${code}; if (!n) return null; const b = n.getBoundingClientRect(); return b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null })()`
  let point = await until(find, what)
  for (;;) { await sleep(process.platform === 'win32' ? 250 : 40); const now = await until(find, what); if (now.x === point.x && now.y === point.y) return now; point = now }
}
// In front at its middle: the conversation may still be gliding to its end.
const seen = (selector) => `(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) return null; const b = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)) ? n : null })()`
const click = async (selector) => mouse(await at(seen(selector), selector))
const key = async (name, code, modifiers = 0, text) => {
  const vk = name.length === 1 ? name.toUpperCase().charCodeAt(0) : { Enter: 13, Escape: 27 }[name]
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, modifiers, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) })
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers, windowsVirtualKeyCode: vk })
  await sleep(80)
}
const type = async (text) => { await app.send('Input.insertText', { text }); await sleep(100) }
const pointIn = (text, offset = 0) => until(`(() => {
  const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; let i = -1
  while ((n = w.nextNode())) { i = n.data.indexOf(${JSON.stringify(text)}); if (i >= 0) break }
  if (!n) return null
  const r = document.createRange(); r.setStart(n, i + ${offset}); r.setEnd(n, Math.min(n.length, i + ${offset} + 1)); let b = r.getBoundingClientRect()
  if (b.top < 80 || b.bottom > innerHeight - 80) { n.parentElement.scrollIntoView({ block: 'center' }); b = r.getBoundingClientRect() }
  return { x: b.left + 1, y: b.top + b.height / 2 } })()`, `「${text}」`)
const scrollTo = (top) => js(`(() => { const s = ${editor}.closest('.editor-scroll'); s.scrollTop = ${top}; return s.scrollTop })()`)
const text = () => js(`${editor}.innerText`)

let answers = 0
const ask = async (answer) => {
  ai.state.answer = () => answer
  await click('.hm-chat-composer textarea')
  await type('写')
  await key('Enter', 'Enter', 0, '\r')
  answers += 1
  await until(`document.querySelectorAll('.hm-chat-answer[data-state=done]').length === ${answers}`, 'answer')
  await move({ x: 5, y: 5 })
  await sleep(400)
}
const INSERT = '.hm-chat-answer.last [data-chat-insert]'
const layer = `[...document.querySelectorAll('.hm-spot-layer')].find((n) => !n.hidden)`
const hover = async () => {
  await move(await at(seen(INSERT), 'insert button'))
  await until(`${layer}?.dataset.mode === 'preview'`, 'the place is marked')
  await until(`(() => { const n = document.querySelector('.hm-tip'); return n && !n.hidden })()`, 'words')
  return js(`document.querySelector('.hm-tip').innerText`)
}
const markBox = () => js(`(() => { const b = ${layer}.querySelector('.hm-spot-mark').getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right } })()`)
const boxOf = (what) => js(`(() => { const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.data.indexOf(${JSON.stringify(what)}); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${what.length}); const b = r.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right } } } return null })()`)
// Inserted: in view, the tint on exactly that, 撤销 there.
const inserted = async (first) => {
  await click(INSERT)
  await until(`${layer}?.dataset.mode === 'done'`, 'tinted')
  let view, box
  for (const end = Date.now() + 5000; ; await sleep(100)) {
    view = await js(`(() => { const b = ${editor}.closest('.editor-scroll').getBoundingClientRect(); return { top: b.top, bottom: b.bottom } })()`)
    box = await boxOf(first)
    if (box && box.top >= view.top && box.bottom <= view.bottom) break
    if (Date.now() > end) assert.fail(`${first} is out of view: ${JSON.stringify({ box, view })}`)
  }
  await sleep(500) // gliding ends
  box = await boxOf(first)
  const mark = await markBox()
  assert.ok(mark.top <= box.top + 1 && mark.bottom >= box.bottom - 1 && mark.left <= box.left + 1, `the tint is on it: ${JSON.stringify({ mark, box })}`)
  assert.equal(await js(`${editor}.contains(document.activeElement)`), true, 'go on writing in the document')
}
const undo = async (stale = false) => { await click('[data-insert-undo]'); if (!stale) await until(`!${layer}`, 'the tint goes with 撤销', 15000); await sleep(250) }
const save = async (file) => {
  await until(`document.querySelector('.hm-save-fab')`, 'unsaved')
  await js(`document.querySelector('.hm-save-fab').click()`)
  await until(`!document.querySelector('.hm-save-fab')`, 'saved')
  await sleep(250)
  return readFile(file, 'utf8')
}
const start = async (name, files) => {
  answers = 0
  const launch = () => launchBuiltElectron({ profileDir: join(root, name), cleanProfile: false, port, appArgs: files })
  app = await launch()
  await until(`${editor}?.dataset.horsemdReady === 'true'`, 'ready', 60000)
  await js(`window.api.aiSave({ service: 'custom', name: 'Mock', baseUrl: ${JSON.stringify(ai.url)}, model: 'mock', key: 'sk-good' })`)
  await js(`(() => { const k = 'horsemd.settings.v1'; const v = JSON.stringify({ ...JSON.parse(localStorage.getItem(k) || '{}'), aiEnabled: true }); localStorage.setItem(k, v); localStorage.setItem('horsemd.assistant.v1', JSON.stringify({ tab: 'chat', width: 440 })); window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: v })) })()`)
  await until(`document.querySelector('[data-assistant-toggle=chat]')`, 'AI on')
  await sleep(400)
  await click('[data-assistant-toggle=chat]')
  await until(`document.querySelector('.hm-chat-composer textarea')`, 'chat')
  await sleep(300)
  await js(`(window.__hmInsertShownMs = ${process.platform === 'win32' ? 60000 : 0}, true)`)
  // For a failure: what the page saw of the last presses.
  await js(`(() => { window.__hmEvents = []; const t0 = performance.now(); for (const k of ['pointerdown', 'pointerup', 'click', 'pointerover', 'pointerleave', 'scroll', 'blur', 'hm:toast']) window.addEventListener(k, (e) => window.__hmEvents.push([Math.round(performance.now() - t0), k, e.detail?.msg || String(e.target.className?.baseVal ?? e.target.className ?? e.target.nodeName ?? 'window').slice(0, 30)].join(' ')), true) })()`)
}
const stop = async () => { await stopBuiltElectron(app).catch(() => {}); app = null }

const LINES = [
  '# 周末骑行', '', '开头这一段说要去哪里。', '', '第二段说带什么东西。', '',
  '同一段第一行', '同一段第二行', '', '有**加粗的字**，two words 在这里。', '', '> 引用里的话', '',
  '- 带水壶', '- 带雨衣', '- 带干粮', '', '| 时间 | 地点 |', '| --- | --- |', '| 9:00 | 湖边 |', '',
  '```js', 'const a = 1', '```', '', '## 小节标题', '', ...Array.from({ length: 60 }, (_, i) => [`中间第 ${i + 1} 段，凑够好几屏的长度。`, '']).flat(), '最后一段在这里。', ''
]
const BLOCKS = '## 补充\n\n补充的第一段。\n\n1. 甲\n2. 乙'

async function rich(eol) {
  const file = join(root, `rich-${eol.length}.md`)
  const original = LINES.join(eol)
  await writeFile(file, original)
  await start(`rich-${eol.length}`, [file])
  const same = async (why) => { await until(`!document.querySelector('.hm-save-fab')`, why); assert.equal(await readFile(file, 'utf8'), original) }

  // 1. Nobody has put a caret into the document: the end, said beforehand.
  await ask(BLOCKS)
  const before = await text()
  assert.equal(await hover(), '文档里还没有光标，会插入到末尾')
  assert.equal(await text(), before, 'hovering changes nothing')
  await same('hovering does not make it unsaved')
  await move({ x: 5, y: 5 })
  await until(`!${layer} && document.querySelector('.hm-tip').hidden`, 'mark and words go with the pointer')
  await inserted('补充的第一段。')
  await shot(`end-${eol.length}`)
  // (1.6 s only: over by now on the Windows machine.)
  if (process.platform !== 'win32') assert.equal(await js(`document.querySelector('${INSERT}').getAttribute('aria-label')`), '已插入')
  assert.equal(await save(file), original + ['', BLOCKS.split('\n').join(eol), ''].join(eol))
  await undo()
  assert.equal(await save(file), original, 'one 撤销 takes all of it back')

  // 2. A caret: several blocks go exactly there, the paragraph comes apart
  // (user 2026-12-27); at its end below it; one sentence into the text.
  const blocks = BLOCKS.split('\n').join(eol)
  const atEnd = async (what) => { await mouse(await pointIn(what, 1)); await js(`getSelection().modify('move', 'forward', 'lineboundary')`); await sleep(150) }
  await mouse(await pointIn('第二段说带什么', 3))
  await scrollTo(99999)
  await sleep(200)
  assert.equal(await hover(), '插入到光标处，这一段从这里分开（在当前画面上方）')
  await inserted('补充的第一段。')
  await shot(`done-split-${eol.length}`)
  assert.equal(await save(file), original.replace('第二段说', `第二段${eol}${eol}${blocks}${eol}${eol}说`))
  await undo()
  assert.equal(await save(file), original)
  // The mark is a caret at the very letter.
  await mouse(await pointIn('第二段说带什么', 3))
  await hover()
  const splits = await markBox()
  const third = await boxOf('第二段')
  assert.ok(Math.abs(splits.left - third.right) < 4 && splits.top < third.bottom && splits.bottom > third.top, `the caret mark is after 第二段: ${JSON.stringify({ splits, third })}`)
  await shot('hover-split')
  // Every other place in a text, and what the file gets.
  const TIGHT = BLOCKS.split('\n').filter(Boolean).map((line) => `  ${line}`)
  const places = [
    ['between two lines of one paragraph', () => atEnd('同一段第一行'), `第一行${eol}同一段第二行`, `第一行${eol}${eol}${blocks}${eol}${eol}同一段第二行`],
    ['inside bold', async () => mouse(await pointIn('加粗的字', 2)), '**加粗的字**', `**加粗**${eol}${eol}${blocks}${eol}${eol}**的字**`],
    ['between two words', async () => mouse(await pointIn('two words', 4)), 'two words', `two${eol}${eol}${blocks}${eol}${eol}words`],
    ['inside a quote', async () => mouse(await pointIn('引用里的话', 2)), '> 引用里的话', ['> 引用', '>', ...BLOCKS.split('\n').map((line) => `> ${line}`.trimEnd()), '>', '> 里的话'].join(eol)],
    ['the end of a quote: below it', () => atEnd('引用里的话'), '> 引用里的话', `> 引用里的话${eol}${eol}${blocks}`],
    ['the end of the last item: below the list', () => atEnd('带干粮'), '- 带干粮', `- 带干粮${eol}${eol}${blocks}`],
    // An item without blank lines stays one: a heading, a list need none.
    ['the end of an item: in it', () => atEnd('带雨衣'), '- 带雨衣', ['- 带雨衣', ...TIGHT].join(eol)],
    ['inside an item', async () => mouse(await pointIn('带雨衣', 1)), '- 带雨衣', ['- 带', ...TIGHT, '', '  雨衣'].join(eol)]
  ]
  const check = async (list, first) => {
    const wrong = []
    for (const [what, place, was, becomes] of list) {
      await place()
      const caretAt = await js(`(() => { const s = getSelection(); return s.anchorNode?.textContent.slice(0, 12) + '@' + s.anchorOffset })()`)
      await inserted(first)
      const now = await save(file)
      if (now !== original.replace(was, () => becomes)) wrong.push(`${what}: caret ${caretAt}; ${now === original ? 'the file did not change' : JSON.stringify(now.slice(now.indexOf('- 带水壶'), now.indexOf('中间第 2 段')))}`)
      await undo()
      assert.equal(await save(file), original, `${what}: undone`)
    }
    assert.deepEqual(wrong, [])
  }
  await check(places, '补充的第一段。')
  // Two plain paragraphs, the most common answer, stay two.
  await ask('回答的第一段。\n\n回答的第二段。')
  const two = `回答的第一段。${eol}${eol}回答的第二段。`
  await check([
    ['two paragraphs in a paragraph', async () => mouse(await pointIn('第二段说带什么', 3)), '第二段说', `第二段${eol}${eol}${two}${eol}${eol}说`],
    ['two paragraphs in an item', () => atEnd('带雨衣'), '- 带雨衣', ['- 带雨衣', '', '  回答的第一段。', '', '  回答的第二段。'].join(eol)],
    ['two paragraphs before a paragraph', async () => { await mouse(await pointIn('开头这一段', 1)); await js(`getSelection().modify('move', 'backward', 'lineboundary')`); await sleep(150) }, '开头这一段', `${two}${eol}${eol}开头这一段`]
  ], '回答的第一段。')
  await ask(BLOCKS)
  await atEnd('第二段说带什么')
  assert.equal(await hover(), '插入到光标处')
  const gap = await markBox()
  const [upper, lower] = [await boxOf('第二段说带什么'), await boxOf('同一段第一行')]
  assert.ok(gap.top > upper.bottom && gap.bottom < lower.top, 'the line is between the two blocks')
  await shot('hover-line')

  await ask('（记得充气）')
  await mouse(await pointIn('第二段说带什么', 3))
  await hover()
  const caret = await markBox()
  const letter = await boxOf('第二段')
  assert.equal(await js(`document.querySelector('.hm-tip').innerText`), '插入到光标处')
  assert.ok(Math.abs(caret.left - letter.right) < 4 && caret.top < letter.bottom && caret.bottom > letter.top, `the caret mark is after 第二段: ${JSON.stringify({ caret, letter })}`)
  await shot('hover-caret')
  await inserted('（记得充气）')
  await shot('done-text')
  assert.equal(await save(file), original.replace('第二段说', '第二段（记得充气）说'))
  await undo()
  assert.equal(await save(file), original)

  // 3. Selected text stays: the answer comes after it.
  await mouse(await pointIn('第二段说带什么', 3), 3)
  assert.equal(await js(`String(getSelection()).trim()`), '第二段说带什么东西。')
  await inserted('（记得充气）')
  assert.equal(await save(file), original.replace('东西。', '东西。（记得充气）'))
  await undo()
  assert.equal(await save(file), original)

  // 4. The end of a heading: below it. A table cell: into it. Edited since:
  // 撤销 does not take the wrong thing back.
  await mouse(await pointIn('小节标题', 3))
  await key('End', 'End')
  await js(`(() => { const s = getSelection(); s.modify('move', 'forward', 'lineboundary') })()`)
  await sleep(150)
  await inserted('（记得充气）')
  assert.equal(await save(file), original.replace(`## 小节标题${eol}`, `## 小节标题${eol}${eol}（记得充气）${eol}`))
  await type('再写')
  await undo(true)
  await until(`document.body.innerText.includes('插入之后文档又改过')`, 'said so')
  assert.ok((await text()).includes('（记得充气）再写'))
  await js(`${editor}.focus()`)
  for (let i = 0; i < 2; i += 1) { await key('z', 'KeyZ', mod); await sleep(200) }
  assert.equal(await save(file), original)
  await mouse(await pointIn('湖边', 1))
  await inserted('（记得充气）')
  assert.equal(await save(file), original.replace('湖边', '湖（记得充气）边'))
  await undo()
  assert.equal(await save(file), original)

  // 5. A cell, code, a heading: blocks go after the whole of it, and it says so.
  await ask(BLOCKS)
  const after = { 湖边: ['| 9:00 | 湖边 |', '表格'], const: ['const a = 1\n```', '代码块'], 小节标题: ['## 小节标题', '标题'] }
  for (const [where, [last, block]] of Object.entries(after)) {
    await mouse(await pointIn(where, 1))
    assert.equal(await hover(), `插入到这个${block}下面`)
    await inserted('补充的第一段。')
    const end = last.split('\n').join(eol)
    assert.equal(await save(file), original.replace(`${end}${eol}`, () => `${end}${eol}${eol}${BLOCKS.split('\n').join(eol)}${eol}`), where)
    await undo()
    assert.equal(await save(file), original, `${where}: undone`)
  }

  // 6. The tint goes by itself. Reading mode: said, nothing changed.
  await js(`(window.__hmInsertShownMs = 0, true)`)
  await inserted('补充的第一段。')
  await move({ x: 5, y: 5 })
  await until(`!${layer}`, 'the tint fades', 9000)
  await key('z', 'KeyZ', mod)
  await same('⌘Z takes it back as well')
  await key('r', 'KeyR', mod | 8)
  await until(`${editor}.contentEditable === 'false'`, 'reading mode')
  await move(await at(`document.querySelector('${INSERT}')`, 'insert button'))
  await until(`document.querySelector('.hm-tip')?.innerText.includes('只读')`, 'says why not')
  await click(INSERT)
  await until(`document.querySelector('.hm-toast')?.innerText.includes('只读')`, 'refused')
  await same('nothing changed')
  await stop()
}

async function inSource() {
  const file = join(root, 'source.md')
  const original = LINES.join('\n')
  await writeFile(file, original)
  await start('source', [file])
  assert.ok(await toggleSource(app))
  await until(source, 'source mode')
  await sleep(300)
  const value = () => js(`${source}.value`)
  const caretAt = (what) => js(`(() => { const s = ${source}; s.focus(); const i = s.value.indexOf(${JSON.stringify(what)}) + ${what.length}; s.setSelectionRange(i, i); return i })()`)
  const visible = async () => {
    await sleep(300)
    await until(`(() => { const b = ${source}.getBoundingClientRect(); const m = ${layer}?.querySelector('.hm-spot-mark').getBoundingClientRect(); return m && m.top >= b.top && m.top < b.bottom - 20 })()`, 'in view', 4000)
  }
  await ask(BLOCKS)
  assert.equal(await hover(), '文档里还没有光标，会插入到末尾')
  await click(INSERT)
  await until(`${layer}?.dataset.mode === 'done'`, 'tinted')
  await visible()
  await shot('source-done')
  assert.equal(await value(), `${original}\n${BLOCKS}\n`)
  await undo()
  assert.equal(await value(), original)
  await caretAt('第二段说带什么东西。')
  await js(`${source}.scrollTop = 99999`)
  await sleep(200)
  assert.equal(await hover(), '插入到光标处（在当前画面上方）')
  await js(`${source}.scrollTop = 0`)
  await sleep(200)
  await shot('source-hover')
  await click(INSERT)
  await until(`${layer}?.dataset.mode === 'done'`, 'tinted')
  await visible()
  assert.equal(await value(), original.replace('东西。\n', `东西。\n\n${BLOCKS}\n`))
  assert.equal(await save(file), await value())
  await undo()
  await ask('（记得充气）')
  await js(`(() => { const s = ${source}; const i = s.value.indexOf('第二段'); s.setSelectionRange(i, i + 3) })()`)
  await click(INSERT)
  await until(`${layer}?.dataset.mode === 'done'`, 'tinted')
  assert.equal(await value(), original.replace('第二段', '第二段（记得充气）'), 'selected text stays')
  await undo()
  assert.equal(await save(file), original)
  await stop()
}

async function large() {
  const file = join(root, 'large.md')
  const original = `# 大文件\n\n目标段落在开头。\n\n${Array.from({ length: 1500 }, (_, i) => (i % 9 === 0 ? `## 第 ${i} 节\n\n| 甲 | 乙 |\n| --- | --- |\n| ${i} | 一二三 |` : `第 ${i} 段。${'长短不一的正文，'.repeat(i % 13)}`)).join('\n\n')}\n`
  await writeFile(file, original)
  await start('large', [file])
  await until(`${editor}.textContent.includes('第 1499 段')`, 'all of it is there', 20000)
  await until(`${editor}.closest('.editor-scroll').classList.contains('hm-cv')`, 'large-document mode')
  await ask(BLOCKS)
  await inserted('补充的第一段。')
  await undo()
  await mouse(await pointIn('第 700 段', 3))
  await scrollTo(0)
  await sleep(300)
  assert.equal(await hover(), '插入到光标处，这一段从这里分开（在当前画面下方）')
  await inserted('补充的第一段。')
  const target = original.split('\n').find((line) => line.startsWith('第 700 段'))
  assert.equal(await save(file), original.replace(target, () => `${target.slice(0, 3)}\n\n${BLOCKS}\n\n${target.slice(3).trimStart()}`))
  await undo()
  assert.equal(await save(file), original)
  await stop()
}

async function look() {
  const file = join(root, 'look.md')
  await writeFile(file, '')
  await start('look', [file])
  await app.send('Emulation.setDeviceMetricsOverride', { width: 1800, height: 900, deviceScaleFactor: 1, mobile: false })
  const edge = await at(`document.querySelector('.hm-assistant-resizer')`, 'resizer')
  await move(edge)
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...edge, button: 'left', clickCount: 1 })
  for (let i = 1; i <= 6; i += 1) { await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: edge.x - 120 * i, y: edge.y, button: 'left', buttons: 1 }); await sleep(20) }
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: edge.x - 720, y: edge.y, button: 'left', clickCount: 1 })
  await until(`document.querySelector('.hm-assistant').clientWidth > 1000`, 'a wide panel')
  // An empty document takes the answer as its text.
  await ask('好的。')
  const bubble = () => js(`(() => { const b = document.querySelector('.hm-chat-answer.last .hm-chat-bubble'); const r = document.createRange(); r.selectNodeContents(b.querySelector('.hm-chat-markdown')); const lines = [...r.getClientRects()].filter((x) => x.width); const text = Math.max(...[...b.querySelectorAll('p, li')].map((n) => { const q = document.createRange(); q.selectNodeContents(n); return Math.max(...[...q.getClientRects()].map((x) => x.right)) })); const box = b.getBoundingClientRect(); return { width: box.width, slack: box.right - text, panel: document.querySelector('.hm-assistant').clientWidth, thread: document.querySelector('.hm-chat-thread').clientWidth } })()`)
  let size = await bubble()
  assert.ok(size.width < 90 && size.slack < 20, `as wide as its text: ${JSON.stringify(size)}`)
  await ask('我叫 HorseMD 侧边栏助手，是嵌在编辑器里的助手，负责帮你读、写和整理文档。')
  size = await bubble()
  assert.ok(size.slack < 20 && size.width < size.thread - 60, `a sentence too: ${JSON.stringify(size)}`)
  await ask(`${'很长的一段话，'.repeat(60)}\n\n- 一\n- 二\n\n\`\`\`js\nconst line = '${'x'.repeat(300)}'\n\`\`\``)
  size = await bubble()
  assert.ok(size.thread <= 800 && size.width <= size.thread - 28, `one readable column: ${JSON.stringify(size)}`)
  await shot('wide')
  await inserted('很长的一段话')
  await undo()
  // Every icon button: what it does, quickly.
  const silent = await js(`[...document.querySelectorAll('.hm-assistant button')].filter((n) => n.offsetParent && !n.innerText.trim() && !n.dataset.tip).map((n) => n.outerHTML.slice(0, 120))`)
  assert.deepEqual(silent, [])
  for (const [selector, words] of [['.hm-chat-answer.last [data-chat-copy]', '复制'], ['.hm-chat-answer.last [data-chat-retry]', '重试'], ['[data-chat-attach]', null], ['[data-chat-history-button]', '历史对话'], ['[data-assistant-close]', '关闭面板']]) {
    await move(await at(`document.querySelector(${JSON.stringify(selector)})`, selector))
    const says = await until(`(() => { const n = document.querySelector('.hm-tip'); const on = document.querySelector(${JSON.stringify(selector)}); return n && !n.hidden && n.innerText === on.dataset.tip && n.innerText })()`, selector, process.platform === 'win32' ? 12000 : 2500)
    if (words) assert.equal(says, words)
    const box = await js(`(() => { const b = document.querySelector('.hm-tip').getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight })()`)
    assert.ok(box, `${selector}: inside the window`)
  }
  await shot('tip')
  // The conversation glides under a resting pointer: the words come back.
  const copy = '.hm-chat-answer.last [data-chat-copy]'
  await move(await at(seen(copy), copy))
  const says = `(() => { const n = document.querySelector('.hm-tip'); return !!n && !n.hidden && n.innerText === '复制' })()`
  await until(says, 'copy says what it does', 6000)
  await js(`(() => { window.__hmAway = false; new MutationObserver(() => { if (document.querySelector('.hm-tip').hidden) window.__hmAway = true }).observe(document.querySelector('.hm-tip'), { attributes: true }); const l = document.querySelector('.hm-chat-list'); l.scrollTop -= 4; return true })()`)
  await until('window.__hmAway', 'away while it moves', 6000)
  await until(says, 'back after it', 6000)
  await stop()
}

try {
  for (const part of PARTS.filter((name) => !only || name === only)) {
    if (part === 'rich-LF') await rich('\n')
    else if (part === 'rich-CRLF') await rich('\r\n')
    else if (part === 'source') await inSource()
    else if (part === 'large') await large()
    else await look()
    console.log(`${part}: ok`)
  }
} finally {
  if (app) await stop()
  ai.close()
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
