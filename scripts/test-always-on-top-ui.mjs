// 窗口置顶 — Always on Top, per document window (user request 2026-11-30;
// Typora View › Always on Top, Obsidian "Toggle window always on top").
// Covers:
//   1. a window starts unpinned (the top-bar pin is there but faint and
//      tilted, menu unchecked);
//   2. the palette command pins the main window (BrowserWindow
//      isAlwaysOnTop() read in the main process), the top-bar pin turns
//      pressed (upright, full strength), the View menu checkbox is checked;
//   3. the tab menu item flips its label 窗口置顶 ⇄ 取消窗口置顶 and unpins;
//   4. a click on the top-bar pin unpins, another pins again;
//   5. a window made by 移到新窗口 pins on its own (single tab): secondary
//      pinned while main is not, and the other way round; the View menu
//      checkbox follows the focused window (focus events emitted in the main
//      process: background windows never get focus) and is disabled for the
//      settings window; the menu item toggles the window it is clicked for;
//   6. a user-assigned shortcut (no default) works in main and secondary;
//   7. the settings window floats while a document window is pinned (opened
//      after the pin, unpinned with it, again when the secondary is pinned,
//      back to normal when that pinned secondary closes) and cannot pin
//      itself;
//   8. the input trace has the 'always-on-top' steps;
//   9. not kept across a restart.
// Windows stay hidden (background test mode).
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { connectCdp } from './lib/cdp.mjs'
import { pressKey, MOD_MODIFIER } from './lib/human-input.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-always-on-top-'))
const files = {}
for (const name of ['甲', '乙', '丙']) {
  files[name] = join(root, `${name}.md`)
  await fs.writeFile(files[name], `# ${name}\n\n${name}的正文。\n`)
}
const profileDir = join(root, 'profile')
const pm = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
// A user-assigned shortcut (the command has none by default).
const SHORTCUT = 'Mod+Alt+Shift+P'
const pressShortcut = (cdp) => pressKey(cdp.send, { key: 'p', code: 'KeyP', modifiers: MOD_MODIFIER | 1 | 8 })

async function launch(paths) {
  const inspectPort = 9300 + Math.floor(Math.random() * 150)
  const port = 9500 + Math.floor(Math.random() * 200)
  const app = await launchBuiltElectron({
    profileDir, cleanProfile: false, port, settingsWindow: true,
    appArgs: [...paths, '--horsemd-input-trace', `--inspect=${inspectPort}`]
  })
  app.port = port
  app.mainEval = async (expression) => {
    const [target] = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
    const reply = await new Promise((resolve) => {
      ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
    })
    ws.close()
    if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description || 'main eval failed')
    return reply.result?.result?.value
  }
  return app
}

const pageTargets = async (port) => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page')
async function waitFor(fn, label, ms = 8000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await fn()
    if (last) return last
    await sleep(150)
  }
  throw new Error(`timed out: ${label} (last: ${JSON.stringify(last)})`)
}
async function secondaryWith(port, title) {
  return waitFor(async () => {
    for (const target of (await pageTargets(port)).filter((t) => t.url.includes('hmWindow=secondary'))) {
      const cdp = await connectCdp({ port, attempts: 4, match: (t) => t.id === target.id })
      const titles = await cdp.evaluate(`[...document.querySelectorAll('.tab .tab-title')].map((n) => n.textContent)`).catch(() => [])
      if (titles.includes(title)) return Object.assign(cdp, { targetId: target.id })
      cdp.ws.close()
    }
    return null
  }, `secondary window with ${title}`)
}
const ready = (cdp) => waitFor(() => cdp.evaluate(`Boolean((${pm})?.pmViewDesc)`), 'editor ready', 15000)

