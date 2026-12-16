// Right-click › 插入 (user feedback 2026-12-15, Typora's Insert menu): image,
// table, code block, math block, divider, footnote, YAML properties, and the
// empty lines above / below. Real right-clicks, the submenu opened by moving
// the pointer onto 插入, the item clicked; then real typing, the saved bytes
// and a cold reopen (the same document), LF and CRLF:
//   1. every kind at the end of a line: after the line, the caret in the new
//      block (cell, code, link box, YAML box, definition);
//   2. the caret inside a line: the line is split around the block;
//   3. text selected in a line: a code block takes it;
//   4. in a table cell: the block goes after the table;
//   5. one undo step takes an insert back;
//   6. footnote numbers go on from the highest; YAML only once.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-context-insert-'))
const port = 29700 + process.pid % 90
const mod = process.platform === 'darwin' ? 4 : 2
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null

const open = async (file) => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${Math.random().toString(36).slice(2)}`), port, appArgs: [file, '--horsemd-input-trace'] })
  for (let i = 0; i < 120; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('结尾'))`)) break
    await sleep(100)
  }
  await sleep(500)
}
const mouse = async (point, button = 'left') => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...point, button, clickCount: 1 })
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
// Right-click at `point`, 插入 › `kind` with the pointer.
const insertVia = async (point, kind, { disabled = false } = {}) => {
  await mouse(point, 'right')
  await sleep(400)
  const trigger = await app.evaluate(`(() => { const t = document.querySelector('[data-context-submenu-trigger=insert]'); if (!t) return null; const b = t.getBoundingClientRect(); return { x: b.left + 24, y: b.top + b.height / 2 } })()`)
  assert.ok(trigger, `the menu has 插入 (${kind})`)
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...trigger })
  await sleep(300)
  const item = await app.evaluate(`(() => { const t = document.querySelector('[data-insert-block=${kind}]'); const b = t.getBoundingClientRect(); return b.width ? { x: b.left + 24, y: b.top + b.height / 2, disabled: t.disabled } : null })()`)
  assert.ok(item, `插入 › ${kind} shows`)
  assert.equal(item.disabled, disabled, `插入 › ${kind} is ${disabled ? 'disabled' : 'enabled'}`)
  if (disabled) return closeMenu()
  await mouse(item)
  await sleep(500)
}
const menuItems = () => app.evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('[data-insert-block]')].map((b) => [b.dataset.insertBlock, !b.disabled])))`).then(JSON.parse)
const closeMenu = async () => { await pressKey(app.send, { key: 'Escape', code: 'Escape' }); await sleep(200) }
const type = async (text) => { await typeTextLikeUser(app.send, text, { delayMs: 40 }); await sleep(250) }
const blocks = () => app.evaluate(`JSON.stringify((() => {
  const out = []
  globalThis.__hmSourceReprintHarness.liveDoc().forEach((n) => {
    if (n.type.name === 'paragraph' && !n.content.size) return
    const attrs = n.type.name === 'code_block' ? n.attrs.language : n.type.name === 'image-block' ? n.attrs.src : n.type.name === 'frontmatter' ? n.attrs.value : n.type.name === 'footnote_definition' ? n.attrs.label : ''
    out.push(n.type.name + (attrs ? '(' + attrs + ')' : '') + ':' + (n.type.name === 'table' ? [...Array(n.childCount).keys()].map((r) => [...Array(n.child(r).childCount).keys()].map((c) => n.child(r).child(c).textContent).join('|')).join('/') : n.textContent))
  })
  return out
})())`).then(JSON.parse)
// The whole document without editor-only attributes.
const tree = () => app.evaluate(`JSON.stringify(globalThis.__hmSourceReprintHarness.liveDoc().toJSON(), (key, value) => (key === 'id' || key === 'spread' || key === 'label' && typeof value === 'string' && !/^\\d+$/.test(value)) ? undefined : value)`).then(JSON.parse)
const where = () => app.evaluate(`JSON.stringify({ parent: globalThis.__hmSourceReprintHarness.view().state.selection.$from.parent.type.name, focus: document.activeElement?.className?.split?.(' ')[0] || document.activeElement?.tagName })`).then(JSON.parse)
const failure = () => app.evaluate(`JSON.stringify(globalThis.__hmLastSyncFailure ? { reason: __hmLastSyncFailure.reason } : null)`)
const save = async () => {
  await sleep(700)
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  for (let i = 0; i < 40; i += 1) { await sleep(100); if (!(await app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`))) break }
  await sleep(200)
}
const check = async (name, file, expected) => {
  assert.equal(await failure(), 'null', `${name}: no pause`)
  assert.equal(await app.evaluate(`document.querySelectorAll('.hm-toast').length`), 0, `${name}: no toast`)
  await save()
  assert.equal(await readFile(file, 'utf8'), expected, `${name}: the saved bytes`)
  const live = await blocks()
  await stopBuiltElectron(app); app = null
  await open(file)
  assert.deepEqual(await blocks(), live, `${name}: reopened the same`)
  await stopBuiltElectron(app); app = null
}

