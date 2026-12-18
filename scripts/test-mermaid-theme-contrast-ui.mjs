// Mermaid diagrams readable in every theme (user report 2026-12-01: a
// sequence diagram was nearly invisible on a dark theme; "there must be other
// cases too").
//
// Every diagram type Mermaid 11 draws (fixtures/mermaid-theme-contrast.md,
// including AI-style hard-coded `style … fill:#f9f` / classDef colours and a
// diagram that picks its own theme) is audited in every built-in theme, a
// dark custom (Typora-style) theme on the light base and a custom theme that
// names `--mermaid-theme`:
//   1. switching the theme redraws every diagram for the new page colour
//      (data-hm-mermaid-bg = the page behind the editor content);
//   2. every label reaches 4.5:1 against what it is drawn on (or, on a fill
//      no ink reaches 4.5 on, the best near-black / near-white does) — the
//      backdrop found with the browser's own hit-testing
//      (document.elementsFromPoint; what most of five points across the label
//      sit on), not the fixer's geometry;
//   3. every connector (unfilled stroke) and arrowhead reaches 3:1 against
//      the page (grid / tick lines excepted);
//   4. no diagram fails to render, and no label lies outside its diagram
//      (Milkdown's preview sanitizer dropped `dominant-baseline`: a quadrant
//      chart opened from a file drew its title above itself); the forest
//      diagram keeps forest colours;
//   5. a window that opens on a dark theme draws its diagrams dark;
//   6. the lightbox (a click on a diagram; a white box) shows Mermaid's own
//      colours drawn for white, not the copy drawn for the dark page (user
//      report 2026-12-01: light text on the white box).
// SHOTS=<dir> saves a screenshot of every diagram in every look.
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const fixture = new URL('./fixtures/mermaid-theme-contrast.md', import.meta.url)
const expectedDiagrams = ((await readFile(fixture, 'utf8')).match(/^```mermaid$/gm) || []).length
const SHOTS = process.env.SHOTS || ''

const root = await mkdtemp(join(tmpdir(), 'hm-mermaid-contrast-'))
const profileDir = join(root, 'profile')
const doc = join(root, 'mermaid-theme-contrast.md')
await copyFile(fixture, doc)
// Written after launch (the launcher starts from an empty profile).
async function writeThemes() {
  await mkdir(join(profileDir, 'themes'), { recursive: true })
  // A dark Typora-style theme on HorseMD's light base.
  await writeFile(join(profileDir, 'themes', 'test-night.css'), [
    'body { background: #1e1f22; }',
    '#write { background: #1e1f22; color: #d4d4d4; }',
    ''
  ].join('\n'))
  // A theme that names Mermaid's theme (Typora's --mermaid-theme).
  await writeFile(join(profileDir, 'themes', 'test-forest.css'), [
    ':root { --mermaid-theme: forest; }',
    '#write { background: #fbfaf5; color: #2b2b2b; }',
    ''
  ].join('\n'))
}

// HM_MERMAID_LOOKS=light,dark runs only those (quick checks).
const ALL_LOOKS = [
  { theme: 'light' },
  { theme: 'dark' },
  { theme: 'morandi' },
  { theme: 'morandi-rose' },
  { theme: 'morandi-blue' },
  { theme: 'morandi-dark' },
  { theme: 'light', customTheme: 'test-night.css', label: 'custom-night' },
  { theme: 'light', customTheme: 'test-forest.css', label: 'custom-forest' }
]
const ONLY = (process.env.HM_MERMAID_LOOKS || '').split(',').filter(Boolean)
const LOOKS = ONLY.length ? ALL_LOOKS.filter((look) => ONLY.includes(look.label || look.theme)) : ALL_LOOKS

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

const setLook = (app, look) => app.evaluate(`(() => {
  const key = 'horsemd.appearance.v1'
  const cur = JSON.parse(localStorage.getItem(key) || '{}')
  const next = JSON.stringify({ ...cur, theme: ${JSON.stringify(look.theme)}, customTheme: ${JSON.stringify(look.customTheme || null)}, at: Date.now() })
  localStorage.setItem(key, next)
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
})()`)

// In-page helpers, installed once per page load.
const HELPERS = `(() => {
  if (window.__hmMermaidAudit) return true
  const parse = (v) => {
    const s = String(v || '').trim()
    let m = /^rgba?\\(\\s*([\\d.]+)[\\s,]+([\\d.]+)[\\s,]+([\\d.]+)(?:\\s*[,/]\\s*([\\d.]+))?\\s*\\)$/.exec(s)
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : +m[4] }
    m = /^color\\(srgb\\s+([\\d.e+-]+)\\s+([\\d.e+-]+)\\s+([\\d.e+-]+)(?:\\s*[/]\\s*([\\d.]+))?\\s*\\)$/.exec(s)
    if (m) return { r: +m[1] * 255, g: +m[2] * 255, b: +m[3] * 255, a: m[4] == null ? 1 : +m[4] }
    m = /^#([0-9a-f]{6})$/i.exec(s)
    if (m) return { r: parseInt(m[1].slice(0, 2), 16), g: parseInt(m[1].slice(2, 4), 16), b: parseInt(m[1].slice(4, 6), 16), a: 1 }
    return null
  }
  const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 })
  const lum = ({ r, g, b }) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const hex = (c) => '#' + [c.r, c.g, c.b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')
  const alphaChain = (el) => { let a = 1; for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden') return 0; a *= +cs.opacity; if (n.classList?.contains('preview')) break } return a }
  const paint = (el, prop, page) => {
    const cs = getComputedStyle(el)
    const c = parse(cs[prop]); if (!c) return null
    const own = prop === 'fill' ? +cs.fillOpacity : prop === 'stroke' ? +cs.strokeOpacity : 1
    const a = c.a * own * alphaChain(el)
    return { color: over({ ...c, a }, page), alpha: a }
  }
  const pageBehind = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a >= 0.5) return c }
    return { r: 255, g: 255, b: 255, a: 1 }
  }
  const content = () => [...document.querySelectorAll('.milkdown .ProseMirror')].find((el) => el.offsetParent)
  // The visible editor only (the welcome document is another mounted tab).
  const blocks = () => [...(content() || document).querySelectorAll('.milkdown-code-block')].filter((b) => b.querySelector('.preview > svg[id^="hm-mermaid-"], .preview .hm-mermaid-error, .preview .hm-mermaid-hint'))
  const SHAPE = /^(rect|circle|ellipse|polygon|path|polyline)$/i
  window.__hmMermaidAudit = {
    expectedBg: () => hex(pageBehind(content())),
    state: () => blocks().map((b) => {
      const svg = b.querySelector('.preview > svg[id^="hm-mermaid-"]')
      return { lang: b.querySelector('.language-button')?.textContent?.trim() || '', head: b.querySelector('.cm-line')?.textContent?.slice(0, 40) || '', svg: !!svg, bg: svg?.getAttribute('data-hm-mermaid-bg') || null, error: b.querySelector('.hm-mermaid-error')?.textContent?.slice(0, 160) || null, hint: !!b.querySelector('.hm-mermaid-hint') }
    }),
    audit(index) {
      const block = blocks()[index]
      const svg = block?.querySelector('.preview > svg[id^="hm-mermaid-"]')
      if (!svg) return { missing: true }
      return this.auditSvg(svg)
    },
    // The lightbox's diagram (.hm-lightbox-svg, a white box).
    lightbox() {
      const svg = document.querySelector('.hm-image-lightbox .hm-lightbox-svg svg')
      if (!svg) return { missing: true }
      // Its fade-in is an animation (hidden test windows may not run it).
      document.querySelector('.hm-image-lightbox').style.animation = 'none'
      return { bg: svg.getAttribute('data-hm-mermaid-bg'), ...this.auditSvg(svg) }
    },
    auditSvg(svg) {
      const page = pageBehind(svg.parentElement)
      const out = { labels: 0, connectors: 0, bad: [] }
      const box = svg.getBoundingClientRect()
      const labels = []
      svg.querySelectorAll('text').forEach((el) => { if (!el.closest('defs, marker') && el.textContent.trim()) labels.push({ el, html: false }) })
      svg.querySelectorAll('foreignObject *').forEach((el) => { if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) labels.push({ el, html: true }) })
      for (const { el, html } of labels) {
        const own = paint(el, html ? 'color' : 'fill', page)
        if (!own || own.alpha < 0.05) continue
        const r = el.getBoundingClientRect()
        if (r.width < 1 || r.height < 1) continue
        const x = r.left + r.width / 2, y = r.top + r.height / 2
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue
        out.labels++
        // Inside the diagram (a label drawn above / beside it is cut off).
        if (r.top < box.top - 2 || r.bottom > box.bottom + 2 || r.left < box.left - 2 || r.right > box.right + 2) {
          out.bad.push({ kind: 'outside', text: el.textContent.trim().slice(0, 30), label: [r.left, r.top, r.right, r.bottom].map(Math.round), svg: [box.left, box.top, box.right, box.bottom].map(Math.round) })
        }
        // What most of the label sits on: five points, majority.
        const points = [[x, y], [r.left + r.width * 0.25, y], [r.left + r.width * 0.75, y], [x, r.top + r.height * 0.3], [x, r.top + r.height * 0.7]]
        const under = ([px, py]) => {
        let backdrop = null
        for (const hit of document.elementsFromPoint(px, py)) {
          if (hit === el || el.contains(hit)) continue
          if (hit.contains(el)) { // an ancestor: only an HTML box with its own background counts
            if (hit.namespaceURI === 'http://www.w3.org/1999/xhtml') { const bg = paint(hit, 'backgroundColor', page); if (bg && bg.alpha >= 0.35) { backdrop = bg.color; break } }
            if (hit === svg) break
            continue
          }
          if (hit.namespaceURI === 'http://www.w3.org/1999/xhtml') {
            if (!svg.contains(hit)) break
            const bg = paint(hit, 'backgroundColor', page); if (bg && bg.alpha >= 0.35) { backdrop = bg.color; break }
            continue
          }
          if (!SHAPE.test(hit.tagName)) continue
          // Painted before the label (under it); a shape drawn over the
          // label is occlusion, not its backdrop.
          const anchor = html ? el.closest('foreignObject') || el : el
          if (!(hit.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING)) continue
          const fill = paint(hit, 'fill', page)
          if (fill && fill.alpha >= 0.35) { backdrop = fill.color; break }
        }
        return backdrop || page
        }
        const seen = new Map()
        for (const c of points.map(under)) { const k = hex(c); seen.set(k, { c, n: (seen.get(k)?.n || 0) + 1 }) }
        const backdrop = [...seen.values()].sort((a, b) => b.n - a.n)[0].c
        const cr = ratio(own.color, backdrop)
        // 4.5:1, or the best any ink reaches on a fill nothing reads 4.5 on
        // (forest's pure-red critical task: near-black gives 4.31).
        const best = Math.max(ratio({ r: 27, g: 27, b: 27, a: 1 }, backdrop), ratio({ r: 247, g: 247, b: 247, a: 1 }, backdrop))
        if (cr < Math.min(4.5, best) - 0.01) out.bad.push({ kind: 'label', text: el.textContent.trim().slice(0, 30), color: hex(own.color), on: hex(backdrop), ratio: +cr.toFixed(2) })
      }
      svg.querySelectorAll('path, line, polyline').forEach((el) => {
        if (el.closest('defs, marker')) return
        const fill = paint(el, 'fill', page); if (fill && fill.alpha >= 0.35) return
        const stroke = paint(el, 'stroke', page); if (!stroke || stroke.alpha < 0.05) return
        if (!(parseFloat(getComputedStyle(el).strokeWidth) > 0)) return
        let chain = ''; for (let n = el; n && n !== svg; n = n.parentElement) chain += ' ' + (n.getAttribute('class') || '') + ' ' + (n.id || '')
        if (/\\b(grid|tick|domain|radarGraticule|graticule)\\b/i.test(chain)) return
        out.connectors++
        const cr = ratio(stroke.color, page)
        if (cr < 3) out.bad.push({ kind: 'connector', cls: chain.trim().slice(0, 60), color: hex(stroke.color), on: hex(page), ratio: +cr.toFixed(2) })
      })
      svg.querySelectorAll('marker *').forEach((el) => {
        if (!/^(path|polygon|circle|rect|line|polyline|ellipse)$/i.test(el.tagName)) return
        for (const prop of ['fill', 'stroke']) {
          const p = paint(el, prop, page); if (!p || p.alpha < 0.05) continue
          const cr = ratio(p.color, page)
          if (cr < 3) out.bad.push({ kind: 'marker', id: el.closest('marker').id, prop, color: hex(p.color), on: hex(page), ratio: +cr.toFixed(2) })
        }
      })
      return out
    },
    // Centre of the diagram on screen (after scrollTo), for a real click.
    centre(index) { const svg = blocks()[index]?.querySelector('.preview > svg[id^="hm-mermaid-"]'); const r = svg?.getBoundingClientRect(); if (!r) return null; const top = Math.max(0, r.top), bottom = Math.min(innerHeight, r.bottom); return { x: r.left + r.width / 2, y: (top + bottom) / 2 } },
    scrollTo(index) { const b = blocks()[index]; b?.scrollIntoView({ block: 'start' }); const r = b?.querySelector('.preview')?.getBoundingClientRect(); return r ? { x: Math.max(0, r.left), y: Math.max(0, r.top), width: Math.min(r.width, innerWidth - Math.max(0, r.left)), height: Math.min(r.height, innerHeight - Math.max(0, r.top)) } : null },
    styleText: (index) => blocks()[index]?.querySelector('.preview > svg style')?.textContent || ''
  }
  return true
})()`

async function auditAll(app, label) {
  await app.evaluate(HELPERS)
  const expectedBg = await app.evaluate('window.__hmMermaidAudit.expectedBg()')
  await waitFor(async () => {
    const state = await app.evaluate('window.__hmMermaidAudit.state()')
    const done = state.length === expectedDiagrams && state.every((s) => s.error || (s.svg && s.bg === expectedBg))
    return done ? state : { ok: false, expectedBg, count: state.length, pending: state.filter((s) => !(s.error || (s.svg && s.bg === expectedBg))).map((s) => ({ head: s.head, bg: s.bg, svg: s.svg, hint: s.hint })) }
  }, `${label}: every diagram drawn for page ${expectedBg}`, 60000)
  const state = await app.evaluate('window.__hmMermaidAudit.state()')
  const errors = state.map((s, i) => s.error && `#${i}: ${s.error}`).filter(Boolean)
  assert.deepEqual(errors, [], `${label}: diagrams that failed to render`)
  const failures = []
  let labels = 0
  let connectors = 0
  for (let i = 0; i < state.length; i++) {
    const clip = await app.evaluate(`window.__hmMermaidAudit.scrollTo(${i})`)
    await sleep(120)
    const result = await app.evaluate(`window.__hmMermaidAudit.audit(${i})`)
    labels += result.labels
    connectors += result.connectors
    for (const bad of result.bad) failures.push({ diagram: i, ...bad })
    if (SHOTS && clip && clip.width > 0 && clip.height > 0) {
      const shot = await app.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })
      await writeFile(join(SHOTS, `${label}-${String(i).padStart(2, '0')}.png`), Buffer.from(shot.data ?? shot.result?.data ?? '', 'base64'))
    }
  }
  return { expectedBg, labels, connectors, failures }
}

