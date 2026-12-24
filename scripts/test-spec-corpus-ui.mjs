// The CommonMark 0.31.2 spec examples (652) and the GFM extension examples
// (24) as a corpus for the real Crepe editor (`__hmSourceReprintHarness`):
//
//   0. a table has the cells per row the spec's HTML has;
//   1. an unchanged document reprints to its exact bytes;
//   2. one character typed or deleted at the start / middle / end of every
//      text block reprints, verifies against the editor document, and
//      changes nothing outside the top-level block it is in;
//   3. (reported, not asserted) the full serialization of the document
//      parses back to it — what a new document / Copy as Markdown write.
//
// GFM's spec text has no footnote examples, so none of them was here — and no
// document with a footnote definition could be saved after an edit
// (2026-12-14): FOOTNOTES below, each with LF and CRLF.
//
// Fixtures: scripts/fixtures/commonmark-spec-0.31.2.json
// (https://spec.commonmark.org/0.31.2/spec.json) and
// scripts/fixtures/gfm-spec-extensions.json (the `example <ext>` blocks of
// https://github.com/github/cmark-gfm/blob/master/test/spec.txt), both
// CC BY-SA 4.0 (John MacFarlane; GitHub) — see scripts/fixtures/README.md.
//
//   ONLY=123    one CommonMark example (by number)
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const commonmark = JSON.parse(await readFile(new URL('./fixtures/commonmark-spec-0.31.2.json', import.meta.url), 'utf8'))
const gfm = JSON.parse(await readFile(new URL('./fixtures/gfm-spec-extensions.json', import.meta.url), 'utf8'))
const FOOTNOTES = [
  'a[^1] b\n\n[^1]: note\n',
  '# h\n\na[^1]\n\nb\n\nc\n\n[^1]: note\n',
  'a[^1]\n\n[^1]: note\n\nafter\n',
  'a[^1] c[^2]\n\n[^1]: one\n[^2]: two\n',
  'a[^1] c[^2]\n\n[^1]: one\n\n[^2]: two\n',
  '[^1]: never used\n\ntext\n',
  'text [^1] without a definition\n',
  'para[^1]\n[^1]: right below\n',
  '- a[^1]\n- b\n[^1]: below a list\n',
  '> q[^1]\n[^1]: below a quote\n',
  '| a[^1] | b |\n| --- | --- |\n| c | d[^1] |\n\n[^1]: in a table\n',
  'a[^1]\n\n[^1]: first\n\n    second\n\n    third\n\nafter\n',
  'a[^1]\n\n[^1]: first\nlazy line\n\nafter\n',
  'a[^1]\n\n[^1]: first\n    indented line\n',
  'a[^1]\n\n[^1]: - x\n    - y\n\nafter\n',
  'a[^1]\n\n[^1]: text\n\n    - x\n    - y\n\n    ```js\n    let a = 1\n    ```\n',
  'a[^1]\n\n[^1]: > quoted\n\n    end\n',
  'a[^1]\n\n[^1]: # heading in a note\n',
  'a[^1]\n\n[^1]:\n\nafter\n',
  'a[^1]\n\n[^1]:\n    starts on the next line\n',
  'a[^Note-1] b[^note-1]\n\n[^NOTE-1]: case\n',
  '\u6b63\u6587[^\u6ce8]\u3002\n\n[^\u6ce8]: \u811a\u6ce8\u5185\u5bb9\uff0c**\u91cd\u70b9**\u3002\n',
  '**bold[^1]** *i[^1]* ~~s[^1]~~ ==h[^1]==\n\n[^1]: [link](https://a.com) `code` $x^2$\n',
  '## title[^1]\n\ntext\n\n[^1]: note\n',
  '- item\n\n  [^1]: in an item\n\na[^1]\n',
  '> a[^1]\n>\n> [^1]: in a quote\n',
  'a[^1]\n\n[^1]: see [^2]\n[^2]: end\n\n[ref]: https://a.com\n\nb [l][ref]\n'
].flatMap((markdown, i) => [{ id: `footnote-${i + 1}`, section: 'footnotes', markdown }, { id: `footnote-${i + 1}-crlf`, section: 'footnotes', markdown: markdown.replace(/\n/g, '\r\n') }])
const only = process.env.ONLY ? Number(process.env.ONLY) : null
const examples = [
  ...commonmark.filter((e) => only == null || e.example === only).map((e) => ({ id: `cm${e.example}`, section: e.section, markdown: e.markdown, html: e.html })),
  ...(only == null ? FOOTNOTES : []),
  ...(only == null ? gfm.map((e, i) => ({ id: `gfm-${e.extension}-${i + 1}`, section: e.section, markdown: e.markdown, html: e.html })) : [])
]

const root = await mkdtemp(join(tmpdir(), 'horsemd-spec-corpus-'))
const file = join(root, 'doc.md')
await writeFile(file, 'x\n')
const port = 29790 + process.pid % 90
let app = null