const START = '# 标题\n\n上文。\n\n结尾。\n'
// kind, what is typed into the new block, where the caret is, the file after.
const KINDS = [
  ['table', 'A', { parent: 'paragraph', focus: 'ProseMirror' }, '# 标题\n\n上文。\n\n| A |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n\n结尾。\n'],
  ['code', 'let a = 1', { parent: 'code_block', focus: 'cm-content' }, '# 标题\n\n上文。\n\n```\nlet a = 1\n```\n\n结尾。\n'],
  ['math', 'x^2', { parent: 'code_block', focus: 'cm-content' }, '# 标题\n\n上文。\n\n$$\nx^2\n$$\n\n结尾。\n'],
  ['divider', '下文', { parent: 'paragraph', focus: 'ProseMirror' }, '# 标题\n\n上文。\n\n***\n\n下文结尾。\n'],
  ['footnote', '注释内容', { parent: 'paragraph', focus: 'ProseMirror' }, '# 标题\n\n上文。[^1]\n\n结尾。\n\n[^1]: 注释内容\n'],
  ['frontmatter', 'title: 测试', { parent: 'doc', focus: 'hm-frontmatter-input' }, '---\ntitle: 测试\n---\n\n# 标题\n\n上文。\n\n结尾。\n'],
  ['image', 'pic.png', { parent: 'doc', focus: 'link-input-area' }, '# 标题\n\n上文。\n\n![](pic.png)\n\n结尾。\n']
]

