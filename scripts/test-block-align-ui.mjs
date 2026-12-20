// Right-click › 段落对齐 (user request 2026-12-15: select a paragraph, centre
// it). Real right-clicks, the submenu opened by moving the pointer onto it,
// real typing, the saved bytes and a cold reopen (the same document, the same
// alignment), LF and CRLF:
//   1. centre a paragraph with every kind of formatting, right-align a
//      heading, back to the left (Markdown again);
//   2. typing inside an aligned paragraph (also bold by `**`, an IME);
//   3. Enter at the end of an aligned paragraph / heading: the new line too;
//   4. one undo step takes it back;
//   5. a formula typed into it: the alignment goes, with a toast;
//   6. where it cannot: a table cell, a formula paragraph, a task item;
//   7. in a list item with a sublist, a quote, a footnote definition;
//   8. several paragraphs selected at once;
//   9. source mode shows the HTML; an edit there comes back aligned;
//  10. copy: the HTML and the Markdown carry it;
//  11. a file written by hand (`<p align="center">` over several lines,
//      entities, inline HTML) opens aligned and saves untouched.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { MOD_MODIFIER, pressKey, typeTextLikeUser } from './lib/human-input.mjs'
import { toggleSource, visibleSource } from './lib/code-block-exit-test.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-block-align-'))
const port = 29600 + process.pid % 90
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null

