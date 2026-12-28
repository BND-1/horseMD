// ```plantuml code blocks (#217): drawn inside the app (no Java, no server),
// shown as a picture with the 图 | 代码 switch, in the page's colours, saved
// byte for byte, enlarged and exported as a picture; a mistake names its line;
// nothing a document says can load a script or reach the network.
//   SHOTS=<dir>  screenshots of the light and the dark page
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { chooseContextExportFormat } from './lib/context-menu.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const DIAGRAMS = {
  时序图: ['@startuml', 'Alice -> Bob : 你好', 'Bob --> Alice : 收到', '@enduml'],
  没写开头: ['小明 -> 小红 : 在吗'],
  类图: ['@startuml', 'class 用户 {', '  #name: String', '}', 'class 订单', '用户 "1" -- "n" 订单 : 下单', '@enduml'],
  活动图: ['@startuml', 'start', 'if (有货?) then (是)', '  :发货;', 'else (否)', '  :补货;', 'endif', 'stop', '@enduml'],
  用例图: ['@startuml', 'actor 顾客', 'usecase (登录)', '顾客 --> (登录)', '@enduml'],
  状态图: ['@startuml', '[*] --> 空闲', '空闲 --> 运行 : 开始', '运行 --> [*]', '@enduml'],
  组件图: ['@startuml', 'package "后端" {', '  [接口] --> [数据库]', '}', '@enduml'],
  思维导图: ['@startmindmap', '* 根', '** 左', '** 右', '@endmindmap'],
  甘特图: ['@startgantt', '[设计] lasts 5 days', '[开发] lasts 8 days', "[开发] starts at [设计]'s end", '@endgantt'],
  JSON: ['@startjson', '{"a": 1, "b": [1, 2]}', '@endjson'],
  主题: ['@startuml', '!theme cerulean', 'A -> B : 带主题', '@enduml'],
  颜色: ['@startuml', 'class 粉色 #pink', '@enduml'],
  图标: ['@startuml', 'A -> B : <:smile:> <&check>', '@enduml'],
  很长: ['@startuml', ...Array.from({ length: 320 }, (_, i) => `A${i % 4} -> B${i % 3} : 第${i}条`), '@enduml']
}
const NAMES = Object.keys(DIAGRAMS)
const PAPER = ['主题', '颜色'] // choose their own colours
const BAD = [
  [['@startuml', 'Alice -> Bob : ok', 'class {{{', '@enduml'], /^第 3 行：.*Syntax Error/],
  [['A -> B', 'foo ->->-> {{'], /^第 2 行：/],
  [['@startuml', '!include <evil/x>', 'A -> B', '@enduml'], /^第 2 行：.*cannot include/],
  [['@startuml', '!include https://example.com/x.puml', '@enduml'], /^第 2 行：.*cannot include/]
]
const fence = (lines, lang = 'plantuml') => ['```' + lang, ...lines, '```', '']
const lines = ['# PlantUML', '', '第一段文字。', '',
  ...NAMES.flatMap((name, i) => fence(DIAGRAMS[name], i === 1 ? 'puml' : 'plantuml')),
  ...BAD.flatMap(([code]) => fence(code)), '最后一段。', '', '结尾', '']

const editor = "[...document.querySelectorAll('.ProseMirror')].find(e => e.offsetParent)"
const blocks = `[...(${editor}).querySelectorAll('.milkdown-code-block')]`
const root = await mkdtemp(join(tmpdir(), 'horsemd-plantuml-'))
let failed = false

