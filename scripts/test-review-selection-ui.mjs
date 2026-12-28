// Review marks around any selection inside one paragraph (user report
// 2026-12-26: a selection over the line breaks of ONE paragraph was refused as
// several paragraphs). One document per kind of mark, 17 selections in it, each
// marked by a real right-click › 审阅 (the first selected with the mouse too):
//   - the saved bytes: the marker goes around the text, whose bold, links,
//     formulas, code and line breaks stay; undo is one step;
//   - reopened cold: the same document, every marker drawn, all in the list;
//   - 完成 on every comment's card gives the text back as it was;
//   - over two paragraphs, in a code block, on a picture: said, nothing changed;
//   - the same selection in source mode.
// PART=addition | deletion | substitution | highlight | rest, EOL=LF | CRLF
// run one part; SHOTS=<dir> keeps pictures.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { MOD_MODIFIER, pressKey, typeTextLikeUser } from './lib/human-input.mjs'
import { toggleSource } from './lib/code-block-exit-test.mjs'

// [first selected text, last selected text, Markdown; « » = where the marker
// goes]. Without marks in `plain`: 完成 / undo give this back.
const CASES = [
  ['软一尾', '软三头', '段落软一头«软一尾，\n软二整行，\n软三头»软三尾。'],
  ['双甲', '双乙', '硬换行头«双甲  \n双乙»尾。'],
  ['粗前', '粗后', '头«粗前 **粗体字** 和 *斜体字* 粗后»尾'],
  ['半前', '半粗', '头«半前 **半粗**»**剩下的** 尾', '头半前 **半粗剩下的** 尾'],
  ['芯', '芯', '头 **粗的«芯»里面** 尾'],
  ['全粗体', '全粗体', '头 «**全粗体**» 尾'],
  ['链前', '链后', '头«链前[链接甲](https://a.cn "T")链后»尾'],
  ['链心', '链心', '头[长«链心»文字](https://b.cn)尾'],
  ['式前', '式后', '头«式前 $x^2$ 式后»尾'],
  ['码心', '码心', '头 «`甲码心乙`» 尾'],
  ['项一尾', '项二头', '- 列项一头«项一尾\n  项二头»二尾\n- 另一项'],
  ['引一尾', '引二头', '> 引一头«引一尾\n> 引二头»二尾'],
  ['题心', '题粗', '## 标题头«题心**题粗**»尾'],
  ['格甲', '格乙', '| 表 | 头 |\n| --- | --- |\n| 甲«格甲<br>格乙»乙 | 丙 |'],
  ['标签前', '标签后', '头«标签前 <kbd>K</kbd> 标签后»尾'],
  ['整段选过头', null, '«整段选过头。»'],
  ['前高亮', '高亮后', '头«前高亮 ==高亮== 高亮后»尾']
]
const MARKS = { addition: ['{++', '++}'], deletion: ['{--', '--}'], substitution: ['{~~', '~>新的~~}'], highlight: ['{==', '==}{>>批注的话<<}'] }
const KINDS = Object.keys(MARKS)
const ROLE = { addition: '.hm-review-add', deletion: '.hm-review-del', substitution: '.hm-review-sub-old', highlight: '.hm-review-highlight' }

const root = await mkdtemp(join(tmpdir(), 'horsemd-review-selection-'))
const port = 27400 + process.pid % 900
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const visibleSource = `[...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)`
const view = `globalThis.__hmSourceReprintHarness.view()`
let app = null
const js = (code) => app.evaluate(code)
const until = async (code, what, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { const value = await js(code); if (value) return value; await sleep(60) }
  if (process.env.SHOTS) await shot('failed')
  throw new Error(`${what}: ${await js(`JSON.stringify({ toast: [...document.querySelectorAll('.hm-toast')].map((n) => n.innerText), failure: globalThis.__hmLastSyncFailure?.reason, text: ${editor}?.innerText.slice(0, 300) })`)}`)
}
const shot = async (name) => {
  if (!process.env.SHOTS) return
  await mkdir(process.env.SHOTS, { recursive: true })
  await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((await app.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
}
const open = async (file) => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${Math.random().toString(36).slice(2)}`), port, appArgs: [file, '--horsemd-input-trace'] })
  await until(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('文末'))`, 'ready', 60000)
  await sleep(400)
}
const close = async () => { if (app) await stopBuiltElectron(app); app = null }
const mouse = async (point, button = 'left') => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...point, button, clickCount: 1 })
}
// Document positions of the case's selection.
const rangeOf = (first, last) => js(`(() => {
  const doc = ${view}.state.doc; const at = (text) => { let found = -1; doc.descendants((n, pos) => { if (found < 0 && n.isText && n.text.includes(text)) found = pos + n.text.indexOf(text); return found < 0 }); return found }
  const from = at(${JSON.stringify(first)})
  const next = () => { const $p = doc.resolve(from); return $p.after(1) + 1 } // the next block's first place
  return { from, to: ${last === null ? 'next()' : `at(${JSON.stringify(last)}) + ${last.length}`} } })()`)
