// AI chat and AI rewrite (docs/ai-and-agent-prd.md) in the real app, with real
// clicks and keys against a local stand-in service:
//   1. off by default: no button, menu item or command;
//   2. Settings: turn on, a wrong key is not saved, load models, save;
//   3. rewrite: one paragraph, part of one, several blocks, list items, no
//      selection; saved bytes, one undo, LF + CRLF, cold reopen; stop, a
//      changed number, a table, text edited meanwhile, the source editor;
//   4. chat: what is sent, no remote picture, insert at the caret; commands,
//      models; files and folders, history over a restart, thinking, stop, edit.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { toggleSource } from './lib/code-block-exit-test.mjs'
import { startMockAi } from './lib/mock-ai-server.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-ai-ui-'))
const port = 29200 + process.pid % 90
const mod = process.platform === 'darwin' ? 4 : 2
const ai = await startMockAi()
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null
const js = (code) => app.evaluate(code)
const shot = async (name) => {
  if (!process.env.SHOTS) return
  const answer = await app.send('Page.captureScreenshot')
  await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((answer.result || answer).data, 'base64'))
}
const until = async (code, what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  await shot('failed')
  throw new Error(`${what}: ${await js(`JSON.stringify({ card: document.querySelector('.hm-rewrite-card')?.innerText, toast: document.querySelector('.hm-toast')?.innerText, panel: document.querySelector('.hm-assistant')?.innerText?.slice(0, 500) })`)}`)
}
const mouse = async (point, { button = 'left', count = 1 } = {}) => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
  for (let click = 1; click <= count; click += 1) for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button, clickCount: click })
  // No hand presses a key in the same few ms: the browser tells of the caret.
  await sleep(120)
}
const at = async (code, what) => {
  const find = `(() => { const n = ${code}; if (!n) return null; n.scrollIntoView({ block: 'nearest' }); const b = n.getBoundingClientRect(); return b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null })()`
  // Standing still: a slow machine is still laying the page out.
  let point = await until(find, what)
  for (;;) { await sleep(process.platform === 'win32' ? 250 : 30); const now = await until(find, what); if (now.x === point.x && now.y === point.y) return now; point = now }
}
const click = async (selector) => {
  const code = `document.querySelector(${JSON.stringify(selector)})`
  // The pointer first: that draws a frame where one comes a second (Windows),
  // and what was still sliding is in its place when it is measured again.
  if (process.platform === 'win32') await mouseMove(await at(code, selector))
  await mouse(await at(code, selector))
  await sleep(120)
}
const button = async (scope, label) => { await mouse(await at(`[...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((n) => n.innerText.trim() === ${JSON.stringify(label)})`, label)); await sleep(120) }
const key = async (name, code, modifiers = 0, text) => {
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, modifiers, windowsVirtualKeyCode: name.length === 1 ? name.toUpperCase().charCodeAt(0) : { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38 }[name], ...(text ? { text } : {}) })
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers })
  await sleep(80)
}
const type = async (text) => { await app.send('Input.insertText', { text }); await sleep(80) }
const pointIn = (text, offset = 0) => until(`(() => {
  const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; let i = -1
  while ((n = w.nextNode())) { i = n.data.indexOf(${JSON.stringify(text)}); if (i >= 0) break }
  if (!n) return null
  const r = document.createRange(); r.setStart(n, i + ${offset}); r.setEnd(n, i + ${offset} + 1); let b = r.getBoundingClientRect()
  if (b.top < 60 || b.bottom > innerHeight - 60) { n.parentElement.scrollIntoView({ block: 'center' }); b = r.getBoundingClientRect() }
  return { x: b.left + 1, y: b.top + b.height / 2 } })()`, `「${text}」`)
const drag = async (from, to) => {
  const a = await pointIn(from[0], from[1]); const b = await pointIn(to[0], to[1])
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...a })
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...a, button: 'left', clickCount: 1 })
  for (let i = 1; i <= 6; i += 1) { await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x + (b.x - a.x) * i / 6, y: a.y + (b.y - a.y) * i / 6, button: 'left', buttons: 1 }); await sleep(15) }
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...b, button: 'left', clickCount: 1 })
  await sleep(200)
}
const start = async (file, profile = 'profile', more = []) => {
  app = await launchBuiltElectron({ profileDir: join(root, profile), cleanProfile: false, port, appArgs: [...more, file] })
  await until(`${editor}?.dataset.horsemdReady === 'true'`, 'editor ready', 15000)
  await sleep(500)
}
const saveNow = async (file) => {
  // macOS: ⌘S is the app menu's, CDP keys do not reach it.
  await until(`document.querySelector('.hm-save-fab')`, 'unsaved')
  await js(`document.querySelector('.hm-save-fab').click()`)
  await until(`!document.querySelector('.hm-save-fab')`, 'saved')
  await sleep(300)
  return readFile(file, 'utf8')
}
const rewriteMenu = async (point, action) => {
  await mouse(point, { button: 'right' })
  await mouseMove(await at(`document.querySelector('[data-context-submenu-trigger=ai]')`, 'AI menu'))
  await sleep(250)
  await click(`[data-ai-rewrite=${action}]`)
}
const mouseMove = (point) => app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
const cardDone = () => until(`document.querySelector('.hm-rewrite-card')?.dataset.state === 'done'`, 'answer')
const accept = async () => { await click('[data-rewrite-accept]'); await until(`!document.querySelector('.hm-rewrite-card')`, 'card closed'); await sleep(250) }
const lastRequest = () => ai.requests.at(-1).body

const DOC = [
  '# 周末骑行', '', '开头这一句写得**太平了**，没有画面。', '', '路线全程 18 公里，早上 8:30 出发。', '',
  '- 带水壶', '- 带雨衣', '- 带干粮', '', '> 引用里的一句话。', '', '| 时间 | 地点 |', '|:--|--:|', '| 9:00 | 湖边 |', '', '第一段要合并。', '', '第二段也要合并。', '', '最后一段不动。', ''
]

