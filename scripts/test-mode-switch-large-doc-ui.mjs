// The caret keeps its place between rich text and source in documents of any
// size (user report 2026-12-20, Windows and macOS: "in a large file with
// pictures and tables the caret is somewhere else after switching, always near
// the start of the file; small files are fine").
//
//   map     every caret position of every Markdown file of the repository, of
//           the spec examples and of a document with every kind of block:
//           its source offset is the same character, and leads back to it
//   small / large / heavy
//           real clicks in both modes on a document where every word is
//           unique (pictures, tables with empty cells, several-line
//           paragraphs, code, formulas, HTML): the same word holds the caret
//           after each switch, visible and focused, and the page does not
//           move under the click. large: chunked + content-visibility, CRLF;
//           heavy: > 400 000 characters, opened in source mode.
// PART=map|small|large|heavy runs one part.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, crc32 } from 'node:zlib'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const only = process.env.PART || ''
const wants = (part) => !only || only.split(',').includes(part)
const root = await mkdtemp(join(tmpdir(), 'horsemd-mode-switch-large-'))
const basePort = 29820 + (process.pid % 20) * 5

const grayPng = (width, height, shade) => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  const rows = Buffer.alloc((width + 1) * height, shade)
  for (let y = 0; y < height; y += 1) rows[y * (width + 1)] = 0
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

// Every word once, so a word names its place. `aims`: words at the places
// the old map got wrong, part by part.
const makeDocument = (target, eol, aims = []) => {
  let count = 0
  const word = () => `词${String(++count).padStart(5, '0')}`
  const words = (n) => Array.from({ length: n }, word).join('，')
  let text = `# 标题${word()}\n\n`
  for (let part = 1; text.length < target; part += 1) {
    text += `## 小节${word()}\n\n${words(40)}。\n\n![](assets/p${part % 4}.png)\n\n`
    text += `${words(6)}，**${word()}**，\`${word()}\`，[${word()}](https://example.com/${part})，<u>${word()}</u>，$x_${part}$，${words(8)}\\*。\n\n`
    const aim = {}
    aims.push(aim)
    text += `| 序号${word()} | 说明${word()} | 备注${word()} |\n| --- | --- | --- |\n`
    for (let row = 0; row < 5; row += 1) text += `| ${word()} | ${words(3)} | ${row === 2 ? `![](assets/p${(part + 1) % 4}.png)` : row === 3 ? '' : word()} |\n`
    aim['a cell after an empty one'] = `词${String(count - 3).padStart(5, '0')}`
    text += `\n${words(10)}\n![图${part}](assets/p${(part + 2) % 4}.png)\n${words(9)}  \n**${words(30)}\n${words(6)}**，${word()}\n\n`
    aim['a line after a picture'] = `词${String(count - 40).padStart(5, '0')}`
    aim['bold after a line break'] = `词${String(count - 3).padStart(5, '0')}`
    text += `- ${words(3)}\n- ${words(4)}\n  - ${words(2)}\n\n    ${words(5)}\n\n1. ${words(5)}\n2. ${words(3)}\n\n> ${words(7)}\n> ${words(4)}\n\n`
    aim['the second line of a quote'] = `词${String(count - 1).padStart(5, '0')}`
    if (part % 3 === 0) text += `\`\`\`js\n// ${words(3)}\nconst a = '${word()}'\n\`\`\`\n\n<div align="center">${word()}</div>\n\n$$\ny_${part}\n$$\n\n---\n\n`
  }
  return text.replace(/\n/g, eol)
}

const openApp = async (port, file) => {
  const app = await launchBuiltElectron({ profileDir: join(root, `profile-${port}`), port, appArgs: [file] })
  for (let i = 0; i < 200 && !(await app.evaluate('Boolean(globalThis.__hmSourceReprintHarness?.offsetMap || [...document.querySelectorAll("textarea.source-editor")].some((n) => n.offsetParent))')); i += 1) await sleep(100)
  return app
}

