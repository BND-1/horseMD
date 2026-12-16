// Writing between two blocks that hold no caret (user report 2026-12-12: no
// way to write between a code block and the table under it; a click there
// went into the table, between two code blocks or two images it went to the
// start of the document; 2026-12-14: between a code block and a quote it went
// into the quote — the rule had counted a quote's or a list's own text as a
// place to write). Real mouse and keys:
// 1) EVERY ordered pair of blocks of which neither is a paragraph or a heading
//    (not a hand-picked list: that is how quotes and lists were missed): a
//    click in the gap opens an empty line, the tab stays clean, typing lands
//    there and the saved file is the original plus that paragraph (some of
//    them in CRLF too); undo gives the original back;
// 2) next to a paragraph / heading the caret goes to that text, and Enter there
//    makes the line; 3) a drag from a gap selects;
// 4) the same inside a list item and a quote, above the first block, under
//    front matter, beside a folded section; 5) an IME; 6) the hint line;
// 7) Enter at the very start of a table moves the table down, elsewhere in it
//    and with Shift it breaks the line; 8) right-click › 插入 › 空行; 9) Enter on
//    a selected image, divider or HTML block (which it used to delete),
//    Mod+Enter in code; 10) reading mode changes nothing.
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { MOD_MODIFIER, pressKey, typeTextLikeUser } from './lib/human-input.mjs'
import { sleep } from './lib/cdp.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-block-gaps-'))
await mkdir(join(root, 'assets'))
await copyFile(new URL('../build/icons/128x128.png', import.meta.url), join(root, 'assets', 'pic.png'))
const BLOCKS = {
  code: '```js\nconst a = 1\nconst b = 2\n```',
  table: '| a | b |\n| --- | --- |\n| 1 | 2 |',
  image: '![p](assets/pic.png)',
  math: '$$\nx^2\n$$',
  mermaid: '```mermaid\ngraph LR; A-->B\n```',
  svg: '```svg\n<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="red"/></svg>\n```',
  html: '<div>raw</div>',
  hr: '---',
  quoteCode: '> ```\n> q\n> ```',
  listCode: '- item\n\n  ```\n  c\n  ```',
  para: 'para text',
  heading: '## head',
  // 段落对齐 (2026-12-15): text blocks written as HTML.
  alignedPara: '<p align="center">centred text</p>',
  alignedHeading: '<h2 align="right">right head</h2>',
  quote: '> quote',
  quoteTwo: '> one\n>\n> two',
  quoteList: '> - item',
  list: '- item',
  ordered: '1. item',
  task: '- [ ] item'
}
const OPEN_TEXT = ['para', 'heading', 'alignedPara', 'alignedHeading']
const BULLETS = ['list', 'task', 'listCode']
// Two lists of one kind in a row are one list in Markdown.
const oneList = (a, b) => (BULLETS.includes(a) && BULLETS.includes(b)) || (a === 'ordered' && b === 'ordered')
const KINDS = Object.keys(BLOCKS).filter((kind) => !OPEN_TEXT.includes(kind))
const EVERY = KINDS.flatMap((a) => KINDS.map((b) => [a, b])).filter(([a, b]) => !oneList(a, b) && (!process.env.PAIRS || process.env.PAIRS.split(',').includes(`${a}-${b}`)))
const SOME = ['code-table', 'table-code', 'code-code', 'table-table', 'image-image', 'image-table', 'code-image', 'math-table', 'math-math', 'mermaid-table', 'mermaid-mermaid', 'svg-code', 'html-table', 'code-html', 'hr-table', 'table-hr', 'image-hr', 'quoteCode-table', 'listCode-table', 'code-quote', 'quote-code', 'table-quoteTwo', 'quote-quote', 'quote-list', 'list-quote', 'code-list', 'ordered-code', 'task-image', 'hr-quote', 'quoteList-table', 'list-ordered'].map((pair) => pair.split('-'))
const TEXT = [['para', 'table', -1], ['table', 'para', 1], ['heading', 'code', -1], ['image', 'heading', 1], ['code', 'heading', 1], ['alignedPara', 'code', -1], ['table', 'alignedHeading', 1]]
const doc = (pairs) => pairs.map(([a, b], i) => `start ${i}\n\n${BLOCKS[a]}\n\n${BLOCKS[b]}\n\nend ${i}`).join('\n\n') + '\n'
const editor = "[...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)"
// Every mounted tab has its own layer: the one of the editor on screen.
const hintLine = "[...document.querySelectorAll('.hm-block-gap-line')].find((node) => node.parentElement.parentElement.offsetParent)"
let port = 28500 + (process.pid % 300)

