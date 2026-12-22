import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-context-copy-'))
const file = join(root, 'copy.md')
const code = Array.from({ length: 122 }, (_, i) => `const line${i} = ${i}`).join('\n')
const source = ['# Context copy', '', 'First **bold** text.', '',
  '1. Only selected item', '', '| Key | Value |', '| --- | --- |',
  '| example | selected cell |', '| other | row two |', '', '```javascript', code, '```', ''].join('\n')
await writeFile(file, source)
const app = await launchBuiltElectron({
  profileDir: join(root, 'profile'), cleanProfile: false,
  port: 28000 + process.pid % 500, appArgs: [file, '--horsemd-input-trace']
})
const editor = "[...document.querySelectorAll('.ProseMirror')].find(e => e.offsetParent)"
const waitFor = async (fn, label) => {
  for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await sleep(80) }
  throw new Error(label)
}
const click = async (point, button = 'left') => {
  assert.ok(point, 'missing click target')
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', button, clickCount: 1, ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button, clickCount: 1, ...point })
}
const key = async (key, keyCode, modifiers = 0, commands = []) => {
  for (const type of ['rawKeyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', {
    type, key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers, commands
  })
}
const select = (selector, value, reverse = false) => app.evaluate(`(() => {
  const e = ${editor}
  const target = [...e.querySelectorAll(${JSON.stringify(selector)})].find(n => n.textContent === ${JSON.stringify(value)})
  if (!target) return null
  target.scrollIntoView({block:'center'}); e.focus()
  const range = document.createRange(); range.selectNodeContents(target)
  const s = getSelection(); s.removeAllRanges(); s.addRange(range)
  if (${reverse}) s.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset)
  const r = range.getBoundingClientRect()
  return {x:r.left + Math.min(8, r.width / 2), y:r.top + r.height / 2}
})()`)
// `item`: 'data-context-copy' (复制) or 'data-context-copy-plain' (复制纯文本).
const copyFromMenu = async (point, item = 'data-context-copy') => {
  await click(point, 'right')
  const button = await waitFor(() => app.evaluate(`(() => {
    const b = [...document.querySelectorAll('[${item}]')].find(n => n.offsetParent)
    if (!b || b.disabled) return null
    const r = b.getBoundingClientRect(); return {x:r.left + r.width / 2, y:r.top + r.height / 2}
  })()`), 'enabled Copy menu item missing')
  await app.evaluate('globalThis.__contextCopyPayload = null')
  await click(button)
  return waitFor(() => app.evaluate('globalThis.__contextCopyPayload'), 'Copy did not invoke clipboard event pipeline')
}
try {
  await waitFor(() => app.evaluate(`(${editor})?.textContent.includes('First bold text.')`), 'fixture did not open')
  await app.evaluate(`document.addEventListener('copy', event => {
    globalThis.__contextCopyPayload = {
      plain:event.clipboardData.getData('text/plain'), html:event.clipboardData.getData('text/html'),
      markdown:event.clipboardData.getData('text/markdown'), types:[...event.clipboardData.types]
    }
  })`)
  for (const reverse of [false, true]) {
    const payload = await copyFromMenu(await select('p', 'First bold text.', reverse))
    assert.equal(payload.plain, 'First bold text.')
    assert.match(payload.html, /<strong|font-weight/)
    assert.match(payload.markdown, /\*\*bold\*\*/)
  }
  // 复制纯文本: text/plain only — no HTML (formatting) and no Markdown, so
  // every paste target gets the text as shown.
  const plainOnly = (payload, text, label) => {
    assert.deepEqual(payload.types, ['text/plain'], `${label}: only text/plain`)
    assert.equal(payload.plain, text, `${label}: plain text`)
  }
  for (const reverse of [false, true]) {
    plainOnly(await copyFromMenu(await select('p', 'First bold text.', reverse), 'data-context-copy-plain'), 'First bold text.', 'paragraph')
  }
  plainOnly(await copyFromMenu(await select('li p', 'Only selected item'), 'data-context-copy-plain'), 'Only selected item', 'list item')
  // Several blocks: the text as shown — no '#' / '**', the list number kept.
  const blocksPoint = await app.evaluate(`(() => {
    const e = ${editor}
    const h = e.querySelector('h1'), item = [...e.querySelectorAll('li p')].find(n => n.textContent === 'Only selected item')
    h.scrollIntoView({block:'center'}); e.focus()
    getSelection().setBaseAndExtent(h.firstChild, 0, item.firstChild, item.firstChild.length)
    const r = e.querySelector('p').getBoundingClientRect(); return {x:r.left + 8, y:r.top + r.height / 2}
  })()`)
  await sleep(150)
  const blocks = await copyFromMenu(blocksPoint, 'data-context-copy-plain')
  assert.deepEqual(blocks.types, ['text/plain'])
  assert.doesNotMatch(blocks.plain, /[#*]/, `markdown syntax leaked: ${JSON.stringify(blocks.plain)}`)
  for (const text of ['Context copy', 'First bold text.', '1. Only selected item']) assert.ok(blocks.plain.includes(text), `${text} in ${JSON.stringify(blocks.plain)}`)
  // The ordinary copy of the same paragraph still carries all three.
  const rich = await copyFromMenu(await select('p', 'First bold text.'))
  assert.deepEqual([...rich.types].sort(), ['text/html', 'text/markdown', 'text/plain'])

  const list = await copyFromMenu(await select('li p', 'Only selected item'))
  assert.equal(list.plain, 'Only selected item', 'text/plain gained an unselected list marker')
  const cell = await copyFromMenu(await select('td p', 'selected cell'))
  assert.equal(cell.plain, 'selected cell')

  // Tables: one row per line, tab-separated cells; HTML keeps only the content
  // table (no block-view handles/buttons/preview table, no <p> in cells).
  const tablePlain = 'Key\tValue\nexample\tselected cell\nother\trow two'
  const assertTableHtml = (html, label) => {
    assert.doesNotMatch(html, /<button|<svg|data-role|data-direction/, `${label}: editor UI leaked into text/html`)
    assert.doesNotMatch(html, /<t[dh][^>]*>\s*<p/, `${label}: cell kept paragraph margins`)
    assert.equal((html.match(/<table/g) || []).length, 1, `${label}: expected one table`)
    for (const text of ['Key', 'Value', 'example', 'selected cell', 'other', 'row two']) assert.match(html, new RegExp(`>${text}<`))
  }
  const cellPoint = (text) => app.evaluate(`(() => {
    const n = [...(${editor}).querySelectorAll('td p, th p')].find(n => n.textContent === ${JSON.stringify(text)})
    n.scrollIntoView({block:'center'}); const r = n.getBoundingClientRect()
    return {x:r.left + r.width / 2, y:r.top + r.height / 2}
  })()`)
  const keyboardCopy = async () => {
    await app.evaluate('globalThis.__contextCopyPayload = null')
    await key('c', 67, process.platform === 'darwin' ? 4 : 2, ['copy'])
    return waitFor(() => app.evaluate('globalThis.__contextCopyPayload'), 'Cmd/Ctrl+C did not copy')
  }
  await app.evaluate(`(() => {
    const cells = [...(${editor}).querySelectorAll('td p, th p')]
    const first = cells.find(n => n.textContent === 'Key'), last = cells.find(n => n.textContent === 'row two')
    ;(${editor}).focus(); getSelection().setBaseAndExtent(first.firstChild, 0, last.firstChild, last.firstChild.length)
  })()`)
  await sleep(150)
  const rangeTable = await keyboardCopy()
  assert.equal(rangeTable.plain, tablePlain, 'range table copy put cells on separate lines')
  assertTableHtml(rangeTable.html, 'range table copy')
  // Mouse drag across cells = ProseMirror CellSelection; the DOM selection
  // stays on the last cell only. A fresh drag, from a caret outside the
  // table: a press ON the range selection above drags its text (Chromium on
  // Windows at once, on macOS after ~150 ms). Leaving the first cell crosses
  // Crepe's row handle, a one-cell CellSelection covers the press point, and
  // Windows started a text drag that ended the cell drag
  // (editor-table-cell-drag.js).
  await click(await select('p', 'First bold text.'))
  await app.evaluate('getSelection().collapseToEnd()')
  await sleep(150)
  const from = await cellPoint('Key'), to = await cellPoint('row two')
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...from })
  for (let i = 1; i <= 8; i++) await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8 })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...to })
  await waitFor(() => app.evaluate(`(${editor}).querySelectorAll('.selectedCell').length === 6`), 'drag did not select 6 cells')
  const dragged = await keyboardCopy()
  assert.equal(dragged.plain, tablePlain, 'cell-selection copy lost cells')
  assertTableHtml(dragged.html, 'cell-selection copy')
  // The menu opens with the cells still selected: the menu handler read the
  // DOM selection (a CellSelection's is the last cell's text) and turned the
  // cells into that text while the menu was open.
  await click(await cellPoint('example'), 'right')
  await waitFor(() => app.evaluate('!!document.querySelector("[data-context-copy]")?.offsetParent'), 'context menu did not open')
  assert.equal(await app.evaluate(`(${editor}).querySelectorAll('.selectedCell').length`), 6, 'right-click on selected cells deselected them')
  await key('Escape', 27)
  await waitFor(() => app.evaluate('!document.querySelector("[data-context-copy]")?.offsetParent'), 'Esc did not close the menu')
  const draggedMenu = await copyFromMenu(await cellPoint('example'))
  assert.equal(draggedMenu.plain, tablePlain, 'context-menu copy of a cell selection lost cells')
  assertTableHtml(draggedMenu.html, 'cell-selection menu copy')
  await waitFor(() => app.evaluate(`(${editor}).querySelectorAll('.selectedCell').length === 6`), 'cell selection kept after the menu copy')
  plainOnly(await copyFromMenu(await cellPoint('example'), 'data-context-copy-plain'), tablePlain, 'cell selection')

  // No selection: disabled Copy must not overwrite the clipboard.
  const emptyPoint = await select('p', 'First bold text.')
  await app.evaluate('getSelection().collapseToEnd()')
  await sleep(100)
  await click(emptyPoint, 'right')
  assert.equal(await app.evaluate('document.querySelector("[data-context-copy]")?.disabled'), true)
  assert.equal(await app.evaluate('document.querySelector("[data-context-copy-plain]")?.disabled'), true)
  await app.evaluate('document.querySelector(".menu-backdrop")?.dispatchEvent(new MouseEvent("mousedown", {bubbles:true}))')

  // Real CodeMirror select-all: 122 lines exceed the rendered viewport.
  const codePoint = await app.evaluate(`(() => {
    const e = ${editor}; const block = e.querySelector('.milkdown-code-block')
    const line = block.querySelector('.cm-line')
    line?.scrollIntoView({block:'center'})
    const r = line?.getBoundingClientRect()
    return r ? {x:r.left + 5, y:r.top + r.height / 2} : null
  })()`)
  await click(codePoint)
  await waitFor(() => app.evaluate('document.activeElement?.classList.contains("cm-content")'), 'code click missed the editable CodeMirror content')
  const modifier = process.platform === 'darwin' ? 4 : 2
  await key('a', 65, modifier, ['selectAll'])
  await sleep(100)
  const getVisibleCodePoint = () => app.evaluate(`(() => {
    const block = (${editor}).querySelector('.milkdown-code-block')
    const viewport = block.querySelector('.cm-scroller').getBoundingClientRect()
    const line = [...block.querySelectorAll('.cm-line')].find(n => {
      const r=n.getBoundingClientRect()
      return r.top>=Math.max(0,viewport.top) && r.bottom<=Math.min(innerHeight-32,viewport.bottom) &&
        document.elementFromPoint(r.left+5,r.top+r.height/2)?.closest('.cm-editor')
    })
    const r = line?.getBoundingClientRect()
    return r ? {x:r.left+5,y:r.top+r.height/2} : null
  })()`)
  const codeCopy = await copyFromMenu(await getVisibleCodePoint())
  assert.equal(codeCopy.plain, code, 'CodeMirror copy was truncated or copied neighbouring text')
  const codePlain = await copyFromMenu(await getVisibleCodePoint(), 'data-context-copy-plain')
  assert.equal(codePlain.plain, code, '复制纯文本 of a code selection')
  assert.ok(!codePlain.types.includes('text/html') && !codePlain.types.includes('text/markdown'), `code plain copy types: ${codePlain.types}`)
  assert.equal(await app.evaluate(`(${editor}).querySelectorAll('.cm-line').length < 122`), true)
  await key('ArrowLeft', 37)
  await key('Home', 36)
  for (let line = 0; line < 65; line++) await key('ArrowDown', 40, 8)
  // The test window is never shown, so animation frames are rare: CodeMirror's
  // scroll-caret-into-view request from the arrow keys can still be pending
  // and would be applied by the next page scroll (pulling the page back to
  // the code block under a later right-click). Wait until it has measured.
  const codeSettled = () => waitFor(() => app.evaluate(`(() => {
    const v = (${editor}).querySelector('.milkdown-code-block .cm-content')?.cmTile?.root?.view
    return !v || (v.measureScheduled === -1 && v.viewState.scrollTarget == null)
  })()`), 'CodeMirror did not finish measuring')
  await codeSettled()
  const partialCopy = await copyFromMenu(await getVisibleCodePoint())
  assert.equal(partialCopy.plain, code.split('\n').slice(0, 65).join('\n') + '\n', 'partial code selection expanded or was truncated')
  await codeSettled()

  await click(await select('p', 'First bold text.'), 'right')
  assert.equal(await app.evaluate(`(() => {
    const toggle = document.querySelector('[data-source-rich-toggle]')
    toggle?.click(); return !!toggle
  })()`), true, 'source/preview toggle missing')
  await waitFor(() => app.evaluate(`(${editor})?.getAttribute('contenteditable') === 'false'`), 'preview did not become read-only')
  await click(await select('p', 'First bold text.'), 'right')
  assert.deepEqual(await app.evaluate("[...document.querySelector('.block-ctxmenu')?.querySelectorAll('button') || []].map((b) => b.textContent.trim())"), ['⧉复制⌘C'.replace('⌘C', process.platform === 'darwin' ? '⌘C' : 'Ctrl+C'), 'T复制纯文本', '▯关闭源码'], 'preview exposes editing commands (only copy + 关闭源码)')
  await app.evaluate('document.querySelector(".menu-backdrop")?.dispatchEvent(new MouseEvent("mousedown", {bubbles:true}))')
  const previewCopy = await copyFromMenu(await select('p', 'First bold text.'))
  assert.equal(previewCopy.plain, 'First bold text.')
  plainOnly(await copyFromMenu(await select('p', 'First bold text.'), 'data-context-copy-plain'), 'First bold text.', 'read-only preview')
  assert.deepEqual(await app.evaluate('(globalThis.__hmSourceIntegrityTrace || []).filter(e => e.ok === false)'), [])
  const raw = await waitFor(() => app.evaluate('[...document.querySelectorAll("textarea.source-editor")].find(n => n.offsetParent)?.value'), 'source mode missing')
  assert.equal(raw, source, 'copy changed source bytes')
  assert.equal(await readFile(file, 'utf8'), source, 'copy changed disk')
  console.log('PASS context Copy UI: actual right-click/button, 复制纯文本 (text/plain only: paragraph, list item, several blocks, cell selection, code, read-only), forward/reverse rich MIME, list/table (range, cell drag, menu: tab-separated rows, clean HTML), disabled empty selection, virtualized 122-line full/65-line partial code, read-only copy-only preview, source/disk unchanged')
} catch (error) {
  console.error('COPY_DIAGNOSTIC', await app.evaluate(`(() => {
    const e = ${editor}; const root = e?.querySelector('.cm-editor')
    const content = root?.querySelector('.cm-content')
    const view = content?.cmView?.view || root?.cmView?.view
    return {selectedLength:getSelection()?.toString().length, active:document.activeElement?.className,
      menu:document.querySelector('.block-ctxmenu')?.textContent,
      rootHasView:!!root?.cmView, contentHasView:!!content?.cmView,
      selection:view?.state.selection.toJSON(),
      renderedLines:root?.querySelectorAll('.cm-line').length}
  })()`))
  throw error
} finally {
  await stopBuiltElectron(app)
  console.log('Evidence retained:', root)
}
