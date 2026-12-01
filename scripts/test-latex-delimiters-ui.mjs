// LaTeX math delimiters `\( … \)` / `\[ … \]` in the real editor (#124,
// Typora 1.11 parity). Settings › 编辑器 › Markdown 语法 › LaTeX 公式写法,
// off by default.
//
//   1. Off: the file shows escaped brackets as before; an edit saves the
//      authored bytes.
//   2. Turned on with the document open: formulas render at once (inline,
//      a `\[` block interrupting a paragraph, a one-line `\[ … \]`), the tab
//      is not dirty, the file is untouched; `\[1\]` mid-line and link text
//      `[x]` stay text.
//   3. Editing an inline formula, a block formula and a one-line block keeps
//      the `\( \)` / `\[ \]` spelling, everything else byte for byte; a `[`
//      typed alone on its line stays a bracket; a plain-text paste of an AI
//      answer's `\[ … \]` block and `\( \)` becomes math, bytes kept. No
//      rich/source warning.
//   4. Source mode round trip, cold reopen.
//   5. Turned off again: the open document shows text, not dirty.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-latex-delimiters-'))
const file = join(root, 'latex.md')
const original = [
  '# LaTeX 公式',
  '',
  '行内 \\(E=mc^2\\) 和 \\( a \\ne 0 \\) 结束。',
  '',
  '说明：',
  '\\[',
  '\\int_0^1 x\\,dx',
  '\\]',
  '',
  '\\[ y = \\frac{1}{2} \\]',
  '',
  '方括号 \\[1\\] 引用和 [链接 \\[x\\]](https://example.com)。',
  '',
  'end line',
  ''
].join('\n')
await writeFile(file, original)
const PASTED = '勾股定理 \\(c\\) 满足：\n\\[\na^2+b^2=c^2\n\\]'