async function run(eol, port) {
  const source = lines.join(eol)
  const file = join(root, `doc-${port}.md`)
  await writeFile(file, source)
  const app = await launchBuiltElectron({ profileDir: join(root, `profile-${port}`), port, appArgs: [file, '--horsemd-input-trace'] })
  const send = app.send.bind(app)
  const waitFor = async (check, message, attempts = 150) => {
    for (let i = 0; i < attempts; i += 1) { const value = await check(); if (value) return value; await sleep(100) }
    throw new Error(message)
  }
  const mouse = async (point, options = {}) => {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...options, ...point })
  }
  const centre = async (expression) => {
    await app.evaluate(`(${expression}).scrollIntoView({ block: 'center' })`)
    await sleep(200)
    return app.evaluate(`(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  }
  const state = () => app.evaluate(`${blocks}.map((b) => {
    const img = b.querySelector('.preview img.hm-plantuml-image')
    return {
      look: img?.dataset.hmLook || null, w: img?.naturalWidth || 0, done: Boolean(img?.complete && img.naturalWidth),
      paper: Boolean(img?.classList.contains('hm-plantuml-paper')),
      svg: img ? decodeURIComponent(img.getAttribute('src')) : '', error: b.querySelector('.hm-svg-code-error')?.textContent || '',
      mode: b.querySelector('.hm-svg-mode > button[aria-pressed="true"]')?.dataset.mode || null, code: b.querySelector('.cm-content')?.innerText || ''
    }
  })`)
  const dirty = () => app.evaluate(`Boolean(document.querySelector('.status-dot.mod'))`)
  const shot = async (name) => {
    if (!process.env.SHOTS) return
    await mkdir(process.env.SHOTS, { recursive: true })
    const answer = await send('Page.captureScreenshot', { format: 'png' })
    const data = answer.data || answer.result.data
    await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
  }
  try {
    await waitFor(() => app.evaluate(`(${editor})?.textContent.includes('最后一段')`), 'document did not open')
    const total = NAMES.length + BAD.length
    const settled = (look) => waitFor(async () => {
      const s = await state()
      return s.length === total && s.every((b, i) => (i < NAMES.length ? b.done && look(b, NAMES[i]) : b.error)) && s
    }, 'diagrams not drawn')

    // 1. Every kind is a picture; a mistake is a sentence with its line.
    let s = await settled((b) => b.look === 'light').catch(async (e) => { throw new Error(`${e.message}: ${JSON.stringify((await state()).map((b) => [b.look, b.w, b.error]))}`) })
    for (const [i, name] of NAMES.entries()) {
      assert.equal(s[i].mode, 'image', name)
      assert.doesNotMatch(s[i].svg, /has crashed|Syntax Error|cannot include|<script/, name)
      for (const word of DIAGRAMS[name].join('\n').match(/[\u4e00-\u9fff]+/g) || []) assert.ok(s[i].svg.includes(word), `${name}: ${word} missing`)
    }
    for (const [i, [, pattern]] of BAD.entries()) assert.match(s[NAMES.length + i].error, pattern)
    assert.equal(await dirty(), false)
    // The engine's own page: hidden, and no script the document named.
    const engine = await app.evaluate(`(() => { const f = document.querySelectorAll('iframe.hm-plantuml-frame'); return { frames: f.length, scripts: [...f[0].contentDocument.scripts].map((x) => x.src.replace(/.*\\//, '')), main: document.scripts.length, leaked: Object.keys(window).filter((k) => /PLANTUML|Viz/.test(k)) } })()`)
    assert.equal(engine.frames, 1)
    assert.ok(engine.scripts.every((name) => /^plantuml-.*\.js$/.test(name)), JSON.stringify(engine.scripts))
    assert.deepEqual(engine.leaked, [])
    await centre(`${blocks}[2]`)
    await shot('light')
    console.log(`ok   ${NAMES.length} kinds drawn, ${BAD.length} mistakes named with their line, no script loaded`)

    // 2. A dark page: the dark drawing; own colours stay, on white paper.
    await app.evaluate(`(() => { window.__body = document.body.className; document.body.classList.remove('light'); document.body.classList.add('dark') })()`)
    s = await settled((b, name) => b.look === (PAPER.includes(name) ? 'paper' : 'dark'))
    for (const [i, name] of NAMES.entries()) {
      assert.equal(s[i].paper, PAPER.includes(name), name)
      assert.doesNotMatch(s[i].svg, /1B1B1B/i, `${name}: the engine's own dark sheet`)
    }
    await centre(`${blocks}[2]`); await shot('dark')
    await centre(`${blocks}[11]`); await shot('dark-paper')
    // Enlarged on white: the drawing for white.
    const at = await centre(`${blocks}[0].querySelector('.preview img')`)
    // Sent at once: a hidden Windows window answers about once a second.
    await Promise.all([1, 2].flatMap((clickCount) => ['mousePressed', 'mouseReleased'].map((type) => send('Input.dispatchMouseEvent', { type, button: 'left', clickCount, ...at }))))
    const big = await waitFor(() => app.evaluate(`document.querySelector('.hm-image-lightbox img')?.getAttribute('src') || null`), 'lightbox did not open')
    await app.evaluate('document.body.className = window.__body')
    s = await settled((b) => b.look === 'light')
    assert.equal(decodeURIComponent(big), s[0].svg, 'the enlarged picture is not the one for white')
    await pressKey(send, { key: 'Escape' })
    assert.equal(await dirty(), false)
    console.log('ok   dark page, own colours on paper, enlarged for white; never dirty')

    // 3. 代码, a changed word: drawn again; only that word changes in the file.
    const button = (i, mode) => `${blocks}[${i}].querySelector('.hm-svg-mode > button[data-mode="${mode}"]')`
    await mouse(await centre(button(0, 'code')))
    await waitFor(async () => (await state())[0].mode === 'code', '代码 did not show the code')
    const line = `[...${blocks}[0].querySelectorAll('.cm-line')].find((l) => l.textContent.includes('你好'))`
    await mouse(await centre(line)); await pressKey(send, { key: 'End' })
    await typeTextLikeUser(send, '世界')
    await waitFor(async () => (await state())[0].svg.includes('你好世界'), 'typed text not drawn')
    await mouse(await centre(button(0, 'image')))
    await waitFor(async () => (await state())[0].mode === 'image', '图 did not come back')
    await sleep(600)
    await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
    let expected = source.replace('你好', '你好世界')
    assert.equal(await waitFor(async () => { const t = await readFile(file, 'utf8'); return t.includes('世界') && t }, 'not saved'), expected)
    console.log('ok   typing redraws, the other bytes stay')

    // 4. A whole diagram pasted as text becomes a block; a sentence does not.
    const paste = (text) => app.evaluate(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(text)}); const n = getSelection().anchorNode; (n?.nodeType === 1 ? n : n.parentElement).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) })()`)
    await mouse(await centre(`[...(${editor}).querySelectorAll('p')].find((p) => p.textContent === '结尾')`))
    await pressKey(send, { key: 'End' }); await pressKey(send, { key: 'Enter' }); await sleep(300)
    await paste(['@startuml', '粘贴 -> 进来 : 好', '@enduml'].join('\r\n'))
    await waitFor(async () => { const x = await state(); return x.length === total + 1 && x.at(-1).svg.includes('进来') }, 'pasted diagram not drawn')
    await sleep(600)
    await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
    expected = expected.trimEnd() + eol + eol + fence(['@startuml', '粘贴 -> 进来 : 好', '@enduml']).join(eol)
    const saved = await waitFor(async () => { const t = await readFile(file, 'utf8'); return t.includes('进来') && t }, 'paste not saved')
    assert.equal(saved.trimEnd(), expected.trimEnd())
    console.log('ok   a pasted diagram is a plantuml block')

    // 5. HTML export: pictures; a diagram with a mistake stays as code.
    const tab = await app.evaluate(`(() => { const r = document.querySelector('.tab.active').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
    await mouse(tab, { button: 'right' })
    await chooseContextExportFormat(app.evaluate, 'HTML')
    const html = await waitFor(() => app.evaluate(`[...document.querySelectorAll('iframe')].map((f) => f.getAttribute('srcdoc') || '').find((x) => x.includes('最后一段')) || null`), 'HTML preview did not render', 200)
    assert.equal((html.match(/<img[^>]*src="data:image\/svg\+xml/g) || []).length, NAMES.length + 1)
    assert.match(html, /class \{\{\{/)
    assert.deepEqual(await app.evaluate('(globalThis.__hmSourceIntegrityTrace || []).filter((e) => e && e.ok === false).map((e) => e.preservationReason)'), [])
    console.log('ok   exported as pictures')
  } finally {
    await stopBuiltElectron(app)
  }
}
try {
  const port = 29700 + process.pid % 60
  const only = process.env.EOL
  const jobs = [['LF', '\n', port], ['CRLF', '\r\n', port + 70]].filter(([name]) => !only || only === name)
  await Promise.all(jobs.map(([name, eol, at]) => run(eol, at).catch((error) => { error.message = `${name}: ${error.message}`; throw error })))
} catch (error) {
  failed = true
  console.log(`FAIL ${String(error?.stack || error).slice(0, 2500)}`)
} finally {
  await rm(root, { recursive: true, force: true })
}
console.log(failed ? 'FAIL plantuml' : 'PASS plantuml: 14 diagrams drawn in the app, mistakes named, light / dark / own colours, enlarged, typed, pasted, saved byte for byte (LF + CRLF), exported')
process.exit(failed ? 1 : 0)