async function open(name, text) {
  const file = join(root, name)
  await writeFile(file, text)
  port += 1
  const app = await launchBuiltElectron({ profileDir: join(root, `profile-${port}`), port, appArgs: [file] })
  const { evaluate, send } = app
  const until = async (fn, label, ms = 10000) => {
    const end = Date.now() + ms
    for (;;) {
      const value = await fn()
      if (value) return value
      if (Date.now() > end) throw new Error(label)
      await sleep(60)
    }
  }
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await until(() => evaluate(`Boolean((${editor})?.dataset.horsemdReady === 'true')`).catch(() => false), 'the editor did not open')
  await sleep(700)
  const mouse = (type, point, extra = {}) => send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1, ...extra })
  const click = async (point) => {
    await mouse('mouseMoved', point, { button: 'none' })
    await mouse('mousePressed', point)
    await mouse('mouseReleased', point)
    await sleep(120)
  }
  const ui = {
    app, evaluate, send, until, file, mouse, click,
    markdown: () => evaluate('globalThis.__hmSourceReprintHarness.serialize(globalThis.__hmSourceReprintHarness.liveDoc())'),
    type: async (value) => { await typeTextLikeUser(send, value); await sleep(60) },
    enter: (modifiers = 0) => pressKey(send, { key: 'Enter', text: '\r', modifiers }),
    undo: async () => { await pressKey(send, { key: 'z', code: 'KeyZ', modifiers: MOD_MODIFIER }); await sleep(90) },
    dirty: () => evaluate(`Boolean(document.querySelector('.tab-close.dirty'))`),
    save: async () => {
      await until(() => evaluate("(() => { const b = document.querySelector('.hm-save-fab'); b?.click(); return Boolean(b) })()"), 'no save button (the tab is not dirty)')
      await until(() => evaluate("!document.querySelector('.hm-save-fab')"), 'not saved')
    },
    // The point in the middle of what is seen between two blocks (index of the
    // first one among the editor's children, or a container selector).
    // Measured when it has stopped moving: in a long document the blocks above
    // get their real height only once they are near the screen.
    gap: (index, container = null) => evaluate(`(async () => {
      const box = ${container ? `(${editor}).querySelector(${JSON.stringify(container)})` : editor}
      const a = box.children[${index}], b = box.children[${index + 1}]
      const images = [a, b].flatMap((n) => n ? [...n.querySelectorAll('img')] : [])
      let last = null
      for (let i = 0, still = 0; i < 80 && still < 4; i += 1) {
        const top = b.getBoundingClientRect().top
        const ready = images.every((img) => img.complete && img.naturalWidth)
        still = ready && top === last ? still + 1 : 0
        if (!still) (a || b).scrollIntoView({ block: 'center' })
        last = b.getBoundingClientRect().top
        await new Promise((resolve) => setTimeout(resolve, 30))
      }
      const ra = a?.getBoundingClientRect(), rb = b.getBoundingClientRect()
      return { x: Math.round(rb.left + Math.min(160, rb.width / 2)), y: a ? (ra.bottom + rb.top) / 2 : rb.top - 6 }
    })()`),
    indexOf: (text) => evaluate(`[...(${editor}).children].findIndex((node) => node.textContent.trim() === ${JSON.stringify(text)})`),
    caret: () => evaluate(`(() => { const s = getSelection(); const n = s.focusNode; const block = (n?.nodeType === 1 ? n : n?.parentElement)?.closest('p, h1, h2, h3, li'); return { text: block?.textContent.replace(/\\u200b/g, '') ?? null, cell: Boolean(block?.closest('td, th')), collapsed: s.isCollapsed, inEditor: (${editor}).contains(document.activeElement) } })()`),
    count: () => evaluate(`(${editor}).children.length`)
  }
  return ui
}