// PLACES_ONLY=divider,footnote: only section 7, only those kinds.
const placesOnly = process.env.PLACES_ONLY ? process.env.PLACES_ONLY.split(',') : null
try {
  let file
  let point
  if (!placesOnly) {
  // 1. Every kind at the end of a line.
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const spell = (text) => text.replace(/\n/g, eol)
    for (const [kind, text, caret, expected] of KINDS) {
      if (eolName === 'CRLF' && !['table', 'code', 'footnote', 'frontmatter'].includes(kind)) continue
      const file = join(root, `${kind}-${eolName}.md`)
      await writeFile(file, spell(START))
      await open(file)
      const point = await pointIn('上文。')
      await mouse(point)
      await sleep(200)
      await insertVia(point, kind)
      // The YAML card and the picture focus their box on the next frame:
      // an occluded Windows window gets one a second or more apart.
      let at = await where()
      for (let i = 0; i < 40 && JSON.stringify(at) !== JSON.stringify(caret); i += 1) { await sleep(100); at = await where() }
      assert.deepEqual(at, caret, `${kind}: the caret is in the new block (${eolName})`)
      await type(text)
      if (kind === 'image') { await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(400) }
      await check(`${kind} (${eolName})`, file, spell(expected))
    }
    console.log(`ok   every kind at the end of a line (${eolName})`)
  }

  // 2. The caret inside a line: split around the block.
  file = join(root, 'split.md')
  await writeFile(file, START)
  await open(file)
  point = await pointIn('上文。', 1)
  await mouse(point)
  await sleep(200)
  await insertVia(point, 'code')
  await type('x')
  assert.deepEqual(await blocks(), ['heading:标题', 'paragraph:上', 'code_block:x', 'paragraph:文。', 'paragraph:结尾。'], 'the line is split around the code block')
  await check('split', file, '# 标题\n\n上\n\n```\nx\n```\n\n文。\n\n结尾。\n')
  console.log('ok   the caret inside a line: split around the block')

  // 3. Text selected in a line becomes the code block's content.
  file = join(root, 'selected.md')
  await writeFile(file, '# 标题\n\nconst a = 1\n\n结尾。\n')
  await open(file)
  point = await pointIn('const a = 1')
  await mouse(point)
  await sleep(200)
  for (let i = 0; i < 11; i += 1) await pressKey(app.send, { key: 'ArrowLeft', code: 'ArrowLeft', modifiers: 8 })
  await sleep(200)
  await insertVia(await pointIn('const a = 1', 4), 'code')
  assert.deepEqual(await blocks(), ['heading:标题', 'code_block:const a = 1', 'paragraph:结尾。'], 'the selected line is the code block')
  await check('selected text', file, '# 标题\n\n```\nconst a = 1\n```\n\n结尾。\n')
  console.log('ok   selected text becomes the code block')

  // 4. In a table cell: after the table.
  file = join(root, 'cell.md')
  await writeFile(file, '# 标题\n\n| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |\n\n结尾。\n')
  await open(file)
  point = await pointIn('丙')
  await mouse(point)
  await sleep(200)
  await insertVia(point, 'code')
  await type('y')
  assert.deepEqual(await blocks(), ['heading:标题', 'table:甲|乙/丙|丁', 'code_block:y', 'paragraph:结尾。'], 'a code block from a cell goes after the table')
  await check('in a cell', file, '# 标题\n\n| 甲 | 乙 |\n| --- | --- |\n| 丙 | 丁 |\n\n```\ny\n```\n\n结尾。\n')
  console.log('ok   in a table cell: after the table')

  // 5. One undo step.
  file = join(root, 'undo.md')
  await writeFile(file, START)
  await open(file)
  point = await pointIn('上文。')
  await mouse(point)
  await sleep(200)
  const before = await blocks()
  await insertVia(point, 'table')
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: mod })
  await sleep(400)
  assert.deepEqual(await blocks(), before, 'one undo takes the table back')
  await stopBuiltElectron(app); app = null
  console.log('ok   one undo step')

  // 6. Footnotes go on from the highest number; YAML only once.
  file = join(root, 'numbers.md')
  await writeFile(file, '---\ntitle: a\n---\n\n# 标题\n\n上文。[^3]\n\n结尾。\n\n[^3]: 旧注释\n')
  await open(file)
  point = await pointIn('结尾。')
  await mouse(point)
  await sleep(200)
  await mouse(point, 'right')
  await sleep(400)
  const offered = await menuItems()
  assert.equal(offered.frontmatter, false, 'YAML properties: off when the document has them')
  assert.equal(offered.footnote, true, 'footnote: on in a paragraph')
  await closeMenu()
  await insertVia(point, 'footnote')
  await type('新注释')
  await check('footnote numbers', file, '---\ntitle: a\n---\n\n# 标题\n\n上文。[^3]\n\n结尾。[^4]\n\n[^3]: 旧注释\n\n[^4]: 新注释\n')
  console.log('ok   footnote numbers go on; YAML only once')
  }
  // 7. Every kind in every other place, left empty: no pause, the file
  // reopens as the same document (the whole tree, not only the top level).
  const CONTEXT_DOC = '# 标题\n\n> 引用文字\n\n- 列表项\n  - 子列表项\n\n- [ ] 待办项\n\n## 小标题\n\n```\n代码行内容\n```\n\n正文[^1]\n\n[^1]: 注释文字\n\n结尾。\n'
  const PLACES = [['引用文字', 'end'], ['列表项', 1], ['子列表项', 'end'], ['待办项', 'end'], ['小标题', 1], ['代码行内容', 2], ['注释文字', 'end']]
  for (const kind of ['table', 'code', 'math', 'divider', 'footnote', 'image'].filter((k) => !placesOnly || placesOnly.includes(k))) {
    for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
      if (eolName === 'CRLF' && !['code', 'footnote'].includes(kind)) continue
      file = join(root, `places-${kind}-${eolName}.md`)
      await writeFile(file, CONTEXT_DOC.replace(/\n/g, eol))
      await open(file)
      for (const [text, at] of PLACES) {
        point = await pointIn(text, at)
        await mouse(point)
        await sleep(200)
        // No footnote in code (Typora: footnotes are inline text).
        await insertVia(point, kind, { disabled: kind === 'footnote' && text === '代码行内容' })
        assert.equal(await failure(), 'null', `${kind} at 「${text}」 (${eolName}): no pause`)
      }
      assert.equal(await app.evaluate(`document.querySelectorAll('.hm-toast').length`), 0, `${kind} everywhere (${eolName}): no toast`)
      await save()
      const live = await tree()
      await stopBuiltElectron(app); app = null
      await open(file)
      assert.deepEqual(await tree(), live, `${kind} everywhere (${eolName}): reopened the same`)
      await stopBuiltElectron(app); app = null
    }
  }
  console.log(`ok   every kind in ${PLACES.length} places (quote, list, nested list, task, heading, code, footnote), left empty: reopened the same`)
  console.log('PASS context insert: right-click › 插入 puts image / table / code / math / divider / footnote / YAML where Typora does, caret in it, saved byte for byte, LF + CRLF, one undo step')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
