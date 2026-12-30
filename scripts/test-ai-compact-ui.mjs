// Compacting a conversation of AI 对话 and what its context holds, in the real
// app with real clicks and keys against a local stand-in service: the ring and
// its list, /compact, the button, by itself when the context is nearly full or
// the service says it is too much, a restart, a question changed above the
// summary, failures, stop. SHOTS=<dir>.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { startMockAi } from './lib/mock-ai-server.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-ai-compact-'))
const ai = await startMockAi()
const file = join(root, '骑行.md')
await writeFile(file, '# 周末骑行\n\n湖边那天{==风很大==}{>>写细一点<<}。\n')
let app = null
const js = (code) => app.evaluate(code)
const shot = async (name) => {
  if (!process.env.SHOTS) return
  await sleep(350)
  const clip = await js(`(() => { const p = document.querySelector('.hm-assistant').getBoundingClientRect(); return { x: p.left, y: Math.max(0, p.bottom - 560), width: p.width, height: 560, scale: 2 } })()`)
  await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((await app.send('Page.captureScreenshot', { clip })).result.data, 'base64'))
}
const until = async (code, what, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  throw new Error(`${what}: ${await js(`JSON.stringify([document.querySelector('.hm-toast')?.innerText, document.querySelector('.hm-assistant')?.innerText?.slice(-500)])`)}`)
}
const click = async (selector) => {
  await until(`document.querySelector(${JSON.stringify(selector)})`, selector)
  if (process.platform === 'win32') await sleep(250)
  const at = await js(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); n.scrollIntoView({ block: 'nearest' }); const b = n.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
  for (const [type, clickCount] of [['mouseMoved', 0], ['mousePressed', 1], ['mouseReleased', 1]]) await app.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount })
  await sleep(120)
}
const key = async (name, code) => {
  for (const type of ['keyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code, ...(name === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) })
  await sleep(80)
}
const say = async (text) => { await click('.hm-chat-composer textarea'); await app.send('Input.insertText', { text }); await sleep(80); await key('Enter', 13) }
const answers = () => js(`document.querySelectorAll('.hm-chat-answer').length`)
const ask = async (text) => {
  const before = await answers()
  await say(text)
  await until(`document.querySelectorAll('.hm-chat-answer').length === ${before + 1} && document.querySelector('.hm-chat-answer.last').dataset.state !== 'running'`, text)
}
const chats = () => ai.requests.filter(({ url }) => url.endsWith('/chat/completions')).map(({ body }) => body)
const isSummary = (body) => /<talk>/.test(body.messages.at(-1).content)
const line = () => js(`document.querySelector('[data-chat-compact]')?.dataset.chatCompact ?? null`)
const share = () => js(`Number(document.querySelector('[data-chat-usage]').dataset.share)`)
const start = async () => {
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 29700 + process.pid % 60, cleanProfile: false, appArgs: [file, '--horsemd-input-trace'] })
  await until(`document.querySelector('.ProseMirror[data-horsemd-ready]') || document.querySelector('.ProseMirror')`, 'the document')
}

const REPLY = (n) => `第 ${n} 个版本：湖边那天风很大，我们八点半出发，骑了 18 公里。\n\n${'路上停下来两次，喝水，看人放风筝。'.repeat(45)}`
let n = 0
ai.state.answer = (last) => (/<talk>/.test(last) ? '## 要什么\n- 游记开头，不用感叹号\n\n## 已定\n- 标题：**湖边的风**\n- 全程 18 公里' : REPLY(n += 1))
ai.state.models = [{ id: 'deepseek-chat', context_window: 8192 }, { id: 'deepseek-unknown' }, { id: 'deepseek-long', context_window: 1048576 }]

