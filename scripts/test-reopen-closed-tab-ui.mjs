// 重新打开关闭的标签页 (#197; VS Code / Chrome / Obsidian Cmd/Ctrl+Shift+T).
// - File › Reopen Closed Tab owns CmdOrCtrl+Shift+T (right after Close Tab);
//   View › Toggle Theme has no accelerator any more, and the key changes no
//   theme.
// - A closed file comes back at its old index with its view: rich caret +
//   scroll, source mode + caret + scroll.
// - 关闭其他 closes two tabs: two reopens bring both back where they were.
// - A dirty file closed with 放弃 comes back with the disk text, clean.
// - An untitled document comes back with its text, unsaved; the untouched
//   welcome document comes back clean.
// - A file deleted after it was closed is skipped with a toast, and the next
//   entry is reopened.
// - Settings tabs are not recorded; the tab menu item is disabled while
//   there is nothing to reopen.
// Menu accelerators cannot be fired over CDP: menu items are clicked in the
// main process (inspector), as test-list-partial-copy-ui.mjs does.
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { MOD_MODIFIER, pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = `/tmp/horsemd-reopen-closed-tab-${process.pid}`
const ws = join(root, 'ws')
const alpha = join(ws, 'alpha.md')
const beta = join(ws, 'beta.md')
const gamma = join(ws, 'gamma.md')
const port = Number(process.env.CDP_PORT || 9690 + (process.pid % 50))
const inspectPort = 9480 + (process.pid % 200)
const paragraphs = (name, count) => Array.from({ length: count }, (_, i) => `${name} ${i + 1} ${'words '.repeat(10).trim()}`)
const alphaText = `# Alpha\n\n${paragraphs('Alpha', 6).join('\n\n')}\n`
const betaText = `# Beta\n\n${paragraphs('Beta', 160).join('\n\n')}\n`
const gammaText = `# Gamma\n\n${paragraphs('Gamma', 160).join('\n\n')}\n`
let app = null

const waitFor = async (check, message, attempts = 100) => {
  for (let index = 0; index < attempts; index += 1) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(message)
}
const click = async (point, { button = 'left' } = {}) => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', button, clickCount: 1, ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button, clickCount: 1, ...point })
}
// The main process: click an application-menu item by label.
const mainEval = async (expression) => {
  const list = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
  const socket = new WebSocket(list[0].webSocketDebuggerUrl)
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }))
  const done = new Promise((resolve) => socket.addEventListener('message', (m) => {
    const data = JSON.parse(m.data)
    if (data.id === 1) resolve(data)
  }))
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, returnByValue: true } }))
  const response = await done
  socket.close()
  return response.result?.result?.value
}
const mainMenu = async (label) => {
  const clicked = await mainEval(`(() => {
    const { Menu } = require('electron')
    const find = (items) => {
      for (const item of items) {
        if (item.label === ${JSON.stringify(label)}) return item
        if (item.submenu) { const found = find(item.submenu.items); if (found) return found }
      }
      return null
    }
    const item = find(Menu.getApplicationMenu().items)
    if (!item) return false
    item.click()
    return true
  })()`)
  assert.equal(clicked, true, `menu item ${label} not found`)
  await sleep(250)
}
const menuItem = async (menu, label) => {
  const snapshot = await app.evaluate('window.api.getMenuSnapshot()')
  const top = snapshot.find((item) => item.label === menu || item.role === menu.toLowerCase())
  const items = top?.submenu || []
  const index = items.findIndex((item) => item.label === label)
  return index < 0 ? null : { ...items[index], index, previous: items[index - 1]?.label || '' }
}

