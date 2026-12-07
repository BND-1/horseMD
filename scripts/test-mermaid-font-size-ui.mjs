// Mermaid labels keep the size Mermaid measured them at (#192: with the
// document font at 20 px every flowchart label was cut off — `k3` showed as
// `k=`).
//
// Mermaid lays a diagram out in its own container in <body>: each HTML label
// (a <foreignObject> holding a div / span / <p>) gets a box exactly as large
// as its text measured there. Shown in the editor, the same SVG sits inside
// `.milkdown .ProseMirror`, so any editor rule that reaches those elements
// (the document `p` font size and margin, the editor line height, a custom
// theme's `#write p`) draws the text at another size than its box.
//
// For every diagram type in fixtures/mermaid-theme-contrast.md (+ #192's
// flowchart) the test copies the editor's SVG into <body> (Mermaid's own
// measuring context) and compares every label element's text metrics in the
// two places — any difference is an editor style leaking into the diagram —
// and checks that no label overflows its box more in the editor than in the
// copy. Runs with the default settings, with the largest font / line height /
// paragraph spacing, and with a Typora-style custom theme that styles
// paragraphs, spans and the writing area.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const fixture = await readFile(new URL('./fixtures/mermaid-theme-contrast.md', import.meta.url), 'utf8')
const issue192 = [
  '```mermaid',
  'flowchart TD',
  '    k5["k5"] --> k2["k2"]',
  '    k2 --> k3["k3"]',
  '    k3 --> d2["d2"]',
  '    d2 --> d0["d0 **粗体** `code`"]',
  '```',
  ''
].join('\n')
const source = `${fixture.trimEnd()}\n\n## #192\n\n${issue192}`
const expectedDiagrams = (source.match(/^```mermaid$/gm) || []).length

const root = await mkdtemp(join(tmpdir(), 'hm-mermaid-font-size-'))
const profileDir = join(root, 'profile')
const doc = join(root, 'mermaid-font-size.md')
await writeFile(doc, source)

async function waitFor(check, label, timeout = 30000) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    last = await check()
    if (last && last.ok !== false) return last
    await sleep(150)
  }
  throw new Error(`timed out: ${label} ${JSON.stringify(last)?.slice(0, 600)}`)
}

const storageSet = (key, patch) => `(() => {
  const key = ${JSON.stringify(key)}
  const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), ...${JSON.stringify(patch)} })
  localStorage.setItem(key, next)
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
})()`

const HELPERS = `(() => {
  if (window.__hmMermaidFont) return true
  const content = () => [...document.querySelectorAll('.milkdown .ProseMirror')].find((el) => el.offsetParent)
  const blocks = () => [...(content() || document).querySelectorAll('.milkdown-code-block')].filter((b) => b.querySelector('.preview > svg[id^="hm-mermaid-"], .preview .hm-mermaid-error'))
  const PROPS = ['fontSize', 'fontFamily', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textTransform', 'whiteSpace',
    'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'display']
  // Label elements: everything inside a foreignObject, SVG text.
  const labelEls = (svg) => [...svg.querySelectorAll('foreignObject *, text, tspan')].filter((el) => !el.closest('defs, marker'))
  const metrics = (el) => { const cs = getComputedStyle(el); return Object.fromEntries(PROPS.map((p) => [p, cs[p]])) }
  const overflow = (svg) => [...svg.querySelectorAll('foreignObject')].map((fo) => {
    const box = fo.getBoundingClientRect()
    let right = 0, bottom = 0
    fo.querySelectorAll('*').forEach((el) => {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return
      const range = document.createRange(); range.selectNodeContents(el)
      for (const r of range.getClientRects()) { right = Math.max(right, r.right - box.right); bottom = Math.max(bottom, r.bottom - box.bottom) }
    })
    return { text: fo.textContent.trim().slice(0, 24), right: +right.toFixed(2), bottom: +bottom.toFixed(2) }
  })
  window.__hmMermaidFont = {
    count: () => blocks().length,
    state: () => blocks().map((b) => ({ svg: !!b.querySelector('.preview > svg[id^="hm-mermaid-"]'), error: b.querySelector('.hm-mermaid-error')?.textContent?.slice(0, 120) || null })),
    editorFont: () => getComputedStyle(content().querySelector('p') || content()).fontSize,
    audit(index) {
      const block = blocks()[index]
      block.scrollIntoView({ block: 'start' })
      const svg = block.querySelector('.preview > svg[id^="hm-mermaid-"]')
      if (!svg) return { missing: true }
      // Mermaid's measuring context: a container in <body>.
      const host = document.createElement('div')
      host.style.cssText = 'position:absolute;left:0;top:0;visibility:visible;'
      const copy = svg.cloneNode(true)
      host.appendChild(copy)
      document.body.appendChild(host)
      try {
        // Same size on screen, so overflow in px compares directly.
        copy.style.width = svg.getBoundingClientRect().width + 'px'
        copy.style.maxWidth = 'none'
        const a = labelEls(svg), b = labelEls(copy)
        const leaks = []
        a.forEach((el, i) => {
          const ma = metrics(el), mb = metrics(b[i])
          // SVG text is laid out by its x / y / dy: line height does not
          // move it (it only matters inside a foreignObject).
          const svgText = el.namespaceURI === 'http://www.w3.org/2000/svg'
          for (const p of PROPS) if (ma[p] !== mb[p] && !(svgText && p === 'lineHeight')) leaks.push({ el: el.tagName.toLowerCase() + (el.getAttribute('class') ? '.' + el.getAttribute('class').split(/\\s+/)[0] : ''), prop: p, editor: ma[p], body: mb[p], text: el.textContent.trim().slice(0, 20) })
        })
        const oa = overflow(svg), ob = overflow(copy)
        const clipped = oa.map((o, i) => ({ ...o, bodyRight: ob[i].right, bodyBottom: ob[i].bottom }))
          .filter((o) => o.right > o.bodyRight + 0.75 || o.bottom > o.bodyBottom + 0.75)
        return { labels: a.length, leaks, clipped, head: block.querySelector('.cm-line')?.textContent?.slice(0, 30) || '' }
      } finally {
        host.remove()
      }
    }
  }
  return true
})()`

async function auditAll(app, label) {
  await app.evaluate(HELPERS)
  await waitFor(async () => {
    const state = await app.evaluate('window.__hmMermaidFont.state()')
    return state.length === expectedDiagrams && state.every((s) => s.svg || s.error) ? state : { ok: false, count: state.length, pending: state.filter((s) => !(s.svg || s.error)).length }
  }, `${label}: every diagram drawn`, 60000)
  const state = await app.evaluate('window.__hmMermaidFont.state()')
  assert.deepEqual(state.map((s, i) => s.error && `#${i}: ${s.error}`).filter(Boolean), [], `${label}: diagrams that failed to render`)
  const failures = []
  let labels = 0
  for (let i = 0; i < state.length; i++) {
    const result = await app.evaluate(`window.__hmMermaidFont.audit(${i})`)
    labels += result.labels
    // One line per leaking property per diagram is enough to read.
    const seen = new Set()
    for (const leak of result.leaks) {
      const k = `${leak.el} ${leak.prop}`
      if (seen.has(k)) continue
      seen.add(k)
      failures.push({ diagram: i, head: result.head, kind: 'leak', ...leak })
    }
    for (const clip of result.clipped) failures.push({ diagram: i, head: result.head, kind: 'clipped', ...clip })
  }
  const editorFont = await app.evaluate('window.__hmMermaidFont.editorFont()')
  console.log(`  ${failures.length ? '✗' : '✓'} ${label} (document text ${editorFont}): ${state.length} diagrams, ${labels} label elements${failures.length ? `, ${failures.length} problems` : ''}`)
  return { label, editorFont, failures }
}