// The main process's view, by window role (URL query of the window).
const ROLE_OF = `(w) => { const u = w.webContents.getURL(); return u.includes('hmWindow=secondary') ? 'secondary' : u.includes('hmWindow=settings') ? 'settings' : 'main' }`
const pinnedByRole = (app) => app.mainEval(`(() => {
  const { BrowserWindow } = require('electron')
  const roleOf = ${ROLE_OF}
  const out = {}
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed() || w.webContents.isDestroyed()) continue
    const url = w.webContents.getURL()
    if (!/index\\.html|hmWindow=/.test(url) && !process.env.ELECTRON_RENDERER_URL) continue
    ;(out[roleOf(w)] ||= []).push(w.isAlwaysOnTop())
  }
  return out
})()`)
// The window of `role`'s state; null unless there is exactly one.
const pinned = async (app, role) => {
  const list = (await pinnedByRole(app))[role] || []
  return list.length === 1 ? list[0] : null
}
const waitPinned = (app, role, on, label) => waitFor(async () => (await pinned(app, role)) === on, `${label}: ${role} ${on ? 'pinned' : 'unpinned'}`)
// A focus event for the window of `role` (background windows never get real
// focus; the View menu checkbox listens to this event).
const emitFocus = (app, role) => app.mainEval(`(() => {
  const { app, BrowserWindow } = require('electron')
  const roleOf = ${ROLE_OF}
  const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && roleOf(x) === ${JSON.stringify(role)})
  app.emit('browser-window-focus', { preventDefault() {} }, w)
  return Boolean(w)
})()`)
// View › Keep Window on Top clicked with the window of `role` focused.
const clickMenuFor = (app, role) => app.mainEval(`(() => {
  const { Menu, BrowserWindow } = require('electron')
  const roleOf = ${ROLE_OF}
  const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && roleOf(x) === ${JSON.stringify(role)})
  Menu.getApplicationMenu().getMenuItemById('view.alwaysOnTop').click(undefined, w, w.webContents)
  return true
})()`)
const menuItem = async (cdp) => {
  const snapshot = await cdp.evaluate('window.api.getMenuSnapshot()')
  const flat = (items) => items.flatMap((item) => [item, ...flat(item.submenu || [])])
  const view = snapshot.find((item) => item.label === 'View')
  const item = flat(view?.submenu || []).find((entry) => entry.label === 'Keep Window on Top')
  assert.ok(item, 'View › Keep Window on Top')
  assert.equal(item.type, 'checkbox')
  return item
}

