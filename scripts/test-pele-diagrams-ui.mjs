// Mermaid diagrams drawn by Pele (#208), in the real app:
//   1. ordinary diagrams are Pele's; a diagram with its own theme or HTML
//      labels, and one Pele rejects, are Mermaid's; names without `-beta` draw;
//   2. `$$…$$` in a label is typeset, a node link survives the sanitizer;
//   3. the width: a long chart fits the page, follows the window, and stands
//      upright at phone width;
//   4. an edit redraws without「rendering…」in between; an error says where;
//   5. a theme's --pele-* variables win;
//   6. Settings › 图表渲染 switches open documents, both ways, not dirty;
//   7. the lightbox and the exported HTML keep the drawing's colours.
// SHOTS=<dir> saves screenshots.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { typeTextLikeUser } from './lib/human-input.mjs'
import { chooseContextExportFormat } from './lib/context-menu.mjs'

const SHOTS = process.env.SHOTS || ''
const blocks = {
  long: 'graph LR\nA[需求评审] --> B[技术方案设计] --> C[前端开发] --> D[联调测试] --> E[灰度发布] --> F[全量上线]',
  sequence: 'sequenceDiagram\n  用户->>前端: 登录\n  前端-->>用户: 成功',
  ownTheme: '%%{init: {"theme": "forest"}}%%\nflowchart LR\nA-->B',
  html: 'flowchart LR\nA["<span style=\'color:red\'>红字</span>"]-->B',
  noBeta: 'radar\n  axis a["语文"], b["数学"], c["英语"]\n  curve x{1,2,3}',
  math: 'flowchart LR\nA["$$\\frac{x^2}{2}$$"] --> B[结果]',
  link: 'flowchart LR\nA[官网] --> B[终点]\nclick A "https://example.com/pele" "打开"',
  bad: 'flowchart LR\nA[没有收尾 --> B\nC',
  edit: 'flowchart TD\n  甲 --> 乙'
}
const names = Object.keys(blocks)
const dir = await mkdtemp(path.join(os.tmpdir(), 'hm-pele-'))
const file = path.join(dir, 'pele.md')
const source = '# 图\n\n' + names.map((n) => '```mermaid\n' + blocks[n] + '\n```\n\n' + `${n} 完\n`).join('\n')
await writeFile(file, source)
if (SHOTS) await mkdir(SHOTS, { recursive: true })

const inspectPort = 9440 + Math.floor(Math.random() * 40)
async function mainEval(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  return reply.result?.result?.value
}

const app = await launchBuiltElectron({
  profileDir: path.join(dir, 'profile'), port: Number(process.env.CDP_PORT || 9917), appArgs: [file, `--inspect=${inspectPort}`]
})
const { evaluate, send } = app
async function until(check, message, ms = 15000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await check()
    if (last) return last
    await sleep(60)
  }
  throw new Error(`${message}: ${JSON.stringify(last)}`)
}
const state = () => evaluate(`(() => [...window.__hmBlocks()].map((b) => {
  const svg = b.querySelector('.preview > svg')
  const r = svg?.getBoundingClientRect()
  return { engine: svg?.getAttribute('data-hm-diagram-engine') || null, look: svg?.getAttribute('data-hm-mermaid-look') || '',
    id: svg?.id || '', w: Math.round(r?.width || 0), h: Math.round(r?.height || 0),
    vb: svg?.getAttribute('viewBox') || '', room: Math.round(b.querySelector('.preview')?.clientWidth || 0),
    text: (b.querySelector('.preview')?.textContent || '').trim(), math: b.querySelectorAll('.preview math').length,
    link: b.querySelector('.preview a')?.getAttribute('href') || b.querySelector('.preview a')?.getAttribute('xlink:href') || '' }
}))()`).then((list) => Object.fromEntries(names.map((n, i) => [n, list[i] || {}])))
const shot = async (name) => {
  if (!SHOTS) return
  const reply = await send('Page.captureScreenshot', { format: 'png' })
  const data = reply.result?.data || reply.data
  await writeFile(path.join(SHOTS, name + '.png'), Buffer.from(data, 'base64'))
}
const setSettings = (patch) => evaluate(`(() => {
  const key = 'horsemd.settings.v1'
  const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), ...${JSON.stringify(patch)} })
  localStorage.setItem(key, next)
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
})()`)
const size = (width, height = 1000) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
const dirty = () => evaluate(`Boolean(document.querySelector('.hm-save-fab'))`)
const pele = ['long', 'sequence', 'noBeta', 'math', 'link', 'edit']

