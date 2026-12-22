// Symbols typed on a new line are saved as typed (user report 2026-12-22,
// Air trace: `` ``ad `` and a lone backtick, typed in the rich editor, were
// saved as `` \``ad `` and `` \` `` — the source showed backslashes nobody
// typed, and other apps showed them too). A new paragraph is printed by the
// serializer, which escapes anything that could ever be syntax; the reprint
// now takes out every escape the line does not need (withFewerEscapes in
// source-reprint/reprint.js). Escapes a line DOES need stay: a lone `*`, `-`,
// `+`, `#`, `>`, `1.` would reopen as a list / heading / quote.
// Real keys, one symbol line after another, the saved bytes, no pause, a
// cold reopen reads the same, LF and CRLF.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-typed-symbols-'))
const port = 29400 + process.pid % 90
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null

// [typed, saved]
const LINES = [
  ['``ad', '``ad'],
  ['`', '`'],
  ['a*b', 'a*b'],
  ['a_b_c', 'a_b_c'],
  ['[x', '[x'],
  ['x < y', 'x < y'],
  ['C# 和 C++', 'C# 和 C++'],
  ['$5', '$5'],
  ['a\\b', 'a\\b'],
  ['~a', '~a'],
  ['*', '\\*'],
  ['-', '\\-'],
  ['+', '\\+'],
  ['#', '\\#'],
  ['>', '\\>'],
  ['1.', '1\\.']
]

const open = async (file) => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${Math.random().toString(36).slice(2)}`), port, appArgs: [file, '--horsemd-input-trace'] })
  for (let i = 0; i < 120; i += 1) {
    if (await app.evaluate(`Boolean(${editor}?.dataset.horsemdReady === 'true' && ${editor}.textContent.includes('结尾'))`)) break
    await sleep(100)
  }
  await sleep(500)
}
const caretAtEnd = async (text) => {
  const at = await app.evaluate(`(() => {
    const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n
    while ((n = w.nextNode())) {
      const i = n.data.lastIndexOf(${JSON.stringify(text)}); if (i < 0) continue
      const r = document.createRange(); const last = i + ${text.length} - 1; r.setStart(n, last); r.setEnd(n, last + 1)
      const b = r.getBoundingClientRect(); return { x: b.right - 1, y: b.top + b.height / 2 }
    }
    return null })()`)
  assert.ok(at, `「${text}」 is on screen`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  await sleep(250)
}
const blocks = () => app.evaluate(`JSON.stringify((() => {
  const out = []
  globalThis.__hmSourceReprintHarness.liveDoc().forEach((n) => { if (!(n.type.name === 'paragraph' && !n.content.size)) out.push(n.type.name + ':' + n.textContent) })
  return out })())`).then(JSON.parse)
const failure = () => app.evaluate(`JSON.stringify(globalThis.__hmLastSyncFailure ? { reason: __hmLastSyncFailure.reason } : null)`)
const save = async () => {
  await sleep(700)
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  for (let i = 0; i < 40; i += 1) { await sleep(100); if (!(await app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`))) break }
  await sleep(200)
}

try {
  for (const [eolName, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
    const spell = (text) => text.replace(/\n/g, eol)
    const file = join(root, `symbols-${eolName}.md`)
    await writeFile(file, spell('# 标题\n\n上文。\n\n结尾。\n'))
    await open(file)
    await caretAtEnd('上文。')
    const atLineStart = LINES.filter(([, saved]) => saved.startsWith('\\') || /^\d+\\/.test(saved))
    const plain = LINES.filter((line) => !atLineStart.includes(line))
    for (const [typed] of plain) {
      await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(150)
      await typeTextLikeUser(app.send, typed, { delayMs: 40 }); await sleep(150)
    }
    // A lone `*` / `-` … then Enter is a list in the editor (0.14.20 too, a
    // separate question): each goes on a new line made from the end of the
    // last plain line, bottom-up, so no Enter follows it.
    const lastPlain = plain[plain.length - 1][0]
    for (const [typed] of [...atLineStart].reverse()) {
      await caretAtEnd(lastPlain)
      await pressKey(app.send, { key: 'Enter', code: 'Enter' }); await sleep(150)
      await typeTextLikeUser(app.send, typed, { delayMs: 40 }); await sleep(150)
    }
    const expectedBlocks = ['heading:标题', 'paragraph:上文。', ...LINES.map(([typed]) => `paragraph:${typed}`), 'paragraph:结尾。']
    assert.deepEqual(await blocks(), expectedBlocks, `every line is a paragraph of what was typed (${eolName})`)
    assert.equal(await failure(), 'null', `no pause (${eolName})`)
    assert.equal(await app.evaluate(`document.querySelectorAll('.toast').length`), 0, `no toast (${eolName})`)
    await save()
    const saved = await readFile(file, 'utf8')
    const expected = spell(`# 标题\n\n上文。\n\n${LINES.map(([, line]) => line).join('\n\n')}\n\n结尾。\n`)
    if (saved !== expected) {
      const got = saved.split(/\r?\n\r?\n/)
      const want = expected.split(/\r?\n\r?\n/)
      const wrong = want.map((line, i) => (line === got[i] ? null : { want: line, got: got[i] })).filter(Boolean)
      assert.fail(`saved bytes (${eolName}): ${JSON.stringify(wrong)}`)
    }
    await stopBuiltElectron(app); app = null
    await open(file)
    assert.deepEqual(await blocks(), expectedBlocks, `a cold reopen reads the same (${eolName})`)
    await stopBuiltElectron(app); app = null
    console.log(`ok   ${LINES.length} symbol lines saved as typed, the needed escapes kept (${eolName})`)
  }
  console.log('PASS typed symbols: a new line is saved as typed (`` ``ad ``, `` ` ``, a*b, a_b_c, [x, <, #, $, \\, ~); a lone * - + # > 1. keep their escape; no pause; cold reopen; LF + CRLF')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