const tabsState = () => app.evaluate(`[...document.querySelectorAll('.tabs .tab')].map((n) => ({
  title: n.querySelector('.tab-title')?.textContent || '',
  active: n.classList.contains('active'),
  dirty: Boolean(n.querySelector('.tab-close.dirty'))
}))`)
const titles = async () => (await tabsState()).map((tab) => tab.title)
const activeTitle = async () => (await tabsState()).find((tab) => tab.active)?.title || ''
const tabPoint = (index) => app.evaluate(`(() => {
  const tab = document.querySelectorAll('.tabs .tab')[${index}]
  if (!tab) return null
  const r = tab.querySelector('.tab-title').getBoundingClientRect()
  return { x: Math.round(r.left + Math.min(20, r.width / 2)), y: Math.round(r.top + r.height / 2) }
})()`)
const tabIndex = async (title) => (await titles()).indexOf(title)
const activateTab = async (title) => {
  const index = await tabIndex(title)
  assert.ok(index >= 0, `tab ${title} not open`)
  await click(await tabPoint(index))
  await waitFor(async () => (await activeTitle()) === title, `tab ${title} did not become active`)
  await sleep(300)
}
const closeButton = async (index) => {
  const point = await app.evaluate(`(() => {
    const close = document.querySelectorAll('.tabs .tab')[${index}]?.querySelector('.tab-close')
    if (!close) return null
    const r = close.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  })()`)
  assert.ok(point, `no close button on tab ${index}`)
  await click(point)
  await sleep(300)
}
// The tab context menu: open it on a tab, read / click an item, close it.
const openTabMenu = async (index) => {
  await click(await tabPoint(index), { button: 'right' })
  await waitFor(() => app.evaluate(`Boolean(document.querySelector('.tab-ctxmenu'))`), 'tab menu did not open')
}
const closeTabMenu = async () => {
  await app.evaluate(`document.querySelector('.menu-backdrop')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
  await waitFor(() => app.evaluate(`!document.querySelector('.tab-ctxmenu')`), 'tab menu did not close')
}
const reopenItemState = async (index = 0) => {
  await openTabMenu(index)
  const state = await app.evaluate(`(() => {
    const item = document.querySelector('.tab-ctxmenu [data-tab-menu-reopen-closed]')
    if (!item) return null
    const items = [...document.querySelectorAll('.tab-ctxmenu .tab-menu-item')]
    return { disabled: item.disabled, text: item.textContent.trim(), after: items[items.indexOf(item) - 1]?.textContent.trim() || '' }
  })()`)
  await closeTabMenu()
  return state
}
const clickTabMenuItem = async (index, match) => {
  await openTabMenu(index)
  const clicked = await app.evaluate(`(() => {
    const item = [...document.querySelectorAll('.tab-ctxmenu .tab-menu-item')].find((n) => ${match})
    if (!item || item.disabled) return false
    item.click()
    return true
  })()`)
  assert.equal(clicked, true, `tab menu item not found: ${match}`)
  await sleep(300)
}
const runPaletteCommand = async (title) => {
  assert.ok(await app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(n => /command palette|命令面板/i.test(n.title || n.getAttribute('aria-label') || '')); b?.click(); return Boolean(b) })()`), 'palette button not found')
  await waitFor(() => app.evaluate(`Boolean(document.querySelector('.palette input'))`), 'palette did not open')
  await app.evaluate(`document.querySelector('.palette input').focus()`)
  await app.send('Input.insertText', { text: title })
  await sleep(200)
  assert.ok(await app.evaluate(`(() => { const item = [...document.querySelectorAll('.palette-item')].find(n => n.querySelector('.pi-title')?.textContent.trim() === ${JSON.stringify(title)}); item?.click(); return Boolean(item) })()`), `palette item ${title} not found`)
  await sleep(300)
}

