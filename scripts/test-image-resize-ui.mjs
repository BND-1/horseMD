// Resizing an image with Crepe's handle (Air 2026-11-29: a WeChat article's
// `![](…)` — no alt, no title — resized → 「富文本与源码不一致」). The
// serializer writes a resized image without caption as `![0.79](url)`; the
// parser read that ratio back only for an image with a title, so the write
// and the read disagreed and the reprint could not be verified.
//
// Also: the handle sets the ratio on release, and a press marks an edit for
// 8 s only, so a resize held longer was never synced (tab clean, lost on
// save; Windows test). The release renews the mark.
//
// Real drags on the handle of three kinds of image (bare — held 9 s —, alt
// text, title): each makes the tab dirty, no warning, the source changes
// only on the image lines, save, cold reopen
// gives the same sizes and no「0.79」caption; a numeric alt text that is not
// the written spelling (`![2024](…)`) stays alt text. The sync report records
// the press on the handle (it prevents the mouse events: 0 events before).
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-image-resize-'))
const file = join(root, 'images.md')
const port = Number(process.env.CDP_PORT || 9623)
for (const name of ['p', 'q', 'r', 's']) await copyFile('build/icons/512x512.png', join(root, `${name}.png`))
const lines = {
  bare: '![](p.png?x=1\\&y=2)',
  alt: '![描述](q.png)',
  title: '![](r.png "标题")',
  numeric: '![2024](s.png)'
}
const original = [
  '# 图片缩放',
  '',
  '第一段一行',
  '第一段二行',
  '',
  lines.bare,
  '',
  '第二段',
  '',
  lines.alt,
  '',
  lines.title,
  '',
  lines.numeric,
  '',
  '尾段'
].join('\n') + '\n'
await writeFile(file, original, 'utf8')

const launch = () => launchBuiltElectron({ profileDir: join(root, 'profile'), cleanProfile: false, port, appArgs: [file] })

const waitFor = async (evaluate, expression, message, attempts = 100) => {
  for (let index = 0; index < attempts; index += 1) {
    const value = await evaluate(expression)
    if (value) return value
    await sleep(100)
  }
  throw new Error(`timed out: ${message}`)
}

const imageAttrs = (evaluate) => evaluate(`(() => {
  const view = globalThis.__hmSourceReprintHarness?.view()
  const out = {}
  view?.state.doc.descendants((node) => { if (node.type.name === 'image-block') out[node.attrs.src.split('?')[0]] = node.attrs })
  return out
})()`)

const warnings = (evaluate) => evaluate(`[...document.querySelectorAll('.hm-toast')].map((node) => node.textContent).filter((text) => /不一致|bug/.test(text)).join(' | ')`)

const loaded = (src) => `(() => { const img = [...document.querySelectorAll('.milkdown-image-block img')].find((node) => node.getAttribute('src')?.endsWith('${src}') || node.src.includes('${src}')); return Boolean(img?.naturalWidth && img.parentElement.style.getPropertyValue('--hm-img-w')) })()`

