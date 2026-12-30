// #220 (Windows): the switches of the export windows could not be clicked, only
// their words: they lay over the activity bar, which the window is dragged by.
// Every control of every layer over the app is a place to click, and each
// export switch answers to a press on the switch, its words and its state.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { chooseContextExportFormat } from './lib/context-menu.mjs'
import { dragProblems } from './lib/drag-region.mjs'
import { sleep } from './lib/cdp.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-export-switch-'))
const file = join(root, 'a.md')
await writeFile(file, '---\ntitle: x\n---\n\n# a\n\n## b\n\ntext\n')
const app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 29640 + process.pid % 40, appArgs: [file, '--horsemd-input-trace'] })
const js = (code) => app.evaluate(code)
const until = async (code, what) => { for (let i = 0; i < 100; i += 1) { if (await js(`Boolean(${code})`)) return; await sleep(80) } throw new Error(what) }
const press = async ({ x, y }, button = 'left') => {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 })
  await sleep(60)
}
const middle = (code) => js(`(() => { const b = ${code}.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 } })()`)
const clickable = async (selector, what) => assert.deepEqual(await js(dragProblems(`[...document.querySelectorAll('${selector}')]`)), [], `${what}: presses that move the window`)
let checked = 0
try {
  await until(`document.querySelector('.tab.active') && document.querySelector('.ProseMirror')`, 'no document')
  // The check itself: the bar is dragged by, its buttons are not.
  assert.equal(await js(`getComputedStyle(document.querySelector('.activity-bar')).webkitAppRegion`), 'drag')
  for (const format of ['PDF', 'HTML', '(.png)']) {
    await press(await middle(`document.querySelector('.tab.active')`), 'right')
    await clickable('.tab-ctxmenu', 'the tab menu')
    await chooseContextExportFormat(js, format)
    await until(`document.querySelectorAll('.hm-pdf-studio .hm-pdf-switch').length > 0`, `${format}: no window`)
    // All that opens under a switch is there too.
    for (let index = 0; index < await js(`document.querySelectorAll('.hm-pdf-switch').length`); index += 1) {
      const one = `document.querySelectorAll('.hm-pdf-switch')[${index}]`
      const state = () => js(`${one}.getAttribute('aria-checked')`)
      for (const part of ['.hm-pdf-switch-track', 'b', 'em']) {
        await js(`(${one}.scrollIntoView({ block: 'center' }), true)`)
        await clickable('.hm-pdf-studio', format)
        const before = await state()
        await press(await middle(`${one}.querySelector('${part}')`))
        assert.notEqual(await state(), before, `${format}, switch ${index + 1}: a press on ${part}`)
      }
      if (await state() !== 'true') { await js(`(${one}.scrollIntoView({ block: 'center' }), true)`); await press(await middle(one)) }
      checked += 1
    }
    await js(`document.querySelector('.hm-pdf-close').click()`)
    await until(`!document.querySelector('.hm-pdf-studio')`, `${format}: did not close`)
  }
  console.log(`PASS export switches (#220): ${checked} switches answer on the switch, the words and the state; nothing over the activity bar moves the window`)
} finally {
  await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