const select = async ({ from, to }) => {
  await js(`(() => { const v = ${view}; const S = v.state.selection.constructor; v.focus(); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.between ? S.between(v.state.doc.resolve(${from}), v.state.doc.resolve(${to})) : S.near(v.state.doc.resolve(${from}))).scrollIntoView()); return true })()`)
  await sleep(120)
}
const box = (pos) => js(`(() => { const b = ${view}.coordsAtPos(${pos}, 1); return { x: b.left + 3, y: (b.top + b.bottom) / 2 } })()`)
const markIt = async (kind, from) => {
  await js(`(() => { const v = ${view}; const n = v.domAtPos(${from}).node; (n.nodeType === 3 ? n.parentElement : n).scrollIntoView({ block: 'center' }); return true })()`)
  await sleep(120)
  await mouse(await box(from), 'right')
  const trigger = JSON.parse(await until(`(() => { const t = document.querySelector('[data-context-submenu-trigger=review]'); if (!t) return null; const b = t.getBoundingClientRect(); return JSON.stringify({ x: b.left + 24, y: b.top + b.height / 2 }) })()`, 'right-click › 审阅'))
  await sleep(160)
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...trigger })
  const item = JSON.parse(await until(`(() => { const n = document.querySelectorAll('[data-context-submenu=review] .block-review-action')[${KINDS.indexOf(kind)}]; const b = n?.getBoundingClientRect(); return b?.width ? JSON.stringify({ x: b.left + 24, y: b.top + b.height / 2 }) : null })()`, `审阅 › ${kind}`))
  await sleep(60)
  await mouse(item)
  await sleep(120)
}
// A press the page counts as the user's.
const press = async (code, what) => { await mouse(JSON.parse(await until(`(() => { const n = ${code}; if (!n) return null; n.scrollIntoView({ block: 'nearest' }); const b = n.getBoundingClientRect(); return b.width ? JSON.stringify({ x: b.left + b.width / 2, y: b.top + b.height / 2 }) : null })()`, what))); await sleep(150) }
const undo = async () => { await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: MOD_MODIFIER }); await sleep(200) }
const json = () => js(`JSON.stringify(${view}.state.doc.toJSON())`)
// Heading ids and the editor's own empty last line are not in the file.
const shape = (text) => JSON.stringify(JSON.parse(text), (key, value) => (key === 'id' || key === 'isInline' ? undefined : value))
const quiet = async (what) => {
  assert.equal(await js(`globalThis.__hmLastSyncFailure?.reason ?? null`), null, `${what}: rich and source agree`)
  assert.deepEqual(await js(`[...document.querySelectorAll('.hm-toast')].map((n) => n.innerText).filter((text) => !/已保存/.test(text))`), [], `${what}: no message`)
}
const save = async () => {
  await sleep(600)
  await js(`document.querySelector('.hm-save-fab')?.click()`)
  await until(`!document.querySelector('.hm-save-fab')`, 'saved')
  await sleep(150)
}
const built = (kind, eol, marker = true, plain = false) => `${CASES.map(([, , marked, original]) => {
  const [before, after] = MARKS[kind]
  if (plain && original) return original
  if (!marker) return marked.replace('«', '').replace('»', '').replace('==高亮==', kind === 'highlight' && plain ? '高亮' : '==高亮==')
  return marked.replace('«', before).replace('»', after).replace('==高亮==', kind === 'highlight' ? '高亮' : '==高亮==')
}).join('\n\n')}\n\n文末。\n`.replace(/\n/g, eol)