async function dragHandle({ evaluate, send }, src, dy, { holdMs = 0 } = {}) {
  const block = `[...document.querySelectorAll('.milkdown-image-block')].find((node) => node.querySelector('img')?.src.includes('${src}'))`
  await waitFor(evaluate, loaded(src), `${src} loaded`)
  await evaluate(`(${block}).scrollIntoView({ block: 'center' })`)
  await sleep(200)
  const imageBox = await evaluate(`(() => { const r = (${block}).querySelector('img').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  // Hover the image first: the handle shows on hover.
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: imageBox.x, y: imageBox.y, button: 'none' })
  await sleep(300)
  const handle = await evaluate(`(() => { const r = (${block}).querySelector('.image-resize-handle').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  const mouse = (type, y) => send('Input.dispatchMouseEvent', { type, x: handle.x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 })
  await mouse('mousePressed', handle.y)
  // A slow resize: held past the 8 s the press marks as an edit.
  if (holdMs) await sleep(holdMs)
  for (let step = 1; step <= 10; step += 1) {
    await mouse('mouseMoved', handle.y + (dy * step) / 10)
    await sleep(16)
  }
  await mouse('mouseReleased', handle.y + dy)
  await sleep(900)
}

let app = await launch()
try {
  const { evaluate } = app
  await waitFor(evaluate, 'Boolean(globalThis.__hmSourceReprintHarness?.view())', 'editor')
  await waitFor(evaluate, loaded('p.png'), 'first image')
  await sleep(400)

  // 1. A numeric alt text that is not the written ratio stays alt text.
  const opened = await imageAttrs(evaluate)
  assert.deepEqual({ ratio: opened['s.png'].ratio, caption: opened['s.png'].caption, alt: opened['s.png'].alt }, { ratio: 1, caption: '2024', alt: '2024' })

  // 2. Drag each handle: smaller (held 9 s first: the release must still
  // count as an edit), smaller, larger.
  const drags = { 'p.png': -80, 'q.png': -120, 'r.png': 60 }
  for (const [src, dy] of Object.entries(drags)) {
    await dragHandle(app, src, dy, { holdMs: src === 'p.png' ? 9000 : 0 })
    assert.equal(await warnings(evaluate), '', `no sync warning after resizing ${src}`)
    assert.equal(await evaluate('globalThis.__hmLastSyncFailure?.reason ?? null'), null, `no sync failure after resizing ${src}`)
    // Each resize alone makes the tab dirty (the slow one too, before any
    // other edit could carry it along).
    await waitFor(evaluate, `Boolean(document.querySelector('.hm-save-fab'))`, `the resize of ${src} made the tab dirty`, 60)
  }
  const resized = await imageAttrs(evaluate)
  for (const src of Object.keys(drags)) assert.ok(Math.abs(resized[src].ratio - 1) > 0.05, `${src} was resized: ${resized[src].ratio}`)
  assert.ok(resized['p.png'].ratio < 1 && resized['r.png'].ratio > 1, `sizes: ${JSON.stringify(resized)}`)
  const r = (src) => resized[src].ratio.toFixed(2)
  const expected = original
    .replace(lines.bare, `![${r('p.png')}](p.png?x=1\\&y=2)`)
    .replace(lines.alt, `![${r('q.png')}](q.png "描述")`)
    .replace(lines.title, `![${r('r.png')}](r.png "标题")`)
  // The check that failed: the reprint of the opened source against the
  // editor document verifies, with only the image lines changed.
  const reprinted = await evaluate(`(() => { const h = globalThis.__hmSourceReprintHarness; const r = h.reprint(${JSON.stringify(original)}, h.liveDoc()); return { ok: r.ok, verified: r.verified, reason: r.reason, markdown: r.markdown } })()`)
  assert.deepEqual({ ok: reprinted.ok, verified: reprinted.verified, markdown: reprinted.markdown }, { ok: true, verified: true, markdown: expected }, `reprint: ${JSON.stringify(reprinted)}`)

  // 3. The tab is dirty; save: the same bytes on disk and in the source.
  await waitFor(evaluate, `(() => { const b = document.querySelector('.hm-save-fab'); if (!b) return false; b.click(); return true })()`, 'save button (the resize made the tab dirty)')
  await waitFor(evaluate, `!document.querySelector('.hm-save-fab')`, 'saved')
  assert.equal(await readFile(file, 'utf8'), expected, 'file holds the resized images')
  assert.equal(await evaluate('globalThis.__hmSourceReprintHarness.liveSource()'), expected, 'the source after the save')
  assert.equal(await warnings(evaluate), '', 'no warning after the save')

  // 4. The sync report lists the press on the handle (no mouse events follow it).
  await evaluate(`globalThis.__hmSourceReprintHarness.forceSyncFailure('test-forced-failure', ${JSON.stringify(expected)})`)
  await waitFor(evaluate, `Boolean(document.querySelector('.hm-toast-action'))`, 'report toast')
  await evaluate(`document.querySelector('.hm-toast-action').click()`)
  await waitFor(evaluate, `Boolean(document.querySelector('[data-sync-report="toggle"]'))`, 'report dialog')
  await evaluate(`document.querySelector('[data-sync-report="toggle"]').click()`)
  const report = await waitFor(evaluate, `document.querySelector('.hm-sync-report textarea')?.value || ''`, 'report text')
  assert.match(report, /press image-resize-handle/, 'the report records the handle press')

  await stopBuiltElectron(app)
  app = null

  // 5. Cold reopen: same sizes, no ratio caption, not dirty, no warning.
  app = await launch()
  const reopened = app.evaluate
  await waitFor(reopened, 'Boolean(globalThis.__hmSourceReprintHarness?.view())', 'editor after reopen')
  await waitFor(reopened, loaded('p.png'), 'image after reopen')
  await sleep(800)
  const back = await imageAttrs(reopened)
  assert.deepEqual({ ratio: back['p.png'].ratio, caption: back['p.png'].caption, alt: back['p.png'].alt }, { ratio: Number(r('p.png')), caption: '', alt: '' }, 'bare image: size kept, no caption')
  assert.deepEqual({ ratio: back['q.png'].ratio, caption: back['q.png'].caption }, { ratio: Number(r('q.png')), caption: '描述' })
  assert.deepEqual({ ratio: back['r.png'].ratio, caption: back['r.png'].caption }, { ratio: Number(r('r.png')), caption: '标题' })
  assert.deepEqual({ ratio: back['s.png'].ratio, caption: back['s.png'].caption }, { ratio: 1, caption: '2024' })
  const shown = await reopened(`(() => { const img = [...document.querySelectorAll('.milkdown-image-block img')].find((node) => node.src.includes('p.png')); const r = img.getBoundingClientRect(); return { height: r.height, origin: Math.min(img.naturalWidth, img.closest('.milkdown-image-block').getBoundingClientRect().width) * img.naturalHeight / img.naturalWidth } })()`)
  assert.ok(Math.abs(shown.height - shown.origin * Number(r('p.png'))) < 2, `bare image shows at its ratio: ${JSON.stringify(shown)}`)
  assert.equal(await reopened(`Boolean(document.querySelector('.hm-save-fab'))`), false, 'reopened tab is clean')
  assert.equal(await warnings(reopened), '', 'no warning after reopen')
  assert.equal(await readFile(file, 'utf8'), expected, 'reopen wrote nothing')

  console.log(`PASS image resize: bare / alt / titled images resized by the handle (${r('p.png')}, ${r('q.png')}, ${r('r.png')}) sync with no warning, only their lines change, save and cold reopen keep the sizes with no ratio caption; ![2024](…) stays alt text; the report records the handle press`)
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