const editor = "[...document.querySelectorAll('.ProseMirror')].find(e => e.offsetParent)"
const waitFor = async (fn, label, attempts = 150) => {
  for (let i = 0; i < attempts; i++) { const v = await fn(); if (v) return v; await sleep(100) }
  throw new Error(label)
}
const warnings = (app) => app.evaluate(`[...document.querySelectorAll('.toast, [class*=toast], [role=dialog]')].filter((n) => !n.closest('.update-toast')).map(n => n.innerText).filter((t) => /不一致|未被覆盖|暂停|mismatch|not overwritten|paused/i.test(t))`)
const view = (app) => app.evaluate(`(() => {
  const ed = ${editor}
  const blocks = [...ed.querySelectorAll('.milkdown-code-block')].filter((n) => n.querySelector('.language-button')?.textContent.trim() === 'LaTeX')
  return {
    inline: [...ed.querySelectorAll('[data-type="math_inline"]')].map((n) => n.dataset.value),
    rendered: ed.querySelectorAll('[data-type="math_inline"] .katex').length,
    blocks: blocks.map((n) => [...n.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\\n')),
    errors: ed.querySelectorAll('.katex-error').length,
    links: [...ed.querySelectorAll('a')].map((n) => n.textContent),
    paragraphs: [...ed.querySelectorAll(':scope > p')].map((n) => n.textContent),
    dirty: Boolean(document.querySelector('.hm-save-fab'))
  }
})()`)
const click = async (app, point) => {
  // The update card may arrive any time after start (packaged installs).
  await app.evaluate(`(() => { document.querySelector('.update-toast-close')?.click(); return true })()`)
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 })
  await sleep(300)
}
const clickEnd = (app, needle) => app.evaluate(`(() => {
  const p = [...(${editor}).querySelectorAll('p')].find((n) => n.textContent.includes(${JSON.stringify(needle)}))
  p.scrollIntoView({ block: 'center' })
  const r = document.createRange(); r.selectNodeContents(p); const rects = r.getClientRects(); const last = rects[rects.length - 1]
  return { x: last.right - 1, y: last.top + last.height / 2 }
})()`)
const save = async (app, expect, label) => {
  await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  return waitFor(async () => { const text = await readFile(file, 'utf8'); return expect(text) ? text : null }, label)
}
const settingsToggle = async (app, on) => {
  assert.ok(await app.evaluate(`(() => {
    const button = [...document.querySelectorAll('button')]
      .find((node) => node.offsetParent && /settings|设置/i.test(node.title || node.getAttribute('aria-label') || ''))
    button?.click()
    return Boolean(button)
  })()`), 'settings button not found')
  await sleep(500)
  // The toggle lives under 编辑器 (Editor).
  await app.evaluate(`(() => {
    const nav = [...document.querySelectorAll('button, [role=tab], a')].find((node) => node.offsetParent && /^(编辑器|Editor)$/.test((node.textContent || '').trim()))
    nav?.click()
  })()`)
  await sleep(400)
  assert.ok(await app.evaluate(`(() => {
    const toggle = [...document.querySelectorAll('button[role=switch]')].find((node) => node.offsetParent && /^(LaTeX 公式写法|LaTeX math)/.test(node.getAttribute('aria-label') || ''))
    if (!toggle) return false
    if ((toggle.getAttribute('aria-checked') === 'true') !== ${on}) toggle.click()
    return true
  })()`), 'LaTeX delimiters toggle not found')
  await sleep(300)
  const stored = await app.evaluate(`JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}').markdownLatexDelimiters === true`)
  assert.equal(stored, on, 'setting stored')
  assert.ok(await app.evaluate(`(() => { const tab = [...document.querySelectorAll('.tab')].find((n) => /latex\\.md/.test(n.textContent)); tab?.click(); return Boolean(tab) })()`), 'document tab not found')
  await sleep(1200)
}
// Open a math block's code (Crepe shows only the formula), caret at the end
// of its line holding `text`.
const editBlock = async (app, text) => {
  const lineAt = `[...document.querySelectorAll('.milkdown-code-block .cm-line')].find((n) => n.offsetParent && n.textContent.includes(${JSON.stringify(text)}))`
  await app.evaluate(`(() => {
    const block = [...document.querySelectorAll('.milkdown-code-block')].find((n) => [...n.querySelectorAll('.cm-line')].some((l) => l.textContent.includes(${JSON.stringify(text)})))
    block.scrollIntoView({ block: 'center' })
    block.querySelector('.preview-toggle-button')?.click()
  })()`)
  // The code shows a frame or more later (a slow Windows window: the click
  // landed in the previously focused block).
  await waitFor(() => app.evaluate(`Boolean(${lineAt})`), `code of the block holding ${text} did not show`)
  let last = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const point = await app.evaluate(`(() => {
      const line = ${lineAt}
      const range = document.createRange(); range.selectNodeContents(line); range.collapse(false)
      const rect = range.getClientRects()[0] || line.getBoundingClientRect()
      return { x: Math.round(rect.right + 1), y: Math.round(rect.top + rect.height / 2) }
    })()`)
    await click(app, point)
    const focused = await waitFor(() => app.evaluate(`(() => {
      const block = document.activeElement?.closest?.('.milkdown-code-block')
      return block ? [...block.querySelectorAll('.cm-line')].some((l) => l.textContent.includes(${JSON.stringify(text)})) : false
    })()`), 'no code block focused', 20).catch(() => false)
    if (focused) return
    last = { point, ...(await app.evaluate(`(() => {
      const describe = (node) => node ? (node.tagName + '.' + String(node.className || '').split(' ').slice(0, 3).join('.')) + ' «' + String(node.textContent || '').slice(0, 40) + '»' : null
      const at = document.elementFromPoint(${point.x}, ${point.y})
      const line = ${lineAt}
      const r = line?.getBoundingClientRect()
      return { at: describe(at), active: describe(document.activeElement), line: r ? [r.left, r.top, r.width, r.height].map(Math.round) : null, scrollY: document.querySelector('.editor-scroll')?.scrollTop }
    })()`)) }
  }
  throw new Error(`could not focus the block holding ${text}: ${JSON.stringify(last)}`)
}
const editInline = async (app, value, append) => {
  const atom = await app.evaluate(`(() => {
    const node = [...document.querySelectorAll('[data-type="math_inline"]')].find((n) => n.offsetParent && n.dataset.value === ${JSON.stringify(value)})
    node?.scrollIntoView({ block: 'center' })
    const rect = node?.getBoundingClientRect()
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null
  })()`)
  assert.ok(atom, `inline formula ${value} not found`)
  await click(app, atom)
  assert.ok(await waitFor(() => app.evaluate(`(() => {
    const popup = [...document.querySelectorAll('.milkdown-latex-inline-edit')].find((node) => node.offsetParent)
    const inner = popup?.querySelector('.ProseMirror')
    if (!inner?.firstChild) return false
    const range = document.createRange()
    range.setStart(inner.firstChild, inner.firstChild.textContent.length)
    range.collapse(true)
    const selection = window.getSelection()
    selection.removeAllRanges(); selection.addRange(range)
    inner.focus()
    document.dispatchEvent(new Event('selectionchange'))
    return true
  })()`), 'inline formula editor did not open'))
  await app.send('Input.insertText', { text: append })
  await sleep(250)
  const confirm = await app.evaluate(`(() => {
    const popup = [...document.querySelectorAll('.milkdown-latex-inline-edit')].find((node) => node.offsetParent)
    const rect = popup?.querySelector('button')?.getBoundingClientRect()
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null
  })()`)
  await click(app, confirm)
  await sleep(400)
}
// A packaged install (the Windows test PC) may offer an update; its card
// covers the right side of the document, where the clicks go.
const dismissUpdatePrompt = (app) => app.evaluate(`(() => { document.querySelector('.update-toast-close')?.click(); return true })()`)
const toggleSource = (app) => app.evaluate(`(() => {
  const button = [...document.querySelectorAll('.status-btn')].find((node) => node.offsetParent && /源码|Source|Ctrl\\+\\/|⌘\\//.test(node.title || node.textContent || ''))
  button?.click(); return Boolean(button)
})()`)
const visibleSource = (app) => app.evaluate(`[...document.querySelectorAll('textarea.source-editor')].find((node) => node.offsetParent)?.value ?? null`)

