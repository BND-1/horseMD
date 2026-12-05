// #187: hovering the first line of a new document showed the fold toggle on
// top of its placeholder. A new document is an empty title plus the empty
// line the editor keeps under it: nothing to fold. The toggle needs heading
// text to stand after and something other than empty lines below it.
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-fold-empty-'))
const port = 29700 + process.pid % 100
const editor = "[...document.querySelectorAll('.ProseMirror')].find((e) => e.offsetParent)"
let app
const waitFor = async (check, message, attempts = 80) => {
  for (let i = 0; i < attempts; i += 1) { const value = await check(); if (value) return value; await sleep(100) }
  throw new Error(message)
}
// Hover near the left end of the heading, then its middle, as the reporter did.
const toggles = async (tag, index = 0) => {
  const box = await app.evaluate(`(() => { const h = (${editor}).querySelectorAll('${tag}')[${index}]; h.scrollIntoView({ block: 'center' }); const r = h.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width } })()`)
  for (const x of [box.x + 300, box.x + 12]) {
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: box.y, button: 'none' })
    await sleep(350)
  }
  return app.evaluate(`(() => { const h = (${editor}).querySelectorAll('${tag}')[${index}].getBoundingClientRect(); return [...document.querySelectorAll('.hm-fold-toggle')].filter((b) => b.offsetParent && Math.abs(b.getBoundingClientRect().top + 11 - (h.top + h.height / 2)) < h.height).length })()`)
}

try {
  // 1. A new document, as after Ctrl+N.
  const profile = join(root, 'profile')
  const first = join(root, 'first.md')
  await writeFile(first, '# 空节\n\n## 有字\n\n正文\n\n##\n\n空标题下的正文\n\n# 末节\n')
  app = await launchBuiltElectron({ profileDir: profile, port, appArgs: [first] })
  await waitFor(() => app.evaluate(`Boolean((${editor})?.querySelector('h2'))`), 'editor')
  // `# 空节` holds an H2 with text: foldable; `##` without text: no toggle to
  // put after it; `# 末节` has only the empty line the editor adds: nothing.
  assert.equal(await toggles('h1', 0), 1, 'a heading with a sub-section')
  assert.equal(await toggles('h2', 0), 1, 'a heading with text below')
  assert.equal(await toggles('h2', 1), 0, 'a heading without text')
  assert.equal(await toggles('h1', 1), 0, 'the last heading with nothing under it')

  await app.evaluate("document.querySelector('[title^=\"新建\"], [title^=\"New\"]')?.click()")
  await waitFor(() => app.evaluate(`(() => { const e = ${editor}; return e?.querySelector('h1') && !e.textContent.trim() })()`), 'a new document')
  assert.equal(await app.evaluate(`(${editor}).children.length`), 2, 'the empty title and the line under it')
  assert.equal(await toggles('h1'), 0, '#187: the toggle covers the placeholder of a new document')
  // 2. A title alone still has nothing to fold; with text under it, it has.
  await app.evaluate(`(${editor}).focus()`)
  await typeTextLikeUser(app.send, '标题')
  assert.equal(await toggles('h1'), 0, 'a title with only an empty line below')
  await pressKey(app.send, { key: 'ArrowDown', code: 'ArrowDown' })
  await typeTextLikeUser(app.send, '正文')
  assert.equal(await toggles('h1'), 1, 'a title with text below')
  console.log('PASS fold toggle (#187): none on a new document, an empty heading or a heading with only empty lines below; shown with content')
} finally {
  await stopBuiltElectron(app, { removeProfile: true })
}