const app = await launchBuiltElectron({ profileDir, port: 29700 + (process.pid % 90), appArgs: [doc, '--horsemd-input-trace'] })
const results = []
try {
  await app.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(() => app.evaluate(`[...document.querySelectorAll('.milkdown .ProseMirror')].some((el) => el.offsetParent)`), 'editor')

  results.push(await auditAll(app, 'default settings'))

  await app.evaluate(storageSet('horsemd.settings.v1', { fontSize: 24, lineHeight: 2.4, paragraphSpacing: 2 }))
  await waitFor(() => app.evaluate(`window.__hmMermaidFont.editorFont() === '24px'`), 'document font 24 px')
  results.push(await auditAll(app, 'font 24 / line height 2.4 / spacing 2'))

  // A Typora-style theme (#write / bare selectors, as user themes write them).
  await mkdir(join(profileDir, 'themes'), { recursive: true })
  await writeFile(join(profileDir, 'themes', 'test-typo.css'), [
    '#write { line-height: 2.1; letter-spacing: 0.04em; word-spacing: 0.1em; }',
    '#write p { font-size: 19px; margin: 1.4em 0; line-height: 2.2; font-family: Georgia, serif; }',
    'p, span, div { letter-spacing: 0.05em; }',
    'strong { font-weight: 900; letter-spacing: 0.1em; }',
    'code { font-size: 0.8em; padding: 2px 6px; }',
    ''
  ].join('\n'))
  await app.evaluate(storageSet('horsemd.appearance.v1', { theme: 'light', customTheme: 'test-typo.css', at: Date.now() }))
  await waitFor(() => app.evaluate(`Boolean(document.getElementById('hm-custom-theme')?.textContent)`), 'custom theme applied')
  await sleep(600)
  results.push(await auditAll(app, 'custom theme + font 24'))

  const failures = results.flatMap((r) => r.failures.map((f) => ({ run: r.label, ...f })))
  // REPORT=<file> writes every problem (the console gets the first 40).
  if (process.env.REPORT) await writeFile(process.env.REPORT, JSON.stringify(failures, null, 1))
  if (failures.length) console.log(JSON.stringify(failures.slice(0, 40), null, 1))
  assert.deepEqual(failures, [], 'Mermaid labels drawn with other text metrics than Mermaid measured')
  console.log('mermaid font size ui: ok')
} finally {
  await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