async function closedPairs(eol, label, pairs) {
  const original = doc(pairs).replace(/\n/g, eol)
  const ui = await open(`closed-${label}.md`, original)
  try {
    let expected = original
    for (let i = 0; i < pairs.length; i += 1) {
      const name = `${label} ${pairs[i].join(' | ')}`
      const at = await ui.indexOf(`start ${i}`)
      const before = await ui.count()
      await ui.click(await ui.gap(at + 1))
      assert.equal(await ui.count(), before + 1, `${name}: a click in the gap opens one line`)
      const caret = await ui.caret()
      assert.ok(caret.inEditor && caret.collapsed && caret.text === '' && !caret.cell, `${name}: the caret is on the new line ${JSON.stringify(caret)}`)
      if (i === 0) {
        await sleep(900)
        assert.equal(await ui.dirty(), false, `${name}: the empty line alone does not change the document`)
      }
      await ui.type(`new ${i}`)
      const [a, b] = pairs[i].map((kind) => BLOCKS[kind].replace(/\n/g, eol))
      const from = `start ${i}${eol}${eol}${a}${eol}${eol}${b}`
      assert.ok(expected.includes(from))
      expected = expected.replace(from, () => `start ${i}${eol}${eol}${a}${eol}${eol}new ${i}${eol}${eol}${b}`)
    }
    await ui.save()
    assert.equal(await readFile(ui.file, 'utf8'), expected, `${label}: the saved file is the original plus the new paragraphs`)
  } finally {
    await stopBuiltElectron(ui.app)
  }
}

async function undoAndText() {
  const ui = await open('text.md', doc([['code', 'table'], ['image', 'image'], ['code', 'quote'], ['quote', 'list'], ...TEXT]))
  try {
    for (const i of [0, 1, 2, 3]) {
      const before = await ui.markdown()
      const scroll = () => ui.evaluate(`document.querySelector('.editor-scroll').scrollTop`)
      const count = await ui.count()
      const at = await ui.gap(await ui.indexOf(`start ${i}`) + 1)
      const top = await scroll()
      await ui.click(at)
      await ui.type('x')
      await sleep(700)
      for (let n = 0; n < 4 && (await ui.count()) !== count; n += 1) await ui.undo()
      assert.equal(await ui.count(), count, 'undo takes the line away')
      assert.equal(await ui.markdown(), before, 'undo gives the document back')
      assert.ok(Math.abs(await scroll() - top) < 120, 'undo stays at the place')
    }
    for (let k = 0; k < TEXT.length; k += 1) {
      const [a, b, side] = TEXT[k]
      const i = k + 4
      const before = await ui.count()
      await ui.click(await ui.gap(await ui.indexOf(`start ${i}`) + 1))
      const caret = await ui.caret()
      const text = { para: 'para text', heading: 'head', alignedPara: 'centred text', alignedHeading: 'right head' }[side < 0 ? a : b]
      assert.equal(await ui.count(), before, `${a} | ${b}: no line next to text`)
      assert.ok(!caret.cell && caret.text === text, `${a} | ${b}: the caret goes to the text ${JSON.stringify(caret)}`)
      // From there Enter makes the line: at the end of the text above, or at
      // the start of the text below.
      await pressKey(ui.send, side < 0 ? { key: 'End', code: 'End' } : { key: 'Home', code: 'Home' })
      await ui.enter()
      if (side > 0) await pressKey(ui.send, { key: 'ArrowUp', code: 'ArrowUp' })
      await sleep(80)
      await ui.type(`room ${i}`)
      // Enter at the end of an aligned paragraph: the new line is aligned too.
      const room = side < 0 && a === 'alignedPara' ? `<p align="center">room ${i}</p>` : `room ${i}`
      assert.ok((await ui.markdown()).replace(/\| - \| - \|/g, '| --- | --- |').includes(`${BLOCKS[a]}\n\n${room}\n\n${BLOCKS[b]}`), `${a} | ${b}: Enter makes a line between them`)
    }
    // Down from the gap between a code block and a quote: the quote's text,
    // nothing is inserted.
    {
      const from = await ui.gap(await ui.indexOf('start 2') + 1)
      const count = await ui.count()
      const to = await ui.evaluate(`(() => { const q = [...(${editor}).querySelectorAll('blockquote p')].find((n) => n.getBoundingClientRect().top > ${from.y}); const r = q.getBoundingClientRect(); return { x: ${from.x}, y: r.top + r.height / 2 } })()`)
      await ui.mouse('mousePressed', from)
      for (const f of [0.3, 0.6, 1]) { await ui.mouse('mouseMoved', { x: from.x, y: from.y + (to.y - from.y) * f }, { buttons: 1 }); await sleep(40) }
      await ui.mouse('mouseReleased', to)
      await sleep(120)
      assert.equal(await ui.count(), count, 'a drag from the gap above a quote inserts nothing')
      assert.equal((await ui.evaluate('String(getSelection())')).trim(), 'quote', 'a drag from the gap above a quote selects its text')
    }
    // A drag from a gap selects.
    const start = await ui.gap(await ui.indexOf('start 1') + 1)
    const before = await ui.count()
    const target = await ui.evaluate(`(() => { const p = [...(${editor}).children].find((n) => n.textContent.trim() === 'end 1'); const r = p.getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 } })()`)
    await ui.mouse('mousePressed', start)
    for (const f of [0.2, 0.5, 0.8, 1]) { await ui.mouse('mouseMoved', { x: start.x + (target.x - start.x) * f, y: start.y + (target.y - start.y) * f }, { buttons: 1 }); await sleep(30) }
    await ui.mouse('mouseReleased', target)
    await sleep(120)
    assert.equal(await ui.count(), before, 'a drag from a gap inserts nothing')
    assert.ok(/end/.test(await ui.evaluate('String(getSelection())')), 'a drag from a gap selects text')
  } finally {
    await stopBuiltElectron(ui.app)
  }
}