let app = await launchBuiltElectron({ profileDir, port: 29900 + (process.pid % 90), appArgs: [doc, '--horsemd-input-trace'] })
try {
  await app.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(() => app.evaluate(`[...document.querySelectorAll('.milkdown .ProseMirror')].some((el) => el.offsetParent)`), 'editor')
  await writeThemes()
  const all = []
  const seenBg = new Set()
  for (const look of LOOKS) {
    const label = look.label || look.theme
    await setLook(app, look)
    await sleep(400)
    const result = await auditAll(app, label)
    seenBg.add(result.expectedBg)
    if (look.customTheme) {
      assert.ok(await app.evaluate(`Boolean(document.getElementById('hm-custom-theme')?.textContent)`), `${label}: the custom theme is applied`)
    }
    if (label === 'custom-night') assert.equal(result.expectedBg, '#1e1f22', 'custom-night: the dark page of the custom theme')
    if (label === 'custom-forest') assert.equal(result.expectedBg, '#fbfaf5', 'custom-forest: the custom theme page')
    all.push({ label, ...result })
    console.log(`  ${result.failures.length ? '✗' : '✓'} ${label} (page ${result.expectedBg}): ${result.labels} labels, ${result.connectors} connectors${result.failures.length ? `, ${result.failures.length} below contrast` : ''}`)
    if (label === 'custom-forest') {
      // Typora's --mermaid-theme: every diagram in forest colours (#cde498
      // nodes), the flowchart included.
      assert.match(await app.evaluate(`window.__hmMermaidAudit.styleText(2)`), /cde498/i, '--mermaid-theme: forest applied')
    }
    if (label === 'light') {
      // The diagram that names its own theme keeps forest on a built-in theme too.
      const idx = (await app.evaluate('window.__hmMermaidAudit.state()')).length - 1
      assert.match(await app.evaluate(`window.__hmMermaidAudit.styleText(${idx})`), /cde498/i, '%%{init theme}%% kept')
    }
  }
  assert.ok(seenBg.size >= LOOKS.length, `each look redrew for its own page colour: ${[...seenBg]}`)
  const failures = all.flatMap((r) => r.failures.map((f) => ({ look: r.label, ...f })))
  if (SHOTS) await writeFile(join(SHOTS, 'failures.json'), JSON.stringify(failures, null, 1))
  assert.deepEqual(failures, [], 'labels / connectors below contrast')

  // A window that opens on a dark theme draws its diagrams dark.
  await setLook(app, { theme: 'dark' })
  await sleep(600)
  await app.evaluate('location.reload()').catch(() => {})
  await sleep(1500)
  await waitFor(() => app.evaluate(`[...document.querySelectorAll('.milkdown .ProseMirror')].some((el) => el.offsetParent)`).catch(() => false), 'editor after reload')
  const reopened = await auditAll(app, 'reopened-dark')
  assert.deepEqual(reopened.failures, [], 'reopened on the dark theme')
  assert.ok(reopened.expectedBg !== all[0].expectedBg, 'reopened on a dark page')
  console.log(`  ✓ reopened on the dark theme: drawn for ${reopened.expectedBg}`)

  // The lightbox on the dark theme: every diagram, opened by a real click.
  const boxFailures = []
  let boxLabels = 0
  let slowest = 0
  for (let i = 0; i < expectedDiagrams; i++) {
    await app.evaluate(`window.__hmMermaidAudit.scrollTo(${i})`)
    await sleep(150)
    const at = await app.evaluate(`window.__hmMermaidAudit.centre(${i})`)
    assert.ok(at, `diagram ${i} on screen`)
    const started = Date.now()
    for (const type of ['mousePressed', 'mouseReleased']) {
      await app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 })
    }
    await waitFor(() => app.evaluate(`Boolean(document.querySelector('.hm-image-lightbox .hm-lightbox-svg svg'))`), `diagram ${i}: lightbox opened`, 10000)
    slowest = Math.max(slowest, Date.now() - started)
    await sleep(200)
    const result = await app.evaluate('window.__hmMermaidAudit.lightbox()')
    boxLabels += result.labels
    if (result.bg !== '#ffffff') boxFailures.push({ diagram: i, kind: 'drawn-for', bg: result.bg })
    if (!(result.labels > 0)) boxFailures.push({ diagram: i, kind: 'no-labels-found' })
    for (const bad of result.bad || []) boxFailures.push({ diagram: i, ...bad })
    if (SHOTS) {
      const shot = await app.send('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(SHOTS, `lightbox-dark-${String(i).padStart(2, '0')}.png`), Buffer.from(shot.data ?? shot.result?.data ?? '', 'base64'))
    }
    await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await waitFor(() => app.evaluate(`!document.querySelector('.hm-image-lightbox')`), `diagram ${i}: lightbox closed`, 5000)
  }
  if (SHOTS) await writeFile(join(SHOTS, 'lightbox-failures.json'), JSON.stringify(boxFailures, null, 1))
  assert.deepEqual(boxFailures, [], 'lightbox on the dark theme: Mermaid colours drawn for white, every label readable')
  console.log(`  ✓ lightbox on the dark theme: ${expectedDiagrams} diagrams drawn for white, ${boxLabels} labels readable; slowest open ${slowest} ms`)
} finally {
  await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
console.log(`PASS mermaid theme contrast: ${expectedDiagrams} diagrams × ${LOOKS.length} looks redraw on theme change; labels ≥ 4.5:1 on what they sit on, connectors / arrowheads ≥ 3:1; own-theme diagrams kept; a dark window opens dark; the lightbox shows Mermaid's own colours on white`)