const visiblePm = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const visibleSource = `[...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)`
const richReady = (text) => waitFor(() => app.evaluate(`Boolean((${visiblePm})?.textContent.includes(${JSON.stringify(text)}))`), `rich editor with ${text} not shown`)
// Scroll a paragraph into the middle of the rich viewport and click into it.
const placeRichCaret = async (prefix) => {
  await app.evaluate(`(() => {
    const pm = ${visiblePm}
    const p = [...pm.querySelectorAll('p')].find((n) => n.textContent.startsWith(${JSON.stringify(prefix)}))
    const scroller = pm.closest('.editor-scroll')
    scroller.scrollTop += p.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 200
  })()`)
  await sleep(300)
  const point = await app.evaluate(`(() => {
    const p = [...(${visiblePm}).querySelectorAll('p')].find((n) => n.textContent.startsWith(${JSON.stringify(prefix)}))
    const r = p.getBoundingClientRect()
    return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2) }
  })()`)
  await click(point)
  await sleep(300)
}
// The caret is read from the ProseMirror state (a reopened editor restores it
// without focus, so the DOM selection may be elsewhere): the input-trace
// harness holds the newest editor's view — used when it is the visible one.
const richView = () => app.evaluate(`(() => {
  const pm = ${visiblePm}
  if (!pm) return null
  const view = globalThis.__hmSourceReprintHarness?.view?.()
  let caretIn = null
  if (view && view.dom === pm) {
    caretIn = view.state.selection.$head.parent.textContent.slice(0, 9)
  } else {
    const sel = window.getSelection()
    const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)
    const p = node && pm.contains(node) ? node.closest('p') : null
    caretIn = p ? p.textContent.slice(0, 9) : null
  }
  return { scrollTop: pm.closest('.editor-scroll').scrollTop, caretIn, focused: document.activeElement === pm }
})()`)
const sourceView = () => app.evaluate(`(() => {
  const ta = ${visibleSource}
  return ta ? { scrollTop: ta.scrollTop, caret: ta.selectionStart, value: ta.value, focused: document.activeElement === ta } : null
})()`)
const toggleSource = async () => {
  await app.evaluate(`(() => {
    const button = [...document.querySelectorAll('.status-btn')]
      .find((node) => /源码|Source|Ctrl\\+\\/|⌘\\//.test(node.title || node.textContent || ''))
    button?.click()
  })()`)
}
const reopenTraces = async (traceFile) => (await readFile(traceFile, 'utf8')).split('\n').filter(Boolean)
  .map((line) => { try { return JSON.parse(line) } catch { return null } })
  .filter((entry) => entry?.kind === 'tab' && entry.step === 'reopen-closed-tab')
  .map((entry) => entry.what)

