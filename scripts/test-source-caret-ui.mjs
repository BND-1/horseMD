// Source mode draws its own (thicker) caret. It must stand exactly where
// Chromium's caret is (user report 2026-12-12: Enter at a paragraph's end
// seemed to need two presses, and a click on an empty line seemed to miss —
// the drawn caret stayed at the end of the line above).
// The truth is Chromium's caret itself: it is painted magenta, the drawn one
// is made transparent, and its pixels are read from a screenshot. Compared
// after clicks on empty lines, at both sides of a soft wrap and at 40 random
// points, after Enter / typing / arrows / Home / End, in an LF and a CRLF
// file. Also: a click on the right half of a line's first character puts the
// caret after it (it was pulled back to the line start), and scrolling right
// after a mode switch is not undone by the switch's settling passes.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-source-caret-'))
const long = '这是一段很长的中文用来换行测试光标位置，'.repeat(8)
const english = 'The quick brown fox jumps over the lazy dog and keeps running '.repeat(4).trim()
const lines = ['# 标题一', '', '第一段文字', '', '', long, '', english, '😀 表情 **加粗**', '', '```js', 'const a = 1', '```', '', '| a | b |', '| - | - |', '| 1 | 2 |', '', '结尾']
const lf = join(root, 'lf.md')
const crlf = join(root, 'crlf.md')
const tall = join(root, 'tall.md')
await writeFile(lf, lines.join('\n') + '\n')
await writeFile(crlf, lines.join('\r\n') + '\r\n')
await writeFile(tall, Array.from({ length: 160 }, (_, i) => `第 ${i} 段 ${'内容'.repeat(i % 40)}`).join('\n\n') + '\n')

const area = "[...document.querySelectorAll('textarea.source-editor')].find((node) => node.offsetParent)"
const KEYS = { Enter: 13, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Backspace: 8 }
let seed = 20261212
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }

async function open(file) {
  const app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 28700 + (process.pid % 200), appArgs: [file] })
  const { evaluate, send } = app
  const until = async (expression, label, ms = 10000) => {
    const end = Date.now() + ms
    while (!(await evaluate(expression).catch(() => false))) {
      if (Date.now() > end) throw new Error(label)
      await sleep(60)
    }
  }
  // A background test window is not the active one, and an inactive page has
  // no caret to compare with.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await until("[...document.querySelectorAll('.ProseMirror')].some((node) => node.offsetParent && node.dataset.horsemdReady === 'true')", 'the editor did not open')
  const toggle = () => evaluate(`(() => { const b = [...document.querySelectorAll('.status-btn')].find((n) => /源码|Source/.test(n.title)); b.click(); return true })()`)
  return { app, evaluate, send, until, toggle }
}