async function places() {
  const nested = '- first\n\n  ```js\n  in list\n  ```\n\n  ```js\n  two\n  ```\n\n> intro\n>\n> ```\n> q1\n> ```\n>\n> ```\n> q2\n> ```\n'
  const ui = await open('places.md', `---\ntitle: t\n---\n\n${BLOCKS.table}\n\n${nested}\n## fold me\n\ninside\n\n${BLOCKS.code}\n\n## next\n\n${BLOCKS.image}\n\n${BLOCKS.table}\n`)
  try {
    const { evaluate, send } = ui
    // Under front matter, never above it.
    await ui.click(await ui.gap(0))
    await ui.type('after front matter')
    assert.ok((await ui.markdown()).startsWith('---\ntitle: t\n---\n\nafter front matter\n\n| a | b |'), 'under front matter')
    const n = await ui.count()
    await ui.click(await ui.gap(-1))
    assert.equal(await ui.count(), n, 'nothing goes above front matter')
    // Inside a list item and a quote.
    for (const [first, second, typed, wanted] of [
      ['in list', 'two', 'inlist', /in list\n {2}```\n\n {2}inlist\n\n {2}```js\n {2}two/],
      ['q1', 'q2', 'inquote', /> q1\n> ```\n>\n> inquote\n>\n> ```\n> q2/]
    ]) {
      const point = await evaluate(`(async () => {
        const find = (text) => [...(${editor}).querySelectorAll('.milkdown-code-block')].find((node) => node.querySelector('.cm-content')?.textContent === text)
        const a = find(${JSON.stringify(first)}), b = find(${JSON.stringify(second)})
        a.scrollIntoView({ block: 'center' })
        await new Promise((resolve) => setTimeout(resolve, 160))
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect()
        return { x: ra.left + 120, y: (ra.bottom + rb.top) / 2 }
      })()`)
      await ui.click(point)
      await ui.type(typed)
      assert.match(await ui.markdown(), wanted, `between two code blocks inside (${typed})`)
    }
    // A folded section lies between its heading and what follows: no line.
    const heading = await ui.indexOf('fold me')
    await evaluate(`(() => { const h = (${editor}).children[${heading}]; h.scrollIntoView({ block: 'center' }) ; return true })()`)
    const hr = await evaluate(`(() => { const r = (${editor}).children[${heading}].getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 } })()`)
    await ui.click(hr)
    await pressKey(send, { key: '.', code: 'Period', modifiers: MOD_MODIFIER | 1 })
    await sleep(250)
    if (await evaluate(`Boolean((${editor}).querySelector('.hm-heading-folded'))`)) {
      const before = await ui.count()
      const next = await ui.indexOf('next')
      const point = await evaluate(`(() => { const r = (${editor}).children[${next}].getBoundingClientRect(); return { x: r.left + 100, y: r.top - 8 } })()`)
      await ui.click(point)
      assert.equal(await ui.count(), before, 'no line beside a folded section')
    }
    // An IME writes on the new line.
    await ui.click(await ui.gap(await ui.indexOf('next') + 1))
    for (const text of ['n', 'ni', '你']) { await send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }); await sleep(60) }
    await send('Input.insertText', { text: '你好' })
    await sleep(200)
    assert.match(await ui.markdown(), /pic\.png\)\n\n你好\n\n\| a \| b \|/, 'an IME writes on the new line')
  } finally {
    await stopBuiltElectron(ui.app)
  }
}

