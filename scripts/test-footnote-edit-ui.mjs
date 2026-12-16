// Documents with footnotes are edited and saved like any other (2026-12-14:
// one `[^1]: …` anywhere and no edit in the document could be written back —
// 「富文本与源码不一致」, 「原文件未被覆盖」). Real keys, the saved bytes, and
// a cold reopen: typing in the text, next to a reference and inside a note; a
// new paragraph; a definition deleted while the text still refers to it; LF
// and CRLF. The shapes of footnotes are in test:spec-corpus-ui.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-footnote-'))
const port = 29690 + process.pid % 90
const START = '# 标题\n\n开头有脚注[^1]，还有[^注]。\n\n第二段文字。\n\n[^1]: 第一条脚注\n[^注]: 第二条，**重点**。\n\n    第二条的第二段。\n\n结尾。\n'
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const cases = [
  ['typing in the text', '第二段文字。', 'end', async (app) => { await typeTextLikeUser(app.send, 'abc', { delayMs: 60 }) }, (s) => s.replace('第二段文字。', '第二段文字。abc')],
  ['typing after a reference', '，还有', 'start', async (app) => { await typeTextLikeUser(app.send, 'x', { delayMs: 60 }) }, (s) => s.replace('[^1]，', '[^1]x，')],
  ['typing in a note', '第一条脚注', 'end', async (app) => { await typeTextLikeUser(app.send, 'new', { delayMs: 60 }) }, (s) => s.replace('第一条脚注', '第一条脚注new')],
  ['typing in a note\'s second paragraph', '第二条的第二段。', 'end', async (app) => { await typeTextLikeUser(app.send, 'z', { delayMs: 60 }) }, (s) => s.replace('第二条的第二段。', '第二条的第二段。z')],
  ['a new paragraph', '第二段文字。', 'end', async (app) => { await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(120); await typeTextLikeUser(app.send, 'new one', { delayMs: 60 }) }, (s) => s.replace('第二段文字。\n', '第二段文字。\n\nnew one\n')],
  ['a new paragraph in a note', '第一条脚注', 'end', async (app) => { await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(120); await typeTextLikeUser(app.send, 'more', { delayMs: 60 }) }, (s) => s.replace('第一条脚注\n', '第一条脚注\n\n    more\n')]
]
let app = null
const blocks = () => app.evaluate(`JSON.stringify(globalThis.__hmSourceReprintHarness.liveDoc().toJSON(), (k, v) => (k === 'id' ? undefined : v))`)
const open = async (file) => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${Math.random().toString(36).slice(2)}`), port, appArgs: [file] })
  for (let i = 0; i < 120; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('结尾'))`)) break
    await sleep(100)
  }
  await sleep(500)
}
// The caret at the start / end of `text` with a real click, then the state's own caret.
const caretAt = async (text, side) => {
  const at = await app.evaluate(`(async () => {
    const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; let hit = null
    while ((n = w.nextNode())) { const i = n.data.indexOf(${JSON.stringify(text)}); if (i >= 0) { hit = [n, i]; break } }
    if (!hit) return null
    hit[0].parentElement.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 150))
    const r = document.createRange(); const i = hit[1]; const last = i + ${text.length} - 1
    if (${JSON.stringify(side)} === 'end') r.setStart(hit[0], last), r.setEnd(hit[0], last + 1); else r.setStart(hit[0], i), r.setEnd(hit[0], i + 1)
    const b = r.getBoundingClientRect(); return { x: ${JSON.stringify(side)} === 'end' ? b.right - 1 : b.left + 1, y: b.top + b.height / 2 } })()`)
  assert.ok(at, `「${text}」 is on screen`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  await sleep(250)
}
const failure = () => app.evaluate(`JSON.stringify(globalThis.__hmLastSyncFailure ? { reason: __hmLastSyncFailure.reason, where: __hmLastSyncFailure.where } : null)`)
const save = async () => {
  await sleep(700)
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  for (let i = 0; i < 40; i += 1) { await sleep(100); if (!(await app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`))) break }
  await sleep(200)
}
const check = async (name, file, expected) => {
  assert.equal(await failure(), 'null', `${name}: no pause`)
  await save()
  assert.equal(await readFile(file, 'utf8'), expected, `${name}: the saved bytes`)
  const live = JSON.parse(await blocks())
  await stopBuiltElectron(app); app = null
  await open(file)
  const kept = (doc) => JSON.stringify(doc.content.filter((n) => !(n.type === 'paragraph' && !n.content)))
  assert.equal(kept(JSON.parse(await blocks())), kept(live), `${name}: reopened the same`)
  await stopBuiltElectron(app); app = null
}

try {
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const spell = (text) => text.replace(/\n/g, eol)
    for (const [index, [name, text, side, act, expected]] of cases.entries()) {
      if (eol !== '\n' && ![0, 2, 5].includes(index)) continue
      const file = join(root, `${eolName}-${index}.md`)
      await writeFile(file, spell(START))
      await open(file)
      await caretAt(text, side)
      await act(app)
      await sleep(500)
      await check(`${name} (${eolName})`, file, spell(expected(START)))
      console.log(`ok   ${name} (${eolName})`)
    }
  }
  // The definition goes: the reference is the text `[^1]` at once, as
  // reopening shows it (Typora, Obsidian); one undo brings both back. Nothing
  // pauses, and the reference's bytes stay.
  const file = join(root, 'dangling.md')
  await writeFile(file, '# 标题\n\n开头有脚注[^1]。\n\n[^1]: 定义\n\n结尾。\n')
  await open(file)
  const footnotes = () => app.evaluate(`(() => { const d = globalThis.__hmSourceReprintHarness.liveDoc(); let refs = 0, defs = 0; d.descendants((n) => { if (n.type.name === 'footnote_reference') refs += 1; if (n.type.name === 'footnote_definition') defs += 1 }); return JSON.stringify({ refs, defs, text: d.child(1).textContent }) })()`)
  const mod = process.platform === 'darwin' ? 4 : 2
  await caretAt('结尾。', 'end')
  await app.evaluate(`(() => { const v = globalThis.__hmSourceReprintHarness.view(); let at = null; v.state.doc.forEach((n, p) => { if (n.type.name === 'footnote_definition') at = [p, p + n.nodeSize] }); v.dispatch(v.state.tr.delete(...at)) })()`)
  await sleep(300)
  assert.deepEqual(JSON.parse(await footnotes()), { refs: 0, defs: 0, text: '开头有脚注[^1]。' }, 'a deleted definition: its reference is the text [^1]')
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: mod })
  await sleep(300)
  assert.deepEqual(JSON.parse(await footnotes()), { refs: 1, defs: 1, text: '开头有脚注。' }, 'one undo: the definition and the reference are back')
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: mod | 8 })
  await sleep(300)
  assert.deepEqual(JSON.parse(await footnotes()), { refs: 0, defs: 0, text: '开头有脚注[^1]。' }, 'redo: text again')
  await caretAt('结尾。', 'end')
  await typeTextLikeUser(app.send, 'k', { delayMs: 60 })
  await sleep(500)
  assert.equal(await failure(), 'null', 'a deleted definition: no pause')
  await save()
  assert.equal(await readFile(file, 'utf8'), '# 标题\n\n开头有脚注[^1]。\n\n结尾。k\n', 'a deleted definition: only it is gone')
  await caretAt('结尾。', 'start')
  await typeTextLikeUser(app.send, 'm', { delayMs: 60 })
  await save()
  assert.equal(await failure(), 'null', 'typing on after that: no pause')
  assert.equal(await readFile(file, 'utf8'), '# 标题\n\n开头有脚注[^1]。\n\nm结尾。k\n', 'typing on after that')
  console.log('ok   a definition deleted while the text refers to it')
  console.log('PASS footnotes: edits in the text, at a reference and in a note are saved byte for byte and reopen the same')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
