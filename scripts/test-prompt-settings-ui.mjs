// Settings › 提示词 (user request 2026-12-27) in the real app: changed in the
// settings window with real clicks and keys, used in the document window.
//   1. groups of features that are off say so; the default is shown whole;
//   2. a changed / hidden / added command and rewrite action in the menus, and
//      what is really sent (a stand-in service); the standing wishes with it;
//   3. the comment card's copy for AI; tokens, preview, restore + undo;
//   4. kept over a restart; an entry left empty is not.
// SHOTS=<dir> keeps pictures.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { connectCdp, sleep } from './lib/cdp.mjs'
import { startMockAi } from './lib/mock-ai-server.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-prompts-ui-'))
const port = 29500 + process.pid % 90
const slow = process.platform === 'win32'
const ai = await startMockAi()
const file = join(root, 'a.md')
await writeFile(file, '# 周末骑行\n\n开头这一句太平了。\n\n这里{==有点啰嗦==}{>>缩短一半<<}。\n')
// The system's clipboard is the user's: put back at the end (macOS; the
// Windows machine is for tests).
const utf8 = { env: { ...process.env, LANG: 'en_US.UTF-8' } }
const clipboard = () => (slow
  ? Buffer.from(execFileSync('powershell.exe', ['-NoProfile', '-Command', '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((Get-Clipboard -Raw)))']).toString(), 'base64').toString()
  : execFileSync('pbpaste', [], utf8).toString())
const clipboardBefore = process.platform === 'darwin' ? execFileSync('pbpaste', [], utf8) : null
let app = null
let settings = null

const tools = (page) => {
  const js = (code) => page.evaluate(code)
  const shot = async (name) => {
    if (!process.env.SHOTS || slow) return
    await mkdir(process.env.SHOTS, { recursive: true })
    const answer = await page.send('Page.captureScreenshot')
    await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((answer.result || answer).data, 'base64'))
  }
  const until = async (code, what, ms = 9000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
    await shot('failed')
    throw new Error(`${what}: ${(await js('document.body.innerText')).slice(0, 700)}`)
  }
  const at = async (code, what) => {
    const find = `(() => { const n = ${code}; if (!n) return null; n.scrollIntoView({ block: 'nearest' }); const b = n.getBoundingClientRect(); return b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null })()`
    let point = await until(find, what)
    for (;;) { await sleep(slow ? 250 : 30); const now = await until(find, what); if (now.x === point.x && now.y === point.y) return now; point = now }
  }
  const mouse = async (point, { button = 'left', count = 1 } = {}) => {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    for (let click = 1; click <= count; click += 1) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...point, button, clickCount: click })
    await sleep(120)
  }
  const click = async (selector) => mouse(await at(`document.querySelector(${JSON.stringify(selector)})`, selector))
  const type = async (text) => { await page.send('Input.insertText', { text }); await sleep(80) }
  const key = async (name, code, virtual, modifiers = 0, text) => {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, modifiers, windowsVirtualKeyCode: virtual, ...(text ? { text } : {}) })
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers })
    await sleep(80)
  }
  return { js, shot, until, at, mouse, click, type, key }
}
let doc = null
let set = null
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const start = async () => {
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), cleanProfile: false, port, settingsWindow: true, appArgs: [file, '--horsemd-input-trace'] })
  doc = tools(app)
  await doc.until(`${editor}?.dataset.horsemdReady === 'true'`, 'editor ready', 20000)
  await sleep(400)
}
const openSettings = async (section) => {
  await doc.js(`window.api.openSettingsWindow(${JSON.stringify(section)})`)
  for (let i = 0; i < 100; i += 1) {
    const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((page) => page.type === 'page' && page.url.includes('hmWindow=settings'))
    if (target) { settings ||= await connectCdp({ port, attempts: 20, match: (page) => page.id === target.id }); break }
    await sleep(100)
  }
  set = tools(settings)
  await set.until(`document.querySelector('.settings-nav-item.active')`, 'settings window', 15000)
}
const row = (id) => `[data-prompt=${JSON.stringify(id)}]`
const area = (id) => `${row(id)} textarea`
const text = (id) => set.js(`document.querySelector(${JSON.stringify(area(id))}).value`)
const openRow = async (id) => { await set.click(`${row(id)} .hm-prompt-open`); await set.until(`document.querySelector(${JSON.stringify(area(id))})`, `${id} open`) }
const rewrite = async (id, value) => {
  await set.click(area(id))
  await set.js(`document.activeElement.select()`)
  await set.type(value)
}
const saved = () => doc.js(`JSON.parse(localStorage.getItem('horsemd.settings.v1')).aiPrompts`)
const menu = (kind) => doc.js(`[...document.querySelectorAll('${kind}')].map((n) => n.dataset.chatCommand || n.dataset.aiRewrite)`)
const system = () => ai.requests.at(-1).body.messages[0].content
const asked = () => ai.requests.at(-1).body.messages.at(-1).content
const answered = (n) => doc.until(`document.querySelectorAll('.hm-chat-answer[data-state=done]').length === ${n}`, `answer ${n}`)