const launch = (port, cleanProfile = false) => launchBuiltElectron({ profileDir: join(root, 'profile'), port, cleanProfile, appArgs: [file, '--horsemd-input-trace'] })
const port = 29600 + process.pid % 50
let app = await launch(port, true)
try {
  // 1. Off by default.
  await waitFor(() => app.evaluate(`(${editor})?.textContent.includes('end line')`), 'fixture did not open')
  await sleep(800)
  await dismissUpdatePrompt(app)
  let state = await view(app)
  assert.deepEqual([state.inline, state.blocks], [[], []], `off by default: no math ${JSON.stringify(state)}`)
  assert.ok(state.paragraphs.some((p) => p.includes('行内 (E=mc^2) 和 ( a \\ne 0 ) 结束。')), `off: escaped brackets read as before: ${JSON.stringify(state.paragraphs)}`)
  await click(app, await clickEnd(app, 'end line'))
  await typeTextLikeUser(app.send, ' off', { delayMs: 80 })
  await sleep(600)
  let saved = await save(app, (text) => text.includes('end line off'), 'off: save did not write')
  assert.equal(saved, original.replace('end line', 'end line off'), 'off: only the typed text changed')
  assert.deepEqual(await warnings(app), [], 'off: no warning')

  // 2. Turned on while the document is open.
  await settingsToggle(app, true)
  state = await waitFor(async () => { const s = await view(app); return s.inline.length ? s : null }, 'formulas did not render after turning the setting on')
  assert.deepEqual(state.inline, ['E=mc^2', 'a \\ne 0'], `inline formulas: ${JSON.stringify(state)}`)
  assert.equal(state.rendered, 2, 'inline formulas rendered by KaTeX')
  assert.deepEqual(state.blocks, ['\\int_0^1 x\\,dx', 'y = \\frac{1}{2}'], `block formulas: ${JSON.stringify(state.blocks)}`)
  assert.equal(state.errors, 0, 'no KaTeX error')
  assert.ok(state.paragraphs.includes('说明：'), 'the paragraph before the `\\[` block stays a paragraph')
  assert.ok(state.paragraphs.some((p) => p.startsWith('方括号 [1] 引用和 链接 [x]')), `\\[1\\] mid-line and link text stay text: ${JSON.stringify(state.paragraphs)}`)
  assert.deepEqual(state.links, ['链接 [x]'], 'link text keeps its brackets')
  assert.equal(state.dirty, false, 're-reading does not mark the document unsaved')
  assert.equal(await readFile(file, 'utf8'), saved, 'turning it on writes nothing')

  // 3. Edits keep the spelling.
  await editInline(app, 'E=mc^2', '+x_2')
  await editBlock(app, '\\int_0^1 x\\,dx')
  await typeTextLikeUser(app.send, ' + 1', { delayMs: 80 })
  await sleep(500)
  // Leave the block (a person clicks elsewhere first; the open code view
  // closes and the page below moves up).
  await click(app, await clickEnd(app, '结束。'))
  await sleep(600)
  await editBlock(app, 'y = \\frac{1}{2}')
  await typeTextLikeUser(app.send, ' + z', { delayMs: 80 })
  await sleep(500)
  await click(app, await clickEnd(app, 'end line off'))
  await pressKey(app.send, { key: 'Enter', code: 'Enter' })
  await typeTextLikeUser(app.send, '[', { delayMs: 80 })
  await pressKey(app.send, { key: 'Enter', code: 'Enter' })
  await typeTextLikeUser(app.send, 'tail', { delayMs: 80 })
  await sleep(600)
  // A formula copied from an AI answer: plain text only (no Markdown
  // structure besides the `\[` lines). One paragraph per line would have
  // made the block three literal lines.
  await pressKey(app.send, { key: 'Enter', code: 'Enter' })
  await sleep(300)
  await app.evaluate(`(() => {
    const data = new DataTransfer()
    data.setData('text/plain', ${JSON.stringify(PASTED)})
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
    return true
  })()`)
  await sleep(900)
  state = await view(app)
  assert.ok(state.blocks.includes('a^2+b^2=c^2'), `pasted \\[ block is a math block: ${JSON.stringify(state.blocks)}`)
  assert.ok(state.inline.includes('c'), `pasted \\( \\) is inline math: ${JSON.stringify(state.inline)}`)
  assert.deepEqual(await warnings(app), [], 'on: no warning while editing')
  saved = await save(app, (text) => text.includes('a^2+b^2=c^2'), 'on: save did not write')
  const expected = original
    .replace('\\(E=mc^2\\)', '\\(E=mc^2+x_2\\)')
    .replace('\\int_0^1 x\\,dx', '\\int_0^1 x\\,dx + 1')
    .replace('\\[ y = \\frac{1}{2} \\]', '\\[ y = \\frac{1}{2} + z \\]')
  const head = expected.slice(0, expected.indexOf('end line'))
  assert.ok(saved.startsWith(head), `edits keep \\( \\) / \\[ \\] and every other byte:\n--- saved\n${saved}\n--- expected head\n${head}`)
  assert.ok(/^end line off\n\n(?:\[|&#91;)\n\ntail\n\n/.test(saved.slice(head.length)), `typed lines: ${JSON.stringify(saved.slice(head.length))}`)
  assert.ok(saved.includes(PASTED), `pasted bytes kept: ${JSON.stringify(saved.slice(head.length))}`)
  state = await view(app)
  assert.ok(state.paragraphs.includes('['), `a typed [ stays a bracket: ${JSON.stringify(state.paragraphs)}`)
  assert.deepEqual(await warnings(app), [], 'on: save raised no warning')

  // 4. Source round trip, cold reopen.
  assert.ok(await toggleSource(app), 'source toggle')
  const source = await waitFor(() => visibleSource(app), 'source textarea did not open')
  assert.equal(source, saved, 'source mode shows the saved bytes')
  assert.ok(await toggleSource(app), 'rich toggle')
  await sleep(1200)
  state = await view(app)
  assert.deepEqual(state.inline, ['E=mc^2+x_2', 'a \\ne 0', 'c'], 'back in rich mode: inline formulas')
  assert.equal(state.dirty, false, 'mode round trip leaves the document clean')
  assert.deepEqual(await warnings(app), [], 'mode round trip: no warning')
  await stopBuiltElectron(app, { removeProfile: false })
  app = await launch(port + 1)
  await sleep(500)
  await dismissUpdatePrompt(app)
  await waitFor(() => app.evaluate(`(${editor})?.querySelectorAll('[data-type="math_inline"] .katex').length === 3`), 'formulas did not render after reopening')
  state = await view(app)
  assert.deepEqual(state.blocks, ['\\int_0^1 x\\,dx + 1', 'y = \\frac{1}{2} + z', 'a^2+b^2=c^2'], `reopened blocks: ${JSON.stringify(state.blocks)}`)
  assert.ok(state.paragraphs.includes('['), 'reopened: the typed [ is a bracket')
  assert.equal(state.dirty, false, 'reopened clean')
  assert.deepEqual(await warnings(app), [], 'reopened: no warning')

  // 5. Off again.
  await settingsToggle(app, false)
  state = await waitFor(async () => { const s = await view(app); return s.inline.length === 0 ? s : null }, 'formulas still shown after turning the setting off')
  assert.deepEqual(state.blocks, [], 'off again: no math blocks')
  assert.equal(state.dirty, false, 'off again: not dirty')
  assert.equal(await readFile(file, 'utf8'), saved, 'turning it off writes nothing')
  assert.deepEqual(await warnings(app), [], 'off again: no warning')
  console.log('PASS latex delimiters UI: off by default (escaped brackets, byte-exact save); turned on with the document open → \\( \\) inline, \\[ \\] blocks (also interrupting a paragraph, one line) render, not dirty, file untouched; \\[1\\] mid-line and link text stay text; editing an inline formula, a block and a one-line block keeps the \\( \\) / \\[ \\] spelling byte for byte; a typed [ stays a bracket; a plain-text \\[ … \\] / \\( \\) paste becomes math with its bytes; source round trip, cold reopen; turned off again → text, not dirty; no warning')
} finally {
  await stopBuiltElectron(app, { removeProfile: true }).catch(() => {})
}
