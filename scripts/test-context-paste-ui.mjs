// #200: the editors' right-click menus. The rich editor's gets 剪切 / 粘贴 /
// 粘贴为纯文本 / 全选 next to 复制 (Typora / Obsidian); the source and
// plain-text editor had no menu at all and gets 剪切 / 复制 / 粘贴 / 全选.
// Real right-clicks; the system clipboard is written and read in main (the
// previous text is put back); 粘贴 is Chromium's own paste run by main
// (main/edit-commands.js), the same event as Cmd/Ctrl+V. Also: selected
// code takes 剪切 / 粘贴, reading mode offers no editing item, Esc closes
// the source menu, Edit › Paste as Plain Text (Shift+Mod+V).
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-context-paste-'))
const file = join(root, 'paste.md')
await mkdir(join(root, 'assets'))
await copyFile(new URL('../build/icons/256x256.png', import.meta.url), join(root, 'assets', 'pic.png'))
const filler = Array.from({ length: 30 }, (_, i) => [`filler ${i}`, ''].flat()).flat()
await writeFile(file, ['# Paste here', '', 'alpha omega', '', 'tail line', '', 'bold spot', '', '```js', 'const keep = 1', 'const cutme = 2', '```', '', ...filler, '![pic](assets/pic.png)', '', 'last words', ''].join('\n'))
const inspectPort = 9300 + (process.pid % 150)
const app = await launchBuiltElectron({
  profileDir: join(root, 'profile'),
  port: 28600 + (process.pid % 300),
  appArgs: [file, '--horsemd-input-trace', `--inspect=${inspectPort}`]
})
const mac = process.platform === 'darwin'
const MOD = mac ? 4 : 2
const SHIFT = 8
const editor = "[...document.querySelectorAll('.ProseMirror')].find((e) => e.offsetParent)"
const evaluate = (expression) => app.evaluate(expression)
const mainEval = async (expression) => {
  const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  if (reply.result?.exceptionDetails) throw new Error(JSON.stringify(reply.result.exceptionDetails).slice(0, 400))
  return reply.result?.result?.value
}
const waitFor = async (fn, label, ms = 8000) => {
  const end = Date.now() + ms
  for (;;) {
    const value = await fn()
    if (value) return value
    if (Date.now() > end) throw new Error(label)
    await sleep(80)
  }
}
const mouse = async (point, button = 'left') => {
  assert.ok(point, 'missing click target')
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', button, clickCount: 1, ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button, clickCount: 1, ...point })
  await sleep(150)
}
const key = async (key, code, keyCode, modifiers = 0, commands = []) => {
  await app.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers, commands })
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers })
  await sleep(120)
}
const markdown = () => evaluate('globalThis.__hmSourceReprintHarness.serialize(globalThis.__hmSourceReprintHarness.liveDoc())')
const setClipboard = (data) => mainEval(`(async () => { const { clipboard, ClipboardItem } = require('electron'); globalThis.__hmPrevClip ??= await clipboard.readText(); await clipboard.write([new ClipboardItem(Object.fromEntries(Object.entries(${JSON.stringify(data)}).map(([k, v]) => [({ text: 'text/plain', html: 'text/html', rtf: 'text/rtf' })[k] || k, v])))]); return true })()`)
const clipboardText = () => mainEval(`require('electron').clipboard.readText()`)
const restoreClipboard = () => mainEval(`(async () => { const { clipboard } = require('electron'); if (globalThis.__hmPrevClip != null) await clipboard.writeText(globalThis.__hmPrevClip); return true })()`).catch(() => {})

// The text `text` in the rich editor: { mid, after } points; `select` puts the
// DOM selection on it (ProseMirror follows).
const richText = (text, select = false) => evaluate(`(() => {
  const e = ${editor}
  const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    const i = node.data.indexOf(${JSON.stringify(text)})
    if (i < 0) continue
    const range = document.createRange()
    range.setStart(node, i); range.setEnd(node, i + ${text.length})
    if (${select}) { const s = getSelection(); s.removeAllRanges(); s.addRange(range) }
    const r = range.getBoundingClientRect()
    const block = node.parentElement.closest('p, h1, h2, h3, li') || node.parentElement
    const b = block.getBoundingClientRect()
    return { mid: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) },
      after: { x: Math.round(Math.min(b.right - 4, r.right + 40)), y: Math.round(r.top + r.height / 2) } }
  }
  return null
})()`)
const menuItems = () => evaluate(`[...document.querySelectorAll('.block-ctxmenu .block-menu-item')].filter((n) => n.offsetParent)
  .map((n) => [...n.attributes].map((a) => a.name).find((name) => /^data-(context|text-context)/.test(name)) + (n.dataset.textContext ? '=' + n.dataset.textContext : '') + (n.disabled ? ':off' : ''))`)