// The top-bar pin (always there on the desktop): its state and look.
const pinButton = (cdp) => cdp.evaluate(`(() => {
  const b = document.querySelector('[data-always-on-top-button]')
  if (!b) return null
  // Hidden test windows do not run CSS transitions: read the end values.
  const svgEl = b.querySelector('svg')
  b.style.transition = 'none'
  svgEl.style.transition = 'none'
  const look = { opacity: Number(getComputedStyle(b).opacity), tilted: getComputedStyle(svgEl).transform !== 'none', filled: getComputedStyle(svgEl.querySelector('path')).fill !== 'none' }
  b.style.transition = ''
  svgEl.style.transition = ''
  return { state: b.dataset.alwaysOnTopButton, pressed: b.getAttribute('aria-pressed'), title: b.title, noDrag: b.classList.contains('drag-no'), ...look }
})()`)
// Waits until the window's top-bar pin shows `on` (true / false).
const pinShows = (cdp, on, label) => waitFor(async () => {
  const b = await pinButton(cdp)
  return b && b.state === (on ? 'on' : 'off') && b.pressed === String(on) ? b : null
}, label)
const clickPin = (cdp) => cdp.evaluate(`document.querySelector('[data-always-on-top-button]').click()`)
async function runPalette(cdp, pattern) {
  assert.ok(await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((n) => /command palette|命令面板/i.test(n.title || n.getAttribute('aria-label') || '')); b?.click(); return Boolean(b) })()`), 'palette button')
  await waitFor(() => cdp.evaluate(`Boolean(document.querySelector('.palette input'))`), 'palette open')
  await cdp.evaluate(`document.querySelector('.palette input').focus()`)
  const zh = await cdp.evaluate(`/[\u4e00-\u9fff]/.test(document.querySelector('.palette input').placeholder || '')`)
  await cdp.send('Input.insertText', { text: zh ? '置顶' : 'on Top' })
  await sleep(250)
  const clicked = await cdp.evaluate(`(() => { const item = [...document.querySelectorAll('.palette-item')].find((n) => ${pattern}.test(n.querySelector('.pi-title')?.textContent || '')); if (!item) return [...document.querySelectorAll('.palette-item .pi-title')].map((n) => n.textContent); item.click(); return true })()`)
  assert.equal(clicked, true, `palette item ${pattern} in ${JSON.stringify(clicked)}`)
}
async function openTabMenu(cdp, title) {
  const point = await cdp.evaluate(`(() => { const tab = [...document.querySelectorAll('.tab')].find((n) => n.querySelector('.tab-title')?.textContent === ${JSON.stringify(title)}); if (!tab) return null; const r = tab.getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) } })()`)
  assert.ok(point, `tab ${title}`)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...point, button: 'right', clickCount: 1 })
  await waitFor(() => cdp.evaluate(`Boolean(document.querySelector('.tab-ctxmenu'))`), 'tab menu')
}
// The tab menu's 窗口置顶 item: { text, state }; clicked when `click`.
async function pinItem(cdp, title, { click = false } = {}) {
  await openTabMenu(cdp, title)
  const item = await cdp.evaluate(`(() => { const b = document.querySelector('.tab-ctxmenu [data-tab-menu-always-on-top]'); if (!b) return null; const r = { text: b.textContent, state: b.dataset.tabMenuAlwaysOnTop, before: b.previousElementSibling?.className || '', after: b.nextElementSibling?.className || '' }; ${click ? 'b.click()' : `document.querySelector('.menu-backdrop')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`}; return r })()`)
  assert.ok(item, `窗口置顶 in the tab menu of ${title}`)
  return item
}
async function tabMenuClick(cdp, title, labelRe) {
  await openTabMenu(cdp, title)
  const clicked = await cdp.evaluate(`(() => { const item = [...document.querySelectorAll('.tab-ctxmenu .tab-menu-item')].find((b) => ${labelRe}.test(b.textContent)); if (!item) return [...document.querySelectorAll('.tab-ctxmenu .tab-menu-item')].map((b) => b.textContent); item.click(); return true })()`)
  assert.equal(clicked, true, `menu item ${labelRe} in ${JSON.stringify(clicked)}`)
}

let app = await launch([files['甲'], files['乙'], files['丙']])
try {
  await ready(app)
  await waitFor(async () => (await app.evaluate(`[...document.querySelectorAll('.tab .tab-title')].map((n) => n.textContent)`)).includes('丙.md') && 1, 'all tabs')
  const traceFile = (await app.evaluate('window.api.getInputTraceInfo()'))?.path
  assert.ok(traceFile, 'input trace on')

  // 1. Unpinned at start.
  assert.equal(await pinned(app, 'main'), false, 'main starts unpinned')
  assert.equal(await app.evaluate('window.api.capabilities.alwaysOnTop'), true)
  assert.equal(await app.evaluate('window.api.windowIsAlwaysOnTop()'), false)
  const rest = await pinShows(app, false, 'the top-bar pin, off')
  assert.ok(rest.opacity < 0.6, `faint while off (opacity ${rest.opacity})`)
  assert.equal(rest.tilted, true, 'tilted while off')
  assert.equal(rest.filled, false, 'outline while off')
  assert.match(rest.title, /^(窗口置顶|Keep Window on Top)/)
  assert.equal(rest.noDrag, true, 'the pin is not part of the drag region (.topbar .drag-no)')
  assert.equal(await app.evaluate(`document.querySelector('.topbar-spacer').nextElementSibling?.hasAttribute('data-always-on-top-button')`), true, 'left-most of the right-side buttons')
  assert.equal((await menuItem(app)).checked, false, 'menu unchecked at start')
  console.log('  ✓ starts unpinned (faint tilted pin in the top bar)')

  // 2. Palette command pins.
  await runPalette(app, /^(窗口置顶|Keep Window on Top)$/)
  await waitPinned(app, 'main', true, 'palette')
  const shown = await pinShows(app, true, 'the top-bar pin, on')
  assert.match(shown.title, /^(取消窗口置顶|Stop Keeping Window on Top)/)
  assert.equal(shown.filled, true, 'filled while on')
  assert.equal(shown.opacity, 1, 'full strength while on')
  assert.equal(shown.tilted, false, 'upright while on')
  assert.equal(await app.evaluate('window.api.windowIsAlwaysOnTop()'), true)
  assert.equal((await menuItem(app)).checked, true, 'menu checked')
  console.log('  ✓ palette command pins: isAlwaysOnTop, top-bar pin pressed, menu checked')

  // 3. Tab menu: label flips, unpins; then pins again.
  const onItem = await pinItem(app, '甲.md', { click: true })
  assert.match(onItem.text, /^(取消窗口置顶|Stop Keeping Window on Top)$/)
  assert.equal(onItem.state, 'on')
  assert.match(onItem.before, /tab-menu-item/, 'right after 移到新窗口')
  assert.match(onItem.after, /tab-menu-sep/, 'before the separator')
  await waitPinned(app, 'main', false, 'tab menu')
  await pinShows(app, false, 'top-bar pin off')
  const offItem = await pinItem(app, '甲.md', { click: true })
  assert.match(offItem.text, /^(窗口置顶|Keep Window on Top)$/)
  assert.equal(offItem.state, 'off')
  await waitPinned(app, 'main', true, 'tab menu again')
  await pinShows(app, true, 'top-bar pin on again')
  console.log('  ✓ tab menu item flips 窗口置顶 ⇄ 取消窗口置顶')

  // 4. The top-bar pin unpins, and pins again.
  await clickPin(app)
  await waitPinned(app, 'main', false, 'top-bar pin click')
  await pinShows(app, false, 'top-bar pin off after its click')
  await clickPin(app)
  await waitPinned(app, 'main', true, 'top-bar pin click again')
  await pinShows(app, true, 'top-bar pin on after its second click')
  await clickPin(app)
  await waitPinned(app, 'main', false, 'top-bar pin click, off for step 5')
  console.log('  ✓ the top-bar pin toggles (off ⇄ on)')

  // 5. A secondary window pins on its own.
  await tabMenuClick(app, '乙.md', /新窗口|New Window/)
  const s = await secondaryWith(app.port, '乙.md')
  await ready(s)
  assert.equal(await pinned(app, 'secondary'), false, 'a new window starts unpinned')
  await pinShows(s, false, 'secondary top-bar pin off')
  const sItem = await pinItem(s, '乙.md', { click: true })
  assert.match(sItem.text, /^(窗口置顶|Keep Window on Top)$/, 'offered with a single tab')
  await waitPinned(app, 'secondary', true, 'secondary tab menu')
  assert.equal(await pinned(app, 'main'), false, 'main stays unpinned')
  await pinShows(s, true, 'secondary top-bar pin on')
  await pinShows(app, false, 'main top-bar pin still off')
  //    Menu follows the focused window.
  await emitFocus(app, 'secondary')
  assert.equal((await menuItem(app)).checked, true, 'menu checked for the pinned secondary')
  await emitFocus(app, 'main')
  assert.equal((await menuItem(app)).checked, false, 'menu unchecked for main')
  //    The menu item toggles the window it is clicked for: main.
  await clickMenuFor(app, 'main')
  await waitPinned(app, 'main', true, 'menu click')
  await pinShows(app, true, 'main top-bar pin on after the menu click')
  assert.equal((await menuItem(app)).checked, true, 'menu checked after the click')
  //    Unpin the secondary (its top-bar pin): main stays pinned.
  await clickPin(s)
  await waitPinned(app, 'secondary', false, 'secondary top-bar pin')
  assert.equal(await pinned(app, 'main'), true, 'main stays pinned')
  await emitFocus(app, 'secondary')
  assert.equal((await menuItem(app)).checked, false, 'menu unchecked for the unpinned secondary')
  await emitFocus(app, 'main')
  assert.equal((await menuItem(app)).checked, true, 'menu checked for pinned main')
  console.log('  ✓ secondary pins independently; menu checkbox follows the focused window and toggles it')

  // 6. A user-assigned shortcut, in main and in the secondary.
  await app.evaluate(`(() => {
    const key = 'horsemd.keybindings.v1'
    const next = JSON.stringify({ version: 1, overrides: { 'window.alwaysOnTop': [${JSON.stringify(SHORTCUT)}] } })
    localStorage.setItem(key, next)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
  })()`)
  await sleep(500)
  await pinShows(app, true, 'main pinned before its shortcut')
  await app.evaluate(`(${pm}).focus()`)
  await pressShortcut(app)
  await waitPinned(app, 'main', false, 'shortcut in main')
  await pinShows(app, false, 'main top-bar pin off after the shortcut')
  await s.evaluate(`(${pm}).focus()`)
  await waitFor(() => s.evaluate(`localStorage.getItem('horsemd.keybindings.v1')?.includes('window.alwaysOnTop')`), 'binding seen by the secondary')
  await sleep(300)
  await pressShortcut(s)
  await waitPinned(app, 'secondary', true, 'shortcut in the secondary')
  assert.equal(await pinned(app, 'main'), false, 'the secondary shortcut leaves main alone')
  await pinShows(s, true, 'the secondary renderer knows it is pinned')
  await pressShortcut(s)
  await waitPinned(app, 'secondary', false, 'shortcut again in the secondary')
  console.log(`  ✓ a user-assigned shortcut (${SHORTCUT}) toggles the window it is pressed in`)

  // 7. The settings window floats while a document window is pinned.
  await runPalette(app, /^(窗口置顶|Keep Window on Top)$/)
  await waitPinned(app, 'main', true, 'palette before settings')
  await app.evaluate(`window.api.openSettingsWindow()`)
  const settingsTarget = await waitFor(async () => (await pageTargets(app.port)).find((t) => t.url.includes('hmWindow=settings')), 'settings window')
  const sw = await connectCdp({ port: app.port, attempts: 20, match: (t) => t.id === settingsTarget.id })
  await waitFor(() => sw.evaluate(`Boolean(document.querySelector('.settings-page'))`), 'settings page')
  await waitPinned(app, 'settings', true, 'settings opened while main is pinned')
  assert.equal(await sw.evaluate('window.api.windowSetAlwaysOnTop(false)'), false, 'the settings window cannot change itself')
  assert.equal(await pinned(app, 'settings'), true, 'still floating after its own request')
  await emitFocus(app, 'settings')
  const settingsMenu = await menuItem(app)
  assert.equal(settingsMenu.enabled, false, 'menu disabled for the settings window')
  assert.equal(settingsMenu.checked, false)
  await clickMenuFor(app, 'settings')
  await sleep(300)
  assert.equal(await pinned(app, 'main'), true, 'a menu click in the settings window changes nothing')
  assert.equal((await menuItem(app)).checked, false, 'the checkbox put back')
  await clickPin(app)
  await waitPinned(app, 'main', false, 'unpin main')
  await waitPinned(app, 'settings', false, 'settings back to normal with nothing pinned')
  await pinItem(s, '乙.md', { click: true })
  await waitPinned(app, 'secondary', true, 'pin the secondary')
  await waitPinned(app, 'settings', true, 'settings floats with the pinned secondary')
  await s.evaluate(`window.api.windowClose()`).catch(() => {})
  await waitFor(async () => !(await pinnedByRole(app)).secondary && 1, 'the secondary closed')
  await waitPinned(app, 'settings', false, 'the pinned window closed: settings back to normal')
  console.log('  ✓ the settings window floats while a document window is pinned (open, unpin, close)')

  // 7b. A tab moved out of a pinned window opens pinned (it lands over its
  //     source; unpinned it would sit behind it).
  await runPalette(app, /^(窗口置顶|Keep Window on Top)$/)
  await waitPinned(app, 'main', true, 'main pinned before moving 丙 out')
  await tabMenuClick(app, '丙.md', /新窗口|New Window/)
  const s2 = await secondaryWith(app.port, '丙.md')
  await ready(s2)
  await waitPinned(app, 'secondary', true, 'moved out of a pinned window: pinned too')
  await pinShows(s2, true, 'top-bar pin on in the window moved out of a pinned one')
  await s2.evaluate(`window.api.windowClose()`).catch(() => {})
  await waitFor(async () => !(await pinnedByRole(app)).secondary && 1, 'the second secondary closed')
  await clickPin(app)
  await waitPinned(app, 'main', false, 'unpin main after 7b')
  console.log('  ✓ a tab moved out of a pinned window opens pinned')

  // 8. Trace.
  const steps = (await fs.readFile(traceFile, 'utf8')).split('\n').filter(Boolean)
    .map((line) => { try { return JSON.parse(line) } catch { return null } })
    .filter((entry) => entry?.kind === 'window' && entry.step === 'always-on-top')
  const has = (role, on) => steps.some((entry) => entry.role === role && entry.on === on)
  for (const [role, on] of [['main', true], ['main', false], ['secondary', true], ['secondary', false], ['settings', true], ['settings', false]]) {
    assert.ok(has(role, on), `trace always-on-top ${role} ${on}: ${JSON.stringify(steps)}`)
  }
  assert.ok(steps.every((entry) => Number.isInteger(entry.wid)), 'wid traced')
  console.log(`  ✓ trace: ${steps.length} always-on-top steps`)

  // 9. Not kept across a restart.
  await runPalette(app, /^(窗口置顶|Keep Window on Top)$/)
  await waitPinned(app, 'main', true, 'pinned before the restart')
  await stopBuiltElectron(app).catch(() => {})
  app = await launch([files['甲']])
  await ready(app)
  assert.equal(await pinned(app, 'main'), false, 'unpinned after a restart')
  await pinShows(app, false, 'top-bar pin off after a restart')
  console.log('  ✓ not kept across a restart')
} finally {
  await stopBuiltElectron(app, { removeProfile: false }).catch(() => {})
}
await fs.rm(root, { recursive: true, force: true })
console.log('PASS always on top: palette / tab menu / top-bar pin / View menu / user shortcut, per window (main and torn-off secondary), settings window floats with a pinned document window, traced, not kept after restart')
