// 批注 sidebar (#65): the built app, a document with every kind of review
// markup (and fake markup in a code block), real clicks and typing:
//   1. the activity-bar button opens the panel; rows in document order under
//      their headings, counts, filters 全部 / 批注 / 修改; nothing from the
//      code block;
//   2. a click on a highlight comment puts the caret at the marker (the
//      right paragraph, on screen) and opens its card;
//   3. typing `{++…++}` in the rich editor adds a row;
//   4. source mode: the list reads the textarea; a click selects exactly the
//      marker's text; typing adds a row;
//   5. reading mode: rows still jump (scroll) and open a card;
//   6. an empty document shows the empty state; the button toggles the
//      sidebar like the others.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { typeTextLikeUser } from './lib/human-input.mjs'
import { toggleSource, visibleSource } from './lib/code-block-exit-test.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-review-panel-'))
const port = Number(process.env.CDP_PORT || 29700 + (process.pid % 90))
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const filler = (label, count) => Array.from({ length: count }, (_, i) => `${label}填充段落 ${i + 1}，只是为了把文档撑长。`).join('\n\n')
const DOC = [
  '# 审阅样例',
  '',
  '开头一段，没有标记。',
  '',
  filler('前', 30),
  '',
  '## 第一节',
  '',
  '这里{==需要核对==}{>>数据来源是哪里？<<}，后面接着说。',
  '',
  '新增{++一句话++}，删除{--两个字--}。',
  '',
  filler('中', 30),
  '',
  '## 第二节',
  '',
  '```js',
  'const fake = "{++代码里的不算++}"',
  '```',
  '',
  '替换{~~旧说法~>新说法~~}，还有单独的{>>单独批注<<}。',
  '',
  filler('后', 10),
  '',
  '尾段。',
  ''
].join('\n')

let app = null
const ev = (expression) => app.evaluate(expression)
const waitFor = async (check, message, attempts = 100, dump = null) => {
  for (let i = 0; i < attempts; i += 1) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  if (dump) console.error('[dump]', JSON.stringify(await dump(), null, 2))
  throw new Error(message)
}
const click = async (point) => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  for (const type of ['mousePressed', 'mouseReleased']) {
    await app.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
  }
  await sleep(150)
}
const pointOf = (expression) => ev(`(() => {
  const node = ${expression}
  if (!node || !node.offsetParent) return null
  node.scrollIntoView({ block: 'nearest' })
  const r = node.getBoundingClientRect()
  return { x: Math.round(r.left + Math.min(r.width / 2, 60)), y: Math.round(r.top + r.height / 2) }
})()`)
const clickNode = async (expression, label) => {
  const point = await waitFor(() => pointOf(expression), `${label} is not on screen`, 40)
  await click(point)
}
const rows = () => ev(`[...document.querySelectorAll('.review-panel .review-item')].map((n) => ({
  kind: n.dataset.kind,
  tag: n.querySelector('.review-tag')?.textContent || '',
  quote: n.querySelector('.review-quote')?.textContent || '',
  comment: n.querySelector('.review-comment')?.textContent || ''
}))`)
const panelState = () => ev(`(() => ({
  heads: [...document.querySelectorAll('.review-panel .review-group-head')].map((n) => n.textContent),
  count: document.querySelector('.review-panel .review-count')?.textContent || '',
  filters: [...document.querySelectorAll('.review-panel .review-filter')].map((n) => n.textContent.replace(/\\s+/g, ' ').trim()),
  empty: document.querySelector('.review-panel .review-empty')?.textContent || ''
}))()`)
const rowNode = (kind, nth = 0) => `[...document.querySelectorAll('.review-panel .review-item')].filter((n) => n.dataset.kind === ${JSON.stringify(kind)})[${nth}]`
const filterNode = (id) => `document.querySelector('.review-panel .review-filter[data-filter="${id}"]')`
const reviewButton = `document.querySelector('.activity-bar [data-activity="review"]')`
const cardText = () => ev(`[...document.querySelectorAll('.hm-review-card[role="dialog"]')].map((n) => n.textContent).join('|')`)
// The caret: collapsed, in the paragraph holding `needle`; the text before it
// in that paragraph.
const caret = (needle) => ev(`(() => {
  const sel = getSelection()
  if (!sel.rangeCount) return null
  const p = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('p')
  if (!p || !p.textContent.includes(${JSON.stringify(needle)})) return { paragraph: p?.textContent?.slice(0, 40) || null }
  const range = document.createRange()
  range.setStart(p, 0)
  range.setEnd(sel.anchorNode, sel.anchorOffset)
  return { collapsed: sel.isCollapsed, before: range.toString(), inEditor: (${editor}).contains(document.activeElement) || document.activeElement === ${editor} }
})()`)
// Where the paragraph holding `needle` is inside the editor's scroller.
const placeOf = (needle) => ev(`(() => {
  const ed = ${editor}
  const scroller = ed?.closest('.editor-scroll')
  const p = ed && [...ed.querySelectorAll('p')].find((n) => n.textContent.includes(${JSON.stringify(needle)}))
  if (!p || !scroller) return null
  const r = p.getBoundingClientRect()
  const s = scroller.getBoundingClientRect()
  return { top: r.top - s.top, bottom: r.bottom - s.top, height: s.height }
})()`)
const onScreen = (place) => place && place.top >= 0 && place.bottom <= place.height
const scrollEditorTop = () => ev(`(() => { const s = (${editor})?.closest('.editor-scroll'); if (s) s.scrollTop = 0; return true })()`)
const sourceArea = `[...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)`

