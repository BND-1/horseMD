// #140: the heading the caret is in shows「H1」…「H6」 in the leading gutter.
// The first try (removed in 0.6.5) trailed behind scrolling, covered the
// block handle and labelled every paragraph; this test holds the placement:
// for every heading kind (H1–H6, a three-line heading, one inside a list item,
// a quote and an ordered list, an empty title) in 6 built-in and 3 custom
// themes, by real clicks: one badge, the right level, centred on the FIRST
// line, right of nothing it could cover (inside the window, left of the text,
// clear of a theme's heading number), still in place right after a scroll, a
// font-size change and a fold above; hidden on paragraphs, on blur, in
// reading mode and with the setting off; it steps aside for the block handle;
// the document is never dirtied. SHOTS=<dir> keeps a picture per theme.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey, typeTextLikeUser, MOD_MODIFIER } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-heading-level-'))
const profileDir = join(root, 'profile')
await mkdir(join(profileDir, 'themes'), { recursive: true })
await writeFile(join(profileDir, 'themes', 'one-dark.css'), ':root { --bg-color: #282c34; --text-color: #abb2bf; }\nhtml, body { background: var(--bg-color); color: var(--text-color); }\n#write { color: var(--text-color); }\n')
// A Typora-style theme: its own #write padding, numbered headings (an
// inline ::before) and a span rule that must not reach the badge.
await writeFile(join(profileDir, 'themes', 'numbered.css'), [
  'body { background: #fbf8f1; color: #3a3328; counter-reset: h2; }',
  '#write { max-width: 860px; padding: 30px 40px; color: #3a3328; font-family: Georgia, serif; }',
  '#write h2 { counter-increment: h2; border-bottom: 1px solid #d9cdb4; }',
  '#write h2::before { content: counter(h2) ". "; color: #b5651d; }',
  'span { color: red !important; font-size: 30px !important; }'
].join('\n'))
await writeFile(join(profileDir, 'themes', 'paper.css'), 'body { background: #f7f3e8; color: #2f2a22; }\n#write { color: #2f2a22; }\n')

const file = join(root, 'levels.md')
const long = '一个很长很长的二级标题，'.repeat(9)
const source = [
  '# 一级标题', '', '正文段落，光标在这里时不显示级别。', '',
  '## 二级标题 **加粗** 和 `代码`', '', '### 三级标题', '', '#### 四级标题', '', '##### 五级标题', '', '###### 六级标题', '',
  `## ${long}`, '',
  '- ## 列表里的标题', '- 普通项', '',
  '> ### 引用里的标题', '>', '> 引用正文', '',
  '1. 有序项', '', '   #### 嵌套在有序列表里', '',
  ...Array.from({ length: 30 }, (_, i) => `填充段落 ${i + 1}，让文档可以滚动。`).flatMap((line) => [line, '']),
  '# 第二章', '', '最后一段。', ''
].join('\n')
await writeFile(file, source)

const LOOKS = [
  ...['light', 'dark', 'morandi', 'morandi-rose', 'morandi-blue', 'morandi-dark'].map((theme) => ({ theme, label: theme })),
  { theme: 'light', customTheme: 'one-dark.css', label: 'one-dark' },
  { theme: 'light', customTheme: 'numbered.css', label: 'numbered' },
  { theme: 'dark', customTheme: 'paper.css', label: 'paper-on-dark' }
].filter((look) => !process.env.LOOKS || process.env.LOOKS.split(',').includes(look.label))