try {
  await rm(root, { recursive: true, force: true })
  await mkdir(ws, { recursive: true })
  await writeFile(alpha, alphaText)
  await writeFile(beta, betaText)
  await writeFile(gamma, gammaText)
  app = await launchBuiltElectron({
    profileDir: join(root, 'profile'),
    port,
    appArgs: ['--lang=zh-CN', alpha, beta, gamma, '--horsemd-input-trace', `--inspect=${inspectPort}`]
  })
  await app.send('Runtime.enable')
  await app.evaluate(`(() => {
    window.__alerts = []
    window.alert = (m) => { window.__alerts.push(String(m)) }
    window.__confirms = []
    window.confirm = (m) => { window.__confirms.push(String(m)); return true }
    window.__toasts = []
    window.addEventListener('hm:toast', (e) => window.__toasts.push(typeof e.detail === 'string' ? e.detail : e.detail?.msg || ''))
  })()`)
  await waitFor(async () => {
    const list = await titles()
    return ['alpha.md', 'beta.md', 'gamma.md'].every((name) => list.includes(name))
  }, 'the three files did not open')
  await sleep(800)
  const traceFile = (await app.evaluate('window.api.getInputTraceInfo()'))?.path
  assert.ok(traceFile, 'input trace on')

  // 1. Menu: Reopen Closed Tab right after Close Tab with CmdOrCtrl+Shift+T;
  //    Toggle Theme without an accelerator (after the renderer's map).
  const reopenMenu = await waitFor(async () => {
    const item = await menuItem('File', 'Reopen Closed Tab')
    const theme = await menuItem('View', 'Toggle Theme')
    return item && theme && item.accelerator === 'CmdOrCtrl+Shift+T' && theme.accelerator === '' ? { item, theme } : null
  }, 'menu accelerators: Reopen Closed Tab should own CmdOrCtrl+Shift+T and Toggle Theme have none')
  assert.equal(reopenMenu.item.previous, 'Close Tab', 'Reopen Closed Tab follows Close Tab')
  const snapshot = await app.evaluate('window.api.getMenuSnapshot()')
  const accelerators = []
  const walk = (items) => { for (const item of items) { if (item.accelerator) accelerators.push(item.accelerator); walk(item.submenu || []) } }
  walk(snapshot)
  assert.equal(accelerators.filter((value) => value === 'CmdOrCtrl+Shift+T').length, 1, 'CmdOrCtrl+Shift+T on one menu item only')

  // 2. Mod+Shift+T in the page changes no theme (it used to cycle it).
  const themeBefore = await app.evaluate('document.body.className')
  const tabsBefore = await titles()
  await pressKey(app.send, { key: 'T', code: 'KeyT', modifiers: MOD_MODIFIER | 8 })
  await sleep(500)
  assert.equal(await app.evaluate('document.body.className'), themeBefore, 'Mod+Shift+T must not change the theme')
  assert.deepEqual(await titles(), tabsBefore, 'nothing closed yet: Mod+Shift+T changes no tabs')

  // 3. Nothing closed yet: the tab menu item is there, after 关闭其他, disabled.
  const emptyItem = await reopenItemState(0)
  assert.ok(emptyItem, 'tab menu has 重新打开关闭的标签页')
  assert.equal(emptyItem.text, '重新打开关闭的标签页')
  assert.equal(emptyItem.after, '关闭其他')
  assert.equal(emptyItem.disabled, true, 'disabled while nothing was closed')
  // An empty reopen does nothing.
  await mainMenu('Reopen Closed Tab')
  assert.deepEqual(await titles(), tabsBefore, 'an empty reopen changes nothing')

  // 4. A settings tab is not recorded.
  await mainMenu('Settings…')
  await waitFor(async () => (await titles()).length === tabsBefore.length + 1, 'settings tab did not open')
  await mainMenu('Close Tab')
  await waitFor(async () => (await titles()).length === tabsBefore.length, 'settings tab did not close')
  assert.equal((await reopenItemState(0)).disabled, true, 'closing Settings records nothing')

  // 5. The welcome document (untitled, never edited) comes back clean.
  // Its title ends in .md too (欢迎使用 HorseMD.md): it is the one tab that is not a fixture file.
  const welcomeIndex = (await titles()).findIndex((title) => !['alpha.md', 'beta.md', 'gamma.md'].includes(title))
  if (welcomeIndex >= 0) {
    const welcomeTitle = (await titles())[welcomeIndex]
    const confirmsBefore = (await app.evaluate('window.__confirms')).length
    await closeButton(welcomeIndex)
    await waitFor(async () => !(await titles()).includes(welcomeTitle), 'welcome tab did not close')
    assert.equal((await app.evaluate('window.__confirms')).length, confirmsBefore, 'an untouched welcome tab closes without a confirm')
    assert.equal((await reopenItemState(0)).disabled, false, 'enabled after a close')
    await mainMenu('Reopen Closed Tab')
    await waitFor(async () => (await titles())[welcomeIndex] === welcomeTitle, 'welcome tab did not come back at its index')
    const back = (await tabsState())[welcomeIndex]
    assert.equal(back.active, true, 'the reopened tab is active')
    assert.equal(back.dirty, false, 'an untouched untitled document comes back clean')
    // Close it again: it stays at the bottom of the stack for the rest.
    await closeButton(welcomeIndex)
    await waitFor(async () => !(await titles()).includes(welcomeTitle), 'welcome tab did not close again')
  }
  assert.deepEqual(await titles(), ['alpha.md', 'beta.md', 'gamma.md'])

  // 6. Rich: caret + scroll in beta, Close Tab, Reopen Closed Tab → same
  //    index, same paragraph, same viewport.
  await activateTab('beta.md')
  await richReady('Beta 160')
  await placeRichCaret('Beta 90 ')
  const richBefore = await richView()
  assert.equal(richBefore.caretIn, 'Beta 90 w')
  assert.ok(richBefore.scrollTop > 1000, `scrolled into beta (${richBefore.scrollTop})`)
  await mainMenu('Close Tab')
  await waitFor(async () => !(await titles()).includes('beta.md'), 'beta did not close')
  await mainMenu('Reopen Closed Tab')
  await waitFor(async () => (await titles())[1] === 'beta.md', 'beta did not come back at index 1')
  assert.equal(await activeTitle(), 'beta.md')
  await richReady('Beta 160')
  const richAfter = await waitFor(async () => {
    const view = await richView()
    return view && view.caretIn === 'Beta 90 w' && Math.abs(view.scrollTop - richBefore.scrollTop) <= 40 ? view : null
  }, `rich caret / scroll not restored: before ${JSON.stringify(richBefore)}, now ${JSON.stringify(await richView())}`)
  console.log('rich', { richBefore, richAfter })
  // Typing goes on at once: the reopened editor has the focus (VS Code).
  assert.equal(richAfter.focused, true, 'the reopened rich editor has the focus')
  assert.equal((await tabsState())[1].dirty, false, 'reopened file is clean')

  // 7. Source mode: caret + scroll in gamma, close with the tab's × button,
  //    reopen from the command palette → source mode, same caret / scroll.
  await activateTab('gamma.md')
  await richReady('Gamma 160')
  await toggleSource()
  await waitFor(() => app.evaluate(`Boolean(${visibleSource})`), 'gamma source mode did not open')
  await sleep(400)
  const sourceBefore = await app.evaluate(`(() => {
    const ta = ${visibleSource}
    const at = ta.value.indexOf('Gamma 120 ')
    ta.focus()
    ta.setSelectionRange(at + 6, at + 6)
    ta.scrollTop = 3000
    return { scrollTop: ta.scrollTop, caret: ta.selectionStart }
  })()`)
  await sleep(300)
  await closeButton(2)
  await waitFor(async () => !(await titles()).includes('gamma.md'), 'gamma did not close')
  await runPaletteCommand('重新打开关闭的标签页')
  await waitFor(async () => (await titles())[2] === 'gamma.md', 'gamma did not come back at index 2')
  const sourceAfter = await waitFor(async () => {
    const view = await sourceView()
    return view && view.value.includes('Gamma 160') ? view : null
  }, 'gamma did not come back in source mode')
  console.log('source', { sourceBefore, sourceAfter: { scrollTop: sourceAfter.scrollTop, caret: sourceAfter.caret } })
  assert.equal(sourceAfter.caret, sourceBefore.caret, 'source caret restored')
  assert.ok(Math.abs(sourceAfter.scrollTop - sourceBefore.scrollTop) <= 2, 'source scroll restored')
  assert.equal(sourceAfter.focused, true, 'the reopened source textarea has the focus')
  await toggleSource()
  await waitFor(() => app.evaluate(`!(${visibleSource})`), 'gamma did not leave source mode')

  // 8. 关闭其他 on alpha closes beta and gamma; two reopens restore both
  //    where they were (the tab menu, then the File menu).
  await clickTabMenuItem(0, `n.textContent.trim() === '关闭其他'`)
  await waitFor(async () => (await titles()).length === 1, '关闭其他 did not close the others')
  await clickTabMenuItem(0, `n.hasAttribute('data-tab-menu-reopen-closed')`)
  await waitFor(async () => (await titles()).join() === 'alpha.md,beta.md', `first reopen after 关闭其他: ${(await titles()).join()}`)
  await mainMenu('Reopen Closed Tab')
  await waitFor(async () => (await titles()).join() === 'alpha.md,beta.md,gamma.md', `second reopen after 关闭其他: ${(await titles()).join()}`)
  // Gamma closed in rich mode this time: it comes back rich.
  await activateTab('gamma.md')
  await richReady('Gamma 160')

  // 9. A dirty file closed with 放弃 comes back with the disk text, clean.
  await activateTab('alpha.md')
  await richReady('Alpha 6')
  await placeRichCaret('Alpha 3 ')
  await pressKey(app.send, { key: 'End' })
  await typeTextLikeUser(app.send, ' XYZ')
  await waitFor(async () => (await tabsState())[0].dirty, 'alpha did not turn dirty')
  const confirmsBeforeDirty = (await app.evaluate('window.__confirms')).length
  await mainMenu('Close Tab')
  await waitFor(async () => !(await titles()).includes('alpha.md'), 'alpha did not close')
  assert.equal((await app.evaluate('window.__confirms')).length, confirmsBeforeDirty + 1, 'closing a dirty tab asked first')
  assert.equal(await readFile(alpha, 'utf8'), alphaText, 'discarded edit never reached the disk')
  await mainMenu('Reopen Closed Tab')
  await waitFor(async () => (await titles())[0] === 'alpha.md', 'alpha did not come back at index 0')
  await richReady('Alpha 6')
  assert.equal(await app.evaluate(`(${visiblePm}).textContent.includes('XYZ')`), false, 'the discarded edit stays discarded')
  assert.equal((await tabsState())[0].dirty, false, 'reopened from disk: clean')

  // 10. An untitled document with text comes back with it, unsaved.
  await mainMenu('New File')
  await waitFor(async () => (await titles()).length === 4, 'new tab did not open')
  const untitledIndex = 3
  await waitFor(() => app.evaluate(`Boolean(${visiblePm})`), 'untitled editor did not mount')
  await sleep(400)
  await app.evaluate(`(${visiblePm}).focus()`)
  await typeTextLikeUser(app.send, '草稿 draft text')
  await waitFor(() => app.evaluate(`(${visiblePm}).textContent.includes('草稿 draft text')`), 'typing did not reach the untitled editor')
  await waitFor(async () => (await tabsState())[untitledIndex].dirty, 'untitled tab did not turn dirty')
  await sleep(400)
  const untitledTitle = (await titles())[untitledIndex]
  await mainMenu('Close Tab')
  await waitFor(async () => (await titles()).length === 3, 'untitled tab did not close')
  await mainMenu('Reopen Closed Tab')
  await waitFor(async () => (await titles()).length === 4 && (await titles())[untitledIndex] === untitledTitle, 'untitled tab did not come back at its index')
  await waitFor(() => app.evaluate(`Boolean((${visiblePm})?.textContent.includes('草稿 draft text'))`), 'untitled text did not come back')
  assert.equal((await tabsState())[untitledIndex].dirty, true, 'untitled text comes back unsaved')

  // 11. A file deleted after it was closed: toast, skipped, the next entry
  //     (gamma) is reopened at its index.
  await activateTab('gamma.md')
  await mainMenu('Close Tab')
  await waitFor(async () => !(await titles()).includes('gamma.md'), 'gamma did not close')
  await activateTab('beta.md')
  await mainMenu('Close Tab')
  await waitFor(async () => !(await titles()).includes('beta.md'), 'beta did not close')
  await rm(beta)
  await app.evaluate('window.__toasts.length = 0')
  await mainMenu('Reopen Closed Tab')
  await waitFor(async () => (await titles()).includes('gamma.md'), 'gamma (the next entry) did not come back')
  assert.equal(await tabIndex('gamma.md'), 2, 'gamma back at index 2')
  assert.equal((await titles()).includes('beta.md'), false, 'the deleted file is not reopened')
  const toasts = await app.evaluate('window.__toasts')
  assert.ok(toasts.some((text) => text.includes('beta.md') && text.includes('已不存在')), `missing-file toast: ${JSON.stringify(toasts)}`)

  // The input trace has every reopen (user rule: diagnosable from the trace).
  const traced = await waitFor(async () => {
    const list = await reopenTraces(traceFile)
    return list.includes('missing') && list.includes('untitled') && list.filter((what) => what === 'file').length >= 6 ? list : null
  }, 'reopen steps missing from the input trace')
  console.log('trace', traced.join(' '))
  assert.deepEqual(await app.evaluate('window.__alerts'), [])
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
console.log('PASS reopen closed tab: Mod+Shift+T menu item, old index + view, 关闭其他, discarded edits, untitled text, missing files, settings not recorded')