const PAGE = String.raw`(examples) => {
  const H = globalThis.__hmSourceReprintHarness
  const out = []
  // Common prefix / suffix of two strings: the changed source range.
  const changed = (a, b) => {
    let start = 0
    while (start < a.length && start < b.length && a[start] === b[start]) start += 1
    let end = 0
    while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1
    return { from: start, to: a.length - end }
  }
  for (const example of examples) {
    const source = example.markdown
    const result = { id: example.id, section: example.section, fails: [], canonical: null }
    let base
    try { base = H.parse(source) } catch (e) { result.fails.push({ what: 'parse threw', why: String(e.message) }); out.push(result); continue }
    // 0. Tables mean what the spec says: as many cells per row as its HTML
    //    (a row's excess cells ignored, missing ones empty; GFM example 7).
    //    Before 2026-12-23 the editor kept every cell, and only file ↔ editor
    //    agreement was checked here, so a ragged table passed.
    //    A raw HTML <table> in the source is HTML, not a Markdown table.
    if (typeof example.html === 'string' && example.html.includes('<table') && !/<table/i.test(source)) {
      const shape = (rows) => JSON.stringify(rows)
      const html = new DOMParser().parseFromString(example.html, 'text/html')
      const expected = [...html.querySelectorAll('table')].map((t) => [...t.querySelectorAll('tr')].map((tr) => tr.children.length))
      const actual = []
      base.descendants((node) => {
        if (node.type.name !== 'table') return true
        const rows = []
        node.forEach((row) => { if (row.childCount) rows.push(row.childCount) })
        actual.push(rows)
        return false
      })
      if (shape(actual) !== shape(expected)) result.fails.push({ what: 'table shape', why: 'editor ' + shape(actual) + ' vs spec ' + shape(expected) })
    }
    // 1. Unchanged.
    try {
      const r = H.reprint(source, base)
      if (!r.ok || r.markdown !== source) result.fails.push({ what: 'unchanged', why: r.reason || 'bytes changed', printed: String(r.markdown).slice(0, 300) })
    } catch (e) { result.fails.push({ what: 'unchanged threw', why: String(e.message) }) }
    // 3. Canonical round trip (reported).
    try {
      const md = H.serialize(base)
      result.canonical = H.equivalent(md, base) ? 'ok' : md.slice(0, 300)
    } catch (e) { result.canonical = 'threw ' + e.message }
    // The top-level block (doc child) around a position, and its source
    // range from the mdast of the source.
    let tree = null
    try { const r = H.remark(); tree = r.runSync(r.parse(source), source) } catch {}
    const topRanges = (tree?.children || []).map((n) => [n.position?.start?.offset, n.position?.end?.offset])
    // 2. Edits.
    const edits = []
    base.descendants((node, pos) => {
      if (!node.isTextblock) return true
      const size = node.content.size
      const at = [0, Math.floor(size / 2), size]
      for (const offset of new Set(at)) edits.push({ kind: 'insert', pos: pos + 1 + offset })
      if (size > 0) edits.push({ kind: 'delete', pos: pos + 1 + Math.floor(size / 2) })
      return false
    })
    for (const edit of edits) {
      let doc
      try {
        const tr = H.newTransform(base)
        if (edit.kind === 'insert') tr.insertText('Z', edit.pos)
        else {
          const $pos = tr.doc.resolve(edit.pos)
          const node = $pos.parent.childAfter($pos.parentOffset).node
          if (!node || !node.isText) continue
          tr.delete(edit.pos, edit.pos + 1)
        }
        doc = tr.doc
      } catch { continue }
      let r
      try { r = H.reprint(source, doc) } catch (e) { result.fails.push({ what: edit.kind + '@' + edit.pos, why: 'threw ' + e.message }); continue }
      if (!r.ok) { result.fails.push({ what: edit.kind + '@' + edit.pos, why: r.reason, printed: String(r.markdown || '').slice(0, 300) }); continue }
      if (!H.equivalentForReprint(r.markdown, doc)) { result.fails.push({ what: edit.kind + '@' + edit.pos, why: 'not equivalent', printed: r.markdown.slice(0, 300) }); continue }
      // Locality: the change stays inside the top-level block of the edit.
      const index = base.resolve(Math.min(edit.pos, base.content.size)).index(0)
      const range = topRanges[index]
      const diff = changed(source, r.markdown)
      if (range && Number.isInteger(range[0]) && diff.from < diff.to && (diff.from < range[0] || diff.to > range[1])) {
        result.fails.push({ what: edit.kind + '@' + edit.pos, why: 'changed outside its block [' + range + '] at [' + diff.from + ',' + diff.to + ']', printed: r.markdown.slice(0, 300) })
      }
    }
    out.push(result)
  }
  return out
}`

try {
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port, appArgs: [file, '--horsemd-input-trace'] })
  for (let i = 0; i < 150; i += 1) {
    if (await app.evaluate('!!globalThis.__hmSourceReprintHarness?.liveDoc()')) break
    await sleep(100)
  }
  await sleep(800)
  const results = []
  for (let i = 0; i < examples.length; i += 40) {
    results.push(...await app.evaluate(`(${PAGE})(${JSON.stringify(examples.slice(i, i + 40))})`))
  }
  const failing = results.filter((r) => r.fails.length)
  const canonicalBad = results.filter((r) => r.canonical !== 'ok')
  const out = join(tmpdir(), 'horsemd-spec-corpus.json')
  await writeFile(out, JSON.stringify({ failing, canonicalBad: canonicalBad.map((r) => ({ id: r.id, section: r.section, canonical: r.canonical })) }, null, 1))
  const bySection = failing.reduce((o, r) => ((o[r.section] = (o[r.section] || 0) + 1), o), {})
  console.log(`${results.length} examples; ${failing.length} with failures ${JSON.stringify(bySection)}; canonical round trip not exact: ${canonicalBad.length} (reported only); details: ${out}`)
  for (const r of failing.slice(0, 8)) console.log(' ', r.id, r.section, JSON.stringify(r.fails[0]).slice(0, 400))
  assert.equal(failing.length, 0, `${failing.length} spec examples fail`)
  console.log(`PASS spec corpus: ${results.length} CommonMark / GFM spec and footnote examples reprint unchanged to their bytes; typing / deleting at the start, middle and end of every text block reprints, verifies and stays inside its block`)
} finally {
  if (app) await stopBuiltElectron(app, { removeProfile: true })
  await rm(root, { recursive: true, force: true })
}