try {
  await start()
  await js(`(async () => { const k = 'horsemd.settings.v1'; const s = { ...JSON.parse(localStorage.getItem(k) || '{}'), aiEnabled: true }; localStorage.setItem(k, JSON.stringify(s)); dispatchEvent(new StorageEvent('storage', { key: k, newValue: JSON.stringify(s) })); await window.api.aiSave({ service: 'deepseek', name: 'DeepSeek', baseUrl: ${JSON.stringify(ai.url)}, model: 'deepseek-chat', key: 'sk-good' }) })()`)
  await click('[data-assistant-toggle=chat]')
  await until(`document.querySelector('[data-model-about=told]')`, 'the service')
  assert.equal(await js(`Boolean(document.querySelector('[data-chat-usage]'))`), false, 'nothing asked, nothing to count')
  await say('/compact'); await until(`/最近一问一答/.test(document.querySelector('.hm-toast')?.innerText)`, 'nothing to compact')
  assert.equal(chats().length, 0)

  // The ring and its list, by the service's own count.
  await ask('写个开头，不用感叹号')
  assert.deepEqual(chats()[0].stream_options, { include_usage: true })
  const first = await share()
  assert.ok(first > 0 && first < 40, first)
  await click('[data-chat-usage] > button')
  const list = await js(`document.querySelector('.hm-chat-usage-menu').innerText`)
  assert.match(list, /上下文\s+[\d.]+K? \/ 8K/); assert.match(list, /文档\s[^]*对话\s[^]*说明和要求/)
  assert.equal(await js(`document.querySelector('[data-chat-compact-now]').disabled`), true)
  await key('Escape', 27)

  // By hand, with what to keep.
  await ask('再来一版')
  const second = await share()
  assert.ok(second > first)
  await click('[data-chat-usage] > button'); await shot('usage')
  assert.equal(await js(`document.querySelector('[data-chat-compact-now]').disabled`), false)
  await key('Escape', 27)
  await say('/compact 留下标题')
  await until(`document.querySelector('[data-chat-compact]')`, 'compacted')
  const summary = chats().at(-1)
  assert.ok(isSummary(summary)); assert.equal(summary.reasoning_effort, undefined)
  assert.match(summary.messages.at(-1).content, /^要求：留下：\n1\. [^]*这次特别要留下：留下标题[^]*【用户】\n写个开头，不用感叹号\n\n【AI】\n第 1 个版本/)
  assert.doesNotMatch(summary.messages.at(-1).content, /再来一版|写细一点/)
  assert.equal(await line(), '2')
  assert.equal(await answers(), 2, 'every message is still there')
  assert.match(await js(`document.querySelector('.hm-toast').innerText`), /已压缩：[\d.]+K? → \d+/)
  assert.ok(await share() < second)
  await click('[data-chat-compact] > button'); assert.match(await js(`document.querySelector('.hm-chat-compact-text').innerText`), /湖边的风/)
  await shot('summary')
  await click('[data-chat-compact] > button')
  await ask('改短')
  let sent = chats().at(-1)
  assert.match(sent.messages[0].content, /<earlier>\n## 要什么[^]*湖边的风/)
  assert.deepEqual(sent.messages.slice(1).map((m) => [m.role, m.content.slice(0, 6)]), [['user', '再来一版'], ['assistant', '第 2 个版'], ['user', '改短']])

  // By itself, before the first message would be left out.
  for (let i = 0; i < 14 && await line() === '2'; i += 1) await ask(`接着写第 ${i} 段`)
  assert.ok(Number(await line()) > 2, 'compacted by itself')
  sent = chats()
  assert.ok(isSummary(sent.at(-2)) && !isSummary(sent.at(-1)))
  assert.match(sent.at(-2).messages.at(-1).content, /<earlier>\n## 要什么/, 'the summary so far goes into the next one')
  assert.equal(await js(`/没有发送/.test(document.querySelector('.hm-chat-thread').innerText)`), false, 'nothing was left out')
  await shot('auto')

  // Over a restart; the question above the summary changed: no summary.
  const kept = await line()
  await sleep(700); await stopBuiltElectron(app); await start()
  await click('[data-assistant-toggle=chat]')
  await until(`document.querySelector('[data-chat-compact]')`, 'the summary is kept')
  assert.equal(await line(), kept); assert.ok(await share() > 0)
  await js(`(document.querySelector('[data-chat-edit]').click(), 1)`)
  await until(`document.querySelector('.hm-chat-editing')`, 'changing the first question'); await key('Enter', 13)
  await until(`document.querySelectorAll('.hm-chat-answer').length === 1 && document.querySelector('.hm-chat-answer.last').dataset.state === 'done'`, 'asked again')
  assert.equal(await line(), null); assert.doesNotMatch(chats().at(-1).messages[0].content, /<earlier>/)

  // Nobody says how much it holds: a number; too much is made to fit.
  await click('[data-chat-service]'); await click('[data-model=deepseek-unknown]')
  await until(`document.querySelector('[data-chat-service]').title.endsWith('unknown') && document.querySelector('[data-model-about=told]')`, 'another model')
  await ask('第二个'); await ask('第三个')
  assert.equal(await share(), 0); assert.match(await js(`document.querySelector('[data-chat-usage] > button').innerText`), /^[\d.]+K$/)
  ai.state.limit = ai.state.count(chats().at(-1)) + 300
  await ask('第四个')
  assert.equal(await js(`document.querySelector('.hm-chat-answer.last').dataset.state`), 'done')
  assert.ok(Number(await line()) > 0)
  ai.state.limit = 0

  // Stopped, refused: the conversation stays as it was.
  await ask('第五个'); await ask('第六个')
  const before = await line()
  ai.state.delay = 150
  await say('/compact')
  await until(`document.querySelector('.hm-chat-packing')`, 'says that it works'); await shot('packing')
  await click('[data-chat-stop]')
  await until(`!document.querySelector('.hm-chat-packing')`, 'stopped'); assert.equal(await line(), before)
  ai.state.delay = 0
  ai.state.refuse = { status: 500, message: 'down' }
  await say('/compact'); await until(`/没有压缩成/.test(document.querySelector('.hm-toast')?.innerText)`, 'says why')
  assert.equal(await line(), before)
  ai.state.refuse = null
  await click('[data-chat-usage] > button'); await click('[data-chat-compact-now]')
  await until(`document.querySelector('[data-chat-compact]')?.dataset.chatCompact !== ${JSON.stringify(before)}`, 'the button does it')

  // Everything beside each other in the narrowest panel: one line, all of it in
  // the field, the list inside the panel.
  await click('[data-chat-service]'); await click('[data-model=deepseek-long]')
  await until(`document.querySelector('[data-chat-setting=context]')`, 'a model that holds more')
  const grip = await js(`(() => { const b = document.querySelector('.hm-assistant').getBoundingClientRect(); return { x: b.left + 1, y: b.top + 300, right: b.right } })()`)
  for (const [type, x, buttons] of [['mouseMoved', grip.x, 0], ['mousePressed', grip.x, 1], ['mouseMoved', grip.right - 220, 1], ['mouseMoved', grip.right - 200, 1], ['mouseReleased', grip.right - 200, 0]]) await app.send('Input.dispatchMouseEvent', { type, x, y: grip.y, button: 'left', buttons, clickCount: 1 })
  await until(`document.querySelector('.hm-assistant').offsetWidth === 320`, 'as narrow as it goes')
  await click('[data-chat-usage] > button'); await shot('narrow')
  assert.deepEqual(await js(`(() => {
    const box = (n) => n.getBoundingClientRect(), panel = box(document.querySelector('.hm-assistant')), bar = box(document.querySelector('.hm-chat-bar')), menu = box(document.querySelector('.hm-chat-usage-menu'))
    return [document.querySelectorAll('.hm-chat-bar button.hm-chat-fill, .hm-chat-bar > * > button').length >= 5, bar.height < 46, [...document.querySelectorAll('.hm-chat-bar > *')].every((n) => box(n).right <= bar.right + 1), menu.left >= panel.left && menu.right <= panel.right]
  })()`), [true, true, true, true])
  console.log('AI chat compact: ok')
} finally {
  if (app) await stopBuiltElectron(app).catch(() => {})
  ai.close()
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