const runMap = async () => {
  const file = join(root, 'map.md')
  await writeFile(file, '# map\n\ntext\n')
  const texts = {}
  let listed = []
  try {
    listed = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files', '*.md'], { encoding: 'utf8' }).trim().split('\n')
  } catch { /* an installed app on the Windows test PC: no repository */ }
  for (const name of listed) {
    const text = await readFile(name, 'utf8').catch(() => '')
    if (text && text.length < 60000) texts[name] = text
  }
  for (const name of ['commonmark-spec-0.31.2', 'gfm-spec-extensions']) {
    const examples = JSON.parse(await readFile(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'))
    examples.forEach((example, index) => { texts[`${name} #${example.example ?? index + 1}`] = example.markdown })
  }
  texts.generated = makeDocument(20000, '\n')
  // Shapes a search by text or by number got wrong.
  texts.lines = 'a1 b1\na2 **b2\nb3** c3\\\nd4 `e\nf` g5\n\n- x1\n  x2\n\n  x3\n\n> q1\n> q2 ==m1\n> m2== r\n'
  texts.repeated = '![](a.png)\n\nsame\n\n![](a.png)\n\n|  | b |\n| --- | --- |\n|  |  |\n| b |  |\n\nsame\n\n![](a.png)\n\n同\n\n同上\n\n同\n'
  texts.code = '- a\n\n  ```js\n  x\n\n    y\n  ```\n\n> ```\n> q\n> r\n> ```\n\n    indented\n    two\n\n$$\nz\n$$\n\n$$w$$\n\ntail\n'
  texts.html = '<div>\n\n</div>\n\nafter <ruby>字<rt>zi</rt></ruby> text &amp; &copy; more\n\n<p align="center">mid <strong>bold</strong> &lt;x&gt;</p>\n\n[^1] note\n\n[^1]: the note\n'

  // Where the two sides cannot agree: a tab that is several columns of an
  // indented code block (5-7), one entity of two characters (25), an item or a
  // quote that starts empty (its line is right), a link / definition without
  // any text, a code span of a blank, a break right after a reference; the
  // empty cell a row without a closing pipe is padded with (GFM #5: `bar`
  // under a two-column header) — it has no bytes, its place is the end of
  // the text before it (remark-table-columns.js).
  const spec = (...numbers) => numbers.map((n) => `commonmark-spec-0.31.2 #${n}`)
  const allowed = new Set(spec(5, 6, 7, 25, 207, 239, 240, 273, 274, 280, 284, 292, 293, 298, 299, 300, 324, 334, 484, 487, 556, 587))
  const app = await openApp(basePort, file)
  let total = 0
  const wrong = []
  try {
    const names = Object.keys(texts)
    for (const variant of ['lf', 'crlf', 'bom']) {
      // BOM: the offsets shift by one, the same rule everywhere.
      const chosen = variant === 'bom' ? names.slice(-5) : names
      for (let i = 0; i < chosen.length; i += 20) {
        const batch = chosen.slice(i, i + 20).map((name) => {
          const text = texts[name].replace(/\r?\n/g, variant === 'crlf' ? '\r\n' : '\n')
          return [name, variant === 'bom' ? `\uFEFF${text}` : text]
        })
        const result = await app.evaluate(`(() => {
          let total = 0
          const wrong = []
          for (const [name, text] of ${JSON.stringify(batch)}) {
            for (const at of __hmSourceReprintHarness.offsetMap(text)) {
              total += 1
              const here = text.slice(at.raw ?? 0, (at.raw ?? 0) + 2)
              const sameCharacter = at.char === null || here[0] === at.char || (here[0] === '\\\\' && here[1] === at.char) || here[0] === '&' || (/[\\r\\n]/.test(here[0]) && /\\s/.test(at.char))
              const leadsBack = at.back === at.pos || (at.atom && Math.abs(at.back - at.pos) <= 1)
              if (at.raw === null || !sameCharacter || !leadsBack) wrong.push({ name, ...at, around: text.slice(Math.max(0, (at.raw ?? 0) - 15), at.raw ?? 0) + '|' + text.slice(at.raw ?? 0, (at.raw ?? 0) + 15) })
            }
          }
          return { total, wrong: wrong.slice(0, 200) }
        })()`)
        total += result.total
        wrong.push(...result.wrong.filter(({ name, size }) => !allowed.has(name) && !(name === 'gfm-spec-extensions #5' && size === 0)).map((entry) => ({ variant, ...entry })))
      }
    }
  } finally {
    await stopBuiltElectron(app, { removeProfile: true })
  }
  assert.deepEqual(wrong.slice(0, 8), [], `${wrong.length} caret positions map to another place`)
  console.log(`PASS map: ${total} caret positions in ${Object.keys(texts).length} documents, LF + CRLF + BOM`)
}

const PAGE = `window.__place = {
  pm: () => [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent),
  // Pictures on the page are loaded and \`probe\` answers the same for a while
  // (a hidden window on Windows draws about one frame a second).
  async still(probe) {
    let last = NaN
    for (let i = 0, same = 0; i < 80 && same < 5; i += 1) {
      await new Promise((done) => requestAnimationFrame(done))
      await new Promise((done) => setTimeout(done, 60))
      const loading = [...this.pm().querySelectorAll('img')].some((n) => { const r = n.getBoundingClientRect(); return !n.complete && r.bottom > -600 && r.top < innerHeight + 600 })
      const now = probe()
      same = !loading && now === last ? same + 1 : 0
      last = now
    }
  },
  area: () => [...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent),
  around(text, at) {
    for (const match of text.matchAll(/词\\d{5}/g)) if (match.index <= at && match.index + 6 >= at) return match[0] + '@' + (at - match.index)
    return null
  },
  now() {
    const area = this.area()
    if (area) {
      // The drawn caret is taller than the text: its middle is the line.
      const bar = [...document.querySelectorAll('.hm-source-caret')].find((n) => n.getClientRects().length)?.getBoundingClientRect()
      const box = area.getBoundingClientRect()
      return { mode: 'source', at: area.selectionStart, word: this.around(area.value.slice(0, area.selectionStart) + area.value.slice(area.selectionStart), area.selectionStart), top: bar ? Math.round(bar.top) : null, visible: Boolean(bar && bar.top + bar.height / 2 > box.top && bar.top + bar.height / 2 < box.bottom), focused: document.activeElement === area }
    }
    const pm = this.pm()
    const selection = getSelection()
    if (!pm || !selection.rangeCount || !pm.contains(selection.anchorNode)) return { mode: 'rich', word: null }
    const caret = selection.getRangeAt(0)
    const host = caret.startContainer.nodeType === 1 ? caret.startContainer : caret.startContainer.parentElement
    const block = host.closest('.cm-line,p,h1,h2,td,th') || pm
    const before = document.createRange()
    before.selectNodeContents(block)
    before.setEnd(caret.startContainer, caret.startOffset)
    const rect = caret.getClientRects()[0] || block.getBoundingClientRect()
    const box = pm.closest('.editor-scroll').getBoundingClientRect()
    return { mode: 'rich', word: this.around(block.textContent, before.toString().length), top: Math.round(rect.top), visible: rect.top >= box.top - 2 && rect.bottom <= box.bottom + 2, focused: pm.contains(document.activeElement) }
  }
}; 1`

const runClicks = async (name, port, size, eol) => {
  const dir = join(root, name)
  await mkdir(join(dir, 'assets'), { recursive: true })
  for (let i = 0; i < 4; i += 1) await writeFile(join(dir, 'assets', `p${i}.png`), grayPng(500 + i * 60, 160 + i * 190, 90 + i * 30))
  const aims = []
  const markdown = makeDocument(size, eol, aims)
  const file = join(dir, 'document.md')
  await writeFile(file, markdown)
  const app = await openApp(port, file)
  const { evaluate, send } = app
  const mouse = async (x, y) => {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
    }
  }
  // Scrolling starts with the wheel, as a user's does: until the first input
  // after a switch the app keeps bringing the caret back into view.
  const wheel = async () => {
    const at = await evaluate(`(() => { const r = __place.pm().closest('.editor-scroll').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
    await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: 0, deltaY: 40 })
    await sleep(60)
  }
  // The place once nothing moves any more.
  const settled = async () => {
    let last = ''
    let same = 0
    let place = null
    for (let i = 0; i < 40 && same < 4; i += 1) {
      await sleep(80)
      place = await evaluate('__place.now()')
      const key = JSON.stringify(place)
      same = key === last ? same + 1 : 0
      last = key
    }
    return place
  }
  const toggle = async () => {
    const was = await evaluate('Boolean(__place.area())')
    const button = await evaluate(`(() => {
      const node = [...document.querySelectorAll('.status-btn')].find((n) => /源码|Source|⌘\\/|Ctrl\\+\\//.test(n.title || n.textContent || ''))
      const rect = node.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    })()`)
    await mouse(button.x, button.y)
    for (let i = 0; i < 100 && (await evaluate('Boolean(__place.area())')) === was; i += 1) await sleep(50)
    assert.notEqual(await evaluate('Boolean(__place.area())'), was, `${name}: the mode switched`)
    return settled()
  }
  const failures = []
  let cases = 0
  try {
    await evaluate(PAGE)
    if (name === 'heavy') {
      assert.equal(await evaluate('Boolean(__place.area())'), true, 'a heavy document opens in source mode')
      await evaluate(`[...document.querySelectorAll('button')].find((n) => /富文本|rich/i.test(n.textContent) && n.closest('[class*=banner]'))?.click()`)
    }
    for (let i = 0, height = 0; i < 100; i += 1) {
      await sleep(300)
      const next = await evaluate(`__place.pm()?.isContentEditable && __place.pm().textContent.includes(${JSON.stringify(markdown.match(/词\d{5}(?=[^词]*$)/)[0])}) ? __place.pm().closest('.editor-scroll').scrollHeight : 0`)
      if (next && next === height) break
      height = next
    }
    assert.equal(await evaluate("Boolean(document.querySelector('.editor-scroll.hm-cv'))"), name !== 'small', `${name}: off-screen blocks are ${name === 'small' ? 'laid out' : 'skipped'}`)

    const check = (label, place, expected) => {
      cases += 1
      if (place.word !== expected || !place.visible || !place.focused) failures.push({ label, expected, ...place })
    }
    // A click on a word in rich text, then there and back.
    const visit = async (label, point) => {
      await mouse(point.x, point.y)
      const clicked = await settled()
      check(`${label}: click`, clicked, point.word)
      if (Math.abs(clicked.top - point.top) > 12) failures.push({ label: `${label}: the page moved under the click`, from: Math.round(point.top), to: clicked.top })
      check(`${label}: to source`, await toggle(), point.word)
      check(`${label}: back to rich text`, await toggle(), point.word)
      check(`${label}: to source again`, await toggle(), point.word)
    }
    // Mostly near the start of the file, as reported.
    const fractions = name === 'small' ? [0, 0.1, 0.4, 0.8] : [0, 0.002, 0.005, 0.007, 0.01, 0.02, 0.05, 0.3, 0.7]
    for (const [index, fraction] of fractions.entries()) {
      await wheel()
      const point = await evaluate(`(async () => {
        const pm = __place.pm()
        const scroller = pm.closest('.editor-scroll')
        scroller.scrollTop = scroller.scrollHeight * ${fraction}
        await __place.still(() => scroller.scrollHeight + scroller.scrollTop)
        const box = scroller.getBoundingClientRect()
        const walker = document.createTreeWalker(pm, 4)
        const found = []
        while (walker.nextNode()) {
          const block = walker.currentNode.parentElement.closest('p,h2,td,th')
          if (!block || !/词\\d{5}/.test(walker.currentNode.data)) continue
          // A raw HTML block is selected as a whole: no caret in its text.
          if (walker.currentNode.parentElement.closest('.hm-html-block, .hm-html-inline')) continue
          for (const match of walker.currentNode.data.matchAll(/词\\d{5}/g)) {
            const range = document.createRange()
            range.setStart(walker.currentNode, match.index + 2)
            range.setEnd(walker.currentNode, match.index + 3)
            const rect = range.getBoundingClientRect()
            if (rect.height && rect.top > box.top + 30 && rect.bottom < box.bottom - 30) found.push({ x: rect.left + 1, y: rect.top + rect.height / 2, top: rect.top, word: match[0] + '@2', where: block.tagName + (block.closest('table') ? ' in a table' : block.closest('li') ? ' in a list' : '') })
          }
          if (walker.currentNode.parentElement.getBoundingClientRect().top > box.bottom) break
        }
        return found.length ? found[${index * 37 + 5} % found.length] : null
      })()`)
      if (!point) continue // a picture fills the window
      const label = `${name} ${fraction} ${point.where} ${point.word}`
      await visit(label, point)
      // Another line of the source, then back.
      const line = await evaluate(`(() => { const r = __place.area().getBoundingClientRect(); return { x: r.left + 180 + ${(index * 53) % 260}, y: r.top + 90 + ${(index * 97) % 420} } })()`)
      await mouse(line.x, line.y)
      const inSource = await settled()
      const rich = await toggle()
      if (inSource.word) check(`${label}: click in source, to rich text`, rich, inSource.word)
      else if (!rich.visible && rich.word) failures.push({ label: `${label}: caret out of sight`, ...rich })
    }

    // The places themselves: from the rich text to the source, a click on the
    // same word there, and back. The next one is far away, so the block the
    // caret leaves is above the window: if it changes height, the page moves.
    const parts = name === 'small' ? [0, 1] : [0, 5, 1]
    for (const part of parts) {
      for (const [kind, word] of Object.entries(aims[part])) {
        const label = `${name} part ${part + 1} ${kind} ${word}`
        await wheel()
        const point = await evaluate(`(async () => {
          const pm = __place.pm()
          const walker = document.createTreeWalker(pm, 4)
          while (walker.nextNode()) {
            const index = walker.currentNode.data.indexOf(${JSON.stringify(word)})
            if (index < 0) continue
            const range = document.createRange()
            range.setStart(walker.currentNode, index + 2)
            range.setEnd(walker.currentNode, index + 3)
            const scroller = pm.closest('.editor-scroll')
            await __place.still(() => {
              const off = range.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 300
              if (Math.abs(off) > 4) scroller.scrollTop += off
              return Math.round(range.getBoundingClientRect().top)
            })
            const rect = range.getBoundingClientRect()
            return { x: rect.left + 1, y: rect.top + rect.height / 2, top: rect.top, word: ${JSON.stringify(word)} + '@2' }
          }
          return null
        })()`)
        assert.ok(point, `${label}: on the page`)
        await visit(label, point)
        const bar = await evaluate(`(() => { const r = [...document.querySelectorAll('.hm-source-caret')].find((n) => n.getClientRects().length)?.getBoundingClientRect(); return r ? { x: r.left, y: r.top + r.height / 2 } : null })()`)
        if (!bar) {
          failures.push({ label: `${label}: no caret drawn in the source`, ...await evaluate(`(() => { const a = __place.area(); return { active: document.activeElement?.className, from: a.selectionStart, to: a.selectionEnd, scrollTop: a.scrollTop, height: a.clientHeight, full: a.scrollHeight, windowFocused: document.hasFocus() } })()`) })
          await toggle()
          continue
        }
        await mouse(bar.x + 20, bar.y)
        const inSource = await settled()
        if (!inSource.word?.startsWith(word)) failures.push({ label: `${label}: click in source`, ...inSource })
        check(`${label}: click in source, to rich text`, await toggle(), inSource.word)
      }
    }

    // Clicking into a table and out of it keeps the table: it was built again
    // each time, its pictures too, and the page jumped.
    await wheel()
    const table = await evaluate(`(async () => {
      const pm = __place.pm()
      pm.closest('.editor-scroll').scrollTop = 0
      const table = pm.querySelector('.milkdown-table-block')
      table.scrollIntoView({ block: 'center' })
      await __place.still(() => Math.round(table.getBoundingClientRect().top))
      window.__table = table
      const rect = (node) => { const r = node.getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2 } }
      return { cell: rect(table.querySelector('td p')), header: rect(table.querySelector('th p')) }
    })()`)
    await mouse(table.cell.x, table.cell.y)
    await settled()
    await evaluate(`__place.pm().querySelector('h2').scrollIntoView({ block: 'center' })`)
    const heading = await evaluate(`(async () => { await __place.still(() => Math.round(__place.pm().querySelector('h2').getBoundingClientRect().top)); const r = __place.pm().querySelector('h2').getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 } })()`)
    await mouse(heading.x, heading.y)
    await settled()
    if (!(await evaluate('window.__table.isConnected'))) failures.unshift({ label: `${name}: a click into and out of a table built it again` })

    // A click on an outline heading right after the switch back: the page goes
    // there and stays (it was brought back to the caret).
    if (name !== 'small') {
      const button = (find) => evaluate(`(() => { const n = ${find}; const r = n?.getBoundingClientRect(); return r ? { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2 } : null })()`)
      if (!(await evaluate("document.querySelectorAll('.outline-item').length"))) {
        const open = await button("[...document.querySelectorAll('button')].find((n) => n.offsetParent && /大纲|Outline/i.test(n.title || n.getAttribute('aria-label') || ''))")
        await mouse(open.x, open.y)
        for (let i = 0; i < 60 && !(await evaluate("document.querySelectorAll('.outline-item').length")); i += 1) await sleep(100)
      }
      for (let round = 0; round < 3; round += 1) {
        await evaluate(`__place.pm().closest('.editor-scroll').scrollTop = 0`)
        await toggle()
        const line = await evaluate(`(() => { const a = __place.area(); a.scrollTop = 0; const r = a.getBoundingClientRect(); return { x: r.left + 180, y: r.top + 60 } })()`)
        await sleep(200)
        await mouse(line.x, line.y)
        await settled()
        const item = await evaluate(`(() => { const list = [...document.querySelectorAll('.outline-item')].filter((n) => { const r = n.getBoundingClientRect(); return r.height && r.bottom < innerHeight - 60 }); const n = list[list.length - 1 - ${round * 2}]; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: n.querySelector('.outline-item-text').textContent.trim() } })()`)
        const back = await button("[...document.querySelectorAll('.status-btn')].find((n) => /源码|Source|⌘\\/|Ctrl\\+\\//.test(n.title || n.textContent || ''))")
        await mouse(back.x, back.y)
        for (let i = 0; i < 200 && await evaluate('Boolean(__place.area())'); i += 1) await sleep(10)
        await sleep(round * 150)
        await mouse(item.x, item.y)
        await sleep(4000)
        const at = await evaluate(`(() => { const h = [...__place.pm().querySelectorAll('h1,h2,h3')].find((n) => n.textContent.trim() === ${JSON.stringify(item.text)}); return Math.round(h.getBoundingClientRect().top - h.closest('.editor-scroll').getBoundingClientRect().top) })()`)
        cases += 1
        if (Math.abs(at) > 40) failures.push({ label: `${name}: an outline heading clicked ${round * 150} ms after the switch`, heading: item.text, at })
      }
    }
    assert.deepEqual(await evaluate(`window.api?.inputTraceEnabled ? [...document.querySelectorAll('.tab.dirty, .tab .dirty-dot')].length : 0`), 0, `${name}: switching changes nothing in the document`)
  } finally {
    await stopBuiltElectron(app, { removeProfile: true })
  }
  assert.equal(await readFile(file, 'utf8'), markdown, `${name}: the file is untouched`)
  assert.deepEqual(failures.slice(0, 8), [], `${name}: ${failures.length} of ${cases} places wrong`)
  assert.ok(cases >= (name === 'small' ? 12 : 25), `${name}: enough places checked (${cases})`)
  console.log(`PASS ${name}: ${markdown.length} characters, ${cases} places`)
}

try {
  if (wants('map')) await runMap()
  if (wants('small')) await runClicks('small', basePort + 1, 9000, '\n')
  if (wants('large')) await runClicks('large', basePort + 2, 220000, '\r\n')
  if (wants('heavy')) await runClicks('heavy', basePort + 3, 420000, '\n')
} finally {
  await rm(root, { recursive: true, force: true })
}