try {
  // Blocks of the document shown (the welcome document has diagrams too).
  await evaluate(`window.__hmBlocks = () => [...(([...document.querySelectorAll('.milkdown .ProseMirror')].find((el) => el.offsetParent))
    ?.querySelectorAll('.milkdown-code-block') || [])]; 0`)
  await size(1280)
  // 1. who draws what
  const drawn = await until(async () => {
    const s = await state()
    return pele.every((n) => s[n].engine === 'pele') && s.ownTheme.engine && s.html.engine && /line|行/i.test(s.bad.text) ? s : false
  }, 'diagrams drawn').catch(async (e) => { throw new Error(e.message + JSON.stringify(await state()).slice(0, 4000)) })
  assert.equal(drawn.ownTheme.engine, 'mermaid')
  assert.equal(drawn.html.engine, 'mermaid')
  assert.equal(drawn.bad.engine, null)
  for (const n of [...pele, 'ownTheme', 'html']) assert.match(drawn[n].id, /^hm-mermaid-/, n)
  assert.equal(new Set(Object.values(drawn).map((d) => d.id).filter(Boolean)).size, 8, 'ids are unique')
  console.log('  ✓ 1 Pele draws; own theme and HTML labels are Mermaid\'s; name without -beta; error text')

  // 2. formula and link
  assert.ok(drawn.math.math >= 1, 'formula is MathML')
  assert.ok(!/\$|frac/.test(drawn.math.text), `no raw TeX: ${drawn.math.text}`)
  assert.equal(drawn.link.link, 'https://example.com/pele')
  console.log('  ✓ 2 formula typeset, link kept')
  await shot('wide')

  // 3. width
  assert.ok(drawn.long.w <= drawn.long.room + 1, `fits: ${drawn.long.w} in ${drawn.long.room}`)
  assert.ok(drawn.long.w > drawn.long.h * 3, 'wide page: left to right')
  await size(960)
  const narrower = await until(async () => {
    const s = await state()
    return s.long.look !== drawn.long.look && s.long.w <= s.long.room + 1 ? s : false
  }, 'redrawn for a narrower window')
  assert.equal(narrower.ownTheme.look, drawn.ownTheme.look, 'Mermaid\'s drawing does not depend on the width')
  assert.ok(narrower.long.w > narrower.long.h * 3, 'an ordinary window keeps the direction as written')
  await size(760)
  const phone = await until(async () => {
    const s = await state()
    return s.long.h > s.long.w ? s : false
  }, 'upright at phone width')
  assert.ok(phone.long.w <= phone.long.room + 1)
  await shot('phone')
  await size(1280)
  await until(async () => (await state()).long.look === drawn.long.look, 'wide again')
  console.log('  ✓ 3 follows the width, upright at phone width')

  // 4. typing
  const point = await evaluate(`(() => {
    const block = window.__hmBlocks()[${names.indexOf('edit')}]
    block.scrollIntoView({ block: 'center' })
    const r = block.querySelector('.preview-toggle-button').getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1, ...point })
  }
  await until(() => evaluate(`(() => {
    const block = window.__hmBlocks()[${names.indexOf('edit')}]
    const line = block.querySelector('.cm-line:last-child')?.firstChild
    if (!line) return false
    window.__hmPreviews = []
    const preview = block.querySelector('.preview')
    new MutationObserver(() => window.__hmPreviews.push(preview.querySelector('svg') ? 'svg' : preview.textContent.trim().slice(0, 60)))
      .observe(preview.parentElement, { childList: true, subtree: true })
    block.querySelector('.cm-content').focus()
    getSelection().collapse(line, line.length)
    return true
  })()`), 'code shown')
  await typeTextLikeUser(send, ' --> 丙丁')
  await until(async () => (await state()).edit.text.includes('丙丁'), 'the edit is drawn')
  const previews = await evaluate('window.__hmPreviews')
  assert.ok(previews.length && !previews.some((p) => /渲染中|正在渲染|Rendering/i.test(p)), `no hint in between: ${JSON.stringify(previews)}`)
  console.log('  ✓ 4 an edit redraws at once')
  await evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  await until(async () => (await readFile(file, 'utf8')).includes('乙 --> 丙丁'), 'saved')
  assert.equal(await readFile(file, 'utf8'), source.replace('甲 --> 乙', '甲 --> 乙 --> 丙丁'))
  await until(async () => !(await dirty()), 'clean after the save')

  // 5. a theme / snippet sets Pele's own variables
  await setSettings({ userCssSnippets: [{ id: 't', name: 't', css: '.milkdown { --pele-accent: rgb(1, 2, 3); --pele-surface: #00ff00 }', enabled: true }] })
  await until(() => evaluate(`window.__hmBlocks()[0]?.querySelector('.preview > svg')?.style.getPropertyValue('--pele-surface').trim() === '#00ff00'`), 'snippet colours used')
  await setSettings({ userCssSnippets: [] })
  await until(async () => (await state()).long.look === drawn.long.look, 'theme colours back')
  console.log('  ✓ 5 --pele-* of a theme or snippet win')

  // 6. the setting
  await setSettings({ diagramEngine: 'mermaid' })
  await until(async () => { const s = await state(); return pele.filter((n) => n !== 'noBeta').every((n) => s[n].engine === 'mermaid') }, 'all Mermaid')
  assert.equal((await state()).noBeta.engine, 'pele', 'what our Mermaid does not know is still drawn')
  await setSettings({ diagramEngine: 'pele' })
  await until(async () => { const s = await state(); return pele.every((n) => s[n].engine === 'pele') }, 'Pele again')
  assert.equal(await dirty(), false, 'a view setting does not change the document')
  console.log('  ✓ 6 the setting switches open documents')

  // 7. lightbox
  const at = await evaluate(`(() => {
    const svg = window.__hmBlocks()[${names.indexOf('sequence')}].querySelector('.preview > svg')
    svg.scrollIntoView({ block: 'center' })
    const r = svg.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...at })
  const box = await until(() => evaluate(`(() => {
    const svg = document.querySelector('.hm-image-lightbox svg[data-hm-diagram-engine]')
    if (!svg) return false
    const rect = svg.querySelector('rect')
    return { fill: getComputedStyle(rect).fill, bg: svg.style.getPropertyValue('--pele-bg').trim() }
  })()`), 'lightbox')
  assert.equal(box.bg, '#ffffff')
  assert.notEqual(box.fill, 'rgb(0, 0, 0)')
  await shot('lightbox')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await until(() => evaluate(`!document.querySelector('.hm-image-lightbox')`), 'lightbox closed')
  console.log('  ✓ 7 lightbox keeps the colours')

  // 8. a link in a diagram opens, and only that
  const link = await evaluate(`(() => {
    const a = window.__hmBlocks()[${names.indexOf('link')}].querySelector('.preview a')
    a.scrollIntoView({ block: 'center' })
    const r = a.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...link })
  await until(async () => /example\.com\/pele/.test(await mainEval('JSON.stringify(globalThis.__hmTestShellCalls || [])')), 'link opened')
  await sleep(400)
  assert.equal(await evaluate(`Boolean(document.querySelector('.hm-image-lightbox'))`), false, 'the link does not also open the lightbox')
  console.log('  ✓ 8 a link in a diagram opens')

  // 9. exported HTML: drawn for paper, colours inside the file
  const tab = await evaluate(`(() => { const t = [...document.querySelectorAll('.tab')].find((n) => n.offsetParent && /pele/.test(n.textContent)); const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...tab, button: 'right', clickCount: 1 })
  await sleep(300)
  await chooseContextExportFormat(evaluate, '网页')
  await until(() => evaluate(`document.querySelector('.hm-html-preview')?.dataset.previewStatus === 'ready'`), 'HTML preview', 30000)
  const exported = await evaluate(`(async () => {
    const frame = document.createElement('iframe')
    frame.style.cssText = 'width:900px;height:900px;position:fixed;left:0;top:0'
    frame.srcdoc = document.querySelector('.hm-html-preview iframe').srcdoc
    document.body.append(frame)
    await new Promise((resolve) => { frame.onload = resolve })
    const out = [...frame.contentDocument.querySelectorAll('svg[data-hm-diagram-engine]')].map((svg) => {
      const rect = svg.querySelector('rect, path'), text = svg.querySelector('text')
      return { engine: svg.getAttribute('data-hm-diagram-engine'), page: svg.style.getPropertyValue('--pele-bg'), w: svg.getBoundingClientRect().width,
        doc: frame.contentDocument.querySelector('#write').clientWidth, fill: text ? frame.contentWindow.getComputedStyle(text).fill : '' }
    })
    frame.remove()
    return out
  })()`)
  assert.deepEqual(exported.map((d) => d.engine), ['pele', 'pele', 'mermaid', 'mermaid', 'pele', 'pele', 'pele', 'pele'])
  for (const d of exported) {
    assert.ok(d.w > 20 && d.w <= d.doc + 1, `fits the page: ${JSON.stringify(d)}`)
    if (d.engine === 'pele') assert.equal(d.page, '#ffffff')
  }
  await sleep(SHOTS ? 1500 : 0)
  await shot('html-export')
  console.log('  ✓ 9 exported HTML carries the diagrams in their colours')
  console.log('PASS pele diagrams')
} catch (error) {
  await shot('failure')
  throw error
} finally {
  await stopBuiltElectron(app)
  await rm(dir, { recursive: true, force: true })
}
