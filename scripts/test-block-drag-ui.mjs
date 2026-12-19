// Blocks dragged inside a document with the mouse (user video 2026-12-19: a
// press on the empty part of the YAML card + a small move, and the front
// matter was a paragraph, saved as `\---` / `\- dev/db`; a divider became the
// text `***` the same way). Real presses; the browser starts the drag itself
// (Input.setInterceptDrags hands it over, so a drag that never began is seen).
//   1. the YAML card: no drag begins, by its body (pressed at once / selected
//      first) or by its block handle; the file keeps its bytes;
//   2. every other kind of block, by its handle: onto itself nothing changes,
//      below the last paragraph it is the same block, on top of the document
//      it goes under the YAML; a selected divider dragged by its body too;
//   3. Enter on the selected card opens a line under it;
//   4. a card from another document's HTML lands as a divider + lines;
//   5. saved, reopened = shown, no warning. LF + CRLF;
//   6. a long document read in parts, one of which starts with a divider
//      (`---` … `---`): not a YAML card in the middle, and no text is lost;
//   7. a whole document with YAML pasted over everything; text of another
//      program, and everything selected, let go over / dragged off the card.
//   8. a file of nothing but YAML; YAML added, changed and taken away in source
//      mode; the card's "+".
// PART=card|blocks|rest|pieces|source runs one part.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { open, sleep } from './lib/probe-session.mjs'

const YAML = '---\ntitle: redis zmalloc演化分析\ndate: 2024-07-23\ncategories:\n  - dev/db\ntags:\n - redis\nseries:\n  - redis源码\n---\n'
const BODY = `
> 引用一段 **粗**

# 一、阶段

正文 **粗体** 段落

- 甲项

\`\`\`js
let a = 1
\`\`\`

| 事件 | 结果 |
| ---- | ---- |
| cyc  | 11   |

---

<div>网页块</div>

$$
x^2
$$

结尾一段 end
`
const KINDS = {
  quote: ['blockquote', 'blockquote'], heading: ['h1', 'heading'], para: ['p*正文', 'paragraph'], list: ['ul', 'bullet_list'],
  code: ['.milkdown-code-block', 'code_block'], table: ['.milkdown-table-block', 'table'], hr: ['hr', 'hr'],
  html: ['p:has(> .hm-html-block)', 'paragraph'], math: ['.milkdown-code-block#1', 'code_block']
}
const PM = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const H = 'globalThis.__hmSourceReprintHarness'
const UNDO = process.platform === 'darwin' ? 4 : 2
const PARTS = process.env.PART ? [process.env.PART] : ['card', 'blocks', 'rest', 'pieces', 'source']
// Runs side by side (PART=…) never share a port or a folder.
const portBase = 26000 + process.pid % 400 * 10

