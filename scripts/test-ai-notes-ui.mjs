// 填入批注 in AI 对话 (user 2026-12-29: it was only in the terminal), with real
// clicks and a stand-in AI: the notes go along as a list, the answer gives
// each passage anew, 替换原句 / 全部替换 puts them in their places (one ⌘Z),
// 撤销 gives the passage and its note back; saved bytes and a cold reopen,
// LF + CRLF, every place a note can stand in, source mode, reading mode, a
// follow-up, another document in front, an answer still being written.
// PART=rich-LF | rich-CRLF | flow | source runs one of them; SHOTS=<dir>.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { toggleSource } from './lib/code-block-exit-test.mjs'
import { startMockAi } from './lib/mock-ai-server.mjs'

const PARTS = ['rich-LF', 'rich-CRLF', 'flow', 'source']
const only = process.env.PART
const root = await mkdtemp(join(tmpdir(), 'horsemd-ai-notes-'))
const port = 29950 + process.pid % 400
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
const until = async (code, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  await shot('failed')
  throw new Error(`${what}: ${await js(`JSON.stringify({ toast: document.querySelector('.hm-toast')?.innerText, states: [...document.querySelectorAll('[data-note-edit]')].map((n) => n.dataset.noteEdit + ':' + n.dataset.state).join(' '), focus: document.activeElement?.className, text: (${editor} || document.body).innerText.slice(0, 700) })`)}`)
}
const mouse = async (point) => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
  await sleep(140)
}
const click = async (selector) => {
  const find = `(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n) return null; let b = n.getBoundingClientRect(); const over = () => n.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)); if (!over()) { n.scrollIntoView({ block: 'center', behavior: 'instant' }); b = n.getBoundingClientRect() } return b.width && over() ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null })()`
  let point = await until(find, selector)
  for (;;) { await sleep(process.platform === 'win32' ? 250 : 60); const now = await until(find, selector); if (now.x === point.x && now.y === point.y) break; point = now }
  await mouse(point)
}
const key = async (name, code, modifiers = 0, text) => {
  const vk = name.length === 1 ? name.toUpperCase().charCodeAt(0) : { Enter: 13, Escape: 27 }[name]
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, modifiers, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) })
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers, windowsVirtualKeyCode: vk })
  await sleep(120)
}
// A textarea's undo on macOS is the menu's, not the key's.
const undoKey = async () => { for (const kind of ['rawKeyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type: kind, key: 'z', code: 'KeyZ', modifiers: mod, windowsVirtualKeyCode: 90, ...(mod === 4 && kind === 'rawKeyDown' ? { commands: await js(`document.activeElement?.tagName === 'TEXTAREA'`) ? ['undo'] : [] } : {}) }); await sleep(120) }
const type = async (text) => { await app.send('Input.insertText', { text }); await sleep(100) }
const save = async (file) => {
  await until(`document.querySelector('.hm-save-fab')`, 'unsaved')
  await js(`document.querySelector('.hm-save-fab').click()`)
  await until(`!document.querySelector('.hm-save-fab')`, 'saved')
  await sleep(250)
  return readFile(file, 'utf8')
}
let answers = 0
const open = async (name, files) => {
  app = await launchBuiltElectron({ profileDir: join(root, name), cleanProfile: false, port, appArgs: files })
  await until(`${editor}?.dataset.horsemdReady === 'true'`, 'ready', 60000)
  await js(`window.api.aiSave({ service: 'custom', name: 'Mock', baseUrl: ${JSON.stringify(ai.url)}, model: 'mock', key: 'sk-good' })`)
  await js(`(() => { const k = 'horsemd.settings.v1'; const v = JSON.stringify({ ...JSON.parse(localStorage.getItem(k) || '{}'), aiEnabled: true }); localStorage.setItem(k, v); localStorage.setItem('horsemd.assistant.v1', JSON.stringify({ tab: 'chat', width: 440 })); window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: v })) })()`)
  await until(`document.querySelector('[data-assistant-toggle=chat]')`, 'AI on')
  await sleep(400)
  if (!await js(`Boolean(document.querySelector('.hm-chat-composer textarea')?.offsetParent)`)) await click('[data-assistant-toggle=chat]')
  await until(`document.querySelector('.hm-chat-composer textarea')?.offsetParent`, 'chat')
  await sleep(300)
}
const start = async (name, files) => { answers = 0; await open(name, files) }
const stop = async () => { await stopBuiltElectron(app).catch(() => {}); app = null }
const answered = async () => { answers += 1; await until(`document.querySelectorAll('.hm-chat-answer[data-state=done]').length === ${answers}`, 'answer'); await sleep(300) }
const send = async (answer, words = '') => {
  ai.state.answer = () => answer
  await click('.hm-chat-composer textarea')
  if (words) await type(words)
  await key('Enter', 'Enter', 0, '\r')
  await answered()
}
const LAST = '.hm-chat-answer.last'
const card = (n) => `${LAST} [data-note-edit="${n}"]`
const states = () => js(`[...document.querySelectorAll('${LAST} [data-note-edit]')].map((n) => n.dataset.noteEdit + ':' + n.dataset.state).join(' ')`)
const stateIs = (n, state) => until(`document.querySelector(${JSON.stringify(card(n))})?.dataset.state === '${state}'`, `note ${n} ${state}`)
const edits = (list) => list.map(([n, text]) => `<edit n="${n}">${text}</edit>`).join('\n')

// Every place a note can stand in: [as written, new text, as saved].
const PLACES = [
  ['{==这次骑行很开心。==}{>>太平了，写一个细节<<}然后出发。', '下坡时风灌满了袖子。', '下坡时风灌满了袖子。然后出发。'],
  ['一段**粗体里{==有一句==}{>>改短<<}的**话。', '有词', '一段**粗体里有词的**话。'],
  ['头{==跨行的原句\n第二行==}{>>合成一句<<}尾。', '一句说完', '头一句说完尾。'],
  ['- 带水壶\n- {==带雨衣==}{>>写清楚为什么<<}\n- 带干粮', '带雨衣，**下午有雨**', '- 带水壶\n- 带雨衣，**下午有雨**\n- 带干粮'],
  ['> 引用{==里的话==}{>>口语一点<<}。', '说的那句', '> 引用说的那句。'],
  ['| 时间 | 地点 |\n| --- | --- |\n| 9:00 | {==湖边==}{>>写具体<<} |', '湖边北门', '| 时间 | 地点 |\n| --- | --- |\n| 9:00 | 湖边北门 |'],
  ['空处{>>补一句<<}。', '，风停了', '空处，风停了。'],
  ['{==整段都要拆开。==}{>>分两段<<}', '第一段。\n\n第二段。', '第一段。\n\n第二段。'],
  ['{==这次骑行很开心。==}{>>太平了，写一个细节<<}', '终点的面馆还开着。', '终点的面馆还开着。'],
  ['看{==[这里](https://a.com)的字==}{>>留住链接<<}。', '[这里](https://a.com)就行', '看[这里](https://a.com)就行。'],
  ['{==删掉这句。==}{>>不要了<<}留下这句。', '', '留下这句。'],
  ['## 小节{==标题==}{>>具体点<<}', '：上坡', '## 小节：上坡'],
  ['**{==整句是粗的==}{>>短点<<}**', '粗句', '**粗句**'],
  ['中{==一条==}{>>甲<<}间{==两条==}{>>乙<<}尾', 'A', '中A间B尾', 'B']
]
// By number: as on the dots beside the document, the bare one last.
const BARE = 6
const texts = PLACES.flatMap(([, ...rest], index) => (index === BARE ? [] : rest[2] === undefined ? [rest[0]] : [rest[0], rest[2]])).concat(PLACES[BARE][1])
const written = ['# 周末骑行', ...PLACES.map(([before]) => before), '最后一段。', ''].join('\n\n').replace(/\n+$/, '\n')
const expected = ['# 周末骑行', ...PLACES.map((place) => place[2]), '最后一段。', ''].join('\n\n').replace(/\n+$/, '\n')

async function rich(eol) {
  const lines = (text) => text.replace(/\n/g, eol)
  const file = join(root, `rich-${eol.length}.md`)
  const original = lines(written)
  await writeFile(file, original)
  await start(`rich-${eol.length}`, [file])
  const count = texts.length
  assert.equal(await until(`document.querySelector('[data-chat-notes] b')?.innerText`, 'the button with the count'), String(count))

  // The notes go along without a word of the user's.
  await click('[data-chat-notes]')
  await until(`document.querySelector('[data-chat-notes-filled="${count}"]')`, 'the notes above the field')
  assert.equal(await js(`document.querySelectorAll('[data-chat-notes]').length`), 0)
  if (eol === '\n') await shot('1-filled')
  await send(`改好了。\n\n${edits(texts.map((text, index) => [index + 1, text]))}`)
  const request = ai.requests.at(-1).body.messages
  assert.match(request.at(-1).content, /<note n="2">\n<passage>有一句<\/passage>\n<comment>改短<\/comment>/)
  assert.match(request.at(-1).content, /按批注改写对应的原句。$/)
  assert.match(request[0].content, /<edit n="编号">/)
  assert.equal(await js(`document.querySelectorAll('[data-chat-notes-filled]').length`), 0, 'gone from the field')
  assert.equal(await states(), texts.map((_, index) => `${index + 1}:ready`).join(' '))
  assert.equal(await js(`document.querySelectorAll('${LAST} [data-chat-insert]').length`), 0, 'no 插入文档 here')
  assert.equal(await js(`document.querySelector('${LAST}').innerText.includes('<edit')`), false)
  assert.equal(await readFile(file, 'utf8'), original)
  if (eol === '\n') { await js(`document.querySelector(${JSON.stringify(card(1))}).scrollIntoView({ block: 'start' })`); await shot('2-answer') }

  // The same numbers as the dots beside the text.
  const dots = await js(`[...${editor}.querySelectorAll('.hm-review-stack-badges button')].map((n) => n.innerText.trim())`)
  assert.deepEqual(dots, texts.slice(0, -1).map((_, index) => String(index + 1)))

  // All of them, one ⌘Z, and again.
  await click(`${LAST} [data-note-apply-all]`)
  await until(`document.querySelector('${LAST} [data-note-undo-all]')`, 'all replaced')
  assert.equal(await states(), texts.map((_, index) => `${index + 1}:done`).join(' '))
  if (eol === '\n') await shot('3-replaced')
  assert.equal(await save(file), lines(expected))
  await undoKey()
  await until(`document.querySelector('${LAST} [data-note-apply-all]')`, 'one ⌘Z takes all back')
  assert.equal(await save(file), original, 'as before, byte for byte')

  // Two notes alike, after ⌘Z: the one pressed is the one replaced.
  await click(`${card(1)} [data-note-apply]`)
  await stateIs(1, 'done'); await stateIs(8, 'ready')
  await click(`${card(1)} [data-note-undo]`)
  await stateIs(1, 'ready')

  // One by one, in no order; 撤销 of one leaves the others.
  for (const n of [8, 2, 6, 13]) { await click(`${card(n)} [data-note-apply]`); await stateIs(n, 'done') }
  await stateIs(1, 'ready')
  let text = await save(file)
  assert.ok(text.includes('终点的面馆还开着。') && text.includes('粗体里有词的') && text.includes('湖边北门') && text.includes(lines('中A间{==两条==}{>>乙<<}尾')), text)
  assert.ok(text.includes('{==这次骑行很开心。==}{>>太平了，写一个细节<<}然后出发。'), 'the first of two same notes stays')
  await click(`${card(6)} [data-note-undo]`)
  await stateIs(6, 'ready')
  text = await save(file)
  assert.ok(text.includes('| {==湖边==}{>>写具体<<} |') && text.includes('粗体里有词的'), text)
  await click(`${LAST} [data-note-apply-all]`)
  await until(`document.querySelector('${LAST} [data-note-undo-all]')`, 'the rest')
  assert.equal(await save(file), lines(expected), 'the same whatever the order')
  await click(`${LAST} [data-note-undo-all]`)
  await until(`document.querySelector('${LAST} [data-note-apply-all]')`, '全部撤销')
  assert.equal(await save(file), original)

  // Kept over a restart: what was replaced says so, the rest can still be.
  await click(`${card(5)} [data-note-apply]`)
  await stateIs(5, 'done')
  await save(file)
  await sleep(3500)
  await stop()
  await open(`rich-${eol.length}`, [file])
  await until(`document.querySelector('${LAST} [data-note-edit]')`, 'the conversation is back')
  await stateIs(5, 'done')
  assert.equal(await js(`Boolean(document.querySelector(${JSON.stringify(`${card(5)} [data-note-undo]`)}))`), false, 'nothing to give back after a restart')
  await click(`${LAST} [data-note-apply-all]`)
  await until(`document.querySelectorAll('${LAST} [data-state=done]').length === ${count}`, 'the rest after a restart')
  assert.equal(await save(file), lines(expected))
  assert.doesNotMatch(await js(`document.querySelector('.hm-toast')?.innerText || ''`), /没能|不一致|Not replaced/)
  await stop()
}

async function flow() {
  const file = join(root, 'flow.md')
  const other = join(root, 'other.md')
  await writeFile(file, '# 文\n\n{==甲句。==}{>>短<<}\n\n{==乙句。==}{>>长<<}\n\n{++加的++}\n\n尾。\n')
  await writeFile(other, '# 别的\n\n没有批注。\n')
  await start('flow', [file, other])
  const tab = (name) => js(`[...document.querySelectorAll('.tab')].find((n) => n.innerText.includes('${name}')).click()`)
  await tab('other'); await sleep(700)
  assert.equal(await js(`document.querySelectorAll('[data-chat-notes]').length`), 0, 'no notes, no button')
  await tab('flow'); await until(`document.querySelector('[data-chat-notes] b')?.innerText === '2'`, 'changes are no notes')
  // From the start page; one left out; own words.
  await click('[data-chat-notes-start]')
  await until(`document.querySelector('[data-chat-notes-filled="2"]')`, 'filled')
  await click('.hm-chat-notes li:nth-child(2) button')
  await until(`document.querySelector('[data-chat-notes-filled="1"]')`, 'one left out')
  await click('.hm-chat-notes-head button')
  await until(`!document.querySelector('.hm-chat-notes')`, 'none')
  await click('[data-chat-notes]')

  // Half an answer has nothing to press.
  ai.state.delay = 130
  ai.state.answer = () => `<edit n="1">甲。</edit>\n<edit n="2">乙句写得长长的，一直写，写到这里还没有写完呢，再等一等。</edit>`
  await type('都改一改')
  await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelector(${JSON.stringify(card(2))})?.innerText.includes('乙句写')`, 'the second one is being written')
  assert.equal(await js(`document.querySelectorAll('[data-note-apply], [data-note-apply-all]').length`), 0)
  assert.equal(await js(`document.querySelector('${LAST}').innerText.includes('<')`), false)
  await answered(); ai.state.delay = 0
  assert.match(ai.requests.at(-1).body.messages.at(-1).content, /<\/notes>\n\n都改一改$/)

  // A follow-up: only that one, in the place of the one put in before.
  await click(`${LAST} [data-note-apply-all]`)
  await stateIs(2, 'done')
  await send('<edit n="2">乙。</edit>', '第 2 条再短一点')
  assert.match(ai.requests.at(-1).body.messages.at(-1).content, /^第 2 条再短一点/)
  await stateIs(2, 'ready')
  await click(`${card(2)} [data-note-apply]`)
  await stateIs(2, 'done')
  assert.equal(await save(file), '# 文\n\n甲。\n\n乙。\n\n{++加的++}\n\n尾。\n')
  await click(`${card(2)} [data-note-undo]`)
  await stateIs(2, 'ready')
  assert.equal(await save(file), '# 文\n\n甲。\n\n{==乙句。==}{>>长<<}\n\n{++加的++}\n\n尾。\n', 'the passage and its note, not the text before')

  // Another document in front: said, and one click away.
  await tab('other')
  await until(`document.querySelector('${LAST} [data-note-open]')`, 'where the notes are')
  assert.equal(await js(`document.querySelectorAll('[data-note-apply]').length`), 0)
  await shot('4-other')
  await click(`${LAST} [data-note-open]`)
  await stateIs(2, 'ready')

  // Changed by hand meanwhile: nothing is overwritten.
  await js(`(() => { const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.includes('乙句')) break; const r = document.createRange(); r.setStart(n, n.data.indexOf('乙句') + 1); r.collapse(true); ${editor}.focus(); getSelection().removeAllRanges(); getSelection().addRange(r) })()`)
  await sleep(200); await type('改')
  await stateIs(2, 'gone')
  assert.equal(await js(`Boolean(document.querySelector(${JSON.stringify(`${card(2)} button`)}))`), false)
  await undoKey(); await stateIs(2, 'ready')

  // Reading mode: refused with a reason.
  await key('R', 'KeyR', mod | 8); await sleep(400)
  await click(`${card(2)} [data-note-apply]`)
  await until(`document.querySelector('.hm-toast')?.innerText.includes('只读') || document.querySelector('.hm-toast')?.innerText.includes('read-only')`, 'read-only said')
  await stateIs(2, 'ready')
  await stop()
}

async function inSource() {
  const file = join(root, 'source.md')
  const original = written
  await writeFile(file, original)
  await start('source', [file])
  await toggleSource(app)
  await until(source, 'source mode')
  await sleep(500)
  await until(`document.querySelector('[data-chat-notes] b')?.innerText === '${texts.length}'`, 'counted in source mode')
  await click('[data-chat-notes]')
  await send(edits(texts.map((text, index) => [index + 1, text])))
  await click(`${LAST} [data-note-apply-all]`)
  await until(`document.querySelectorAll('${LAST} [data-state=done]').length === ${texts.length}`, 'all in source mode')
  assert.equal(await js(`${source}.value`), expected)
  await js(`${source}.focus()`)
  await undoKey()
  await until(`document.querySelector('${LAST} [data-note-apply-all]')`, 'one ⌘Z in source mode')
  assert.equal(await js(`${source}.value`), original)
  await click(`${card(1)} [data-note-apply]`)
  await stateIs(1, 'done')
  await click(`${card(1)} [data-note-undo]`)
  await stateIs(1, 'ready')
  assert.equal(await js(`${source}.value`), original)
  // Put in here, taken back in the rich view: not possible, and said by there being no 撤销.
  await click(`${LAST} [data-note-apply-all]`)
  await until(`document.querySelectorAll('${LAST} [data-state=done]').length === ${texts.length}`, 'again')
  assert.equal(await save(file), expected)
  await stop()
}

try {
  for (const part of PARTS.filter((part) => !only || part === only)) {
    if (part === 'rich-LF') await rich('\n')
    if (part === 'rich-CRLF') await rich('\r\n')
    if (part === 'flow') await flow()
    if (part === 'source') await inSource()
    console.log(`${part}: ok`)
  }
  console.log('test-ai-notes-ui: ok')
} finally {
  if (app) await stop()
  ai.close()
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