const editor = "[...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)"
const app = await launchBuiltElectron({ profileDir, port: 28400 + (process.pid % 300), appArgs: [file], cleanProfile: false })
const { evaluate, send } = app
const until = async (expr, message, attempts = 100) => {
  for (let i = 0; i < attempts; i += 1) { if (await evaluate(expr)) return; await sleep(50) }
  throw new Error(message)
}
const setStored = (key, patch) => evaluate(`(() => {
  const key = ${JSON.stringify(key)}
  const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), ...${JSON.stringify(patch)}, at: Date.now() })
  localStorage.setItem(key, next)
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
  return true
})()`)
const click = async ({ x, y }) => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  await sleep(120)
}
// A point on the n-th match's text (a fraction along its first line).
const pointIn = (selector, index = 0, along = 0.5) => evaluate(`(() => {
  const el = [...(${editor}).querySelectorAll(${JSON.stringify(selector)})][${index}]
  el.scrollIntoView({ block: 'center' })
  const range = document.createRange(); range.selectNodeContents(el)
  const r = [...range.getClientRects()].find((rect) => rect.width > 4) || el.getBoundingClientRect()
  return { x: r.left + Math.max(2, Math.min(r.width - 2, r.width * ${along})), y: r.top + r.height / 2 }
})()`)

// Everything the checks need, measured in one go.
const measure = () => evaluate(`(() => {
  const view = ${editor}
  const badges = [...document.querySelectorAll('.hm-level-badge')].filter((b) => !b.hidden && b.offsetParent && parseFloat(getComputedStyle(b).opacity) > 0.5)
  const sel = getSelection()
  let h = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)
  h = h && h.closest('h1, h2, h3, h4, h5, h6')
  const out = { count: badges.length, dirty: Boolean(document.querySelector('.tab.active .tab-close.dirty')) }
  if (!badges.length) return out
  const b = badges[0], br = b.getBoundingClientRect(), cs = getComputedStyle(b)
  out.text = b.textContent; out.badge = { left: br.left, right: br.right, top: br.top, bottom: br.bottom }
  out.font = cs.fontSize; out.colour = cs.color
  if (!h) return out
  out.level = Number(h.tagName[1])
  const range = document.createRange(); range.selectNodeContents(h)
  const rects = [...range.getClientRects()].filter((r) => r.width || r.height)
  const box = h.getBoundingClientRect()
  const first = rects.length ? rects.reduce((a, r) => (r.top < a.top - 1 ? r : a)) : null
  // The first line: every rect on the topmost line (an inline code box is taller).
  const line = first ? rects.filter((r) => Math.abs(r.top + r.height / 2 - (first.top + first.height / 2)) < first.height / 2) : []
  const caret = sel.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null
  // The line's middle = the middle of its first character (what the eye
  // reads; an inline code chip's padded box is taller than the line).
  const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.data.trim() && !n.parentElement.closest('code') ? 1 : 3) })
  const firstText = walker.nextNode()
  let glyph = null
  if (firstText) { const g = document.createRange(); g.setStart(firstText, 0); g.setEnd(firstText, 1); glyph = g.getBoundingClientRect() }
  out.lineMid = glyph && glyph.height ? glyph.top + glyph.height / 2 : (caret && caret.height ? caret.top + caret.height / 2 : box.top + box.height / 2)
  out.textLeft = Math.min(box.left, ...line.map((r) => r.left))
  let block = h; while (block.parentElement && block.parentElement !== view) block = block.parentElement
  out.blockLeft = block.getBoundingClientRect().left
  const ps = getComputedStyle(h, '::before')
  out.beforeContent = ps.content
  out.scrollLeft = view.closest('.editor-scroll').getBoundingClientRect().left
  out.lines = new Set(rects.map((r) => Math.round(r.top))).size
  let page = null
  for (let n = view; n; n = n.parentElement) { const m = getComputedStyle(n).backgroundColor.match(/[\\d.]+/g); if (m && (m[3] === undefined || Number(m[3]) > 0.99)) { page = m.slice(0, 3).map(Number); break } }
  page = page || [255, 255, 255]
  out.page = page.join(",")
  // rgb(…) in 0–255, color(srgb …) in 0–1 (what color-mix gives).
  const raw = cs.color.match(/[\\d.]+/g).map(Number)
  const srgb = cs.color.startsWith('color(')
  const fg = [...raw.slice(0, 3).map((v) => (srgb ? v * 255 : v)), raw[3]]
  const a = fg[3] === undefined ? 1 : fg[3]
  const mix = fg.slice(0, 3).map((c, i) => c * a + page[i] * (1 - a))
  const lum = (c) => { const [r, g, bl] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl }
  const [l1, l2] = [lum(mix), lum(page)].sort((x, y) => y - x)
  out.contrast = Math.round((l1 + 0.05) / (l2 + 0.05) * 100) / 100
  return out
})()`)

