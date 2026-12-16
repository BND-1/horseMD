// The first-run welcome document follows the interface language while it is
// untouched (App Store report 2026-12-05: system language Chinese, interface
// switched to English, the welcome document stayed Chinese). Real app, fresh
// profile with a Chinese system language: Settings › 通用 › English turns the
// welcome tab English (title + text, still clean), 中文 turns it back; once
// edited it is the user's text and a language change leaves it alone.
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const root = join(tmpdir(), `horsemd-welcome-language-${process.pid}`)
const port = Number(process.env.CDP_PORT || 9690 + (process.pid % 50))
let app = null

const waitFor = async (check, message, attempts = 100) => {
  let value
  for (let i = 0; i < attempts; i++) {
    value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`${message} (last: ${JSON.stringify(value)})`)
}
const click = async (point) => {
  assert.ok(point, 'nothing to click')
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point })
  await sleep(250)
}
const centerOf = (expr) => app.evaluate(`(() => { const n = ${expr}; if (!n) return null; n.scrollIntoView?.({ block: 'center' }); const r = n.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
const welcomeTab = `[...document.querySelectorAll('.tab')].find((t) => t.offsetParent && /欢迎使用 HorseMD|Welcome to HorseMD/.test(t.textContent))`
// What the welcome tab shows: its title, dirty dot and the editor's H1.
const state = () => app.evaluate(`(() => {
  const tab = ${welcomeTab}
  const editor = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
  return {
    title: tab ? tab.textContent.trim() : null,
    dirty: Boolean(tab?.querySelector('.tab-close.dirty')),
    h1: editor?.querySelector('h1')?.textContent.trim() || null,
    tabs: document.querySelectorAll('.tab').length
  }
})()`)
const setLanguage = async (label) => {
  await click(await centerOf(`[...document.querySelectorAll('button')].find((b) => b.offsetParent && /^(设置|Settings)$/.test(b.getAttribute('aria-label') || b.title || ''))`))
  await waitFor(() => app.evaluate(`Boolean(document.querySelector('.settings-nav-item'))`), 'settings did not open')
  await click(await centerOf(`[...document.querySelectorAll('.settings-nav-item')].find((b) => /^(通用|General)$/.test(b.textContent.trim()))`))
  await click(await waitFor(() => centerOf(`[...document.querySelectorAll('.settings-lang')].find((b) => b.offsetParent && b.textContent.trim() === ${JSON.stringify(label)})`), `no ${label} button`))
  await waitFor(() => app.evaluate(`document.querySelector('.settings-lang.active')?.textContent.trim() === ${JSON.stringify(label)}`), `${label} not active`)
  await click(await waitFor(() => centerOf(welcomeTab), 'welcome tab gone'))
}

try {
  await rm(root, { recursive: true, force: true })
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port, appArgs: ['--lang=zh-CN'] })
  await app.send('Runtime.enable')

  // 1) First run on a Chinese system: the Chinese welcome document.
  let s = await waitFor(async () => { const v = await state(); return v.h1 ? v : null }, 'no welcome document')
  assert.equal(s.title, '欢迎使用 HorseMD.md')
  assert.match(s.h1, /^欢迎使用 HorseMD/)
  assert.equal(s.dirty, false)
  console.log('  ✓ first run (zh system): 欢迎使用 HorseMD, clean')

  // 2) English: the same tab, now English, still clean; no extra tab.
  await setLanguage('English')
  s = await waitFor(async () => { const v = await state(); return /^Welcome to HorseMD/.test(v.h1 || '') ? v : null }, 'welcome did not turn English')
  assert.equal(s.title, 'Welcome to HorseMD.md')
  assert.equal(s.dirty, false, 'not unsaved')
  const tabs = s.tabs
  console.log('  ✓ English: Welcome to HorseMD, clean')

  // 3) Back to Chinese.
  await setLanguage('中文')
  s = await waitFor(async () => { const v = await state(); return /^欢迎使用 HorseMD/.test(v.h1 || '') ? v : null }, 'welcome did not turn Chinese again')
  assert.equal(s.title, '欢迎使用 HorseMD.md')
  assert.equal(s.dirty, false)
  assert.equal(s.tabs, tabs, 'tab count unchanged')
  console.log('  ✓ 中文 again')

  // 4) Edited: the user's text stays as it is.
  const h1 = await centerOf(`[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)?.querySelector('h1')`)
  await click(h1)
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 })
  await app.send('Input.insertText', { text: '笔记' })
  await waitFor(async () => (await state()).dirty, 'edit did not mark the tab unsaved')
  await setLanguage('English')
  await sleep(800)
  s = await state()
  // Edited, it is the user's document: named after its heading like any
  // unsaved document (lib/document-title.js).
  assert.match(s.title, /^欢迎使用 HorseMD.*笔记$/, `edited welcome named after its heading: ${s.title}`)
  assert.match(s.h1, /笔记$/, `edited text kept: ${s.h1}`)
  assert.equal(s.dirty, true)
  console.log('  ✓ edited: kept (Chinese + the typed text) after switching to English')

  console.log('PASS welcome language: the untouched welcome document follows the interface language (zh → en → zh, clean); an edited one is left alone')
} finally {
  if (app) await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