const open = async (file, ready = '结尾') => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${Math.random().toString(36).slice(2)}`), port, appArgs: [file, '--horsemd-input-trace'] })
  for (let i = 0; i < 120; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes(${JSON.stringify(ready)}))`)) break
    await sleep(100)
  }
  await sleep(500)
}
const close = async () => { if (app) await stopBuiltElectron(app); app = null }
const mouse = async (point, button = 'left', clickCount = 1, modifiers = 0) => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point, modifiers })
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...point, button, clickCount, modifiers })
}
// A point on `text` (`at`: the offset in it, or 'end'), after scrolling it into view.
const pointIn = async (text, at = 'end') => {
  const point = await app.evaluate(`(async () => {
    const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; let i = -1
    while ((n = w.nextNode())) { i = n.data.indexOf(${JSON.stringify(text)}); if (i >= 0) break }
    if (!n) return null
    n.parentElement.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 150))
    const k = ${JSON.stringify(at)} === 'end' ? i + ${text.length} - 1 : i + ${JSON.stringify(at)}
    const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + 1); const b = r.getBoundingClientRect()
    return { x: ${JSON.stringify(at)} === 'end' ? b.right - 1 : b.left + 1, y: b.top + b.height / 2 } })()`)
  assert.ok(point, `「${text}」 is on screen`)
  return point
}
const closeMenu = async () => { await pressKey(app.send, { key: 'Escape', code: 'Escape' }); await sleep(200) }
// Right-click at `point` (null: where the selection is), 段落对齐 › `align`.
const alignVia = async (point, align, { disabled = false, current } = {}) => {
  await mouse(point, 'right')
  await sleep(400)
  const trigger = await app.evaluate(`(() => { const t = document.querySelector('[data-context-submenu-trigger=block-align]'); if (!t) return null; const b = t.getBoundingClientRect(); return { x: b.left + 24, y: b.top + b.height / 2 } })()`)
  assert.ok(trigger, `the menu has 段落对齐 (${align})`)
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...trigger })
  await sleep(300)
  const items = JSON.parse(await app.evaluate(`JSON.stringify([...document.querySelectorAll('[data-block-align]')].map((b) => { const r = b.getBoundingClientRect(); return { align: b.dataset.blockAlign, x: r.left + 24, y: r.top + r.height / 2, shown: r.width > 0, disabled: b.disabled, checked: b.getAttribute('aria-checked') === 'true' } }))`))
  const item = items.find((one) => one.align === align)
  assert.ok(item?.shown, `段落对齐 › ${align} shows`)
  assert.equal(item.disabled, disabled, `段落对齐 › ${align} is ${disabled ? 'disabled' : 'enabled'}`)
  if (current !== undefined) assert.deepEqual(items.filter((one) => one.checked).map((one) => one.align), current ? [current] : [], `the current alignment is ${current}`)
  if (disabled) {
    const note = await app.evaluate(`document.querySelector('[data-block-align-note]')?.textContent || ''`)
    await closeMenu()
    return note
  }
  await mouse(item)
  await sleep(500)
  return null
}
const type = async (text) => { await typeTextLikeUser(app.send, text, { delayMs: 40 }); await sleep(250) }
const enter = async () => { await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(250) }
const blocks = () => app.evaluate(`JSON.stringify((() => {
  const out = []
  globalThis.__hmSourceReprintHarness.liveDoc().descendants((n) => {
    if (!n.isTextblock) return true
    if (n.type.name === 'paragraph' && !n.content.size) return false
    const marks = []
    n.forEach((c) => { for (const m of c.marks) if (!marks.includes(m.type.name)) marks.push(m.type.name) })
    const text = n.textBetween(0, n.content.size, '', (leaf) => (leaf.type.name === 'hardbreak' ? '⏎' : ''))
    out.push(n.type.name + (n.attrs.level ? n.attrs.level : '') + (n.attrs.align ? '[' + n.attrs.align + ']' : '') + ':' + text + (marks.length ? ' {' + marks.sort().join(',') + '}' : ''))
    return false
  })
  return out
})())`).then(JSON.parse)
const failure = () => app.evaluate(`JSON.stringify(globalThis.__hmLastSyncFailure ? { reason: __hmLastSyncFailure.reason } : null)`)
const toasts = () => app.evaluate(`JSON.stringify([...document.querySelectorAll('.hm-toast')].map((n) => n.textContent))`).then(JSON.parse)
const save = async () => {
  await sleep(700)
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  for (let i = 0; i < 40; i += 1) { await sleep(100); if (!(await app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`))) break }
  await sleep(200)
}
// Save, compare the bytes, reopen cold: the same blocks (alignment included).
const check = async (name, file, expected, { toast = null } = {}) => {
  assert.equal(await failure(), 'null', `${name}: no pause`)
  const shown = await toasts()
  if (toast) assert.ok(shown.some((text) => toast.test(text)), `${name}: toast ${toast} (${JSON.stringify(shown)})`)
  else assert.deepEqual(shown, [], `${name}: no toast`)
  await save()
  const bytes = await readFile(file, 'utf8')
  if (typeof expected === 'function') expected(bytes)
  else assert.equal(bytes, expected, `${name}: the saved bytes`)
  const live = await blocks()
  await close()
  await open(file)
  assert.deepEqual(await blocks(), live, `${name}: reopened the same`)
  assert.equal(await failure(), 'null', `${name}: no pause after reopening`)
  return live
}
const fileWith = async (name, text) => {
  const file = join(root, name)
  await writeFile(file, text)
  return file
}

const FORMATTED = '普通 **粗体** *斜体* `co<de` [链接](https://a.cn "T") ==高亮== ~~删~~ <u>下划</u> <kbd>K</kbd> a & b'
const FORMATTED_HTML = '普通 <strong>粗体</strong> <em>斜体</em> <code>co&lt;de</code> <a href="https://a.cn" title="T">链接</a> <mark class="hm-hl-yellow">高亮</mark> <del>删</del> <u>下划</u> <kbd>K</kbd> a &amp; b'

try {
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const spell = (text) => text.replace(/\n/g, eol)
    // 1. Centre, right, left.
    let file = await fileWith(`format-${eolName}.md`, spell(`# 标题\n\n${FORMATTED}\n\n## 二级\n\n结尾。\n`))
    await open(file)
    await alignVia(await pointIn('普通', 0), 'center', { current: 'left' })
    await alignVia(await pointIn('二级', 0), 'right', { current: 'left' })
    assert.equal(await app.evaluate(`getComputedStyle([...${editor}.querySelectorAll('p')].find((p) => p.textContent.startsWith('普通'))).textAlign`), 'center', 'the paragraph is shown centred')
    let live = await check(`centre + right (${eolName})`, file, spell(`# 标题\n\n<p align="center">${FORMATTED_HTML}</p>\n\n<h2 align="right">二级</h2>\n\n结尾。\n`))
    assert.deepEqual(live, ['heading1:标题', 'paragraph[center]:普通 粗体 斜体 co<de 链接 高亮 删 下划 K a & b {emphasis,highlight,html_span,inlineCode,link,strike_through,strong}', 'heading2[right]:二级', 'paragraph:结尾。'])
    await alignVia(await pointIn('普通', 0), 'left', { current: 'center' })
    await alignVia(await pointIn('二级', 0), 'left', { current: 'right' })
    await check(`back to the left (${eolName})`, file, (bytes) => {
      assert.ok(!bytes.includes('align='), `no HTML left: ${JSON.stringify(bytes)}`)
      assert.ok(bytes.includes(spell('## 二级\n')), 'the heading is Markdown again')
      assert.ok(/普通 \*\*粗体\*\* \*斜体\* `co<de` \[链接\]\(https:\/\/a\.cn "T"\) ==高亮== ~~删~~ <u>下划<\/u> <kbd>K<\/kbd> a & b/.test(bytes), `the paragraph is Markdown again: ${JSON.stringify(bytes)}`)
    })
    await close()
    console.log(`ok   centre, right, back to the left (${eolName})`)

    // 2. Typing inside: plain, `**bold**`, an IME; 3. Enter carries it.
    file = await fileWith(`type-${eolName}.md`, spell('# 标题\n\n<p align="center">落款</p>\n\n<h2 align="center">居中标题</h2>\n\n结尾。\n'))
    await open(file)
    await mouse(await pointIn('落款'))
    await type(' 杨sir **粗**')
    for (const text of ['n', 'ni', '你']) { await app.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }); await sleep(60) }
    await app.send('Input.insertText', { text: '你好' })
    await sleep(300)
    await enter()
    await type('第二行')
    await mouse(await pointIn('居中标题'))
    await enter()
    await type('标题下')
    await check(`typing + Enter (${eolName})`, file, spell('# 标题\n\n<p align="center">落款 杨sir <strong>粗</strong>你好</p>\n\n<p align="center">第二行</p>\n\n<h2 align="center">居中标题</h2>\n\n<p align="center">标题下</p>\n\n结尾。\n'))
    await close()
    console.log(`ok   typing, an IME, Enter carries the alignment (${eolName})`)

    // 4. One undo step; 5. a formula takes the alignment away.
    file = await fileWith(`undo-${eolName}.md`, spell('# 标题\n\n上文。\n\n公式段落\n\n结尾。\n'))
    await open(file)
    await alignVia(await pointIn('上文。', 0), 'center')
    await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: MOD_MODIFIER })
    await sleep(400)
    assert.deepEqual(await blocks(), ['heading1:标题', 'paragraph:上文。', 'paragraph:公式段落', 'paragraph:结尾。'], 'undo takes the alignment back')
    await alignVia(await pointIn('公式段落', 0), 'right')
    await mouse(await pointIn('公式段落'))
    await type(' $x^2$')
    await sleep(400)
    assert.ok(!(await blocks()).some((line) => line.startsWith('paragraph[')), 'no aligned paragraph is left')
    await check(`undo + formula (${eolName})`, file, spell('# 标题\n\n上文。\n\n公式段落 $x^2$\n\n结尾。\n'), { toast: /已取消对齐|Alignment removed/ })
    await close()
    console.log(`ok   one undo step; a formula takes the alignment away, with a toast (${eolName})`)
  }

  // 6. Where it cannot.
  let file = await fileWith('cannot.md', '# 标题\n\n| 列 | 二 |\n| --- | --- |\n| 格子 | b |\n\n含公式 $x$ 的段落\n\n- [ ] 任务\n\n结尾。\n')
  await open(file)
  for (const [text, reason] of [['格子', /表格/], ['含公式', /公式/], ['任务', /任务/]]) {
    const note = await alignVia(await pointIn(text, 0), 'center', { disabled: true })
    assert.match(note, reason, `「${text}」: the reason is shown (${note})`)
  }
  assert.deepEqual(await toasts(), [], 'nothing happened')
  await close()
  console.log('ok   disabled in a table cell, a formula paragraph, a task item, with the reason')

  // 7. Containers.
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const spell = (text) => text.replace(/\n/g, eol)
    file = await fileWith(`containers-${eolName}.md`, spell('# 标题\n\n- 项目\n  - 子项\n- 二\n\n> 引用\n> 第二行\n\n正文[^1]\n\n[^1]: 注释\n\n结尾。\n'))
    await open(file)
    await alignVia(await pointIn('项目', 0), 'center')
    await alignVia(await pointIn('引用', 0), 'right')
    await alignVia(await pointIn('注释', 0), 'center')
    const live = await check(`containers (${eolName})`, file, spell('# 标题\n\n- <p align="center">项目</p>\n\n  - 子项\n- 二\n\n> <p align="right">引用\n> 第二行</p>\n\n正文[^1]\n\n[^1]: <p align="center">注释</p>\n\n结尾。\n'))
    assert.deepEqual(live, ['heading1:标题', 'paragraph[center]:项目', 'paragraph:子项', 'paragraph:二', 'paragraph[right]:引用⏎第二行', 'paragraph:正文', 'paragraph[center]:注释', 'paragraph:结尾。'])
    await close()
  }
  console.log('ok   a list item with a sublist, a quote over two lines, a footnote definition (LF, CRLF)')

  // 8. Several paragraphs at once (and a heading among them).
  file = await fileWith('several.md', '# 标题\n\n第一段\n\n## 小标题\n\n第二段\n\n结尾。\n')
  await open(file)
  await mouse(await pointIn('第一段', 0))
  await mouse(await pointIn('第二段'), 'left', 1, 8)
  await sleep(200)
  await alignVia(await pointIn('小标题', 1), 'center')
  await check('several', file, '# 标题\n\n<p align="center">第一段</p>\n\n<h2 align="center">小标题</h2>\n\n<p align="center">第二段</p>\n\n结尾。\n')
  await close()
  console.log('ok   several blocks selected at once')

  // 9. Source mode, both ways.
  file = await fileWith('source.md', '# 标题\n\n<p align="center">落款 <strong>杨sir</strong></p>\n\n结尾。\n')
  await open(file)
  await mouse(await pointIn('落款', 1))
  assert.ok(await toggleSource(app), 'the source switch')
  let source = null
  for (let i = 0; i < 40 && source == null; i += 1) { await sleep(100); source = await visibleSource(app) }
  assert.equal(source, '# 标题\n\n<p align="center">落款 <strong>杨sir</strong></p>\n\n结尾。\n', 'source mode shows the HTML')
  await app.evaluate(`(() => { const t = [...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent); const at = t.value.indexOf('落款'); t.focus(); t.setSelectionRange(at, at + 2) })()`)
  await type('署名')
  assert.ok(await toggleSource(app), 'back to rich')
  await sleep(800)
  assert.deepEqual(await blocks(), ['heading1:标题', 'paragraph[center]:署名 杨sir {strong}', 'paragraph:结尾。'], 'the source edit comes back aligned')
  await check('source mode', file, '# 标题\n\n<p align="center">署名 <strong>杨sir</strong></p>\n\n结尾。\n')
  await close()
  console.log('ok   source mode shows the HTML; an edit there comes back aligned')

  // 10. Copy.
  file = await fileWith('copy.md', '# 标题\n\n<p align="center">居中 <strong>粗</strong></p>\n\n结尾。\n')
  await open(file)
  await mouse(await pointIn('结尾。'))
  // What the copy writes (the editor's copy handler stops the event).
  await app.evaluate(`(() => { window.__hmCopied = null; const set = DataTransfer.prototype.setData; DataTransfer.prototype.setData = function (kind, value) { window.__hmCopied = { ...(window.__hmCopied || {}), [kind === 'text/html' ? 'html' : kind === 'text/markdown' ? 'md' : kind]: value }; return set.call(this, kind, value) } })()`)
  for (const [key, code, command] of [['a', 65, 'selectAll'], ['c', 67, 'copy']]) {
    for (const type of ['rawKeyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code, modifiers: MOD_MODIFIER, commands: [command] })
    await sleep(150)
  }
  await sleep(300)
  const copied = JSON.parse(await app.evaluate(`JSON.stringify(window.__hmCopied)`))
  assert.ok(copied, 'a copy happened')
  assert.match(copied.md, /<p align="center">居中 <strong>粗<\/strong><\/p>/, `the Markdown flavour: ${copied.md}`)
  assert.match(copied.html, /<p align="center" style="[^"]*text-align:center;">居中 <strong[^>]*>粗<\/strong><\/p>/, `the HTML flavour: ${copied.html.slice(0, 400)}`)
  assert.ok(!copied.html.includes('data-hm-align'), 'no editor attribute in the HTML')
  // The aligned paragraph copied (with its paragraph end; inside one
  // paragraph only its text is copied, as for any paragraph), pasted back on
  // a new line: aligned.
  const selectParagraph = await app.evaluate(`(() => { const p = [...${editor}.querySelectorAll('p')].find((n) => n.textContent.startsWith('居中')); const next = [...${editor}.querySelectorAll('p')].find((n) => n.textContent.startsWith('结尾')); const r = document.createRange(); r.setStart(p, 0); r.setEnd(next.firstChild, 0); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return true })()`)
  assert.ok(selectParagraph)
  await sleep(300)
  await app.evaluate('window.__hmCopied = null')
  for (const type of ['rawKeyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type, key: 'c', windowsVirtualKeyCode: 67, nativeVirtualKeyCode: 67, modifiers: MOD_MODIFIER, commands: ['copy'] })
  await sleep(300)
  const one = JSON.parse(await app.evaluate(`JSON.stringify(window.__hmCopied)`))
  assert.match(one?.md || '', /^<p align="center">居中 <strong>粗<\/strong><\/p>\n/, `one paragraph's Markdown: ${JSON.stringify(one)}`)
  await mouse(await pointIn('结尾。'))
  await enter()
  await app.evaluate(`(() => { const data = new DataTransfer(); for (const [kind, value] of Object.entries(${JSON.stringify(one)})) data.setData(kind === 'html' ? 'text/html' : kind === 'md' ? 'text/markdown' : kind, value); ${editor}.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })) })()`)
  await sleep(900)
  await check('paste', file, '# 标题\n\n<p align="center">居中 <strong>粗</strong></p>\n\n结尾。\n\n<p align="center">居中 <strong>粗</strong></p>\n')
  // A web page's centred paragraph (text-align only, no Markdown): pasted as a plain paragraph.
  await mouse(await pointIn('结尾。'))
  await enter()
  await app.evaluate(`(() => { const data = new DataTransfer(); data.setData('text/plain', '网页居中'); data.setData('text/html', '<p style="text-align:center">网页居中</p>'); ${editor}.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })) })()`)
  await sleep(900)
  await check('web paste', file, (bytes) => assert.ok(/\n网页居中\n/.test(bytes) && !/align="center">网页居中/.test(bytes), `a web paste is not aligned: ${JSON.stringify(bytes)}`))
  await close()
  console.log('ok   copy carries the alignment (HTML and Markdown); pasted back it is aligned, a web page\'s centring is not taken')

  // 11. Written by hand: opens aligned, a save writes nothing new.
  const HAND = '# 标题\n\n<p align="center">\n  多行 &amp; 实体 &copy;\n  <u>下划线</u> <span style="color:red">红</span>\n</p>\n\n<p align=right>无引号<br>\n换行</p>\n\n<h3 align="center">三级 <em>斜</em></h3>\n\n<p align="center" style="x">不认（原样）</p>\n\n结尾。\n'
  file = await fileWith('hand.md', HAND)
  await open(file)
  assert.deepEqual(await blocks(), [
    'heading1:标题',
    'paragraph[center]:多行 & 实体 ©⏎下划线 红 {html_span,text_color}',
    'paragraph[right]:无引号⏎换行',
    'heading3[center]:三级 斜 {emphasis}',
    'paragraph:',
    'paragraph:结尾。'
  ], 'a hand-written file opens aligned')
  // A change elsewhere leaves the aligned blocks' bytes alone.
  await mouse(await pointIn('结尾。'))
  await type('改')
  await check('hand-written', file, HAND.replace('结尾。', '结尾。改'))
  await close()
  console.log('ok   a hand-written file opens aligned; a save leaves its blocks as written')

  console.log('PASS block align UI')
} finally {
  await close()
  await rm(root, { recursive: true, force: true })
}
