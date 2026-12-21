// A huge document reads in the editor exactly as its whole text parses, and
// edits in it save byte for byte (2026-12-20: files over 120 000 characters
// were parsed in parts, each alone; a reference link or footnote whose
// definition stood in another part was text, and an edit in that paragraph
// saved `\[参考链接]\[ref]` / `\[^1]` — broken, with no warning; a loose list
// across a part boundary became two lists).
//
//   shapes  every construct that may hold a blank line, placed across the
//           first part boundary (loose / nested lists, indented code, code in
//           an item, `$$` with blank lines, HTML blocks, a footnote of two
//           paragraphs, a quote), plus references and footnotes defined in
//           another part: once loaded, the editor's document = the parse of
//           the whole file; not dirty; undo right after opening changes
//           nothing (the parts are not edits); LF and CRLF
//   edits   typing in paragraphs whose references are defined in another
//           part, both ways: no pause, saved bytes = the file + the keys,
//           a cold reopen reads the same
// PART=shapes|edits runs one part.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const only = process.env.PART || ''
const wants = (part) => !only || only.split(',').includes(part)
const root = await mkdtemp(join(tmpdir(), 'horsemd-large-whole-'))
const port = 29870 + process.pid % 90
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`

let count = 0
const word = () => `词${String(++count).padStart(5, '0')}`
const filler = (chars) => {
  let text = ''
  for (let i = 0; text.length < chars; i += 1) {
    text += i % 12 === 0 ? `## 小节${word()}\n\n` : `${Array.from({ length: 30 }, word).join('，')}。\n\n`
  }
  return text
}
// Long enough that the first part's boundary (the first blank line after
// 40 000 characters) falls inside it, wherever the filler ended.
const SHAPES = {
  'loose list': () => Array.from({ length: 40 }, (_, i) => `- 松散项${word()}${i}\n\n  续段${word()}\n`).join('\n') + '\n',
  'nested loose list': () => Array.from({ length: 30 }, () => `1. 外层${word()}\n\n   - 内层${word()}\n\n     内层续段${word()}\n`).join('\n') + '\n',
  'indented code': () => Array.from({ length: 60 }, () => `    code_${word()}\n`).join('\n') + '\n',
  'code in an item': () => `- 项${word()}\n\n  \`\`\`js\n${Array.from({ length: 60 }, () => `  const a = '${word()}'\n`).join('\n')}  \`\`\`\n\n`,
  'math with blank lines': () => `$$\n${Array.from({ length: 60 }, () => `x_{${count}} + ${word().length}\n`).join('\n')}$$\n\n`,
  'html pre block': () => `<pre>\n${Array.from({ length: 60 }, () => `行${word()}\n`).join('\n')}</pre>\n\n`,
  'html comment': () => `<!--\n${Array.from({ length: 60 }, () => `注释${word()}\n`).join('\n')}-->\n\n`,
  'footnote of several paragraphs': () => `正文引用[^长]。\n\n[^长]: 第一段${word()}\n${Array.from({ length: 40 }, () => `\n    后续段${word()}\n`).join('')}\n`,
  'quote with blank lines': () => Array.from({ length: 60 }, () => `> 引用${word()}\n>\n`).join('') + '\n'
}
// References both ways across parts: used in the first part, defined at the
// end; defined in the first part, used at the end.
const REFS_TOP = '看新字[参考链接][ref]，还有脚注[^1]，折叠引用[ref2][]，简写[ref3]，图片![图][img]。\n\n[early]: https://example.com/early "早"\n[^前]: 前面定义的脚注\n\n'
const REFS_END = '\n\n后面用前面的定义[后链][early]和脚注[^前]。\n\n[ref]: https://example.com/a "标题"\n[ref2]: https://example.com/b\n[ref3]: <https://example.com/c d>\n[img]: assets/p.png\n[^1]: 脚注内容\n'
const makeDocument = (shape) => `# 大文件${word()}\n\n${REFS_TOP}${filler(39000)}${SHAPES[shape]()}${filler(90000)}${REFS_END}`