try {
  const file = join(root, '审阅.md')
  await writeFile(file, DOC, 'utf8')
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port, appArgs: [file, '--horsemd-input-trace'] })
  await waitFor(() => ev(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('尾段'))`), 'the document did not open', 150)
  await sleep(500)

  // 1. Open the panel from the activity bar.
  const title = await ev(`${reviewButton}?.title || ''`)
  assert.match(title, /批注|Annotations/, `activity button title: ${title}`)
  await clickNode(reviewButton, 'the 批注 activity button')
  await waitFor(() => ev(`Boolean(document.querySelector('.review-panel .review-item'))`), 'the panel shows no rows', 60, panelState)
  let list = await rows()
  assert.deepEqual(list.map((row) => row.kind), ['highlight', 'addition', 'deletion', 'substitution', 'comment'], JSON.stringify(list))
  assert.equal(list[0].quote, '需要核对')
  assert.equal(list[0].comment, '数据来源是哪里？')
  assert.equal(list[1].quote, '一句话')
  assert.equal(list[2].quote, '两个字')
  assert.equal(list[3].quote.replace(/\s+/g, ''), '旧说法→新说法')
  assert.equal(list[4].comment, '单独批注')
  assert.ok(list.every((row) => !/代码里/.test(row.quote + row.comment)), 'fake markup in a code block is not listed')
  let panel = await panelState()
  assert.deepEqual(panel.heads, ['第一节', '第二节'], JSON.stringify(panel))
  assert.equal(panel.count, '5')
  assert.equal(panel.filters.length, 3)
  assert.match(panel.filters[0], /(全部|All)\s*5/)
  assert.match(panel.filters[1], /(批注|Comments)\s*2/)
  assert.match(panel.filters[2], /(修改|Changes)\s*3/)
  assert.equal(await ev(`${reviewButton}.classList.contains('active')`), true, 'the button shows the panel is open')

  await clickNode(filterNode('comment'), 'the 批注 filter')
  assert.deepEqual((await rows()).map((row) => row.kind), ['highlight', 'comment'])
  await clickNode(filterNode('change'), 'the 修改 filter')
  assert.deepEqual((await rows()).map((row) => row.kind), ['addition', 'deletion', 'substitution'])
  await clickNode(filterNode('all'), 'the 全部 filter')
  assert.equal((await rows()).length, 5)
  console.log('ok   panel: rows in order under their headings, counts, filters, code block left out')

  // 2. A highlight comment: caret at the marker, on screen, card open.
  await scrollEditorTop()
  await sleep(200)
  await clickNode(rowNode('highlight'), 'the highlight row')
  const at = await waitFor(async () => {
    const value = await caret('需要核对')
    return value?.collapsed != null ? value : null
  }, 'the caret did not land in the highlight paragraph', 40, () => caret('需要核对'))
  assert.equal(at.collapsed, true)
  assert.ok(at.before.endsWith('这里'), `caret at the marker start: ${JSON.stringify(at)}`)
  assert.equal(at.inEditor, true, 'the editor has the focus')
  assert.match(await waitFor(cardText, 'the card did not open', 40), /数据来源是哪里？/)
  await sleep(700)
  assert.ok(onScreen(await placeOf('需要核对')), `the paragraph is on screen: ${JSON.stringify(await placeOf('需要核对'))}`)
  assert.equal(await ev(`document.querySelector('.review-panel .review-item.active')?.dataset.kind`), 'highlight')
  console.log('ok   rich: a highlight comment row puts the caret at its marker and opens the card')

  // 3. Typing a new addition in the rich editor adds a row.
  const end = await waitFor(() => ev(`(async () => {
    const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT)
    let n
    while ((n = w.nextNode())) if (n.data.includes('尾段。')) break
    if (!n) return null
    n.parentElement.scrollIntoView({ block: 'center' })
    await new Promise((r) => setTimeout(r, 150))
    const i = n.data.indexOf('尾段。') + 2
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1)
    const b = r.getBoundingClientRect()
    return { x: Math.round(b.right + 1), y: Math.round(b.top + b.height / 2) }
  })()`), 'the last paragraph is not on screen', 30)
  await click(end)
  await typeTextLikeUser(app.send, '{++新加的++}')
  await waitFor(async () => (await rows()).length === 6, 'typing in the rich editor did not add a row', 80, rows)
  list = await rows()
  assert.equal(list[5].kind, 'addition')
  assert.equal(list[5].quote, '新加的')
  assert.equal((await panelState()).count, '6')
  console.log('ok   rich: a typed {++…++} appears in the list')

  // 4. Source mode: the list reads the textarea; a click selects the marker.
  assert.ok(await toggleSource(app), 'the source switch')
  await waitFor(async () => (await visibleSource(app)) != null, 'source mode did not open')
  await sleep(500)
  assert.equal((await rows()).length, 6, 'source mode lists the same items')
  await clickNode(rowNode('substitution'), 'the substitution row')
  const selected = await waitFor(() => ev(`(() => {
    const t = ${sourceArea}
    if (!t || document.activeElement !== t) return null
    return { text: t.value.slice(t.selectionStart, t.selectionEnd), scrollTop: t.scrollTop }
  })()`), 'the textarea did not take the selection', 40)
  assert.equal(selected.text, '{~~旧说法~>新说法~~}')
  assert.ok(selected.scrollTop > 0, `the textarea scrolled to it: ${selected.scrollTop}`)
  await ev(`(() => { const t = ${sourceArea}; t.focus(); t.setSelectionRange(t.value.length, t.value.length); return true })()`)
  await typeTextLikeUser(app.send, '{--源码里删--}')
  await waitFor(async () => (await rows()).length === 7, 'typing in source mode did not add a row', 80, rows)
  list = await rows()
  assert.equal(list[6].kind, 'deletion')
  assert.equal(list[6].quote, '源码里删')
  await clickNode(rowNode('deletion', 1), 'the new deletion row')
  assert.equal(await ev(`(() => { const t = ${sourceArea}; return t.value.slice(t.selectionStart, t.selectionEnd) })()`), '{--源码里删--}')
  console.log('ok   source: the list reads the textarea, a row selects exactly its marker, typing adds a row')

  // 5. Reading mode: back to rich, rows still jump and open cards.
  assert.ok(await toggleSource(app), 'back to rich')
  await waitFor(async () => (await visibleSource(app)) == null && (await ev(`Boolean(${editor})`)), 'rich mode did not come back')
  await sleep(600)
  await clickNode(`document.querySelector('.hm-reading-btn')`, 'the reading-mode switch')
  await waitFor(() => ev(`(${editor})?.contentEditable === 'false'`), 'reading mode did not start')
  assert.equal((await rows()).length, 7, 'reading mode lists the items')
  await scrollEditorTop()
  await sleep(200)
  assert.ok(!onScreen(await placeOf('旧说法')), 'the substitution starts off screen')
  await clickNode(rowNode('substitution'), 'the substitution row (reading mode)')
  await waitFor(async () => onScreen(await placeOf('旧说法')), 'reading mode: the row did not scroll to the marker', 40, () => placeOf('旧说法'))
  // A press in the document closes the card; the row opens it again.
  const fillerPoint = await waitFor(() => ev(`(() => {
    const p = [...(${editor}).querySelectorAll('p')].find((n) => n.textContent.startsWith('中填充段落 1，'))
    if (!p) return null
    p.scrollIntoView({ block: 'center' })
    const r = p.getBoundingClientRect()
    return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }
  })()`), 'a filler paragraph', 20)
  await click(fillerPoint)
  await waitFor(async () => (await cardText()) === '', 'the card did not close')
  await clickNode(rowNode('highlight'), 'the highlight row (reading mode)')
  assert.match(await waitFor(cardText, 'reading mode: the card did not open', 40), /数据来源是哪里？/)
  assert.ok(onScreen(await placeOf('需要核对')), 'reading mode: the highlight is on screen')
  await clickNode(`document.querySelector('.hm-reading-btn')`, 'the reading-mode switch (off)')
  await waitFor(() => ev(`(${editor})?.contentEditable === 'true'`), 'reading mode did not end')
  console.log('ok   reading mode: rows scroll to their markers and open the card')

  // 6. An empty document: the empty state. The button toggles the sidebar.
  // 新建文件 from the command palette (as test-emptied-document-retype-ui).
  await ev(`[...document.querySelectorAll('button')].find((n) => /command palette|命令面板/i.test(n.title || n.getAttribute('aria-label') || ''))?.click()`)
  await waitFor(() => ev(`Boolean(document.querySelector('.palette input'))`), 'command palette did not open')
  await ev(`document.querySelector('.palette input').focus()`)
  await app.send('Input.insertText', { text: '新建文件' })
  await sleep(300)
  await ev(`[...document.querySelectorAll('.palette-item')].find((n) => n.querySelector('.pi-title')?.textContent.trim() === '新建文件')?.click()`)
  await waitFor(() => ev(`Boolean(document.querySelector('.review-panel .review-empty-title'))`), 'no empty state for a new document', 60, panelState)
  panel = await panelState()
  assert.match(panel.empty, /还没有批注|no annotations/)
  assert.match(panel.empty, /审阅标记|Review markup/)
  assert.deepEqual(panel.filters, [], 'no filters without items')
  assert.equal((await rows()).length, 0)
  await clickNode(reviewButton, 'the 批注 activity button (hide)')
  await waitFor(() => ev(`document.querySelector('.pane-left')?.classList.contains('collapsed')`), 'a click on the showing view did not hide the sidebar')
  assert.equal(await ev(`${reviewButton}.classList.contains('active')`), false)
  await clickNode(reviewButton, 'the 批注 activity button (show)')
  await waitFor(() => ev(`Boolean(document.querySelector('.review-panel'))`), 'the panel did not come back')
  console.log('ok   empty document: the empty state; the button toggles the sidebar')

  console.log('PASS review panel (#65): every kind listed in order under its heading with counts and filters, code left out; rich jump = caret at the marker + card; typing updates the list in rich and source mode; source jump selects the marker; reading mode jumps; empty state')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
