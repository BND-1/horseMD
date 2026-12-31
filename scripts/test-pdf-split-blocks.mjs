// #221: a code block, a quote or the YAML card over the end of a page. Split
// (the default, as Typora): the page is filled and the block goes on on the
// next. Whole: the block moves to the next page. Pictures are never cut.
//
// The real service (src/main/pdf-export.js) in a bare Electron; each block is
// pushed down line by line over the end of a page and read from the final PDF.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import electronPath from 'electron'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { normalizePdfOptions } from '../src/shared/pdf-options.js'

assert.equal(normalizePdfOptions({}).splitBlocks, true)
assert.equal(normalizePdfOptions({ splitBlocks: false }).splitBlocks, false)

const LINES = 24
const label = (index) => `L${String(index + 1).padStart(3, '0')}x`
const list = (count, make) => Array.from({ length: count }, (_, index) => make(index)).join('')
const code = (count) => `<pre class="hm-pdf-code"><code>${list(count, (index) => `<span class="hm-code-line"><span class="hm-code-line-num">${index + 1}</span><span class="hm-code-line-text">${label(index)} = value;</span></span>`)}</code></pre>`
const blocks = {
  code: code(LINES),
  quote: `<blockquote>${list(LINES, (index) => `<p>${label(index)} quoted</p>`)}</blockquote>`,
  yaml: `<section class="hm-frontmatter-export"><dl>${list(LINES, (index) => `<dt>key</dt><dd>${label(index)}</dd>`)}</dl></section>`
}
const cases = []
for (const [kind, html] of Object.entries(blocks)) {
  // Code at every place of the page's lower part; the others at a few.
  const places = kind === 'code' ? Array.from({ length: 18 }, (_, index) => index + 10) : [14, 18, 22]
  for (const place of places) {
    for (const splitBlocks of [true, false]) {
      cases.push({ name: `${kind} after ${place}`, kind, splitBlocks, count: LINES, html: `${list(place, () => '<p>filler</p>')}<h2>HEAD</h2>${html}<p>AFTER</p>` })
    }
  }
}
for (const splitBlocks of [true, false]) {
  cases.push({ name: 'code of several pages', kind: 'long', splitBlocks, count: 150, html: `<p>filler</p>${code(150)}<p>AFTER</p>` })
}

const root = await mkdtemp(join(tmpdir(), 'horsemd-pdf-split-'))
try {
  await writeFile(join(root, 'cases.json'), JSON.stringify(cases))
  const main = join(root, 'main.mjs')
  await writeFile(main, `
import { app } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
const { createPdfExportService } = await import(${JSON.stringify(pathToFileURL(resolve('src/main/pdf-export.js')).href)})
app.dock?.hide?.()
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  try {
    const service = createPdfExportService({ getMainWindow: () => null })
    const cases = JSON.parse(readFileSync(${JSON.stringify(join(root, 'cases.json'))}, 'utf8'))
    let next = 0
    // Three at a time, each with a sender of its own.
    await Promise.all([1, 2, 3].map(async (id) => {
      while (next < cases.length) {
        const index = next++
        const { html, splitBlocks } = cases[index]
        const result = await service.createPreview({ sender: { id, once() {} } }, { source: { html, headings: [], title: 't', images: [] }, options: { splitBlocks } })
        if (!result.ok) throw new Error('no preview: ' + JSON.stringify({ index, error: result.error }))
        writeFileSync(${JSON.stringify(root)} + '/' + index + '.pdf', Buffer.from(result.data))
      }
    }))
    app.exit(0)
  } catch (error) { console.error(error); app.exit(1) }
})
`)
  const child = spawn(electronPath, [main], { env: { ...process.env, HORSEMD_TEST_RUN: '1', TMPDIR: root, TEMP: root, TMP: root }, stdio: ['ignore', 'inherit', 'inherit'] })
  const limit = setTimeout(() => child.kill('SIGKILL'), 150_000)
  const exit = await new Promise((done) => child.on('exit', done))
  clearTimeout(limit)
  assert.equal(exit, 0, 'the PDFs were not made')

  let cut = 0
  for (const [index, item] of cases.entries()) {
    const pdf = await getDocument({ data: new Uint8Array(await readFile(join(root, `${index}.pdf`))) }).promise
    const found = []
    let headPage = 0
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const { items } = await (await pdf.getPage(number)).getTextContent()
      for (const { str, transform } of items) {
        if (/HEAD/.test(str)) headPage = number
        for (const match of str.matchAll(/L(\d{3})x/g)) found.push({ line: Number(match[1]), page: number, y: transform[5] })
      }
    }
    await pdf.destroy()
    const say = `${item.name}, ${item.splitBlocks ? 'split' : 'whole'}`
    assert.deepEqual(found.map(({ line }) => line), Array.from({ length: item.count }, (_, i) => i + 1), `${say}: a line is missing, twice or out of order`)
    const pages = [...new Set(found.map(({ page }) => page))]
    if (item.kind === 'long') { assert.ok(pages.length >= 3, `${say}: ${pages.length} pages`); if (item.splitBlocks) assert.equal(pages[0], 1, say); continue }
    assert.equal(headPage, pages[0], `${say}: the heading is not with its block`)
    if (!item.splitBlocks) { assert.equal(pages.length, 1, `${say}: the block was cut`); continue }
    if (pages.length === 1) continue
    cut += 1
    const first = found.filter(({ page }) => page === pages[0])
    assert.ok(first.length >= (item.kind === 'code' ? 2 : 1) && item.count - first.length >= (item.kind === 'code' ? 2 : 1), `${say}: ${first.length} of ${item.count} lines before the cut`)
    // The bottom margin is 20 mm (57 pt): nothing like an empty half page above it.
    assert.ok(first.at(-1).y < 57 + 60, `${say}: ${Math.round(first.at(-1).y - 57)} pt left empty on the page`)
  }
  assert.ok(cut >= 12, `only ${cut} blocks reached the end of a page`)
  console.log(`PASS PDF blocks over a page's end: ${cases.length} PDFs, ${cut} split, every line once, whole blocks stay whole`)
} finally {
  await rm(root, { recursive: true, force: true })
}