// The first block of a document, and the same gaps inside a list item / a quote.
async function edges() {
  for (const kind of KINDS) {
    const ui = await open(`first-${kind}.md`, `${BLOCKS[kind]}\n\nafter\n`)
    try {
      await ui.click(await ui.gap(-1))
      await ui.type('top')
      await ui.save()
      assert.equal(await readFile(ui.file, 'utf8'), `top\n\n${BLOCKS[kind]}\n\nafter\n`, `above ${kind} at the start of a document`)
    } finally {
      await stopBuiltElectron(ui.app)
    }
  }
  const nested = '- first\n\n  ```js\n  code\n  ```\n\n  > inner\n- second\n- third\n\n> intro\n>\n> - point\n>\n> ```\n> q\n> ```\n\nlast\n'
  const ui = await open('nested.md', nested)
  try {
    const between = (a, b) => ui.evaluate(`(() => { const ed = ${editor}; const ra = ed.querySelector(${JSON.stringify(a)}).getBoundingClientRect(), rb = ed.querySelector(${JSON.stringify(b)}).getBoundingClientRect(); return { x: rb.left + 60, y: (ra.bottom + rb.top) / 2 } })()`)
    await ui.click(await between('li .milkdown-code-block', 'li blockquote'))
    await ui.type('in the item')
    await ui.click(await between('blockquote ul', 'blockquote ul ~ .milkdown-code-block'))
    await ui.type('in the quote')
    // Two items of one list: no paragraph can stand there.
    const items = await ui.evaluate(`(() => { const li = [...(${editor}).querySelectorAll('li')]; const a = li.find((n) => n.textContent.includes('second')).getBoundingClientRect(), b = li.find((n) => n.textContent.includes('third')).getBoundingClientRect(); return { x: b.left + 60, y: (a.bottom + b.top) / 2 } })()`)
    await ui.click(items)
    await ui.save()
    assert.equal(await readFile(ui.file, 'utf8'), nested.replace('  > inner', '  in the item\n\n  > inner').replace('> - point\n>\n', '> - point\n>\n> in the quote\n>\n'), 'inside a list item and a quote')
  } finally {
    await stopBuiltElectron(ui.app)
  }
}

