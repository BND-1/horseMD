// Obsidian's `[[笔记]]` in the editor (user request 2026-12-29): drawn as a
// link, the brackets shown while the caret is at it, a click opens the file it
// means (folders, several of one name, headings, a file made later, a single
// file without a workspace). Real mouse, keys and an input method; the saved
// bytes, a cold reopen, copy, export, reading mode, the setting; LF + CRLF.
// Hidden brackets are never cut in half: every place a caret or a selection
// can be put, then typing and deleting.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-wiki-'))
const port = 29200 + process.pid % 90
const windows = process.platform === 'win32'
const MOD = process.platform === 'darwin' ? 4 : 2
const SHOTS = process.env.SHOTS
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null
let profiles = 0
const js = (code) => app.evaluate(code)
const until = async (code, what, ms = 12_000) => {
  let value
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { value = await js(`(async () => { const v = await (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  throw new Error(`${what}: ${JSON.stringify(value)} ${JSON.stringify(await js(`${editor}?.innerText.slice(0, 600)`))}`)
}
const launch = async (file, { folders = [], settings = {} } = {}) => {
  app = await launchBuiltElectron({
    profileDir: join(root, `profile-${profiles += 1}`), port, appArgs: [...folders, file, '--horsemd-input-trace'],
    ...(Object.keys(settings).length ? { settings } : {})
  })
  await until(`Boolean(${editor}?.dataset.horsemdReady === 'true')`, 'ready')
  await sleep(500)
}
const stop = async () => { if (app) await stopBuiltElectron(app); app = null }
const mouse = (type, p, extra = {}) => app.send('Input.dispatchMouseEvent', { type, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1, ...p, ...extra })
const click = async (p, extra) => { await mouse('mouseMoved', p); await mouse('mousePressed', p, extra); await mouse('mouseReleased', p, extra); await sleep(windows ? 400 : 180) }
const key = async (name, modifiers = 0) => { await pressKey(app.send, { key: name, code: name, modifiers }); await sleep(windows ? 250 : 60) }
// The box of the characters `text` where they are shown, `nth` time.
const box = (text) => js(`(() => {
  const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n
  while ((n = w.nextNode())) {
    const i = n.data.indexOf(${JSON.stringify(text)}); if (i < 0 || !n.parentElement.getClientRects().length) continue
    n.parentElement.scrollIntoView({ block: 'nearest' })
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${text.length})
    const b = r.getBoundingClientRect(); if (b.width) return { left: b.left, right: b.right, y: b.top + b.height / 2 }
  }
  return null })()`)
const at = async (text, end = 'middle') => {
  const b = await box(text); assert.ok(b, `「${text}」 is shown`)
  return { x: end === 'left' ? b.left + 1 : end === 'right' ? b.right - 1 : (b.left + b.right) / 2, y: b.y }
}
// The lines a person sees (hidden brackets have no width, but are text).
const lines = () => js(`(() => { const e = ${editor}.cloneNode(true); e.querySelectorAll('.hm-wiki-syntax:not(.is-open)').forEach((n) => n.remove()); return [...e.querySelectorAll('p, h1, h2')].map((p) => p.textContent).join('\\n') })()`).then((text) => text.split(/\n+/).map((l) => l.trim()).filter(Boolean))
const links = () => js(`[...${editor}.querySelectorAll('a.hm-wiki-link')].map((a) => a.textContent + (a.classList.contains('is-missing') ? ' ✗' : ''))`)
// Every character of the text blocks, hidden ones too: the document's text.
const source = () => js(`[...${editor}.querySelectorAll('p, h1, h2')].map((n) => n.textContent).join('\\n')`)
const activeTab = () => js(`document.querySelector('.tab.active')?.innerText.trim()`)
const toast = () => js(`[...document.querySelectorAll('.toast, .hm-toast')].map((n) => n.innerText).join(' ')`)
const failure = () => js(`JSON.stringify(globalThis.__hmLastSyncFailure ? __hmLastSyncFailure.reason : null)`)
const clean = async (what) => { assert.equal(await failure(), 'null', `no pause: ${what}`) }
const save = async (file) => {
  await sleep(700)
  await js(`document.querySelector('.hm-save-fab')?.click()`)
  await until(`!document.querySelector('.hm-save-fab')`, 'saved')
  await sleep(200)
  return readFile(file, 'utf8')
}
const shot = async (name) => {
  if (!SHOTS) return
  const answer = await app.send('Page.captureScreenshot', { format: 'png' })
  const data = answer.data ?? answer.result?.data
  await mkdir(SHOTS, { recursive: true }); await writeFile(join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'))
}
const ime = async (steps, commit) => {
  for (const text of steps) { await app.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }); await sleep(70) }
  await app.send('Input.insertText', { text: commit }); await sleep(250)
}

const filler = Array.from({ length: 50 }, (_, i) => `填充 ${i}\n\n`).join('')
const DOC = [
  '# 来源', '',
  '- [[2026-06-04-专利评审]] — 甲', '- [[专利/深/会议|例会]] — 乙', '- [[还没写的]] — 丙', '- 只有 [[会议]]', '',
  '| 名 | 链 |', '| --- | --- |', '| x | [[目录\\|总表]] 丁 |', '',
  '同页 [[#末尾的标题]] 和 [[目录#第二节]]，代码 `[[码]]`，嵌入 ![[图.png]]，矩阵 [[1,2],[3,4]] 完', '',
  `${filler}## 末尾的标题`, '', '尾巴。', ''
].join('\n')

async function open(eol, name) {
  const vault = join(root, `vault-${name}`)
  for (const dir of ['', '专利', '专利/深', '别处']) await mkdir(join(vault, dir), { recursive: true })
  const spell = (text) => text.replace(/\n/g, eol)
  const file = join(vault, '专利', '来源.md')
  await writeFile(file, spell(DOC))
  await writeFile(join(vault, '2026-06-04-专利评审.md'), '# 评审一\n')
  await writeFile(join(vault, '专利', '会议.md'), '# 近的会议\n')
  await writeFile(join(vault, '专利', '深', '会议.md'), '# 深的会议\n')
  await writeFile(join(vault, '别处', '会议.md'), '# 远的会议\n')
  await writeFile(join(vault, '目录.md'), `# 目录\n\n${filler}## 第二节\n\n二\n\n${filler}`)
  return { vault, file, spell }
}

async function main(eol, name) {
  const { vault, file, spell } = await open(eol, name)
  await launch(file, { folders: [vault] })
  await until(`${editor}.querySelector('a.hm-wiki-link.is-missing')`, 'the workspace is read')

  // Drawn: the words, brackets hidden; what is no link is shown as written.
  assert.deepEqual(await links(), ['2026-06-04-专利评审', '例会', '还没写的 ✗', '会议', '总表', '#末尾的标题', '目录#第二节'])
  const seen = (await lines()).join('\n')
  for (const text of ['2026-06-04-专利评审 — 甲', '例会 — 乙', '[[码]]', '![[图.png]]', '[[1,2],[3,4]]']) assert.ok(seen.includes(text), `${text} in ${seen.slice(0, 400)}`)
  assert.ok(!(await js(`Boolean(document.querySelector('.hm-save-fab'))`)), 'drawing changes nothing')
  await shot(`${name}-drawn`)
  // Readable on every built-in page: a link 3:1, one without its file too.
  // (Their colours fade in; a hidden window draws few frames.)
  await js(`document.head.insertAdjacentHTML('beforeend', '<style id="no-fade">* { transition: none !important }</style>')`)
  for (const theme of ['light', 'light theme-green', 'dark', 'dark theme-midnight']) {
    const low = await js(`(async () => {
      const body = document.body; const was = body.className; body.className = was.replace(/\\b(light|dark|theme-\\S+)\\b/g, '') + ' ${theme}'
      await new Promise((r) => setTimeout(r, 350))
      const px = (color, under) => { const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d'); if (under) { x.fillStyle = under; x.fillRect(0, 0, 1, 1) } x.fillStyle = color; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data] }
      const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
      let page = ${editor}; while (px(getComputedStyle(page).backgroundColor)[3] < 255 && page.parentElement) page = page.parentElement
      const back = getComputedStyle(page).backgroundColor
      const out = [...${editor}.querySelectorAll('a.hm-wiki-link')].map((a) => { const [x, y] = [lum(px(getComputedStyle(a).color, back)), lum(px(back))].sort((m, n) => n - m); return [a.textContent, Math.round((x + 0.05) / (y + 0.05) * 10) / 10] })
      body.className = was; return out })()`)
    for (const [text, ratio] of low) assert.ok(ratio >= 3, `${theme}: ${text} ${ratio}`)
    if (process.env.VERBOSE) console.log(theme, JSON.stringify(low.slice(1, 3)))
  }
  await js(`document.getElementById('no-fade').remove()`)

  // A click opens the file it means; back again it is still a link.
  const back = async () => { await js(`[...document.querySelectorAll('.tab')].find((t) => t.innerText.includes('来源')).click()`); await until(`document.querySelector('.tab.active')?.innerText.includes('来源')`, 'back'); await sleep(300) }
  const opens = async (text, heading) => {
    await click(await at(text))
    await until(`${editor}?.querySelector('h1')?.textContent === ${JSON.stringify(heading)}`, `${text} opens ${heading}`)
    await back()
    assert.equal((await links()).length, 7, 'still drawn after the click')
  }
  await opens('2026-06-04', '评审一')
  await opens('例会', '深的会议')
  await opens('会议', '近的会议')
  await opens('总表', '目录')
  await click(await at('目录#第二节'))
  await until(`(() => { const h = [...(${editor}?.querySelectorAll('h2') || [])].find((n) => n.textContent === '第二节'); const t = h?.getBoundingClientRect().top; return t > 0 && t < 300 })()`, 'at its heading')
  await back()
  await click(await at('#末尾的标题'))
  await until(`(() => { const h = [...${editor}.querySelectorAll('h2')].find((n) => n.textContent === '末尾的标题'); const t = h.getBoundingClientRect().top; return t > 0 && t < innerHeight })()`, 'heading of this document')
  await js(`${editor}.querySelector('h1').scrollIntoView()`); await sleep(600)

  // None: says so, makes no file. Made by someone, it is a link like the others.
  await click(await at('还没写的'))
  await until(`[...document.querySelectorAll('.toast, .hm-toast')].some((n) => n.innerText.includes('没找到「还没写的」'))`, 'says it is not there')
  assert.ok((await activeTab()).includes('来源'))
  await writeFile(join(vault, '别处', '还没写的.md'), '# 写了\n')
  await until(`!${editor}.querySelector('a.hm-wiki-link.is-missing')`, 'found once it is there', 20_000)

  // The card: which file · copy · edit · remove.
  await mouse('mouseMoved', await at('例会')); await sleep(60); await mouse('mouseMoved', await at('例会', 'left'))
  const card = await until(`(() => { const c = document.querySelector('.hm-link-card:not([hidden])'); return c && { url: c.querySelector('.hm-link-card-url').textContent, acts: [...c.querySelectorAll('[data-link-act]')].map((b) => b.dataset.linkAct) } })()`, 'card')
  assert.deepEqual(card, { url: '专利/深/会议.md', acts: ['open', 'copy', 'edit', 'remove'] })
  await shot(`${name}-card`)
  const act = (which) => js(`(() => { const r = document.querySelector('.hm-link-card:not([hidden]) [data-link-act="${which}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  await click(await act('edit'))
  await until(`${editor}.querySelector('.hm-wiki-syntax.is-open')`, 'edit')
  assert.ok((await lines()).some((l) => l.startsWith('[[专利/深/会议|例会]]')), 'edit shows it as written')
  await shot(`${name}-edit`)
  await typeTextLikeUser(app.send, '一', { delayMs: 30 }); await sleep(200)
  await click(await at('尾巴', 'right').catch(() => at('— 甲', 'right')))
  assert.ok((await links()).includes('例会一'), JSON.stringify(await links()))
  await clean('edited')

  // An input method inside a link, and typing a new one.
  await js(`${editor}.querySelector('h1').scrollIntoView()`); await sleep(200)
  await click(await at('— 丙', 'right')); await key('End')
  await typeTextLikeUser(app.send, ' [[', { delayMs: 40 })
  await ime(['h', 'hui', 'huiyi'], '会议')
  await typeTextLikeUser(app.send, ']]', { delayMs: 40 }); await sleep(200)
  assert.ok((await lines()).some((l) => l.endsWith('丙 [[会议]]')), 'as written while the caret is at it')
  await key('ArrowLeft'); await key('ArrowLeft')
  await ime(['j', 'ji', 'jilu'], '记录')
  assert.ok((await source()).includes('丙 [[会议记录]]'), `composed inside: ${(await source()).slice(0, 160)}`)
  for (let i = 0; i < 2; i += 1) await key('Backspace')
  await key('End'); await typeTextLikeUser(app.send, ' 后', { delayMs: 40 }); await sleep(200)
  assert.ok((await lines()).some((l) => l.endsWith('丙 会议 后')), JSON.stringify((await lines()).slice(0, 8)))
  await clean('typed')

  const saved = await save(file)
  const expected = spell(DOC.replace('|例会]]', '|例会一]]').replace('— 丙', '— 丙 [[会议]] 后'))
  assert.equal(saved, expected, 'only what was typed')
  await clean('saved')
  await stop()

  // Cold: the same.
  await launch(file, { folders: [vault] })
  await until(`${editor}.querySelectorAll('a.hm-wiki-link').length === 8`, 'reopened')
  assert.ok(!(await js(`Boolean(document.querySelector('.hm-save-fab'))`)))
  await stop()
  console.log(`ok   ${name}: drawn, opened, missing, card, edited, typed with an input method, saved`)
}

// Carets and selections put everywhere around a drawn link, then an edit: the
// brackets stay a pair (or the whole link goes).
async function edges() {
  const dir = join(root, 'edges'); await mkdir(dir, { recursive: true })
  const file = join(dir, 'a.md')
  await writeFile(join(dir, '笔记.md'), '# 笔记\n')
  const TEXT = '前面 [[笔记|别名]] 中间 [[笔记]]'
  await writeFile(file, `${TEXT}\n\n[[笔记]] 开头\n\n结尾。\n`)
  await launch(file)
  const first = () => source().then((s) => s.split('\n')[0])
  const second = () => source().then((s) => s.split('\n')[1])
  const reset = async () => {
    for (let i = 0; i < 12 && (await first() !== TEXT || await second() !== '[[笔记]] 开头'); i += 1) await key('z', MOD)
    assert.equal(await first(), TEXT, 'undone'); assert.equal(await second(), '[[笔记]] 开头')
    await click(await at('结尾', 'right'))
  }
  assert.deepEqual(await links(), ['别名', '笔记', '笔记'], 'beside the document, without a workspace')
  await click(await at('结尾', 'right'))

  const right = await at('前面')
  const cases = {
    'End at a line ending in a link': [async () => { await click(right); await key('End') }, 'X', `${TEXT}X`],
    'a click behind the last link': [async () => { const p = await js(`(() => { const a = [...${editor}.querySelectorAll('a.hm-wiki-link')][1].getBoundingClientRect(); return { x: a.right + 60, y: a.top + a.height / 2 } })()`); await click(p) }, 'X', `${TEXT}X`],
    'Shift + End, deleted': [async () => { await click(await at('中间', 'left')); await key('End', 8) }, null, '前面 [[笔记|别名]] '],
    'Shift + Home, deleted': [async () => { await click(await at('中间', 'left')); await key('Home', 8) }, null, '中间 [[笔记]]'],
    'dragged into a link from before it': [async () => { await drag(await at('前面', 'left'), await at('别名')) }, null, ' 中间 [[笔记]]'],
    'dragged out of a link to the right': [async () => { await drag(await at('别名'), await at('中间', 'right')) }, null, '前面  [[笔记]]'],
    'some words of a link': [async () => { await click(await at('结尾')); await drag(await at('别名', 'left'), await at('别', 'right')) }, null, null]
  }
  const drag = async (from, to) => {
    await mouse('mouseMoved', from); await mouse('mousePressed', from)
    for (let i = 1; i <= 6; i += 1) await mouse('mouseMoved', { x: from.x + (to.x - from.x) * i / 6, y: from.y + (to.y - from.y) * i / 6 }, { button: 'left', buttons: 1 })
    await mouse('mouseReleased', to); await sleep(300)
  }
  for (const [what, [put, typed, wanted]] of Object.entries(cases)) {
    await put()
    if (typed) await typeTextLikeUser(app.send, typed, { delayMs: 30 })
    else await key('Backspace')
    await sleep(120)
    const got = await first()
    if (wanted == null) assert.ok(/^前面 \[\[笔记\|(名|别名)?\]\] 中间 \[\[笔记\]\]$/.test(got), `${what}: ${got}`)
    else assert.equal(got.replace(/\s+$/, ''), wanted.replace(/\s+$/, ''), what)
    await clean(what); await reset()
  }
  // Home at a line beginning with one.
  await click(await at('开头')); await key('Home'); await typeTextLikeUser(app.send, 'X', { delayMs: 30 }); await sleep(120)
  assert.equal(await second(), 'X[[笔记]] 开头'); await reset()

  // Shift + arrows walk over a drawn link in one step, both ways.
  await click(await at('中间', 'left'))
  for (const [dir, stops] of [['ArrowLeft', 7], ['ArrowRight', 9]]) {
    await click(await at('中间', 'left'))
    for (let i = 0; i < stops; i += 1) {
      await key(dir, 8)
      const text = await js(`(() => { const v = globalThis.__hmSourceReprintHarness; return getSelection().toString() })()`)
      const opens = (text.match(/\[\[/g) || []).length; const closes = (text.match(/\]\]/g) || []).length
      assert.equal(opens, closes, `${dir} ${i}: ${text}`)
    }
    await key('Backspace'); await sleep(100)
    const got = await first()
    assert.equal((got.match(/\[\[/g) || []).length, (got.match(/\]\]/g) || []).length, `${dir}: ${got}`)
    await reset()
  }

  // Arrow keys: every caret place around and in a link, one letter typed.
  await click(await at('前面', 'left')); await key('Home')
  const length = TEXT.length
  const places = new Set()
  const trail = []
  for (let i = 0; i <= length; i += 1) {
    await typeTextLikeUser(app.send, 'X', { delayMs: 10 }); await sleep(40)
    const got = await first()
    assert.equal(got.replace('X', ''), TEXT, `arrow ${i}: ${JSON.stringify(trail)}`); trail.push(got); places.add(got.indexOf('X'))
    await key('Backspace'); await key('ArrowRight')
  }
  assert.ok(places.size >= length - 1, `the caret reaches every place: ${places.size} of ${length + 1}`)
  await reset()

  // Copied: as written, whole links.
  const copied = async () => js(`(() => { let out = null; const on = (e) => { out = { plain: e.clipboardData.getData('text/plain'), html: e.clipboardData.getData('text/html'), md: e.clipboardData.getData('text/markdown') } }; document.addEventListener('copy', on, { once: true }); ${editor}.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: new DataTransfer() })); document.removeEventListener('copy', on); return out })()`)
  await click(await at('中间', 'left')); await key('End', 8)
  const copy = await copied()
  assert.equal(copy.plain.trim(), '中间 [[笔记]]'); assert.equal(copy.md.trim(), '中间 [[笔记]]')
  assert.ok(copy.html.includes('[[笔记]]') && !copy.html.includes('hm-wiki'), copy.html)

  // Removed by the card: its words.
  await click(await at('结尾', 'right'))
  await mouse('mouseMoved', await at('别名')); await sleep(50); await mouse('mouseMoved', await at('别名', 'left'))
  await until(`document.querySelector('.hm-link-card:not([hidden]) [data-link-act="remove"]')`, 'card')
  await click(await js(`(() => { const r = document.querySelector('.hm-link-card:not([hidden]) [data-link-act="remove"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`))
  assert.equal(await first(), '前面 别名 中间 [[笔记]]')
  await clean('removed'); await reset()

  // Exports show the words.
  const exported = await js(`(async () => { const h = globalThis.__hmSourceReprintHarness; const api = Object.values(globalThis.__hmTestEditorApis?.() || {})[0]; return api ? (await api.getExportSource()).html : null })()`)
  if (exported != null) assert.ok(exported.includes('别名') && !exported.includes('[['), exported)
  await stop()
  console.log('ok   edges: caret, selection, drag, shift + arrows, every caret place, copy, remove')
}

async function others() {
  const { vault, file } = await open('\n', 'others')
  await launch(file, { folders: [vault] })
  await until(`${editor}.querySelector('a.hm-wiki-link.is-missing')`, 'read')
  // Reading mode: no brackets, a click opens.
  await click(await at('— 甲', 'left')); await key('Home'); await sleep(200)
  assert.ok((await lines()).some((l) => l.startsWith('[[2026')), 'open at the caret')
  await js(`document.querySelector('[data-reading-mode-toggle], .status-reading-mode')?.click()`)
  if (await js(`${editor}.contentEditable`) !== 'false') await pressKey(app.send, { key: 'R', code: 'KeyR', modifiers: MOD | 8 })
  await until(`${editor}.contentEditable === 'false'`, 'reading mode'); await sleep(300)
  assert.equal((await links()).length, 7, 'reading mode draws all')
  await click(await at('例会'))
  await until(`${editor}?.querySelector('h1')?.textContent === '深的会议'`, 'opens in reading mode')
  await stop()

  // Off in Settings: as written, at once in the open document.
  await launch(file, { folders: [vault] })
  await until(`${editor}.querySelector('a.hm-wiki-link.is-missing')`, 'read')
  const set = (value) => js(`(() => { const k = 'horsemd.settings.v1'; const old = localStorage.getItem(k); const next = JSON.stringify({ ...JSON.parse(old || '{}'), wikiLinks: ${value} }); localStorage.setItem(k, next); dispatchEvent(new StorageEvent('storage', { key: k, oldValue: old, newValue: next, storageArea: localStorage })) })()`)
  await set(false)
  await until(`!${editor}.querySelector('a.hm-wiki-link') && ${editor}.innerText.includes('[[2026-06-04-专利评审]] — 甲')`, 'off')
  await set(true)
  await until(`${editor}.querySelectorAll('a.hm-wiki-link').length === 7`, 'on again')
  assert.ok(!(await js(`Boolean(document.querySelector('.hm-save-fab'))`)))
  await stop()
  console.log('ok   reading mode, setting')
}

// The file is in another folder of the notes (user report 2026-12-30:
// Obsidian finds it): the document open by itself, or only its part of the
// vault in the workspace; with and without `.obsidian`.
async function folders() {
  const DOC = '# 来源\n\n- [[2026-06-04-专利评审]] 甲\n- [[没有的]] 乙\n- [[专利/2026-06-04-专利评审|例会]] 丙\n\n尾巴\n'
  for (const [name, { vault, workspace, missing }] of Object.entries({
    'alone, a vault': { vault: true, workspace: null, missing: ['没有的 ✗'] },
    'alone, no vault': { vault: false, workspace: null, missing: [] },
    'a part of the vault in the workspace': { vault: true, workspace: 'projects', missing: ['没有的 ✗'] },
    'all of it in the workspace': { vault: false, workspace: '', missing: ['没有的 ✗'] }
  })) {
    const home = join(root, `f-${name.replace(/\W+/g, '-')}`, 'wiki_daily')
    await mkdir(join(home, 'projects', 'company'), { recursive: true }); await mkdir(join(home, 'events', '专利'), { recursive: true })
    if (vault) await mkdir(join(home, '.obsidian'))
    const file = join(home, 'projects', 'company', '专利评审.md')
    await writeFile(file, DOC); await writeFile(join(home, 'events', '专利', '2026-06-04-专利评审.md'), '# 评审\n')
    await launch(file, { folders: workspace === null ? [] : [join(home, workspace)] })
    if (missing.length) await until(`${editor}.querySelector('a.hm-wiki-link.is-missing')`, `${name}: looked through`)
    else await sleep(1000)
    assert.deepEqual((await links()).filter((text) => text.endsWith('✗')), missing, name)
    for (const words of ['2026-06-04', '例会']) {
      await click(await at(words))
      await until(`${editor}?.querySelector('h1')?.textContent === '评审'`, `${name}: ${words} opens`)
      await js(`[...document.querySelectorAll('.tab')].find((t) => t.innerText.trim().startsWith('专利评审')).click()`)
      await until(`${editor}?.querySelector('h1')?.textContent === '来源'`, 'back'); await sleep(300)
    }
    await click(await at('没有的'))
    await until(`[...document.querySelectorAll('.toast, .hm-toast')].some((n) => n.innerText.includes('没找到「没有的」'))`, `${name}: says so`)
    assert.equal(await readFile(file, 'utf8'), DOC)
    await stop()
    console.log(`ok   another folder: ${name}`)
  }
}

const parts = { folders, LF: () => main('\n', 'LF'), CRLF: () => main('\r\n', 'CRLF'), edges, others }
try {
  for (const part of (process.env.PART || Object.keys(parts).join()).split(',')) await parts[part]()
  console.log("PASS wiki links UI: [[笔记]] drawn, opened, edited and saved as written")
} finally {
  await stop()
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