try {
  const file = join(root, 'a.md')
  await writeFile(file, DOC.join('\n'))
  // 1. Off.
  await start(file)
  assert.equal(await js(`document.querySelectorAll('[data-assistant-toggle]').length`), 0)
  await mouse(await pointIn('没有画面'), { button: 'right' })
  await until(`document.querySelector('.block-ctxmenu')`, 'context menu')
  assert.equal(await js(`Boolean(document.querySelector('[data-context-submenu-trigger=ai]'))`), false)
  await key('Escape', 'Escape')
  await key('j', 'KeyJ', mod)
  assert.equal(await js(`Boolean(document.querySelector('.hm-rewrite-card'))`), false)
  assert.equal(await js(`performance.getEntriesByType('resource').some((r) => /Assistant|Rewrite|Terminal/.test(r.name))`), false, 'nothing loaded')

  // 2. Settings.
  await click('.activity-bar button:last-of-type')
  await button('.settings-nav', 'AI 与 Agent')
  if (process.platform === 'win32') await sleep(2500) // about one frame a second in a covered window there
  await click('[data-settings-assistant=ai] .hm-toggle')
  // Nothing connected yet: the list of services is there at once.
  await until(`document.querySelector('[data-ai-gallery]')`, 'service list')
  await sleep(400)
  const marks = await js(`[...document.querySelectorAll('[data-ai-provider]')].map((row) => { const img = row.querySelector('img'); return { id: row.dataset.aiProvider, name: row.querySelector('strong').innerText, desc: row.querySelector('small').innerText, logo: Boolean(img?.complete && img.naturalWidth) } })`)
  assert.equal(marks.length, 19)
  assert.deepEqual(marks.filter((mark) => !mark.logo).map((mark) => mark.id), ['custom'], 'every service has its own logo')
  assert.ok(marks.every((mark) => mark.name && mark.desc && !/^ais\./.test(mark.name + mark.desc)), 'names and descriptions')
  await shot('gallery')
  // Every service's own page: its key page or its commands, the address filled in.
  for (const { id } of marks) {
    await js(`document.querySelector('[data-ai-provider=${id}]').click()`)
    await until(`document.querySelector('[data-ai-panel=${id}] form')`, id)
    const page = await js(`(() => { const p = document.querySelector('[data-ai-panel]'); p.querySelector('[data-ai-advanced]')?.click(); return { text: p.innerText, links: [...p.querySelectorAll('[data-ai-link]')].map((l) => l.dataset.aiLink), codes: [...p.querySelectorAll('code')].map((c) => c.innerText) } })()`)
    assert.ok(!/\bais\.|settings\.assistant/.test(page.text), `${id}: texts`)
    if (id !== 'custom') assert.ok(page.links.length && page.links.every((link) => link.startsWith('https://')), `${id}: link`)
    if (['ollama', 'lmstudio'].includes(id)) assert.equal(page.codes.length, 1, `${id}: command`)
    await until(`/^https?:/.test(document.querySelector('[data-ai-panel] [name=baseUrl]')?.value) === ${id !== 'custom'}`, `${id}: address`)
    if (['doubao', 'ollama'].includes(id)) await shot(`panel-${id}`)
    await js(`document.querySelector('[data-ai-panel] .sync-provider-panel-head button').click()`)
    await until(`document.querySelector('[data-ai-gallery]')`, 'back to the list')
  }
  // A link opens the service's page in the browser.
  await js(`document.querySelector('[data-ai-provider=deepseek]').click()`)
  await click('[data-ai-link]')
  await js(`document.querySelector('[data-ai-panel] .sync-provider-panel-head button').click()`)
  await click('[data-ai-provider=custom]')
  const form = '[data-ai-panel] form'
  const fill = async (name, text) => { await click(`${form} [name=${name}]`); await js(`document.activeElement.select()`); await type(text) }
  await fill('baseUrl', 'http://api.example.com/v1')
  await until(`document.querySelector('${form}').innerText.includes('没有加密')`, 'public http refused')
  await fill('baseUrl', ai.url)
  // A wrong key says so at the key, as soon as the field is left.
  await fill('key', 'sk-bad')
  await click(`${form} [name=model]`)
  await until(`document.querySelector('[data-ai-error=auth]')?.innerText.includes('不接受') && document.querySelector('${form} [name=key]').closest('.sync-field-invalid')`, 'bad key message')
  assert.equal(await js(`document.querySelectorAll('[data-ai-service]').length`), 0)
  await fill('key', 'sk-good')
  await click(`${form} [name=model]`)
  // The list comes by itself, without the models that do not write text.
  await until(`document.querySelectorAll('.hm-model-option').length === 2 && !document.querySelector('[data-ai-error]')`, 'models')
  await shot('settings-form')
  await button('.hm-model-more', '全部显示')
  await until(`document.querySelectorAll('.hm-model-option').length === 5`, 'all models')
  await click(`${form} [name=model]`)
  await type('large')
  await until(`document.querySelectorAll('.hm-model-option').length === 1`, 'filtered')
  await key('Enter', 'Enter')
  await until(`document.querySelector('${form} [name=model]').value === 'mock-large' && !document.querySelector('.hm-model-panel')`, 'model chosen')
  await button(form, '测试并保存')
  await until(`document.querySelectorAll('[data-ai-service]').length === 1 && !document.querySelector('${form}')`, 'service saved')
  await shot('services')
  assert.ok(!JSON.stringify(await js(`JSON.stringify(localStorage)`)).includes('sk-good'))
  await js(`document.querySelector('.tab.active .tab-close').click()`)
  await until(`Boolean(${editor})`, 'document again')
  await until(`document.querySelectorAll('[data-assistant-toggle]').length === 1`, 'AI button')

  // 3. Rewrite. A whole paragraph (triple click), from the menu.
  ai.state.answer = () => '出门就看见一湖雾，这一下就有**画面**了。'
  await mouse(await pointIn('没有画面'), { count: 3 })
  await rewriteMenu(await pointIn('没有画面'), 'polish')
  await cardDone()
  await shot('rewrite')
  const sent = lastRequest()
  assert.match(sent.messages.at(-1).content, /<text>\n开头这一句写得\*\*太平了\*\*，没有画面。\n<\/text>/)
  assert.ok(!JSON.stringify(sent).includes('公里') && !JSON.stringify(sent).includes('a.md'), 'only the selection is sent')
  assert.ok(await js(`${editor}.textContent.includes('没有画面')`), 'untouched before accepting')
  assert.ok(await js(`document.querySelector('.hm-rewrite-fact').innerText.includes('没有变')`))
  assert.equal(await js(`Boolean(document.querySelector('.hm-save-fab'))`), false, 'not dirty')
  await accept()
  const expected = [...DOC]
  expected[2] = '出门就看见一湖雾，这一下就有**画面**了。'
  assert.equal(await saveNow(file), expected.join('\n'))
  assert.ok(await js(`document.activeElement === ${editor}`), 'the editor has the focus again')
  await key('z', 'KeyZ', mod)
  await until(`${editor}.textContent.includes('没有画面')`, 'undone')
  assert.equal(await saveNow(file), DOC.join('\n'), 'one undo')

  // Part of a line, with the shortcut and a request of one's own; the number changes.
  await drag(['路线全程', 2], ['公里，', 2])
  await key('j', 'KeyJ', mod)
  await until(`document.querySelector('.hm-rewrite-card')?.dataset.state === 'idle'`, 'card')
  ai.state.answer = () => '一共 20 公里'
  await type('换个说法')
  await key('Enter', 'Enter', 0, '\r')
  await cardDone()
  assert.match(lastRequest().messages.at(-1).content, /要求：换个说法\n\n<text>\n全程 18 公里\n/)
  assert.ok(await js(`document.querySelector('.hm-rewrite-fact.changed').innerText.includes('18') && document.querySelector('.hm-rewrite-fact.changed').innerText.includes('20')`))
  await click('[data-rewrite-accept]')
  assert.equal(await js(`document.querySelector('[data-rewrite-accept]').innerText`), '仍然接受')
  // Asking again keeps the talk going.
  ai.state.answer = () => '总长 18 公里'
  await click('.hm-rewrite-foot input')
  await type('别改数字')
  await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelector('.hm-rewrite-text ins')?.innerText.includes('总')`, 'second answer')
  assert.equal(lastRequest().messages.length, 4)
  await cardDone()
  await accept()
  expected[2] = DOC[2]
  expected[4] = '路线总长 18 公里，早上 8:30 出发。'
  assert.equal(await saveNow(file), expected.join('\n'))

  // Two of three list items; then an answer that is no list.
  ai.state.answer = () => '水壶不是列表'
  await drag(['带水壶', 1], ['带雨衣', 1])
  await key('j', 'KeyJ', mod)
  await button('.hm-rewrite-actions', '润色')
  await cardDone()
  assert.match(lastRequest().messages.at(-1).content, /<text>\n- 带水壶\n- 带雨衣\n<\/text>/)
  await click('[data-rewrite-accept]')
  await until(`document.body.innerText.includes('没有按列表返回')`, 'shape message')
  ai.state.answer = () => '- 装满水的水壶\n- 轻便雨衣\n- 防晒'
  await button('.hm-rewrite-foot', '重来')
  await sleep(200)
  await cardDone()
  await accept()
  expected.splice(6, 2, '- 装满水的水壶', '- 轻便雨衣', '- 防晒')
  assert.equal(await saveNow(file), expected.join('\n'))

  // Several paragraphs become one.
  ai.state.answer = () => '两段合成一段。'
  await drag(['第一段要合并', 0], ['第二段也要合并', 5])
  await key('j', 'KeyJ', mod)
  await button('.hm-rewrite-actions', '缩短')
  await cardDone()
  await accept()
  const first = expected.indexOf('第一段要合并。')
  expected.splice(first, 3, '两段合成一段。')
  assert.equal(await saveNow(file), expected.join('\n'))

  // No selection: the paragraph with the caret; Escape leaves it alone.
  await mouse(await pointIn('引用里的一句话'))
  await key('j', 'KeyJ', mod)
  await until(`document.querySelector('.hm-ai-range')?.textContent.includes('引用里')`, 'range marked')
  await key('Escape', 'Escape')
  await until(`!document.querySelector('.hm-rewrite-card') && !document.querySelector('.hm-ai-range')`, 'closed')

  // A table is refused; a stopped answer cannot be accepted; edited meanwhile.
  await mouse(await pointIn('湖边'), { count: 2 })
  await key('j', 'KeyJ', mod)
  await until(`document.body.innerText.includes('请只选文字')`, 'table refused')
  ai.state.answer = () => '慢'.repeat(600)
  ai.state.delay = 30
  await mouse(await pointIn('最后一段不动'), { count: 3 })
  await rewriteMenu(await pointIn('最后一段不动'), 'longer')
  await until(`document.querySelector('.hm-rewrite-text')?.innerText.includes('慢慢')`, 'streaming')
  // The button stands still while the card grows with the text.
  const stopAt = () => js(`document.querySelector('[data-rewrite-stop]')?.getBoundingClientRect().top`)
  const before = await stopAt()
  await sleep(300)
  assert.equal(await stopAt(), before, 'the stop button moved')
  await shot('rewrite-running')
  await click('[data-rewrite-stop]')
  await until(`document.querySelector('.hm-rewrite-card')?.dataset.state === 'failed'`, 'stopped')
  assert.equal(await js(`Boolean(document.querySelector('[data-rewrite-accept]'))`), false)
  ai.state.delay = 0
  ai.state.answer = () => '新的结尾。'
  await button('.hm-rewrite-foot', '重来')
  await cardDone()
  await mouse(await pointIn('最后一段不动', 2))
  await type('改')
  await click('[data-rewrite-accept]')
  await until(`document.body.innerText.includes('刚才被改过')`, 'stale refused')
  assert.ok(await js(`${editor}.textContent.includes('最后改一段不动')`))
  await key('z', 'KeyZ', mod)
  await until(`${editor}.textContent.includes('最后一段不动')`, 'undone')
  assert.equal(await readFile(file, 'utf8'), expected.join('\n'))

  // The source editor.
  assert.ok(await toggleSource(app))
  await until(`document.querySelector('textarea.source-editor')?.offsetParent`, 'source mode')
  await js(`(() => { const s = [...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent); s.focus(); const i = s.value.indexOf('最后一段不动。'); s.setSelectionRange(i, i + 7) })()`)
  await key('j', 'KeyJ', mod)
  await button('.hm-rewrite-actions', '润色')
  await cardDone()
  await accept()
  expected[expected.length - 2] = '新的结尾。'
  assert.equal(await saveNow(file), expected.join('\n'))
  assert.ok(await toggleSource(app))
  await until(`${editor}?.offsetParent`, 'rich again')

  // 4. Chat.
  await click('[data-assistant-toggle=chat]')
  await until(`document.querySelector('.hm-chat-composer textarea')`, 'chat')
  ai.state.answer = () => '## 结论\n\n**18 公里**，见 ![图](http://127.0.0.1:9/leak.png) 和 [站点](https://example.com)。\n\n<img src=x onerror=alert(1)>\n\n- 一\n- 二'
  await click('.hm-chat-composer textarea')
  await type('全程多远？')
  await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelector('.hm-chat-answer')?.dataset.state === 'done'`, 'chat answer')
  await shot('chat')
  const chat = lastRequest()
  assert.equal(chat.messages[0].role, 'system')
  assert.ok(chat.messages[0].content.includes('路线总长 18 公里') && !chat.messages[0].content.includes(root))
  assert.equal(chat.messages.at(-1).content, '全程多远？')
  assert.equal(await js(`document.querySelectorAll('.hm-chat-answer img').length`), 0)
  assert.ok(await js(`document.querySelector('.hm-chat-answer').innerText.includes('[图片：图]') && document.querySelector('.hm-chat-answer strong').innerText === '18 公里'`))
  // Without the document; the talk so far goes along.
  ai.state.answer = () => '好的句子'
  assert.equal(await js(`document.querySelector('[data-chip=document] .hm-chat-chip-label').innerText`), 'a.md')
  await click('[data-chip=document] button')
  await until(`!document.querySelector('[data-chip=document]')`, 'document taken off')
  await click('.hm-chat-composer textarea')
  await type('再来一句')
  await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelectorAll('.hm-chat-answer[data-state=done]').length === 2`, 'second chat answer')
  assert.ok(!lastRequest().messages[0].content.includes('<document title'))
  assert.equal(lastRequest().messages.length, 4)
  await mouse(await pointIn('新的结尾。', 4))
  await sleep(200)
  await click('.hm-chat-answer:last-of-type [data-chat-insert]')
  expected[expected.length - 2] = '新的结尾好的句子。'
  assert.equal(await saveNow(file), expected.join('\n'))

  // 5. `/` commands.
  const field = '.hm-chat-composer textarea'
  const offered = () => js(`[...document.querySelectorAll('[data-chat-command]')].map((n) => n.dataset.chatCommand)`)
  const answers = () => js(`document.querySelectorAll('.hm-chat-answer[data-state=done]').length`)
  ai.state.answer = () => '一句话总结。'
  await click(field)
  await type('/')
  await until(`document.querySelectorAll('[data-chat-command]').length === 21`, 'all commands')
  assert.ok(!/chat\.cmd/.test(await js(`document.querySelector('[data-chat-commands]').innerText`)))
  await shot('commands')
  await key('Escape', 'Escape')
  assert.equal((await offered()).length, 0)
  await js(`document.querySelector('${field}').select()`)
  await type('/翻')
  assert.deepEqual(await offered(), ['translate'])
  // The document is not sent along (switched off above): say so, send nothing.
  let count = ai.requests.length
  await key('Enter', 'Enter', 0, '\r')
  assert.equal(ai.requests.length, count)
  await click('[data-chat-attach]')
  await click('[data-pick=document]')
  await until(`document.querySelector('[data-chip=document]')`, 'document back')
  await key('Escape', 'Escape')
  await click(field)
  await key('Tab', 'Tab')
  assert.equal(await js(`document.querySelector('${field}').value`), '/翻译 ')
  await type('日语')
  let done = await answers()
  await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelectorAll('.hm-chat-answer[data-state=done]').length === ${done + 1}`, 'translated')
  assert.match(lastRequest().messages.at(-1).content, /^翻译这篇文档[^]*补充要求：日语$/)
  assert.equal(await js(`[...document.querySelectorAll('.hm-chat-question')].at(-1).innerText`), '翻译 · 日语')
  // Arrow keys and Enter; a Chinese IME's 、; pinyin with an IME off.
  await type('、')
  await key('ArrowDown', 'ArrowDown')
  await key('ArrowUp', 'ArrowUp')
  done = await answers()
  await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelectorAll('.hm-chat-answer[data-state=done]').length === ${done + 1}`, 'summary')
  assert.match(lastRequest().messages.at(-1).content, /^总结这篇文档/)
  await type('/xdh')
  assert.deepEqual(await offered(), ['new'])
  // While an IME composes, Enter belongs to it.
  await js(`document.querySelector('${field}').select()`)
  count = ai.requests.length
  await app.send('Input.imeSetComposition', { text: "/zong'jie", selectionStart: 9, selectionEnd: 9 })
  await sleep(100)
  assert.deepEqual(await offered(), ['summary'])
  await app.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: 'Enter', windowsVirtualKeyCode: 229 })
  await sleep(100)
  assert.equal(ai.requests.length, count)
  await app.send('Input.insertText', { text: '/总结' })
  await sleep(100)
  assert.deepEqual(await offered(), ['summary'])
  await js(`document.querySelector('${field}').select()`)
  await type('/新对话')
  await key('Enter', 'Enter', 0, '\r')
  await until(`!document.querySelector('.hm-chat-answer')`, 'new chat')
  // Text with a slash in it is only text.
  await type('1/2 是多少')
  assert.equal((await offered()).length, 0)
  await js(`document.querySelector('${field}').select()`)

  // 6. Another model from the field.
  await type('/模型')
  await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelector('.hm-chat-service-menu')`, 'service menu')
  // The models are a list; what a model lets the user set stands beside its
  // name (user 2026-12-30), a list each.
  await until(`document.querySelectorAll('.hm-chat-service-menu [data-model]').length === 2`, 'models in the chat')
  assert.deepEqual(await js(`[document.activeElement.dataset.model, document.activeElement.ariaChecked]`), ['mock-large', 'true'])
  await shot('models')
  await key('ArrowDown', 'ArrowDown')
  assert.equal(await js(`document.activeElement.dataset.model`), 'mock-small')
  await click('.hm-chat-service-menu [data-model=mock-small]')
  await until(`document.querySelector('[data-chat-service]').innerText.trim() === 'mock-small' && !document.querySelector('.hm-chat-service-menu')`, 'model changed')
  await click(field)
  await type('你好')
  await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelector('.hm-chat-answer')?.dataset.state === 'done'`, 'answer of the other model')
  assert.equal(lastRequest().model, 'mock-small')
  assert.equal(await js(`document.querySelector('.hm-chat-answer .hm-chat-from').innerText.trim()`), 'mock-small')
  // How hard it reasons and how much goes along: a service that names its
  // models only, then one that says what they have.
  const enter = async (name) => { await click(`[data-chat-setting=${name}] > button`); await until(`document.querySelector('[data-chat-setting=${name}] [data-choice]')`, `the choices of ${name}`) }
  const choose = async (name, choice) => { await enter(name); await click(`[data-chat-setting=${name}] [data-choice="${choice}"]`); await until(`document.querySelector('[data-chat-setting=${name}]').dataset.value === '${choice}' && !document.querySelector('.hm-chat-setting-menu')`, `${name} ${choice}`) }
  const choices = async (name) => {
    await enter(name)
    const all = await js(`[[...document.querySelectorAll('[data-choice]')].map((n) => n.dataset.choice), document.querySelector('[data-choice][aria-checked=true]').dataset.choice, document.activeElement.dataset.choice]`)
    assert.equal(all[2], all[1], 'the keyboard is on the choice in force')
    await key('Escape', 'Escape')
    assert.equal(await js(`document.activeElement === document.querySelector('[data-chat-setting=${name}] > button')`), true, 'and back on the button')
    return all[0]
  }
  const now = (name) => js(`document.querySelector('[data-chat-setting=${name}]')?.dataset.value ?? null`)
  const oneLine = () => js(`(() => { const bar = document.querySelector('.hm-chat-bar').getBoundingClientRect(); return bar.height < 46 && [...document.querySelectorAll('.hm-chat-bar button')].every((n) => { const b = n.getBoundingClientRect(); return b.left >= bar.left && b.right <= bar.right }) })()`)
  const told = () => until(`document.querySelector('[data-model-about=told]')`, 'asked the service')
  assert.equal(lastRequest().reasoning_effort, undefined)
  await told()
  assert.deepEqual(await choices('thinking'), ['default', 'off', 'low', 'medium', 'high', 'max'])
  assert.equal(await now('context'), null, 'the service does not say how much it holds: nothing to choose')
  await choose('thinking', 'high')
  assert.equal(await js(`document.querySelector('[data-chat-setting=thinking] > button').innerText.trim()`), '高')
  // The keyboard goes down the list.
  await enter('thinking'); await key('ArrowUp', 'ArrowUp')
  assert.equal(await js(`document.activeElement.dataset.choice`), 'medium')
  await shot('thinking')
  await key('Escape', 'Escape')
  // A length: chosen where the service says how much the model holds.
  ai.state.models = [{ id: 'mock-large' }, { id: 'mock-small', context_window: 131072 }]
  await click('[data-chat-service]')
  await until(`document.querySelector('[data-chat-setting=context]')`, 'a length to choose')
  await key('Escape', 'Escape')
  await choose('context', 8192)
  assert.equal(await js(`document.querySelector('[data-chat-setting=context] > button').innerText.trim()`), '8K')
  assert.ok(await oneLine(), 'the bar is one line')
  ai.state.answer = () => '长'.repeat(7000)
  const counted = ai.state.count
  ai.state.count = null // a service that does not count: by our own estimate
  await click(field); await type('再想想'); await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelectorAll('.hm-chat-answer[data-state=done]').length === 2`, 'thought')
  assert.deepEqual([lastRequest().reasoning_effort, lastRequest().model, lastRequest().messages.length], ['high', 'mock-small', 4])
  // The long answer does not fit beside the next question: summed up first
  // (test-ai-compact-ui.mjs), nothing is left out without a word.
  ai.state.answer = () => '一句话总结。'
  await click(field); await type('还有呢'); await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelectorAll('.hm-chat-answer[data-state=done]').length === 3`, 'answered within 8K')
  assert.deepEqual(lastRequest().messages.map((m) => m.role), ['system', 'user'])
  assert.equal(lastRequest().messages.at(-1).content, '还有呢')
  assert.match(lastRequest().messages[0].content, /<earlier>\n一句话总结。\n<\/earlier>/)
  assert.equal(await js(`document.querySelector('[data-chat-compact]').dataset.chatCompact`), '4')
  ai.state.count = counted
  await shot('context-cut')
  await click(field); await type('/新对话'); await key('Enter', 'Enter', 0, '\r')
  await until(`!document.querySelector('.hm-chat-answer')`, 'new conversation')
  assert.deepEqual([await now('thinking'), await now('context')], ['high', '8192'])
  assert.deepEqual((await js(`window.api.aiList().then((r) => [r.items[0].thinking, r.items[0].context])`)), ['high', 8192])
  // Another model, whose service says what it has.
  ai.state.models = [{ id: 'mock-told', context_window: 131072, effort: { supported_levels: ['low', 'max'] } }, { id: 'mock-plain', context_window: 32768, supports_reasoning: false }, { id: 'mock-small' }]
  const swap = async (model) => {
    await click('[data-chat-service]'); await until(`document.querySelector('[data-model=${model}]')`, `${model} in the list`)
    await click(`[data-model=${model}]`)
    await until(`document.querySelector('[data-chat-service]').title.endsWith('${model}') && !document.querySelector('.hm-chat-service-menu')`, model); await told()
  }
  await swap('mock-told')
  assert.deepEqual(await choices('thinking'), ['default', 'off', 'low', 'max'])
  assert.deepEqual(await choices('context'), ['default', '8192', '16384', '32768', '65536'])
  assert.deepEqual([await now('thinking'), await now('context')], ['default', '8192'], 'a level it does not have is none')
  await enter('context'); assert.match(await js(`document.querySelector('[data-choice=default]').innerText`), /用满上限 128K/)
  await shot('told')
  await key('Escape', 'Escape')
  await swap('mock-plain')
  assert.equal(await now('thinking'), null, 'a model without levels: nothing beside its name')
  await swap('mock-small')
  await choose('thinking', 'default'); await choose('context', 'default')
  assert.deepEqual([await now('thinking'), await now('context')], ['default', 'default'], 'what it said a moment ago is kept')
  // Many models: a field to find one; the list is asked for at every opening.
  ai.state.models = ['mock-small', ...Array.from({ length: 30 }, (_, i) => `many-${i}`)].map((id) => ({ id }))
  await click('[data-chat-service]'); await until(`document.querySelector('.hm-chat-model-search input')`, 'a field to find a model')
  await click('.hm-chat-model-search input'); await type('many-27')
  await until(`document.querySelectorAll('.hm-chat-service-menu [data-model]').length === 1`, 'found')
  await shot('find-model')
  await click('.hm-chat-service-menu [data-model=many-27]')
  await until(`document.querySelector('[data-chat-service]').title.endsWith('many-27')`, 'picked')
  await swap('mock-small')
  ai.state.models = null
  // The service refuses the key: said here, with the way to it; the choices stay.
  ai.state.badKey = true
  await click('[data-chat-service]'); await until(`document.querySelector('.hm-chat-service-error [data-chat-check]')`, 'the refusal')
  assert.match(await js(`document.querySelector('.hm-chat-service-error').innerText`), /不接受这个 API key/)
  assert.equal(await now('thinking'), 'default')
  await shot('refused')
  ai.state.badKey = false
  await click('[data-about-again]'); await until(`!document.querySelector('.hm-chat-service-error')`, 'asked again')
  await key('Escape', 'Escape')
  await click('.hm-pane-tab.active [data-pane-tab-close]')
  await until(`document.querySelectorAll('.hm-chat-answer').length === 3`, 'back in the other conversation')
  await sleep(700) // kept
  await stopBuiltElectron(app)

  // CRLF + cold reopen: only the rewritten line differs, and it reads back the same.
  const crlf = join(root, 'b.md')
  await writeFile(crlf, DOC.join('\r\n'))
  await start(crlf)
  ai.state.answer = () => '## 新标题\n\n新的开头。'
  await drag(['周末骑行', 1], ['没有画面', 2])
  await key('j', 'KeyJ', mod)
  await button('.hm-rewrite-actions', '润色')
  await cardDone()
  assert.match(lastRequest().messages.at(-1).content, /<text>\n# 周末骑行\n\n开头/)
  await accept()
  assert.equal(await saveNow(crlf), ['## 新标题', '', '新的开头。', ...DOC.slice(3)].join('\r\n'))
  const shown = await js(`${editor}.innerText`)
  await stopBuiltElectron(app)
  const trip = join(root, '行程')
  await mkdir(join(trip, '第一天'), { recursive: true })
  await writeFile(join(trip, '总览.md'), '全程 42 公里')
  await writeFile(join(trip, '第一天', '早上.md'), '带早饭')
  await writeFile(join(trip, '表.bin'), Buffer.from([0, 1, 2]))
  await start(crlf, 'profile', [trip])
  assert.equal(await js(`${editor}.innerText`), shown)

  // 7. After a restart: the conversations are there.
  const rows = () => js(`[...document.querySelectorAll('[data-chat-id] strong')].map((n) => n.innerText)`)
  const ask = async (text, { over = false } = {}) => {
    const before = ai.requests.length
    if (!over) await click(field)
    await type(text)
    await key('Enter', 'Enter', 0, '\r')
    for (let i = 0; i < 100 && ai.requests.length === before; i += 1) await sleep(50)
  }
  const chatDone = () => until(`[...document.querySelectorAll('.hm-chat-answer')].at(-1)?.dataset.state === 'done'`, 'chat answer')
  await click('[data-assistant-toggle=chat]')
  const tabs = () => js(`[...document.querySelectorAll('.hm-pane-tab')].map((n) => [n.querySelector('.hm-pane-tab-title').innerText, n.classList.contains('active'), n.dataset.state || ''])`)
  await until(`document.querySelectorAll('.hm-pane-tab').length === 2 && document.querySelector('.hm-chat-answer')`, 'the open conversations are back')
  assert.deepEqual(await tabs(), [['全程多远？', false, ''], ['你好', true, '']])
  await click('[data-chat-history-button]')
  await until(`document.querySelectorAll('[data-chat-id]').length === 2`, 'history')
  assert.deepEqual(await rows(), ['你好', '全程多远？'])
  await type('多远')
  await until(`document.querySelectorAll('[data-chat-id]').length === 1`, 'found')
  await click('.hm-chat-history-open')
  await until(`document.querySelectorAll('.hm-chat-answer[data-state=done]').length === 4`, 'the old conversation')
  assert.ok(await js(`document.querySelector('.hm-chat-answer').innerText.includes('18 公里')`))
  // It goes on where it was.
  ai.state.answer = () => '接着说。'
  await ask('还有吗')
  assert.equal(lastRequest().messages.length, 10)
  assert.equal(lastRequest().model, 'mock-large', 'its own model, not the one chosen in the other conversation')
  await chatDone()
  // Rename, delete, undo.
  await click('[data-chat-history-button]')
  await until(`document.querySelectorAll('[data-chat-id]').length === 2`, 'history again')
  await mouseMove(await at(`document.querySelector('[data-chat-id]')`, 'row'))
  await click('[data-chat-rename]')
  await type('骑行的路线')
  await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelector('[data-chat-id] strong')?.innerText === '骑行的路线'`, 'renamed')
  await shot('history')
  await click('[data-chat-delete]')
  await until(`document.querySelectorAll('[data-chat-id]').length === 1`, 'deleted')
  await mouse(await at(`[...document.querySelectorAll('button')].find((n) => n.innerText.trim() === '撤销' && n.offsetParent)`, 'undo'))
  await until(`document.querySelectorAll('[data-chat-id]').length === 2`, 'undone')
  assert.ok((await rows()).includes('骑行的路线'))
  assert.deepEqual((await tabs()).map(([title]) => title), ['你好'], 'deleted: its tab is gone')

  // 8. A folder of the workspace, by hand; its documents go along by name.
  await click('[data-chat-new]')
  await until(`document.querySelector('${field}') && !document.querySelector('.hm-chat-answer')`, 'new conversation')
  assert.equal(await js(`document.querySelectorAll('[data-chat-recent]').length`), 2, 'recent conversations')
  await click(field)
  await type('@')
  await until(`document.querySelector('[data-chat-picker]')`, 'the @ key opens the picker')
  assert.equal(await js(`document.querySelector('${field}').value`), '')
  await click('[data-pick=folder]')
  await until(`document.querySelectorAll('[data-pick=file]').length === 1 && document.querySelectorAll('[data-pick=folder]').length === 1`, 'inside the folder')
  await click('[data-pick=whole]')
  await until(`document.querySelector('[data-chip=folder] .hm-chat-chip-count')?.innerText === '2 篇'`, 'folder counted')
  await shot('picker')
  // Search finds a file in a subfolder; chosen twice, it is off again.
  await click('[data-chat-picker] input')
  await type('早上')
  await until(`document.querySelector('[data-pick=file] strong')?.innerText === '早上.md'`, 'found by name')
  await key('Enter', 'Enter', 0, '\r')
  await until(`document.querySelector('[data-chip=file]')`, 'file attached')
  await key('Enter', 'Enter', 0, '\r')
  await until(`!document.querySelector('[data-chip=file]')`, 'file off')
  await key('Escape', 'Escape')
  await until(`!document.querySelector('[data-chat-picker]')`, 'picker closed')
  ai.state.answer = () => '42 公里。'
  await ask('总共多远')
  const material = lastRequest().messages[0].content
  for (const part of ['<folder name="行程" files="2">', '<file path="行程/总览.md">\n全程 42 公里', '<file path="行程/第一天/早上.md">\n带早饭', '<document title="b.md">']) assert.ok(material.includes(part), part)
  assert.ok(!material.includes(root))
  await chatDone()
  assert.match(await js(`document.querySelector('.hm-chat-context').innerText`), /b\.md[^]*行程/)
  // Dropped from the system: cannot be read → said, not kept.
  await js(`(() => { const d = new DataTransfer(); d.setData('application/x-horsemd-path', ${JSON.stringify(join(trip, '表.bin'))}); document.querySelector('.hm-chat-composer').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })) })()`)
  await until(`document.body.innerText.includes('读不了。可以添加') && !document.querySelector('[data-chip=file]')`, 'binary refused')

  // 9. Thinking, an answer as it comes, stop, edit.
  ai.state.delay = 30
  ai.state.thoughts = '先看总里程，再看时间。'.repeat(4)
  ai.state.answer = () => '**重点**在 `这里`。\n\n' + '一段很长的回答。'.repeat(60)
  await ask('慢慢说')
  await until(`document.querySelector('.hm-chat-thoughts')?.innerText.includes('正在思考')`, 'thinking')
  await until(`document.querySelector('.hm-chat-markdown.live')`, 'streaming')
  for (let i = 0; i < 12; i += 1) { assert.ok(!/\*\*|\u0060/.test(await js(`document.querySelector('.hm-chat-markdown.live')?.innerText || ''`)), 'half a mark shows'); await sleep(40) }
  await click('[data-chat-stop]')
  await until(`[...document.querySelectorAll('.hm-chat-answer')].at(-1)?.dataset.state === 'stopped'`, 'stopped')
  ai.state.delay = 0
  ai.state.thoughts = ''
  // A wheel upwards ends the following, and what opens stays in sight.
  await app.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...await at(`document.querySelector('.hm-chat-list')`, 'list'), deltaX: 0, deltaY: -4000 })
  await until(`document.querySelector('.hm-chat-list').scrollTop < 5`, 'scrolled up')
  await click('.hm-chat-thoughts button')
  await until(`document.querySelector('.hm-chat-thoughts-text')?.innerText.includes('先看总里程')`, 'thoughts open')
  await sleep(400)
  assert.ok(await js(`(() => { const b = document.querySelector('.hm-chat-thoughts').getBoundingClientRect(); const l = document.querySelector('.hm-chat-list').getBoundingClientRect(); return b.top >= l.top - 1 && b.top < l.bottom })()`), 'the thinking was scrolled away')
  await mouseMove(await at(`[...document.querySelectorAll('.hm-chat-question')].at(-1)`, 'question'))
  await mouse(await at(`[...document.querySelectorAll('[data-chat-edit]')].at(-1)`, 'edit'))
  await until(`document.querySelector('${field}').value === '慢慢说' && document.querySelector('.hm-chat-editing')`, 'editing')
  await js(`document.querySelector('${field}').select()`)
  ai.state.answer = () => '好。'
  await ask('快点说', { over: true })
  await chatDone()
  assert.deepEqual(await js(`[...document.querySelectorAll('.hm-chat-question')].map((n) => n.innerText)`), ['总共多远', '快点说'])
  assert.ok(!JSON.stringify(lastRequest().messages).includes('先看总里程'), 'thoughts are not sent back')
  // The answer in the clipboard, a check mark for a moment.
  await click('.hm-chat-answer.last [data-chat-copy]')
  assert.ok(await js(`document.querySelector('.hm-chat-answer.last [data-chat-copy]').classList.contains('done')`))

  // 10. Two at once, each with its own answer, draft, model and place.
  ai.state.delay = process.platform === 'win32' ? 150 : 40 // clicks are slow there
  ai.state.answer = (question) => (question.includes('甲') ? '甲的回答。' : '乙的回答。').repeat(120)
  // Found anew each time: the row moves sideways when it is full.
  const pickTab = async (title) => mouse(await at(`[...document.querySelectorAll('.hm-pane-tab [role=tab]')].find((n) => n.innerText.trim() === ${JSON.stringify(title)})`, title))
  await click('[data-chat-new]')
  await ask('问甲')
  await until(`document.querySelector('.hm-chat-answer')?.innerText.includes('甲的')`, 'the first is being answered')
  await click('[data-chat-new]')
  await until(`!document.querySelector('.hm-chat-answer')`, 'an empty one beside it')
  await ask('问乙')
  await until(`document.querySelector('.hm-chat-answer')?.innerText.includes('乙的')`, 'the second at the same time')
  assert.deepEqual((await tabs()).slice(-2), [['问甲', false, 'running'], ['问乙', true, 'running']])
  await shot('chat-tabs')
  await click(field)
  await type('没发的草稿')
  await until(`[...document.querySelectorAll('.hm-pane-tab')].at(-2).dataset.state === 'new'`, 'answered behind: a dot', 40000)
  await pickTab('问甲')
  await until(`document.querySelector('.hm-chat-question')?.innerText === '问甲'`, 'the first again')
  assert.ok(await js(`!document.querySelector('.hm-chat-list').innerText.includes('乙') && document.querySelector('.hm-chat-answer').innerText.includes('甲的回答。'.repeat(120))`), 'whole, and nothing of the other')
  assert.equal((await tabs()).at(-2)[2], '', 'seen')
  assert.equal(await js(`document.querySelector('${field}').value`), '')
  // Left scrolled up, it is found scrolled up.
  await app.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...await at(`document.querySelector('.hm-chat-list')`, 'list'), deltaX: 0, deltaY: -300 })
  await until(`document.querySelector('.hm-chat-list').scrollTop < 2`, 'scrolled up in the first')
  await sleep(300)
  const place = await js(`document.querySelector('.hm-chat-list').scrollTop`)
  await pickTab('问乙')
  await until(`document.querySelector('${field}').value === '没发的草稿'`, 'the draft is kept')
  await until(`document.querySelector('.hm-chat-answer.last')?.dataset.state === 'done'`, 'the second answer', 40000)
  await pickTab('问甲')
  await sleep(200)
  const spot = await js(`(() => { const l = document.querySelector('.hm-chat-list'); return [l.scrollTop, l.scrollHeight, l.clientHeight] })()`)
  assert.ok(Math.abs(spot[0] - place) < 2, `the place is kept: ${spot} was ${place}`)
  // Closed while it is answered: it goes on, and is in the history.
  ai.state.answer = () => '收工。'.repeat(40)
  await ask('再问')
  await until(`document.querySelector('.hm-chat-answer.last')?.innerText.includes('收工')`, 'running')
  await click('.hm-pane-tab.active [data-pane-tab-close]')
  assert.ok(!(await tabs()).some(([title]) => title === '问甲'))
  await sleep(2500)
  await click('[data-chat-history-button]')
  await mouse(await at(`[...document.querySelectorAll('.hm-chat-history-open')].find((n) => n.innerText.includes('问甲'))`, 'in the history'))
  await until(`document.querySelector('.hm-chat-answer.last')?.dataset.state === 'done' && document.querySelector('.hm-chat-answer.last').innerText.includes('收工。'.repeat(40))`, 'finished behind, whole')
  // The last tab closed leaves an empty one.
  for (let i = (await tabs()).length; i > 0; i -= 1) await click('.hm-pane-tab.active [data-pane-tab-close]')
  assert.deepEqual(await tabs(), [['新对话', true, '']])
  assert.ok(!(await js(`document.querySelector('.hm-assistant').innerText`)).match(/chat\.|assistant\.|tabs\./), 'a text is missing')
  assert.equal(await js(`Boolean(document.querySelector('.hm-save-fab'))`), false)
  console.log('AI chat + rewrite: ok')
} finally {
  if (app) await stopBuiltElectron(app).catch(() => {})
  ai.close()
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