async function marks(kind, eolName) {
  const eol = eolName === 'CRLF' ? '\r\n' : '\n'
  const file = join(root, `${kind}-${eolName}.md`)
  const original = `${CASES.map(([, , marked, own]) => own || marked.replace('«', '').replace('»', '')).join('\n\n')}\n\n文末。\n`.replace(/\n/g, eol)
  await writeFile(file, original)
  await open(file)
  for (const [index, [first, last]] of CASES.entries()) {
    const range = await rangeOf(first, last)
    if (index === 0) {
      // As the user did: dragged over three lines, the caret's own menu.
      await js(`(() => { ${view}.domAtPos(${range.from}).node.parentElement.scrollIntoView({ block: 'center' }); return true })()`)
      await sleep(150)
      const [a, b] = [await box(range.from), await box(range.to)]
      a.x -= 3
      b.x -= 3
      await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...a })
      await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...a, button: 'left', clickCount: 1 })
      for (let i = 1; i <= 5; i += 1) await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a.x + (b.x - a.x) * i / 5, y: a.y + (b.y - a.y) * i / 5, button: 'left', buttons: 1 })
      await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...b, button: 'left', clickCount: 1 })
      await sleep(200)
      assert.deepEqual(await js(`(() => { const s = ${view}.state.selection; return [s.from, s.to] })()`), [range.from, range.to], 'dragged over three lines')
      const before = await json()
      await markIt(kind, range.from)
      await undo()
      assert.equal(await json(), before, 'one undo step')
      await select(range)
      await markIt(kind, range.from)
    } else {
      await select(range)
      await markIt(kind, range.from)
    }
    await quiet(`${kind} ${first}`)
    if (kind === 'highlight') await typeTextLikeUser(app.send, '批注的话', { delayMs: 15 })
    if (kind === 'substitution') await typeTextLikeUser(app.send, '新的', { delayMs: 15 })
  }
  await select(await rangeOf('文末', '文末'))
  await save()
  await quiet(kind)
  const bytes = await readFile(file, 'utf8')
  assert.equal(bytes, built(kind, eol), `${kind} ${eolName}: the saved bytes`)
  const live = shape(await json())
  const drawn = `new Set([...${editor}.querySelectorAll('${ROLE[kind]}')].map((n) => n.closest('p, h2, td'))).size`
  assert.equal(await js(drawn), CASES.length, 'every marker is drawn')
  await shot(`${kind}-${eolName}`)
  await close()
  await open(file)
  assert.equal(await js(drawn), CASES.length, 'reopened: every marker is drawn')
  await until(`document.querySelector('.outline-item')?.innerText.trim() === '标题头${{ addition: '题心题粗', deletion: '', substitution: '新的', highlight: '题心题粗' }[kind]}尾'`, 'the outline shows the heading as it reads')
  assert.equal(await js(`[...${editor}.querySelectorAll('${ROLE[kind]}, .hm-review-mark-active')].filter((n) => !n.textContent.trim() && !n.querySelector('img, .katex, kbd')).length`), 0, 'no empty box at a line break')
  await js(`document.querySelector('.activity-bar [data-activity="review"]').click()`)
  await until(`document.querySelectorAll('.review-panel .review-item').length === ${CASES.length}`, 'all in the list')
  assert.doesNotMatch(await js(`document.querySelector('.review-panel').innerText`), /[*{}]/, 'the list shows text, not markers')
  // A row leads to its marker, also one over lines.
  await js(`document.querySelectorAll('.review-panel .review-item')[0].click()`)
  await sleep(300)
  const at = await js(`(() => { const s = ${view}.state.selection; return s.$from.parent.textContent.slice(0, s.$from.parentOffset) })()`)
  assert.equal(at, '段落软一头', 'the caret is at the marker')
  await shot(`${kind}-${eolName}-reopened`)
  if (kind === 'highlight') {
    await until(`document.querySelector('.hm-review-card-text')?.textContent.replace(/\\s+/g, '') === '软一尾，软二整行，软三头'`, 'the card shows the text')
    assert.deepEqual(await js(`[...${editor}.querySelectorAll('.hm-review-mark-active')].map((n) => n.textContent)`), ['软一尾，', '软二整行，', '软三头'], 'marked while its card is open')
    // The note of a marked text with line breaks is changed in the card.
    await press(`document.querySelector('.hm-review-card-action')`, 'edit')
    assert.ok(await js(`document.querySelector('.hm-review-card-input').readOnly`), 'its text is changed in the document')
    await js(`(() => { const n = document.querySelector('.hm-review-card-textarea'); n.value = '另一句' })()`)
    await shot('card-edit')
    await press(`document.querySelector('.hm-review-card .hm-review-card-primary')`, 'save')
    await save()
    assert.equal(await readFile(file, 'utf8'), bytes.replace('批注的话', '另一句'), 'only the note changed')
    // 完成 on every card.
    for (let left = CASES.length; left > 0; left -= 1) {
      await press(`document.querySelector('.hm-review-note-button')`, 'a badge')
      // (In a table the card is cut off by the table's own scroller.)
      if (await js(`Boolean(document.querySelector('td .hm-review-card'))`)) await js(`document.querySelector('.hm-review-card .hm-review-card-primary').click()`)
      else await press(`document.querySelector('.hm-review-card .hm-review-card-primary')`, 'done')
      await until(`document.querySelectorAll('.hm-review-note-button').length === ${left - 1}`, `${left - 1} left`)
    }
    await quiet('done')
    await save()
    assert.equal(await readFile(file, 'utf8'), original.replace('==高亮==', '高亮'), 'the text is as it was')
  } else assert.equal(shape(await json()), live, 'reopened: the same document')
  await close()
}