let app = null
const open = async (file) => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${Math.random().toString(36).slice(2)}`), port, appArgs: [file] })
  for (let i = 0; i < 300; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('后面用前面的定义'))`)) break
    await sleep(100)
  }
  await sleep(600)
}
// The editor's document and the parse of the whole file, without what the
// editor adds and no Markdown spells (heading ids, item labels, empty
// paragraphs at the end).
const compareWithWholeParse = (source) => app.evaluate(`(() => {
  const h = globalThis.__hmSourceReprintHarness
  const plain = (doc) => {
    const json = JSON.parse(JSON.stringify(doc.toJSON(), (k, v) => (k === 'id' || k === 'label' ? undefined : v)))
    while (json.content?.length && json.content.at(-1).type === 'paragraph' && !json.content.at(-1).content) json.content.pop()
    return json.content
  }
  const live = plain(h.liveDoc())
  const whole = plain(h.parse(${JSON.stringify(source)}))
  const at = live.findIndex((node, i) => JSON.stringify(node) !== JSON.stringify(whole[i]))
  return JSON.stringify({ liveBlocks: live.length, wholeBlocks: whole.length, firstDifference: at < 0 && live.length === whole.length ? null : { at, live: JSON.stringify(live[at]).slice(0, 300), whole: JSON.stringify(whole[at]).slice(0, 300) } })
})()`).then(JSON.parse)
const dirty = () => app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`)
const failure = () => app.evaluate(`JSON.stringify(globalThis.__hmLastSyncFailure ? { reason: __hmLastSyncFailure.reason, where: __hmLastSyncFailure.where } : null)`)
const caretAt = async (text) => {
  const at = await app.evaluate(`(async () => {
    const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; let hit = null
    while ((n = w.nextNode())) { const i = n.data.indexOf(${JSON.stringify(text)}); if (i >= 0) { hit = [n, i]; break } }
    if (!hit) return null
    hit[0].parentElement.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 200))
    const r = document.createRange(); r.setStart(hit[0], hit[1]); r.setEnd(hit[0], hit[1] + 1)
    const b = r.getBoundingClientRect(); return { x: b.left + 1, y: b.top + b.height / 2 } })()`)
  assert.ok(at, `「${text}」 is on screen`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  await sleep(300)
}
const save = async () => {
  await sleep(900)
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  for (let i = 0; i < 60; i += 1) { await sleep(100); if (!(await dirty())) break }
  await sleep(200)
}

try {
  if (wants('shapes')) {
    for (const shape of Object.keys(SHAPES)) {
      for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
        if (eol !== '\n' && !['loose list', 'math with blank lines', 'footnote of several paragraphs'].includes(shape)) continue
        const source = makeDocument(shape).replace(/\n/g, eol)
        assert.ok(source.length > 120000, 'the document is opened in parts')
        const file = join(root, `shape-${Object.keys(SHAPES).indexOf(shape)}-${eolName}.md`)
        await writeFile(file, source)
        await open(file)
        const result = await compareWithWholeParse(source)
        assert.equal(result.firstDifference, null, `${shape} (${eolName}): the editor reads the whole file as its parse does — ${JSON.stringify(result)}`)
        assert.equal(await dirty(), false, `${shape} (${eolName}): opening leaves it clean`)
        assert.equal(await failure(), 'null', `${shape} (${eolName}): no pause`)
        if (shape === 'loose list') {
          await caretAt('后面用前面的定义')
          await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: process.platform === 'darwin' ? 4 : 2 })
          await sleep(400)
          const undone = await compareWithWholeParse(source)
          assert.equal(undone.firstDifference, null, `${shape} (${eolName}): undo right after opening changes nothing — ${JSON.stringify(undone)}`)
          assert.equal(await dirty(), false, `${shape} (${eolName}): still clean after undo`)
        }
        await stopBuiltElectron(app); app = null
        console.log(`ok   ${shape} (${eolName}): ${result.liveBlocks} blocks = the whole parse`)
      }
    }
  }
  if (wants('edits')) {
    const cases = [
      ['a paragraph using definitions at the end', '还有脚注', 'x'],
      ['a paragraph using definitions in the first part', '面用前面的定义', 'y']
    ]
    for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
      for (const [index, [name, before, keys]] of cases.entries()) {
        const source = makeDocument('loose list').replace(/\n/g, eol)
        const file = join(root, `edit-${index}-${eolName}.md`)
        await writeFile(file, source)
        await open(file)
        await caretAt(before)
        await typeTextLikeUser(app.send, keys, { delayMs: 60 })
        await sleep(600)
        assert.equal(await failure(), 'null', `${name} (${eolName}): no pause`)
        await save()
        const expected = source.replace(before, keys + before)
        const saved = await readFile(file, 'utf8')
        if (saved !== expected) {
          let at = 0
          while (saved[at] === expected[at]) at += 1
          assert.fail(`${name} (${eolName}): the saved bytes are the file + the keys; first difference at ${at}:\n  saved    ${JSON.stringify(saved.slice(Math.max(0, at - 60), at + 80))}\n  expected ${JSON.stringify(expected.slice(Math.max(0, at - 60), at + 80))}\n  lengths ${saved.length} / ${expected.length}`)
        }
        const live = await compareWithWholeParse(expected)
        assert.equal(live.firstDifference, null, `${name} (${eolName}): the editor holds what the saved file parses to`)
        await stopBuiltElectron(app); app = null
        await open(file)
        const reopened = await compareWithWholeParse(expected)
        assert.equal(reopened.firstDifference, null, `${name} (${eolName}): reopened the same`)
        await stopBuiltElectron(app); app = null
        console.log(`ok   ${name} (${eolName})`)
      }
    }
  }
  console.log('PASS huge documents: the editor reads the whole file as its parse does, and edits save byte for byte')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