const expectBadge = (m, level, where) => {
  assert.equal(m.count, 1, `${where}: one badge (got ${m.count})`)
  assert.equal(m.text, `H${level}`, `${where}: label`)
  assert.equal(m.level, level, `${where}: the caret is in an H${level}`)
  assert.ok(Math.abs((m.badge.top + m.badge.bottom) / 2 - m.lineMid) <= 1.5, `${where}: centred on the first line (badge ${((m.badge.top + m.badge.bottom) / 2).toFixed(1)}, line ${m.lineMid.toFixed(1)})`)
  assert.ok(m.badge.right <= m.blockLeft - 6 && m.badge.right >= m.blockLeft - 12, `${where}: just left of its block (badge right ${m.badge.right}, block ${m.blockLeft})`)
  assert.ok(m.badge.right <= m.textLeft - 4, `${where}: left of the text (badge right ${m.badge.right}, text ${m.textLeft})`)
  assert.ok(m.badge.left >= m.scrollLeft, `${where}: inside the editor pane (badge left ${m.badge.left}, pane ${m.scrollLeft})`)
  assert.ok(m.contrast >= 3, `${where}: readable (contrast ${m.contrast}, ${m.colour} on ${m.page})`)
  assert.equal(m.dirty, false, `${where}: the document stays clean`)
}

// A hidden test window on Windows draws about one frame a second: wait for
// the end state instead of a fixed delay.
const expectBadgeSoon = async (level, where) => {
  let last
  for (let i = 0; i < 60; i += 1) {
    const m = await measure()
    try { expectBadge(m, level, where); return m } catch (error) { last = error }
    await sleep(100)
  }
  throw last
}
const expectNoneSoon = async (where) => {
  let m
  for (let i = 0; i < 60; i += 1) { m = await measure(); if (m.count === 0) return m; await sleep(100) }
  assert.equal(m.count, 0, where)
}
const expectTextSoon = async (text, where) => {
  let m
  for (let i = 0; i < 60; i += 1) { m = await measure(); if (m.count === 1 && m.text === text) return m; await sleep(100) }
  assert.equal(m.text, text, where)
}