async function hintAndMenus() {
  const ui = await open('menus.md', `${BLOCKS.code}\n\n${BLOCKS.table}\n\n${BLOCKS.image}\n\n${BLOCKS.image}\n\ntext line\n\n${BLOCKS.quote}\n\n${BLOCKS.list}\n`)
  try {
    const { evaluate, send } = ui
    const shown = () => evaluate(`(${hintLine})?.dataset.show === 'true'`)
    // Away from the table's column lines (its own「+」shows there).
    const point = { ...(await ui.gap(0)), x: await evaluate(`(() => { const r = (${editor}).querySelector('th').getBoundingClientRect(); return r.left + r.width / 2 })()`) }
    await ui.mouse('mouseMoved', { x: point.x, y: point.y - 60 }, { button: 'none' })
    assert.equal(await shown(), false, 'no line over a block')
    await ui.mouse('mouseMoved', point, { button: 'none' })
    await ui.until(shown, 'the hint line did not show')
    const line = await evaluate(`(() => { const l = (${hintLine}).getBoundingClientRect(); const [a, b] = (${editor}).children; return l.top >= a.querySelector('.codemirror-host').getBoundingClientRect().bottom && l.bottom <= b.getBoundingClientRect().top && l.width > 200 && getComputedStyle(${editor}).cursor === 'text' })()`)
    assert.ok(line, 'the line is between the two blocks')
    if (process.env.SHOTS) await writeFile(join(process.env.SHOTS, 'gap-hint.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
    await ui.mouse('mouseMoved', { x: point.x, y: point.y - 60 }, { button: 'none' })
    await ui.until(async () => !(await shown()), 'the hint line stayed')

    // Above the first block of the document.
    await ui.click(await ui.gap(-1))
    await ui.type('top')
    assert.ok((await ui.markdown()).startsWith('top\n\n```js'), 'above the first block')

    // Enter at the very start of the table.
    const cell = async (text) => {
      const at = await evaluate(`(() => { const c = [...(${editor}).querySelectorAll('td, th')].find((n) => n.textContent.trim() === ${JSON.stringify(text)}); c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2 } })()`) // past the column edge, before the letter's middle
      await ui.click(at)
    }
    const start = await ui.markdown()
    await cell('a')
    await ui.enter()
    await sleep(120)
    let caret = await ui.caret()
    assert.ok(caret.text === '' && !caret.cell, `Enter before the first character: a line above the table ${JSON.stringify(caret)}`)
    assert.ok((await ui.markdown()).includes(BLOCKS.table.split('\n')[0]), 'the table itself is unchanged')
    await ui.type('above')
    assert.ok((await ui.markdown()).includes('```\n\nabove\n\n| a | b |'), 'typing goes above the table')
    await cell('b')
    await ui.enter()
    assert.match(await ui.markdown(), /\| a +\| <br ?\/?>b +\|/, 'Enter elsewhere in a table breaks the line in the cell')
    await ui.undo()
    await cell('a')
    await ui.enter(8)
    assert.match(await ui.markdown(), /\| <br ?\/?>a \|/, 'Shift+Enter at the start breaks the line in the cell')
    await ui.undo()
    assert.equal((await ui.markdown()).replace('above\n\n', ''), start)

    // Right-click › 插入 › 空行（上方）/（下方）.
    const menu = async (find, side, { selectFirst = false } = {}) => {
      const at = await evaluate(`(() => { const n = ${find}; n.scrollIntoView({ block: 'center' }); const r = n.getBoundingClientRect(); return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 } })()`)
      if (selectFirst) await ui.click(at)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'right', clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'right', clickCount: 1 })
      await ui.until(() => evaluate(`Boolean(document.querySelector('[data-insert-line=${side}]'))`), `no 插入 › 空行 in the menu (${find})`).catch(async (error) => {
        const detail = await evaluate(`(() => { const p = ${JSON.stringify(at)}; const r = (${find}).getBoundingClientRect(); const hit = document.elementFromPoint(p.x, p.y); return { p, rect: [r.left, r.top, r.width, r.height], hit: hit?.outerHTML.slice(0, 160), menu: document.querySelector('.block-ctxmenu')?.innerText?.slice(0, 200) || null, size: [innerWidth, innerHeight] } })()`)
        if (process.env.SHOTS) await writeFile(join(process.env.SHOTS, 'gap-menu-fail.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
        throw new Error(`${error.message} ${JSON.stringify(detail)}`)
      })
      const ok = await evaluate(`(() => { const b = document.querySelector('[data-insert-line=${side}]'); if (b.disabled) return false; b.click(); return true })()`)
      await sleep(150)
      return ok
    }
    assert.ok(await menu(`[...(${editor}).querySelectorAll('td')].find((n) => n.textContent.trim() === '2')`, 'below'))
    await ui.type('undertable')
    assert.match(await ui.markdown(), /\| 1 +\| 2 +\|\n\nundertable\n\n!\[p\]/, 'a line under the table')
    assert.ok(await menu(`(${editor}).querySelectorAll('.milkdown-image-block img')[1]`, 'above'))
    await ui.type('betweenimages')
    assert.match(await ui.markdown(), /pic\.png\)\n\nbetweenimages\n\n!\[p\]/, 'a line above an image')
    // An image that is selected already (a click; on Windows the right-click
    // itself selects it before its menu opens) is still an image, not text.
    assert.ok(await menu(`(${editor}).querySelectorAll('.milkdown-image-block img')[0]`, 'below', { selectFirst: true }))
    assert.equal(await evaluate(`(${editor}).querySelectorAll('.milkdown-image-block').length`), 2, 'both images are still there')
    await ui.type('undertheselected')
    assert.match(await ui.markdown(), /pic\.png\)\n\nundertheselected\n\nbetweenimages\n\n!\[p\]/, 'a line under a selected image')
    assert.ok(await menu(`[...(${editor}).children].find((n) => n.textContent === 'text line')`, 'above'))
    await ui.type('overtext')
    assert.match(await ui.markdown(), /overtext\n\ntext line/, 'a line above a paragraph')
    assert.ok(await menu(`(${editor}).querySelector('blockquote p')`, 'above'))
    await ui.type('overquote')
    assert.ok(await menu(`(${editor}).querySelector('blockquote p')`, 'below'))
    await ui.type('underquote')
    assert.ok(await menu(`(${editor}).querySelector('li p')`, 'above'))
    await ui.type('overlist')
    assert.ok((await ui.markdown()).includes('text line\n\noverquote\n\n> quote\n\nunderquote\n\noverlist\n\n- item'), 'above / below a quote and a list')
  } finally {
    await stopBuiltElectron(ui.app)
  }
}