async function caretMatches(file, label) {
  const { app, evaluate, send, until, toggle } = await open(file)
  try {
    await toggle()
    await until(`Boolean(${area})`, 'source mode did not open')
    await evaluate(`(() => {
      const style = document.createElement('style')
      style.textContent = '.hm-source-caret{opacity:0!important;animation:none!important}textarea.source-editor{caret-color:rgb(255,0,255)!important}'
      document.head.append(style)
      return true
    })()`)
    await sleep(900)
    const key = async (name) => {
      const common = { key: name, code: name, windowsVirtualKeyCode: KEYS[name] }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...common, ...(name === 'Enter' ? { text: '\r' } : {}) })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common })
      await sleep(130)
    }
    const click = async (x, y) => {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
      await sleep(130)
    }
    const nativeCaret = async () => {
      for (let attempt = 0; attempt < 20; attempt += 1) { // it blinks
        const shot = await send('Page.captureScreenshot', { format: 'png' })
        const box = await evaluate(`(async () => {
          const bytes = Uint8Array.from(atob(${JSON.stringify(shot.result.data)}), (c) => c.charCodeAt(0))
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
          const canvas = new OffscreenCanvas(image.width, image.height)
          const context = canvas.getContext('2d')
          context.drawImage(image, 0, 0)
          const { data } = context.getImageData(0, 0, image.width, image.height)
          let left = Infinity, top = Infinity, bottom = -1
          for (let i = 0; i < data.length; i += 4) {
            if (data[i] < 200 || data[i + 1] > 90 || data[i + 2] < 200) continue
            const x = (i / 4) % image.width, y = Math.floor(i / 4 / image.width)
            left = Math.min(left, x); top = Math.min(top, y); bottom = Math.max(bottom, y + 1)
          }
          const scale = image.width / innerWidth
          return bottom < 0 ? null : { left: left / scale, middle: (top + bottom) / 2 / scale }
        })()`)
        if (box) return box
        await sleep(70)
      }
      return null
    }
    const state = () => evaluate(`(() => {
      const t = ${area}
      const bar = document.querySelector('.hm-source-caret')
      const r = bar.getBoundingClientRect()
      const before = t.value.slice(0, t.selectionStart)
      return { offset: t.selectionStart, line: before.split('\\n').length - 1, column: before.length - before.lastIndexOf('\\n') - 1, shown: bar.style.display !== 'none', right: r.right, middle: (r.top + r.bottom) / 2 }
    })()`)
    const check = async (what) => {
      const [native, drawn] = [await nativeCaret(), await state()]
      assert.ok(native, `${label}: ${what}: no native caret to compare with`)
      const detail = JSON.stringify({ native, drawn })
      assert.ok(drawn.shown, `${label}: ${what}: the caret is not drawn ${detail}`)
      assert.ok(Math.abs(drawn.middle - native.middle) <= 3, `${label}: ${what}: the caret is drawn on another line ${detail}`)
      assert.ok(Math.abs(drawn.right - native.left) <= 2.5, `${label}: ${what}: the caret is drawn at another character ${detail}`)
      return drawn
    }
    const g = await evaluate(`(() => {
      const t = ${area}
      const r = t.getBoundingClientRect(), s = getComputedStyle(t)
      return { x: r.left + parseFloat(s.paddingLeft), y: r.top + parseFloat(s.paddingTop) - t.scrollTop, line: parseFloat(s.lineHeight), font: parseFloat(s.fontSize), width: t.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) }
    })()`)
    const at = (row, x) => click(g.x + x, g.y + g.line * (row + 0.5))

    // Empty lines, line ends, both sides of a soft wrap.
    for (const row of [1, 3, 4]) {
      await at(row, 300)
      const caret = await check(`click on the empty line ${row}`)
      assert.deepEqual([caret.line, caret.column], [row, 0], `${label}: click on the empty line ${row}`)
    }
    await at(5, g.width - 3)
    await check('click at the end of a wrapped row')
    await at(6, 2)
    await check('click at the start of the next row')
    for (const name of ['End', 'ArrowRight', 'ArrowLeft', 'Home', 'ArrowUp', 'ArrowDown', 'End', 'ArrowDown', 'ArrowUp']) {
      await key(name)
      await check(`${name} in a wrapped paragraph`)
    }
    for (let i = 0; i < 40; i += 1) {
      const row = Math.floor(random() * 21)
      const x = random() * (g.width + 60) - 30
      await at(row, x)
      await check(`random click ${i} (row ${row}, x ${Math.round(x)})`)
    }

    // The first character of a line: its left half is before it, its right
    // half after it.
    for (const [line, half, column] of [[2, 0.25, 0], [2, 0.8, 1], [0, 0.15, 0], [0, 0.5, 1]]) {
      await at(line, g.font * half)
      const caret = await check(`first character, ${half} em`)
      assert.deepEqual([caret.line, caret.column], [line, column], `${label}: click ${half} em into line ${line}`)
    }

    // One Enter at a paragraph's end is one new line, shown at once.
    await at(2, 400)
    const start = await check('paragraph end')
    assert.deepEqual([start.line, start.column], [2, 5])
    for (let press = 1; press <= 3; press += 1) {
      await key('Enter')
      const caret = await check(`Enter ${press} at a paragraph's end`)
      assert.deepEqual([caret.line, caret.column], [2 + press, 0], `${label}: Enter ${press}`)
      assert.ok(Math.abs(caret.middle - start.middle - press * g.line) <= 2, `${label}: Enter ${press} moves the caret one line down`)
    }
    await send('Input.insertText', { text: '新的一行' })
    await sleep(150)
    assert.equal((await check('typing on the new line')).column, 4)
    await key('Backspace')
    await check('Backspace')
    // At the end of the document.
    const below = await evaluate(`(() => { const t = ${area}; t.scrollTop = t.scrollHeight; const r = t.getBoundingClientRect(); return { x: r.left + 300, y: r.bottom - 80 } })()`)
    await sleep(200)
    await click(below.x, below.y)
    const last = await check('click below the last line')
    assert.equal(last.offset, await evaluate(`${area}.value.length`), `${label}: a click below the text goes to its end`)
    await key('Enter')
    await check('Enter at the end of the document')
  } finally {
    await stopBuiltElectron(app)
  }
}

async function scrollAfterSwitch() {
  const { app, evaluate, send, until, toggle } = await open(tall)
  try {
    const wheel = async (selector, dy) => {
      const point = await evaluate(`(() => { const r = (${selector}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY: dy })
    }
    const host = "[...document.querySelectorAll('.editor-scroll')].find((node) => node.offsetParent)"
    // Reading (the caret is off screen): the switch restores the viewport.
    await evaluate(`(${host}).scrollTop = 2400`)
    await sleep(300)
    for (const [pane, ready] of [[area, `Boolean(${area})`], [host, `Boolean(${host})`]]) {
      await toggle()
      await until(ready, 'the mode did not switch')
      await sleep(60)
      const before = await evaluate(`(${pane}).scrollTop`)
      await wheel(pane, 900)
      // Windows animates the wheel: until it moved and came to rest.
      let scrolled = before
      for (let i = 0, still = 0; i < 100 && still < 3; i += 1) {
        await sleep(40)
        const now = await evaluate(`(${pane}).scrollTop`)
        still = now === scrolled && now !== before ? still + 1 : 0
        scrolled = now
      }
      assert.ok(scrolled > before + 400, `the wheel scrolls right after a switch (${before} → ${scrolled})`)
      await sleep(1200)
      const settled = await evaluate(`(${pane}).scrollTop`)
      assert.ok(Math.abs(settled - scrolled) < 350, `a scroll right after a mode switch stays (${before} → ${scrolled} → ${settled})`)
    }
  } finally {
    await stopBuiltElectron(app)
  }
}

try {
  await caretMatches(lf, 'LF')
  await caretMatches(crlf, 'CRLF')
  await scrollAfterSwitch()
  console.log('PASS source caret: drawn where Chromium\'s own caret is (empty lines, soft wraps, 40 random clicks, arrows, Enter, typing, end of file; LF + CRLF); one Enter = one line; the first character can be passed by a click; a scroll right after a mode switch stays')
} finally {
  await rm(root, { recursive: true, force: true })
}