const session = async (text, port) => {
  const s = await open(`block-drag-${port}`, text, port)
  const { send, evaluate: ev, ws } = s.app
  let dragData = null
  ws.addEventListener('message', (event) => { const message = JSON.parse(event.data); if (message.method === 'Input.dragIntercepted') dragData = message.params.data })
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 1500, deviceScaleFactor: 1, mobile: false })
  await send('Input.setInterceptDrags', { enabled: true })
  await sleep(500)
  const mouse = (type, [x, y], extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra })
  const hover = (point) => mouse('mouseMoved', point, { button: 'none', buttons: 0 })
  const box = (what) => ev(`(() => {
    const [, sel, index, start] = ${JSON.stringify(what)}.match(/^(.*?)(?:#(\\d+))?(?:\\*(.+))?$/)
    const found = [...(${PM}).querySelectorAll(sel)].filter((n) => n.offsetHeight && (!start || n.textContent.startsWith(start)))[Number(index || 0)]
    const b = found.getBoundingClientRect()
    return { x: b.left, y: b.top, w: b.width, h: b.height }
  })()`)
  return {
    ...s, ev, send, mouse, hover, box,
    shape: async () => JSON.parse(await ev(`(() => { const o = []; ${H}.liveDoc().forEach((n) => { if (n.type.name !== 'paragraph' || n.content.size) o.push(n.type.name + ':' + (n.type.name === 'frontmatter' ? n.attrs.value : n.firstChild?.attrs.value || n.textContent)) }); return JSON.stringify(o) })()`)),
    // Press, move, and if the browser began a drag, drop it at the end.
    async drag(from, to) {
      dragData = null
      await hover(from); await sleep(60)
      await mouse('mousePressed', from); await sleep(250)
      // As a hand does: some pixels first (the drag begins there), then on.
      for (const d of [2, 5, 8]) { await mouse('mouseMoved', [from[0] + d, from[1] + d / 2]); await sleep(30) }
      for (let i = 1; i <= 6; i += 1) { await mouse('mouseMoved', [from[0] + (to[0] - from[0]) * i / 6, from[1] + (to[1] - from[1]) * i / 6]); await sleep(20) }
      await sleep(80)
      const data = dragData
      if (data) for (const type of ['dragEnter', 'dragOver', 'drop']) { await send('Input.dispatchDragEvent', { type, x: to[0], y: to[1], data }); await sleep(30) }
      await mouse('mouseReleased', to); await sleep(250)
      return Boolean(data)
    },
    async click(point) { await hover(point); await mouse('mousePressed', point); await mouse('mouseReleased', point); await sleep(350) },
    async grip(what) {
      const b = await box(what)
      const left = await ev(`(${PM}).getBoundingClientRect().left`)
      for (let tries = 0; tries < 12; tries += 1) {
        for (const dx of [1, 0]) await hover([left - 8 + dx, b.y + Math.min(14, b.h / 2)])
        await sleep(250)
        const grip = await ev(`(() => { const h = [...document.querySelectorAll('.milkdown-block-handle')].find((n) => n.dataset.show === 'true'); const item = h && [...h.querySelectorAll('.operation-item')].filter((n) => n.offsetWidth).pop(); if (!item) return null; const b = item.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2] })()`)
        if (grip) return grip
      }
      throw new Error(`no block handle beside ${what}`)
    },
    async undoTo(wanted) {
      for (let i = 0; i < 6; i += 1) {
        if (JSON.stringify(await this.shape()) === JSON.stringify(wanted)) return
        await ev(`(${PM}).focus()`); await s.key('z', { code: 'KeyZ', modifiers: UNDO }); await sleep(120)
      }
      assert.deepEqual(await this.shape(), wanted, 'undo gives the document back')
    },
    warnings: async () => (await s.toasts()).filter((text) => !/^(已保存|Saved)/.test(text)),
    async save(done) {
      await sleep(700)
      await ev(`document.querySelector('.hm-save-fab')?.click()`)
      let saved = ''
      for (let i = 0; i < 50; i += 1) { await sleep(80); saved = await readFile(s.file, 'utf8'); if (done(saved)) break }
      return saved
    }
  }
}
const reopened = async (saved, port) => { const s = await session(saved, port); try { return await s.shape() } finally { await s.close() } }

const card = async (eol, port) => {
  const label = eol === '\n' ? 'LF' : 'CRLF'
  const file = (YAML + BODY).replaceAll('\n', eol)
  const s = await session(file, port)
  try {
    const before = await s.shape()
    const same = async (what) => assert.deepEqual(await s.shape(), before, `${label}, ${what}: the document is what it was`)
    const b = await s.box('.hm-frontmatter-wrap')
    const blank = [b.x + b.w * 0.6, b.y + b.h * 0.6]
    const near = [blank[0] + 12, blank[1] + 8]
    const end = await s.box('p*结尾')
    const below = [end.x + 60, end.y + end.h - 2]
    for (const [what, from, to, press] of [
      ['pressed and moved', blank, near], ['selected, then moved', blank, near, true], ['selected, dragged to the end', blank, below, true],
      ['its text', [b.x + 60, b.y + 60], near, true]
    ]) {
      if (press) await s.click(from)
      assert.equal(await s.drag(from, to), false, `${label}, the card ${what}: no drag begins`)
      await same(`the card ${what}`)
    }
    for (const [what, to] of [['onto itself', near], ['to the end', below]]) {
      assert.equal(await s.drag(await s.grip('.hm-frontmatter-wrap'), to), false, `${label}, its block handle ${what}: no drag begins`)
      await same(`its block handle ${what}`)
    }
    await s.clickText('结尾一段 end'); await s.type('后')
    const saved = await s.save((text) => text.includes('end后'))
    assert.equal(saved, file.replace('end', 'end后'), `${label}: only the typed character differs`)
    assert.deepEqual(await s.warnings(), [], `${label}: no warning`)
    // Enter on the selected card.
    await s.click(blank)
    await s.key('Enter', { code: 'Enter' }); await sleep(150); await s.type('卡片下面')
    const after = await s.shape()
    assert.deepEqual(after.slice(0, 2), [before[0], 'paragraph:卡片下面'], `${label}: Enter on the card opens a line under it`)
    const second = await s.save((text) => text.includes('卡片下面'))
    assert.ok(second.startsWith((YAML + '\n卡片下面\n\n> 引用').replaceAll('\n', eol)), `${label}: ${JSON.stringify(second.slice(0, 200))}`)
    assert.deepEqual(await s.warnings(), [], `${label}: no warning after Enter`)
  } finally { await s.close() }
}