try {
  await start()
  // 1. Everything off.
  await openSettings('prompts')
  assert.equal(await set.js(`document.querySelector('.settings-nav-item.active').innerText.trim()`), '提示词')
  assert.deepEqual(await set.js(`[...document.querySelectorAll('[data-prompt]')].map((n) => n.dataset.prompt)`), ['review'])
  await set.click('[data-settings-prompts=chat] .hm-assistant-link')
  await set.until(`document.querySelector('[data-settings-assistant=ai]')`, 'AI settings')
  await set.click('[data-settings-assistant=ai] .hm-toggle')
  await set.click('[data-settings-assistant=terminal] .hm-toggle')
  const connected = await set.js(`window.api.aiSave({ service: 'custom', name: 'mock', baseUrl: ${JSON.stringify(ai.url)}, key: 'sk-good', model: 'mock-large' })`)
  assert.equal(connected.ok, true, JSON.stringify(connected))
  await openSettings('prompts')
  await set.until(`document.querySelectorAll('[data-prompt-list=chat] .hm-prompt').length === 13 && document.querySelectorAll('[data-prompt-list=rewrite] .hm-prompt').length === 7`, 'both lists')
  await set.shot('prompts')

  // 3a. The terminal's text: default, tokens, preview.
  await openRow('notes')
  assert.equal(await text('notes'), '{文件} 的批注：\n{批注}')
  const preview = () => set.js(`document.querySelector('.hm-prompt-preview pre').innerText`)
  assert.ok((await preview()).startsWith('~/文章/周末骑行.md 的批注：\n1. 「这次骑行很开心。」 → '))
  await rewrite('notes', '按这些批注改，改完告诉我：')
  await set.key('Enter', 'Enter', 13, 0, '\r')
  await set.click(`${row('notes')} [data-token=notes]`)
  assert.equal(await text('notes'), '按这些批注改，改完告诉我：\n{批注}')
  assert.ok((await preview()).startsWith('按这些批注改，改完告诉我：\n1. 「'))
  await set.shot('notes')
  assert.equal((await saved()).notes, '按这些批注改，改完告诉我：\n{批注}')
  await set.click('[data-prompt-restore]')
  assert.equal(await text('notes'), '{文件} 的批注：\n{批注}')
  assert.equal((await saved()).notes, '')
  await set.click('[data-prompt-undo]')
  assert.equal((await saved()).notes, '按这些批注改，改完告诉我：\n{批注}')

  // 2. Chat: standing wishes, one changed, one hidden, one added.
  await openRow('chatRules')
  await rewrite('chatRules', '不要用感叹号')
  // 填入批注 without words of one's own.
  await openRow('chatNotes')
  assert.equal(await text('chatNotes'), '按批注改写对应的原句。')
  await rewrite('chatNotes', '照批注改，别的不动。')
  assert.equal((await saved()).chatNotes, '照批注改，别的不动。')
  await openRow('chat-summary')
  assert.equal(await text('chat-summary'), '总结{对象}：先用一句话说它讲了什么，再用列表写出要点。')
  await rewrite('chat-summary', '三句话总结{对象}')
  await set.click(`${row('chat-polish')} .hm-toggle`)
  await set.click('[data-prompt-add=chat]')
  await set.until(`document.activeElement.name === 'prompt-name'`, 'the name is asked first')
  await set.type('小 红书')
  const own = await set.js(`document.activeElement.closest('[data-prompt]').dataset.prompt`)
  await set.click(area(own))
  await set.type('把{对象}改成小红书笔记')
  await set.shot('own')
  // Rewrite: the same.
  await openRow('rewriteRules')
  await rewrite('rewriteRules', '句子短一点')
  await openRow('rewrite-fix')
  await rewrite('rewrite-fix', '只改错别字')
  await set.click(`${row('rewrite-english')} .hm-toggle`)
  await set.click('[data-prompt-add=rewrite]')
  await set.type('砍一半')
  const mine = await set.js(`document.activeElement.closest('[data-prompt]').dataset.prompt`)
  await set.click(area(mine))
  await set.type('删到原来的一半')
  // Added and left empty: gone.
  await set.click('[data-prompt-add=rewrite]')
  await openRow('review')
  await rewrite('review', '看看这段：{内容}')
  await set.shot('changed')
  assert.equal((await saved()).rewrite.own.length, 1)

  // The document window has all of it without a restart.
  await doc.click('[data-assistant-toggle=chat]')
  await doc.click('.hm-chat-composer textarea')
  await doc.type('/')
  await doc.until(`document.querySelector('[data-chat-commands]')`, 'commands')
  const commands = await menu('[data-chat-command]')
  assert.equal(commands[0], own)
  assert.ok(await doc.js(`document.querySelector('[data-chat-commands]').innerText.includes('把这篇文档改成小红书笔记') && !document.querySelector('[data-chat-commands]').innerText.includes('{')`), 'described in words')
  if (process.env.SHOTS) console.log('dot:', await doc.js(`(() => { const n = document.elementFromPoint(813, 417); return n.outerHTML.slice(0, 160) + ' < ' + n.parentElement.className })()`))
  assert.ok(!commands.includes('polish') && commands.includes('summary'))
  await doc.shot('commands')
  await doc.type('小红')
  await doc.key('Enter', 'Enter', 13, 0, '\r')
  await answered(1)
  assert.equal(asked(), '把这篇文档改成小红书笔记')
  assert.ok(system().includes('不要用感叹号') && system().includes('开头这一句太平了'))
  assert.ok(await doc.js(`document.querySelector('.hm-chat-thread').innerText.includes('小红书')`), 'the talk shows its name')
  await doc.click('.hm-chat-composer textarea')
  await doc.type('/总结 只说路线')
  await doc.key('Enter', 'Enter', 13, 0, '\r')
  await answered(2)
  assert.equal(asked(), '三句话总结这篇文档\n补充要求：只说路线')

  // Right-click › AI 改写.
  const word = await doc.js(`(() => { const p = [...${editor}.querySelectorAll('p')].find((n) => n.textContent.includes('太平')); p.scrollIntoView({ block: 'center' }); const r = document.createRange(); r.selectNodeContents(p); const b = r.getBoundingClientRect(); return { x: b.left + 20, y: b.top + b.height / 2 } })()`)
  await doc.mouse(word, { count: 3 })
  await doc.mouse(word, { button: 'right' })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await doc.at(`document.querySelector('[data-context-submenu-trigger=ai]')`, 'AI menu') })
  await sleep(250)
  const actions = await menu('[data-ai-rewrite]')
  assert.equal(actions[0], mine)
  assert.ok(!actions.includes('english') && actions.includes('fix') && actions.at(-1) === 'custom')
  await doc.shot('rewrite-menu')
  ai.state.answer = () => '开头太平。'
  await doc.click(`[data-ai-rewrite="${mine}"]`)
  await doc.until(`document.querySelector('.hm-rewrite-card')?.dataset.state === 'done'`, 'rewritten')
  assert.ok(asked().startsWith('要求：删到原来的一半\n\n<text>\n开头这一句太平了。') && system().endsWith('句子短一点') && system().includes('只输出改好的文字'))
  await doc.key('Escape', 'Escape', 27)

  // 3b. The comment's card.
  await doc.click('.hm-review-note-button')
  await doc.mouse(await doc.at(`[...document.querySelectorAll('.hm-review-card button')].find((n) => n.title === '复制标记给 AI')`, 'copy for AI'))
  await sleep(500)
  assert.equal(clipboard().trim(), '看看这段：{==有点啰嗦==}{>>缩短一半<<}')

  // The way there from the chat; delete asks.
  await doc.click('.hm-chat-composer textarea')
  await doc.type('/')
  await doc.click('[data-chat-customize]')
  await set.until(`document.querySelector('[data-prompt-list=chat]')`, 'prompts again')
  if (await set.js(`!document.querySelector(${JSON.stringify(area(own))})`)) await openRow(own)
  await set.js(`window.__asked = null; window.confirm = (text) => { window.__asked = text; return true }`)
  await set.click('[data-prompt-remove]')
  await set.until(`!document.querySelector(${JSON.stringify(row(own))})`, 'deleted')
  assert.equal(await set.js(`window.__asked`), '删除「小红书」？')

  // 4. After a restart.
  const before = await saved()
  await sleep(400)
  settings.close?.()
  settings = null
  await stopBuiltElectron(app)
  await start()
  assert.deepEqual(await saved(), before)
  await openSettings('prompts')
  assert.equal(await set.js(`document.querySelector('${row('chat-summary')} .hm-prompt-open').innerText.replace(/\\s+/g, ' ').trim()`), '总结 三句话总结{对象} 改过')
  console.log('PASS prompts: every ready-made text can be changed, hidden, added to and restored in the settings window; chat, rewrite, terminal text and the comment card use them at once; kept over a restart')
} finally {
  if (clipboardBefore) execFileSync('pbcopy', [], { ...utf8, input: clipboardBefore })
  settings?.close?.()
  if (app) await stopBuiltElectron(app).catch(() => {})
  ai.close()
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
