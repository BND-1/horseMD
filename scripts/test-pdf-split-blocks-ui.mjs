// #221 in the app: a short and a long code block under two headings, the PDF
// Studio's 内容跨页时 pressed with the mouse, the choice kept for the next
// export and for printing. The cut itself: test-pdf-split-blocks.mjs.
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { chooseContextExportFormat } from './lib/context-menu.mjs'

const root = `/tmp/horsemd-pdf-split-ui-${process.pid}`
const fixture = join(root, 'stack.md')
const COUNT = 41
const markdown = ['# 栈', '', '## 1、栈的基本操作', '', '```', '初始化', '判空', '进栈', '出栈', '取栈顶元素', '```', '',
  '## 2、数组模拟栈', '', '```cpp', ...Array.from({ length: COUNT }, (_, i) => `int L${String(i + 1).padStart(3, '0')}x = ${i};`), '```', '',
  '## 3、引用', '', ...Array.from({ length: 30 }, (_, i) => `> 引用第 ${i + 1} 行\n>`), ''].join('\n')

const waitFor = async (check, message, attempts = 200) => {
  for (let i = 0; i < attempts; i += 1) { const v = await check(); if (v) return v; await sleep(100) }
  throw new Error(message)
}
await rm(root, { recursive: true, force: true })
await mkdir(root, { recursive: true })
await writeFile(fixture, markdown, 'utf8')
const app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 9870 + process.pid % 60, appArgs: [fixture, '--horsemd-input-trace'] })
const { send, evaluate } = app
const press = async (find, button = 'left') => {
  const point = await waitFor(() => evaluate(`(() => { const node = ${find}; if (!node) return null; node.scrollIntoView?.({ block: 'center' }); const r = node.getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 } })()`), `not found: ${find}`)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button, clickCount: 1, ...point })
}
const token = () => evaluate(`document.querySelector('.hm-pdf-preview')?.dataset.previewToken || ''`)
const ready = async (before = '') => {
  await sleep(420)
  await waitFor(() => evaluate(`(() => { const p = document.querySelector('.hm-pdf-preview'); return !!p?.dataset.previewToken && p.dataset.previewToken !== ${JSON.stringify(before)} && p.dataset.loadedToken === p.dataset.previewToken && !document.querySelector('.hm-pdf-preview-progress') })()`), 'no preview')
}
const chosen = () => evaluate(`[...document.querySelectorAll('[data-pdf-split-blocks] button')].map((b) => b.getAttribute('aria-pressed')).join()`)
// The pages the long block's lines are on, from the PDF that is saved.
const codePages = async (shot) => {
  const data = Uint8Array.from(await evaluate('Array.from(window.__horsemdLastPdfPreviewData || [])'))
  if (process.env.SHOTS) {
    await mkdir(process.env.SHOTS, { recursive: true })
    await writeFile(join(process.env.SHOTS, `${shot}.pdf`), data)
    await writeFile(join(process.env.SHOTS, `${shot}.png`), Buffer.from(await send('Page.captureScreenshot', { format: 'png' }).then((r) => (r.result || r).data), 'base64'))
  }
  const pdf = await getDocument({ data }).promise
  const lines = []
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const text = (await (await pdf.getPage(number)).getTextContent()).items.map(({ str }) => str).join('')
    for (const match of text.matchAll(/L(\d{3})x/g)) lines.push({ line: Number(match[1]), number })
  }
  const pages = pdf.numPages
  await pdf.destroy()
  assert.deepEqual(lines.map(({ line }) => line), Array.from({ length: COUNT }, (_, i) => i + 1), `${shot}: code lines`)
  return { on: [...new Set(lines.map(({ number }) => number))], pages }
}
const open = async (what) => {
  await press(`document.querySelector('.tab.active')`, 'right')
  await chooseContextExportFormat(evaluate, what)
  await ready()
}
try {
  await waitFor(() => evaluate(`[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)?.querySelectorAll('.milkdown-code-block').length === 2`), 'the document did not open')
  await sleep(800)
  await evaluate(`window.__HORSEMD_TEST_CAPTURE_PDF__ = true; window.__HORSEMD_TEST_CAPTURE_PDF_DATA__ = true`)
  await open('PDF')
  assert.equal(await chosen(), 'true,false', 'split is the default')
  const split = await codePages('split')
  assert.deepEqual(split.on, [1, 2], 'the long code block starts on page 1 and goes on on page 2')

  let before = await token()
  await press(`document.querySelectorAll('[data-pdf-split-blocks] button')[1]`)
  await ready(before)
  assert.equal(await chosen(), 'false,true')
  const whole = await codePages('whole')
  assert.deepEqual(whole.on, [2], 'kept whole: the block is on page 2 alone')

  await press(`document.querySelector('.hm-pdf-close')`)
  await waitFor(() => evaluate(`!document.querySelector('.hm-pdf-studio')`), 'the studio did not close')
  await open('PDF')
  assert.equal(await chosen(), 'false,true', 'the choice is kept')
  assert.deepEqual((await codePages('again')).on, [2])
  before = await token()
  await press(`document.querySelectorAll('[data-pdf-split-blocks] button')[0]`)
  await ready(before)
  assert.deepEqual((await codePages('back')).on, [1, 2])
  console.log(`PASS PDF 内容跨页时: split pages ${split.on} (${split.pages} in all), whole page ${whole.on} (${whole.pages}), the choice is kept`)
} finally {
  await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