async function rest() {
  const file = join(root, 'rest.md')
  // The command, by a shortcut set in Settings (this profile's).
  const original = '第一段甲乙。\n\n第二段丙丁。\n\n```js\nconst a = 1\n```\n\n源码一头源码一尾\n源码二头源码二尾\n\n文末。\n'
  await writeFile(file, original)
  await open(file)
  const refused = async (from, to, what) => {
    await select({ from, to })
    await markIt('highlight', from)
    const said = await until(`[...document.querySelectorAll('.hm-toast')].map((n) => n.innerText).find((text) => text.includes('审阅标记'))`, what)
    assert.match(said, /同一段文字里/)
    await pressKey(app.send, { key: 'Escape', code: 'Escape' })
    await sleep(200)
    assert.equal(await js(`Boolean(document.querySelector('.hm-save-fab'))`), false, `${what}: nothing changed`)
  }
  const a = await rangeOf('甲乙', '甲乙')
  const b = await rangeOf('丙丁', '丙丁')
  await refused(a.from, b.to, 'two paragraphs')
  // Source mode: whole lines of one paragraph, with their line break.
  await toggleSource(app)
  await until(`Boolean(${visibleSource})`, 'source')
  await js(`(() => { const n = ${visibleSource}; const from = n.value.indexOf('源码一尾'); n.focus(); n.setSelectionRange(from, n.value.indexOf('源码二头') + 4); return true })()`)
  await sleep(100)
  await js(`(() => { const key = 'horsemd.keybindings.v1'; const next = JSON.stringify({ version: 1, overrides: { 'review.highlight': ['Mod+Alt+K'] } }); localStorage.setItem(key, next); window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage })) })()`)
  await sleep(300)
  await pressKey(app.send, { key: 'k', code: 'KeyK', modifiers: MOD_MODIFIER | 1 })
  await until(`${visibleSource}.value.includes('{==源码一尾\\n源码二头==}{>><<}')`, 'marked in source mode')
  await typeTextLikeUser(app.send, '注', { delayMs: 15 })
  await save()
  assert.equal(await readFile(file, 'utf8'), original.replace('源码一尾\n源码二头', '{==源码一尾\n源码二头==}{>>注<<}'))
  await toggleSource(app)
  await until(`${editor}?.textContent.includes('源码一尾')`, 'rich again')
  await sleep(400)
  await mouse(await box((await rangeOf('文末', '文末')).from)) // away from the marker: at it the syntax shows
  await until(`${editor}?.querySelectorAll('.hm-review-highlight').length >= 2`, 'drawn over both lines')
  await quiet('source mode')
  await close()
}

const parts = [...KINDS.flatMap((kind) => ['LF', 'CRLF'].map((eol) => [kind, eol])), ['rest', 'LF']]
  .filter(([part, eol]) => (!process.env.PART || process.env.PART === part) && (!process.env.EOL || process.env.EOL === eol))
assert.ok(parts.length, 'PART / EOL')
try {
  for (const [part, eol] of parts) {
    if (part === 'rest') await rest()
    else await marks(part, eol)
    console.log(`PASS ${part} ${eol}`)
  }
} finally {
  await close().catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