const blocks = async (kinds, port) => {
  const s = await session(YAML + BODY, port)
  try {
    const before = await s.shape()
    const index = (kind) => before.findIndex((b, i) => i && b.startsWith(KINDS[kind][1] + ':') && (kind !== 'html' || b.includes('<div>')) && (kind !== 'math' || b.includes('x^2')))
    for (const kind of kinds) {
      const [what] = KINDS[kind]
      const own = before[index(kind)]
      const rest = before.filter((_, i) => i !== index(kind))
      const b = await s.box(what)
      const end = await s.box('p*结尾')
      const top = await s.box('.hm-frontmatter-wrap')
      const places = {
        'onto itself': [[b.x + 60, b.y + b.h * 0.6], null],
        // Past the end of its text: in the middle of it the font decides the side.
        'under the last paragraph': [[end.x + end.w - 5, end.y + end.h - 1], [...rest, own]],
        'on top of the document': [[top.x + 60, top.y + 2], [before[0], own, ...rest.slice(1)]]
      }
      for (const [place, [to, wanted]] of Object.entries(places)) {
        assert.equal(await s.drag(await s.grip(what), to), true, `${kind} ${place}: the handle drags it`)
        const now = await s.shape()
        // Wherever it lands it is the block it was; dropped in the middle of a
        // text (a list has its own rules) it may part it.
        assert.equal(now[0], before[0], `${kind} ${place}: the YAML stays on top`)
        // A quote dropped on itself may go into itself; never text of its Markdown.
        assert.ok(!now.join('\n').match(/paragraph:.*(\*\*\*|---|```|\$\$)/), `${kind} ${place}: no Markdown characters ${JSON.stringify(now)}`)
        assert.equal(now.filter((x) => x === own).length, 1, `${kind} ${place}: the same block ${JSON.stringify(now)}`)
        if (wanted) assert.deepEqual(now, wanted, `${kind} ${place}`)
        else assert.deepEqual(now, before, `${kind} ${place}: nothing changes`)
        await s.undoTo(before)
      }
    }
    assert.deepEqual(await s.warnings(), [], 'no warning')
  } finally { await s.close() }
}

const rest = async (port) => {
  let s = await session(YAML + BODY, port)
  let saved
  let shown
  try {
    // A selected divider, by its body (it became the text `***`).
    const before = await s.shape()
    const hr = await s.box('hr')
    const on = [hr.x + hr.w * 0.5, hr.y + hr.h / 2]
    await s.click(on)
    assert.equal(await s.drag(on, [on[0] + 30, on[1] + 1]), true, 'a selected divider drags')
    assert.deepEqual(await s.shape(), before, 'a divider dropped on itself')
    // Moved above the YAML by its handle, saved, reopened.
    const top = await s.box('.hm-frontmatter-wrap')
    await s.drag(await s.grip('hr'), [top.x + 60, top.y + 2])
    shown = await s.shape()
    assert.deepEqual(shown.slice(0, 2), [before[0], 'hr:'], 'a divider dropped above the YAML goes under it')
    saved = await s.save((text) => text.indexOf('> 引用') > text.lastIndexOf('\n---\n', text.indexOf('> 引用')) && text !== YAML + BODY)
    assert.ok(saved.startsWith(YAML), `the YAML is first in the file ${JSON.stringify(saved.slice(0, 200))}`)
    assert.deepEqual(await s.warnings(), [], 'no warning')
  } finally { await s.close() }
  assert.deepEqual(await reopened(saved, port), shown, 'reopened = shown')

  // HTML of a card (another window's document), dropped in a document.
  s = await session('首段\n\n尾段\n', port)
  try {
    const p = await s.box('p*尾段')
    await s.ev(`(() => { const d = new DataTransfer(); d.setData('text/html', '<div data-type="frontmatter" data-value="a: 1" data-pm-slice="0 0 []"></div>'); d.setData('text/plain', '---\\na: 1\\n---'); const el = document.elementFromPoint(${p.x + 10}, ${p.y + 10}); el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: ${p.x + 10}, clientY: ${p.y + p.h - 2}, dataTransfer: d })) })()`)
    await sleep(300)
    shown = await s.shape()
    assert.ok(!shown.some((x) => x.startsWith('frontmatter')), `no card below the top ${JSON.stringify(shown)}`)
    assert.ok(shown.includes('hr:') && shown.some((x) => x.includes('a: 1')), `a divider and the line ${JSON.stringify(shown)}`)
    saved = await s.save((text) => text.includes('a: 1'))
    assert.deepEqual(await s.warnings(), [], 'card from elsewhere: no warning')
  } finally { await s.close() }
  assert.deepEqual(await reopened(saved, port), shown, 'card from elsewhere: reopened = shown')
}

const pieces = async (port) => {
  // The first part ends at the first blank line after 40 000 characters; the
  // next one starts with a divider and has another one further down.
  const filler = Array.from({ length: 1000 }, (_, i) => `第 ${i} 段 ${'字'.repeat(35)}`)
  let length = 0
  const cut = filler.findIndex((line) => { length += line.length + 2; return length >= 40000 })
  const long = YAML + '\n' + [...filler.slice(0, 1000)].join('\n\n') + '\n'
  const at = (() => { let len = 0; const lines = long.split('\n'); for (let i = 0; i < lines.length; i += 1) { len += lines[i].length + 1; if (len >= 40000 && !lines[i]) return lines.slice(0, i + 1).join('\n').length + 1 } })()
  const text = long.slice(0, at) + '---\n分隔线下面: 一行\n\n---\n\n' + long.slice(at) + '\n' + long.slice(YAML.length + 1).replaceAll('段', '节') + '\n' + long.slice(YAML.length + 1).replaceAll('段', '回')
  assert.ok(cut > 0 && text.length > 120000, 'a document read in parts')
  let s = await session(text, port)
  try {
    for (let i = 0; i < 100 && !(await s.ev(`(${PM}).textContent.includes('第 999 回')`)); i += 1) await sleep(200)
    await sleep(500)
    const shown = await s.shape()
    assert.equal(shown.filter((x) => x.startsWith('frontmatter')).length, 1, 'one card')
    const i = shown.findIndex((x) => x.includes('分隔线下面: 一行'))
    assert.ok(i > 0, 'the text under the divider is there')
    assert.equal(shown[i - 1], 'hr:', 'the divider above it')
    const there = new Set(shown.flatMap((x) => x.match(/第 \d+ [段节回]/g) || []))
    assert.deepEqual([...text.matchAll(/第 \d+ [段节回]/g)].map(([x]) => x).filter((x) => !there.has(x)), [], 'every paragraph is there')
    assert.equal(shown.filter((x) => /^paragraph:第 \d+ [段节回] 字+$/.test(x)).length, 3000, 'each on its own')
  } finally { await s.close() }

  s = await session(YAML + '\n一段 one\n\n## 折叠\n\n里面\n\n## 后面\n\n尾段\n', port)
  try {
    const before = await s.shape()
    const top = await s.box('.hm-frontmatter-wrap')
    const over = [top.x + 60, top.y + 2]
    // Text of another program, let go over the card.
    await s.ev(`(() => { const d = new DataTransfer(); d.setData('text/plain', '外来文字'); document.elementFromPoint(${over}).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: ${over[0]}, clientY: ${over[1]}, dataTransfer: d })) })()`)
    await sleep(250)
    let now = await s.shape()
    assert.equal(now[0], before[0], 'text dropped on the card: it stays')
    assert.ok(now.slice(0, 3).some((x) => x.includes('外来文字')), `text dropped on the card lands under it ${JSON.stringify(now)}`)
    await s.undoTo(before)
    // Text of another program: what is selected here is not what is dragged.
    await s.clickText('一段 one', 0)
    for (let i = 0; i < 4; i += 1) await s.key('ArrowRight', { modifiers: 8 })
    const tail = await s.box('p*尾段')
    await s.ev(`(() => { const d = new DataTransfer(); d.setData('text/plain', '外来'); const x = ${tail.x + tail.w - 5}, y = ${tail.y + tail.h / 2}; document.elementFromPoint(x, y).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: d })) })()`)
    await sleep(250)
    assert.deepEqual(await s.shape(), [...before.slice(0, -1), 'paragraph:尾段外来'], 'the selected text stays')
    await s.undoTo(before)
    await s.ev(`(() => { const d = new DataTransfer(); d.setData('text/html', '<h2>外来标题</h2><p>外来段落</p>'); d.setData('text/plain', 'x'); document.elementFromPoint(${over}).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: ${over[0]}, clientY: ${over[1]}, dataTransfer: d })) })()`)
    await sleep(250)
    now = await s.shape()
    assert.deepEqual(now, [before[0], 'heading:外来标题', 'paragraph:外来段落', ...before.slice(1)], 'blocks dropped on the card land under it')
    await s.undoTo(before)
    // A folded section, by its handle.
    const heading = await s.box('h2*折叠')
    await s.hover([heading.x + 10, heading.y + 10])
    await s.ev(`(${PM}).dispatchEvent(new CustomEvent('hm-heading-fold', { detail: { action: 'foldAll' } }))`)
    await sleep(250)
    assert.equal(await s.drag(await s.grip('h2*折叠'), over), true)
    now = await s.shape()
    assert.deepEqual(now, [before[0], 'heading:折叠', 'paragraph:里面', 'paragraph:一段 one', 'heading:后面', 'paragraph:尾段'], 'a folded section dropped on the card goes under it, whole')
    await s.ev(`(${PM}).dispatchEvent(new CustomEvent('hm-heading-fold', { detail: { action: 'unfoldAll' } }))`)
    await s.undoTo(before)
    // Everything selected, dragged: nothing is lost.
    await s.clickText('一段 one', 2)
    await s.key('a', { code: 'KeyA', modifiers: UNDO, commands: ['selectAll'] }); await sleep(250)
    const p = await s.box('p*尾段')
    const first = await s.box('p*一段')
    await s.drag([first.x + 20, first.y + first.h / 2], [p.x + 30, p.y + p.h - 2])
    assert.deepEqual(await s.shape(), before, 'everything, dragged onto itself')
    // A whole document with YAML, pasted over everything: it is that document.
    await s.clickText('一段 one', 2)
    await s.key('a', { code: 'KeyA', modifiers: UNDO })
    await sleep(250)
    assert.deepEqual(await s.ev(`(() => { const { selection, doc } = ${H}.view().state; return [selection.from, selection.to === doc.content.size] })()`), [0, true], 'everything is selected')
    await sleep(250)
    await s.ev(`(() => { const d = new DataTransfer(); d.setData('text/plain', '---\\nb: 2\\n---\\n\\n# 新的\\n'); (${PM}).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })) })()`)
    await sleep(900)
    now = await s.shape()
    assert.deepEqual(now, ['frontmatter:b: 2', 'heading:新的'], 'a whole document pasted over everything')
    const saved = await s.save((text) => text.includes('新的'))
    assert.equal(saved.trimEnd(), '---\nb: 2\n---\n\n# 新的', 'saved as pasted')
    assert.deepEqual(await s.warnings(), [], 'no warning')
  } finally { await s.close() }
}

const sourceMode = async (port) => {
  // Nothing but YAML.
  let s = await session('---\na: 1\n---\n', port)
  let saved
  let shown
  try {
    assert.deepEqual(await s.shape(), ['frontmatter:a: 1'], 'only YAML: shown')
    const b = await s.box('.hm-frontmatter-wrap')
    await s.click([b.x + b.w - 8, b.y + b.h / 2])
    await s.key('Enter', { text: '\r' })
    await s.type('下面'); await sleep(300)
    shown = await s.shape()
    assert.deepEqual(shown, ['frontmatter:a: 1', 'paragraph:下面'], 'only YAML: a line under it')
    saved = await s.save((text) => text.includes('下面'))
    assert.equal(saved.trimEnd(), '---\na: 1\n---\n\n下面', 'only YAML: saved')
    assert.deepEqual(await s.warnings(), [], 'only YAML: no warning')
    // The block handle's "+" beside the card.
    await s.grip('.hm-frontmatter-wrap')
    const plus = await s.ev(`(() => { const h = [...document.querySelectorAll('.milkdown-block-handle')].find((n) => n.dataset.show === 'true'); const b = [...h.querySelectorAll('.operation-item')].find((n) => n.offsetWidth).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2] })()`)
    await s.click(plus); await sleep(300)
    await s.key('Escape'); await sleep(150)
    assert.equal((await s.shape())[0], 'frontmatter:a: 1', 'the "+" leaves the card on top')

    // Source mode: YAML taken away, put back, a line above it.
    const inSource = async (text) => {
      const toggle = `[...document.querySelectorAll('.status-btn')].find((n) => n.offsetParent && /源码|Source|Ctrl\\+\\//.test(n.title || n.textContent || '')).click()`
      await s.ev(toggle)
      for (let i = 0; i < 40 && !(await s.ev(`Boolean([...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent))`)); i += 1) await sleep(100)
      await s.ev(`(() => { const t = [...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(text)}); t.dispatchEvent(new Event('input', { bubbles: true })) })()`)
      await sleep(300)
      await s.ev(toggle)
      for (let i = 0; i < 40 && !(await s.ev(`Boolean(${PM})`)); i += 1) await sleep(100)
      await sleep(500)
      return s.shape()
    }
    for (const [text, wanted] of [
      ['# 没有\n\n正文\n', ['heading:没有', 'paragraph:正文']],
      ['---\nb: 2\n---\n\n# 没有\n\n正文\n', ['frontmatter:b: 2', 'heading:没有', 'paragraph:正文']],
      ['---\nb: 3\nc: 4\n---\n\n# 没有\n\n正文\n', ['frontmatter:b: 3\nc: 4', 'heading:没有', 'paragraph:正文']],
      ['上面\n\n---\nb: 3\n---\n\n正文\n', ['paragraph:上面', 'hr:', 'heading:b: 3', 'paragraph:正文']],
      ['---\nb: 5\n---\n', ['frontmatter:b: 5']]
    ]) {
      assert.deepEqual(await inSource(text), wanted, `source mode: ${JSON.stringify(text)}`)
      saved = await s.save((now) => now === text)
      assert.equal(saved, text, 'source mode: saved as written')
    }
    assert.deepEqual(await s.warnings(), [], 'source mode: no warning')
  } finally { await s.close() }
}

const jobs = []
if (PARTS.includes('card')) jobs.push(() => card('\n', portBase), () => card('\r\n', portBase + 1))
if (PARTS.includes('blocks')) jobs.push(() => blocks(['quote', 'heading', 'para', 'list', 'code'], portBase + 2), () => blocks(['table', 'hr', 'html', 'math'], portBase + 3))
if (PARTS.includes('rest')) jobs.push(() => rest(portBase + 4))
if (PARTS.includes('pieces')) jobs.push(() => pieces(portBase + 5))
if (PARTS.includes('source')) jobs.push(() => sourceMode(portBase + 6))
// Two apps at a time.
const results = []
const worker = async () => { while (jobs.length) { const job = jobs.shift(); try { await job() } catch (error) { results.push(error) } } }
await Promise.all([worker(), worker()])
for (const error of results) console.error('\nFAIL', error.message)
if (results.length) process.exit(1)
console.log('PASS the YAML card is not dragged (body, handle), every other block moves as itself and never above the YAML, Enter on the card opens a line under it; saved bytes, reopened = shown, LF + CRLF')