const HEADINGS = [
  ['h1', 0, 1, 'H1'], ['h2', 0, 2, 'H2 with bold + code'], ['h3', 0, 3, 'H3'], ['h4', 0, 4, 'H4'], ['h5', 0, 5, 'H5'], ['h6', 0, 6, 'H6'],
  ['h2', 1, 2, 'three-line H2'], ['li h2', 0, 2, 'H2 in a list item'], ['blockquote h3', 0, 3, 'H3 in a quote'], ['ol h4', 0, 4, 'H4 in an ordered list']
]
let checked = 0
try {
  await until(`Boolean((${editor})?.querySelector('h6'))`, 'editor')
  for (const look of LOOKS) {
    await setStored('horsemd.appearance.v1', { theme: look.theme, customTheme: look.customTheme || null })
    await until(`document.body.classList.contains('hm-has-custom-theme') === ${Boolean(look.customTheme)}`, `${look.label} not applied`)
    await sleep(250)
    for (const [selector, index, level, name] of HEADINGS) {
      // Click at the end, the start and the middle: the badge never moves.
      const where = `${look.label} / ${name}`
      for (const along of [0.95, 0.05, 0.5]) {
        await click(await pointIn(selector, index, along))
        await expectBadgeSoon(level, `${where} (click at ${along})`)
        checked += 1
      }
      if (name === 'three-line H2') assert.ok((await measure()).lines >= 3, 'the long heading wraps')
    }
    if (look.label === 'numbered') {
      await click(await pointIn('h2', 0, 0.5))
      const m = await expectBadgeSoon(2, 'numbered H2')
      assert.match(m.beforeContent, /counter|\d/, 'the theme numbers its H2')
      assert.equal(m.font, '10.5px', "a theme's span rule does not reach the badge")
    }
    // A paragraph has none.
    await click(await pointIn('p', 0, 0.5))
    await expectNoneSoon(`${look.label}: none on a paragraph`)
    if (process.env.SHOTS) {
      await click(await pointIn('h2', 0, 0.6))
      await evaluate(`(${editor}).querySelector('h1').scrollIntoView({ block: 'start' })`)
      await sleep(150)
      const shot = await send('Page.captureScreenshot', { format: 'png' })
      await mkdir(process.env.SHOTS, { recursive: true })
      await writeFile(join(process.env.SHOTS, `${look.label}.png`), Buffer.from(shot.data ?? shot.result?.data, 'base64'))
      await click(await pointIn('blockquote h3', 0, 0.6))
      await sleep(150)
      const nested = await send('Page.captureScreenshot', { format: 'png' })
      await writeFile(join(process.env.SHOTS, `${look.label}-nested.png`), Buffer.from(nested.data ?? nested.result?.data, 'base64'))
    }
  }
  await setStored('horsemd.appearance.v1', { theme: 'light', customTheme: null })
  await until(`!document.body.classList.contains('hm-has-custom-theme')`, 'back to light')

  // Scrolling: the badge moves with the text in the same frame.
  await click(await pointIn('h3', 0, 0.5))
  await expectBadgeSoon(3, 'H3 before scrolling')
  const scrolled = await evaluate(`(() => {
    const view = ${editor}, scroller = view.closest('.editor-scroll'), b = document.querySelector('.hm-level-badge:not([hidden])')
    const h = view.querySelector('h3'), before = b.getBoundingClientRect().top - h.getBoundingClientRect().top
    const out = []
    for (const dy of [120, -60, 37]) { scroller.scrollTop += dy; out.push(Math.abs(b.getBoundingClientRect().top - h.getBoundingClientRect().top - before)) }
    return out
  })()`)
  // Same frame, same offset (Windows at 125 % leaves a float's last bits).
  assert.ok(scrolled.every((d) => d < 0.5), `the badge scrolls with its heading, no lag (${scrolled})`)
  await expectBadgeSoon(3, 'after scrolling')

  // Font size: the heading grows, the badge follows.
  await setStored('horsemd.settings.v1', { fontSize: 22 })
  await sleep(400)
  await expectBadgeSoon(3, 'font size 22')
  await setStored('horsemd.settings.v1', { fontSize: 16 })
  await sleep(400)
  await expectBadgeSoon(3, 'font size 16')

  // A fold above moves the heading up: the badge goes with it.
  await click(await pointIn('h1', 1, 0.5))
  await expectBadgeSoon(1, '第二章')
  await evaluate(`(${editor}).dispatchEvent(new CustomEvent('hm-heading-fold', { detail: { action: 'foldAll' } }))`)
  await sleep(300)
  await expectBadgeSoon(1, '第二章 after folding everything above')
  await evaluate(`(${editor}).dispatchEvent(new CustomEvent('hm-heading-fold', { detail: { action: 'unfoldAll' } }))`)
  await sleep(300)
  await expectBadgeSoon(1, '第二章 after unfolding')

  // The block handle on the same line: the badge steps aside, and comes back.
  await click(await pointIn('h4', 0, 0.5))
  await expectBadgeSoon(4, 'H4 before the block handle')
  const shownHandle = `[...document.querySelectorAll('.milkdown-block-handle')].find((n) => n.dataset.show === 'true')`
  const gutter = await evaluate(`(() => { const pm = ${editor}, h = pm.querySelector('h4').getBoundingClientRect(); return { x: pm.getBoundingClientRect().left - 8, y: h.top + h.height / 2 } })()`)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: gutter.x + 40, y: gutter.y, button: 'none' })
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: gutter.x, y: gutter.y, button: 'none' })
  await until(`Boolean(${shownHandle})`, 'the block handle shows')
  let covered
  for (let i = 0; i < 60; i += 1) {
    covered = await evaluate(`(() => {
    const b = document.querySelector('.hm-level-badge:not([hidden])'), handle = ${shownHandle}
    const r = b.getBoundingClientRect(), hr = handle.getBoundingClientRect()
    return { opacity: parseFloat(getComputedStyle(b).opacity), overlap: r.right > hr.left && r.left < hr.right && r.bottom > hr.top && r.top < hr.bottom }
  })()`)
    if (covered.opacity < 0.05 || !covered.overlap) break
    await sleep(100)
  }
  assert.ok(covered.opacity < 0.05 || !covered.overlap, `the badge does not sit under the block handle (${JSON.stringify(covered)})`)
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: gutter.x + 300, y: gutter.y, button: 'none' })
  await until(`!${shownHandle}`, 'the block handle hides')
  await sleep(300)
  await expectBadgeSoon(4, 'after the block handle left')

  // Typing: `## ` at a paragraph start makes a heading → H2. Undo restores the file.
  await click(await pointIn('p', 0, 0.02))
  await pressKey(send, { key: 'Home', code: 'Home' })
  await typeTextLikeUser(send, '## ')
  await sleep(150)
  let m = await expectTextSoon('H2', 'a typed heading shows H2')
  // Backspace at a heading's start lowers it one level (Milkdown): H1, then text.
  await pressKey(send, { key: 'Backspace', code: 'Backspace' })
  await sleep(150)
  m = await expectTextSoon('H1', 'Backspace lowered it to H1: the badge follows')
  await pressKey(send, { key: 'Backspace', code: 'Backspace' })
  await sleep(150)
  await expectNoneSoon('back to a paragraph: none')
  for (let i = 0; i < 6; i += 1) await pressKey(send, { key: 'z', code: 'KeyZ', modifiers: MOD_MODIFIER })

  // Blur, reading mode, the setting.
  await click(await pointIn('h5', 0, 0.5))
  await expectBadgeSoon(5, 'H5 again')
  await evaluate(`(${editor}).blur()`)
  await sleep(120)
  await expectNoneSoon('none once the editor lost focus')
  await click(await pointIn('h5', 0, 0.5))
  await setStored('horsemd.settings.v1', { headingLevelHint: false })
  await sleep(200)
  await expectNoneSoon('none with the setting off')
  await setStored('horsemd.settings.v1', { headingLevelHint: true })
  await sleep(200)
  await expectBadgeSoon(5, 'setting back on')
  await setStored('horsemd.settings.v1', { readingMode: true })
  await sleep(300)
  await expectNoneSoon('none in reading mode')
  await setStored('horsemd.settings.v1', { readingMode: false })
  await sleep(300)

  // A new document: the caret on its empty title shows H1 beside the placeholder.
  await evaluate("document.querySelector('[title^=\"新建\"], [title^=\"New\"]')?.click()")
  await until(`(() => { const e = ${editor}; return e?.querySelector('h1') && !e.textContent.trim() })()`, 'a new document')
  await click(await evaluate(`(() => { const r = (${editor}).querySelector('h1').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 } })()`))
  m = await expectTextSoon('H1', 'an empty title shows its level')
  assert.ok(m.badge.right <= m.textLeft - 4, 'left of the placeholder')
  assert.equal(await readFile(file, 'utf8'), source, 'the file is untouched')
  console.log(`PASS heading level hint (#140): ${checked} clicks in ${HEADINGS.length} heading kinds × ${LOOKS.length} themes; scroll, font size, fold, block handle, typing, blur, reading mode, setting, empty title`)
} finally {
  await stopBuiltElectron(app, { removeProfile: true })
}