// Enter on a selected block, Mod+Enter in code: a line under it, nothing lost.
async function enterOnBlocks() {
  const kinds = [['image', '.milkdown-image-block img', 0], ['hr', 'hr', 0], ['html', '.hm-html-block', 0], ['code', '.cm-line', MOD_MODIFIER]]
  const ui = await open('enter.md', doc(kinds.map(([kind]) => [kind, 'table'])))
  try {
    for (const [kind, selector, modifiers] of kinds) {
      const at = await ui.evaluate(`(async () => { const n = (${editor}).querySelector(${JSON.stringify(selector)}); n.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 200)); const r = n.getBoundingClientRect(); return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 } })()`)
      await ui.click(at)
      await sleep(200)
      await ui.enter(modifiers)
      await ui.type(`under ${kind}`)
    }
    const text = (await ui.markdown()).replace(/\*\*\*/g, '---').replace(/\| - \| - \|/g, '| --- | --- |')
    for (const [kind] of kinds) assert.ok(text.includes(`${BLOCKS[kind]}\n\nunder ${kind}\n\n| a | b |`), `${kind}: a line under it ${JSON.stringify(text)}`)
  } finally {
    await stopBuiltElectron(ui.app)
  }
}

async function readingMode() {
  const ui = await open('reading.md', doc([['code', 'table'], ['image', 'image']]))
  try {
    await pressKey(ui.send, { key: 'R', code: 'KeyR', modifiers: MOD_MODIFIER | 8 })
    await ui.until(() => ui.evaluate(`(${editor}).getAttribute('contenteditable') === 'false'`), 'reading mode did not start')
    for (const i of [0, 1]) {
      const before = await ui.count()
      const point = await ui.gap(await ui.indexOf(`start ${i}`) + 1)
      await ui.click(point)
      await sleep(200)
      assert.equal(await ui.count(), before, 'reading mode: no line')
      assert.equal(await ui.evaluate(`(${hintLine})?.dataset.show === 'true'`), false, 'reading mode: no hint')
    }
  } finally {
    await stopBuiltElectron(ui.app)
  }
}

try {
  const only = process.env.ONLY?.split(',')
  for (const [name, run] of Object.entries({ lf: async () => {
    // Several files, three windows at a time.
    const parts = []
    for (let from = 0; from < EVERY.length; from += 40) parts.push([`LF-${from}`, EVERY.slice(from, from + 40)])
    await Promise.all([0, 1, 2].map(async () => { for (let part = parts.shift(); part; part = parts.shift()) await closedPairs('\n', ...part) }))
  }, crlf: () => closedPairs('\r\n', 'CRLF', SOME), text: undoAndText, edges, places, menus: hintAndMenus, enter: enterOnBlocks, reading: readingMode })) {
    if (only && !only.includes(name)) continue
    const began = Date.now()
    await run()
    console.log(`  ${name}: ${((Date.now() - began) / 1000).toFixed(0)} s`)
  }
  console.log(`PASS block gaps: all ${EVERY.length} pairs of blocks that are not a paragraph or a heading take a line by a click (saved bytes, ${SOME.length} of them in CRLF too; clean until typed, undo), above ${KINDS.length} kinds of first block, a paragraph / heading takes the caret, a drag selects, lists / quotes / front matter / folds / IME, hint line, Enter at a table's start, 插入空行, Enter on selected blocks, reading mode`)
} finally {
  await rm(root, { recursive: true, force: true })
}