const pick = async (selector) => {
  const point = await waitFor(() => evaluate(`(() => {
    const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find((n) => n.offsetParent)
    if (!b || b.disabled) return null
    const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  })()`), `menu item ${selector} missing or disabled: ${JSON.stringify(await menuItems())}`)
  await mouse(point)
  await waitFor(() => evaluate(`!document.querySelector('.block-ctxmenu')`), `menu did not close after ${selector}`)
}
const closeMenu = async () => {
  await evaluate('document.querySelector(".menu-backdrop")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))')
  await waitFor(() => evaluate(`!document.querySelector('.block-ctxmenu')`), 'menu did not close')
}
const rightClickRich = async (point) => {
  await mouse(point, 'right')
  await waitFor(() => evaluate(`Boolean(document.querySelector('.block-ctxmenu'))`), 'rich menu did not open')
  return menuItems()
}

try {
  await waitFor(() => evaluate(`Boolean((${editor})?.pmViewDesc) && Boolean(globalThis.__hmSourceReprintHarness) && (${editor}).textContent.includes('tail line')`), 'fixture did not open', 20000)
  await evaluate(`(() => { window.__toasts = []; const seen = new WeakSet(); new MutationObserver(() => { for (const n of document.querySelectorAll('.hm-toast-msg')) { if (!seen.has(n)) { seen.add(n); window.__toasts.push(n.textContent) } } }).observe(document.body, { childList: true, subtree: true }) })()`)
  await setClipboard({ text: 'unused' })

  // 1) The items; nothing selected: 剪切 / 复制 off, the rest on.
  let items = await rightClickRich((await richText('tail line')).after)
  for (const item of ['data-context-cut:off', 'data-context-copy:off', 'data-context-paste', 'data-context-paste-plain', 'data-context-select-all']) {
    assert.ok(items.includes(item), `${item} in ${JSON.stringify(items)}`)
  }
  assert.ok(items.indexOf('data-context-cut:off') < items.indexOf('data-context-copy:off') && items.indexOf('data-context-copy-plain:off') < items.indexOf('data-context-paste'), `order: ${items}`)
  await closeMenu()

  // 2) 剪切 a word: gone from the document, on the clipboard.
  await richText('omega', true)
  items = await rightClickRich((await richText('omega')).mid)
  assert.ok(items.includes('data-context-cut'), `cut enabled with a selection: ${items}`)
  await pick('[data-context-cut]')
  await waitFor(async () => !(await markdown()).includes('omega'), `cut left the word: ${await markdown()}`)
  assert.equal(await clipboardText(), 'omega')

  // 3) 粘贴 at the caret the right-click left.
  await rightClickRich((await richText('tail line')).after)
  await pick('[data-context-paste]')
  await waitFor(async () => (await markdown()).includes('tail lineomega'), `paste: ${await markdown()}`)

  // 4) 粘贴 keeps formatting; 粘贴为纯文本 takes the text only.
  await setClipboard({ text: 'PLAIN', html: '<b>RICH</b>' })
  await rightClickRich((await richText('bold spot')).after)
  await pick('[data-context-paste]')
  await waitFor(async () => (await markdown()).includes('bold spot**RICH**'), `paste with HTML: ${await markdown()}`)
  await rightClickRich((await richText('tail lineomega')).after)
  await pick('[data-context-paste-plain]')
  await waitFor(async () => (await markdown()).includes('tail lineomegaPLAIN'), `paste as plain text: ${await markdown()}`)
  assert.ok(!(await markdown()).includes('RICH**PLAIN') && !(await markdown()).includes('**PLAIN'), 'plain text has no formatting')

  // 5) 全选.
  await rightClickRich((await richText('alpha')).after)
  await pick('[data-context-select-all]')
  assert.ok(await evaluate(`(() => { const v = globalThis.__hmSourceReprintHarness.view(); const s = v.state.selection; return s.from === 0 && s.to === v.state.doc.content.size })()`), 'select all selects the whole document')
  await mouse((await richText('alpha')).after) // collapse

  // 6) Selected code: 剪切 and 粘贴 too (no block actions).
  const codePoint = () => evaluate(`(() => { const line = [...(${editor}).querySelectorAll('.cm-line')].find((n) => n.textContent.includes('cutme')); line?.scrollIntoView({ block: 'center' }); const r = line?.getBoundingClientRect(); return r ? { x: Math.round(r.left + 5), y: Math.round(r.top + r.height / 2) } : null })()`)
  await mouse(await codePoint())
  await waitFor(() => evaluate('document.activeElement?.classList.contains("cm-content")'), 'code click missed CodeMirror')
  await key('a', 'KeyA', 65, MOD, ['selectAll'])
  items = await rightClickRich(await codePoint())
  for (const item of ['data-context-cut', 'data-context-copy', 'data-context-paste']) assert.ok(items.includes(item), `code menu ${item}: ${items}`)
  await pick('[data-context-cut]')
  await waitFor(async () => !(await markdown()).includes('cutme'), `code cut: ${await markdown()}`)
  assert.equal(await clipboardText(), 'const keep = 1\nconst cutme = 2')
  const emptyCode = await evaluate(`(() => { const c = (${editor}).querySelector('.milkdown-code-block .cm-content'); c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return { x: Math.round(r.left + 10), y: Math.round(r.top + 8) } })()`)
  await mouse(emptyCode)
  await rightClickRich(emptyCode)
  await pick('[data-context-paste]')
  await waitFor(async () => (await markdown()).includes('```js\nconst keep = 1\nconst cutme = 2\n```'), `code paste: ${await markdown()}`)

  // 7) Edit › Paste as Plain Text, Shift+Mod+V (Typora / Obsidian).
  const menuItem = await mainEval(`(() => { const { Menu } = require('electron'); const edit = Menu.getApplicationMenu().items.find((i) => i.label === 'Edit'); const item = edit.submenu.items.find((i) => String(i.role).toLowerCase() === 'pasteandmatchstyle'); return item ? { label: item.label, accelerator: item.accelerator } : null })()`)
  assert.deepEqual(menuItem, { label: 'Paste as Plain Text', accelerator: 'Shift+CmdOrCtrl+V' })
  // On macOS a role item goes to the first responder (the window in front):
  // a hidden test window gets nothing from item.click, so only its role,
  // label and shortcut are checked here; what it runs is step 4's command.

  // 8) Reading mode: copy items only.
  await key('R', 'KeyR', 82, MOD | SHIFT)
  await waitFor(() => evaluate(`(${editor})?.getAttribute('contenteditable') === 'false'`), 'reading mode did not start')
  await richText('alpha', true)
  items = await rightClickRich((await richText('alpha')).mid)
  assert.ok(items.includes('data-context-copy') && items.every((item) => !/cut|paste|select-all/.test(item)), `reading mode: ${items}`)
  await closeMenu()
  await key('R', 'KeyR', 82, MOD | SHIFT)
  await waitFor(() => evaluate(`(${editor})?.getAttribute('contenteditable') === 'true'`), 'reading mode did not end')

  // 9) Near the bottom of the window the menu and its submenus stay inside
  //    it (the menu is taller now; its fit measured the open animation's
  //    scaled box, and submenus were never moved up).
  const fits = async (selector) => evaluate(`(() => { const n = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.getClientRects().length); if (!n) return null; const r = n.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: innerHeight } })()`)
  for (const target of ['filler 29', 'image']) {
    const point = await evaluate(`(() => {
      const e = ${editor}
      const node = ${JSON.stringify(target)} === 'image' ? e.querySelector('.milkdown-image-block img') : [...e.querySelectorAll('p')].find((p) => p.textContent === ${JSON.stringify(target)})
      node.scrollIntoView({ block: 'end' })
      const r = node.getBoundingClientRect()
      const y = Math.min(r.bottom - 6, innerHeight - 50)
      return { x: Math.round(r.left + Math.min(30, r.width / 2)), y: Math.round(y) }
    })()`)
    await sleep(200)
    await rightClickRich(point)
    await sleep(250) // past the open animation
    const menu = await fits('.block-ctxmenu')
    assert.ok(menu.top >= 8 && menu.bottom <= menu.h - 8 + 1, `${target}: menu inside the window ${JSON.stringify(menu)}`)
    if (target !== 'image') {
      const trigger = await evaluate(`(() => { const t = [...document.querySelectorAll('[data-context-submenu-trigger=block]')].find((n) => n.offsetParent); const r = t.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
      await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...trigger })
      await sleep(250)
      const submenu = await fits('[data-context-submenu=block]')
      assert.ok(submenu && submenu.top >= 8 && submenu.bottom <= submenu.h - 8 + 1, `block submenu inside the window ${JSON.stringify(submenu)}`)
      const lastHit = await evaluate(`(() => { const s = [...document.querySelectorAll('[data-context-submenu=block]')].find((n) => n.offsetParent); const items = [...s.querySelectorAll('.block-menu-item')]; const last = items[items.length - 1]; last.scrollIntoView({ block: 'nearest' }); const r = last.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.block-menu-item') === last })()`)
      assert.ok(lastHit, 'the block submenu\'s last item can be pointed at')
    }
    await closeMenu()
  }
  await evaluate(`(${editor}).querySelector('h1').scrollIntoView({ block: 'start' })`)

  // 10) Source mode: a menu at all, the same items (no 粘贴为纯文本: a textarea
  //    pastes text only).
  const toggled = await evaluate(`(() => { const b = [...document.querySelectorAll('.status-btn')].find((n) => /源码|Source|Ctrl\\+\\/|⌘\\//.test(n.title || n.textContent || '')); b?.click(); return Boolean(b) })()`)
  assert.ok(toggled, 'source toggle')
  const area = "[...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)"
  await waitFor(() => evaluate(`Boolean(${area})`), 'source mode did not open')
  // Where character `index` of the textarea is on screen (a mirror div).
  const areaPoint = (index) => evaluate(`(() => {
    const ta = ${area}; const cs = getComputedStyle(ta); const div = document.createElement('div')
    for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderLeftWidth', 'boxSizing', 'tabSize', 'wordSpacing', 'textIndent']) div.style[p] = cs[p]
    Object.assign(div.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', width: ta.clientWidth + 'px', top: '0', left: '0' })
    div.textContent = ta.value.slice(0, ${index})
    const span = document.createElement('span'); span.textContent = ta.value.slice(${index}, ${index} + 1) || '.'; div.appendChild(span)
    document.body.appendChild(div); const s = span.getBoundingClientRect(); const d = div.getBoundingClientRect(); div.remove()
    const r = ta.getBoundingClientRect()
    return { x: Math.round(r.left + (s.left - d.left) + s.width / 2), y: Math.round(r.top + (s.top - d.top) - ta.scrollTop + s.height / 2) }
  })()`)
  const value = () => evaluate(`${area}.value`)
  const tailAt = (await value()).indexOf('tail')
  assert.ok(tailAt > 0, 'tail in the source')
  await evaluate(`(() => { const ta = ${area}; ta.focus(); ta.setSelectionRange(${tailAt}, ${tailAt + 4}) })()`)
  await mouse(await areaPoint(tailAt + 2), 'right')
  await waitFor(() => evaluate(`Boolean(document.querySelector('.hm-text-ctxmenu'))`), 'source menu did not open')
  items = await menuItems()
  assert.deepEqual(items, ['data-text-context=cut', 'data-text-context=copy', 'data-text-context=paste', 'data-text-context=select-all'], `source menu: ${items}`)
  await pick('[data-text-context=cut]')
  await waitFor(async () => !(await value()).includes('tail'), `source cut: ${await value()}`)
  assert.equal(await clipboardText(), 'tail')
  const alphaAt = (await value()).indexOf('alpha')
  await mouse(await areaPoint(alphaAt), 'right')
  await waitFor(() => evaluate(`Boolean(document.querySelector('.hm-text-ctxmenu'))`), 'source menu did not open again')
  await pick('[data-text-context=paste]')
  await waitFor(async () => (await value()).includes('tail'), `source paste: ${await value()}`)
  await mouse(await areaPoint(alphaAt), 'right')
  await waitFor(() => evaluate(`Boolean(document.querySelector('.hm-text-ctxmenu'))`), 'source menu did not open (select all)')
  await pick('[data-text-context=select-all]')
  assert.ok(await evaluate(`(() => { const ta = ${area}; return ta.selectionStart === 0 && ta.selectionEnd === ta.value.length })()`), 'source select all')
  // Esc closes it.
  await mouse(await areaPoint(alphaAt), 'right')
  await waitFor(() => evaluate(`Boolean(document.querySelector('.hm-text-ctxmenu'))`), 'source menu did not open (Esc)')
  await key('Escape', 'Escape', 27)
  await waitFor(() => evaluate(`!document.querySelector('.hm-text-ctxmenu')`), 'Esc did not close the source menu')
  // What the menu did in source mode reaches the document.
  const pastedLine = (await value()).split('\n').find((line) => line.includes('tail'))
  await evaluate(`(() => { const b = [...document.querySelectorAll('.status-btn')].find((n) => /源码|Source|Ctrl\\+\\/|⌘\\//.test(n.title || n.textContent || '')); b?.click(); return Boolean(b) })()`)
  await waitFor(() => evaluate(`!${area}`), 'rich mode did not return')
  await waitFor(async () => (await markdown()).includes(pastedLine), `source paste in the document: ${JSON.stringify(pastedLine)} / ${await markdown()}`)

  const toasts = await evaluate('window.__toasts')
  assert.ok(!toasts.some((text) => /不一致|mismatch/i.test(text)), `no sync toast: ${toasts}`)
  console.log('PASS context menus (#200): rich 剪切 / 粘贴 / 粘贴为纯文本 / 全选 (formatting kept / dropped, at the right-click caret), selected code 剪切 + 粘贴, reading mode copy only, Edit › Paste as Plain Text (Shift+Mod+V); source mode 剪切 / 复制 / 粘贴 / 全选, Esc closes')
} finally {
  await restoreClipboard()
  await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
