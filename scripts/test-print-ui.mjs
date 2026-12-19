// 打印 (#209): the PDF Studio in print mode. The print preview is made from the
// very document that goes to the system's print dialog, so header, footer,
// page numbers and scale are checked in the preview's own PDF; the dialog
// itself is never opened in a test run (main/print-page.js records the
// settings). HORSEMD_TEST_PRINTER=<name> prints to that printer instead.
import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { chooseContextExportFormat } from './lib/context-menu.mjs'

const ROOT = join(tmpdir(), 'horsemd-print-ui')
const DOC = join(ROOT, 'print me.md')
const TEXT = [
  '---', 'title: 打印测试', '---', '',
  '# 打印测试 "quoted" <b>', '',
  ...Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 段 paragraph ${i + 1}，这是一段正文，用来把文档撑到好几页，看页码对不对。\n`),
  '```js', 'const a = 1', '```', ''
].join('\n')
const INSPECT_PORT = 9560 + Math.floor(Math.random() * 40)
const temps = async () => (await readdir(tmpdir())).filter((name) => /^horsemd-pdf-/.test(name))

async function mainEval(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${INSPECT_PORT}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  assert.ok(!reply.result?.exceptionDetails, JSON.stringify(reply.result?.exceptionDetails))
  return reply.result?.result?.value
}

await rm(ROOT, { recursive: true, force: true })
await mkdir(ROOT, { recursive: true })
await writeFile(DOC, TEXT, 'utf8')
const tempsBefore = new Set(await temps())
const app = await launchBuiltElectron({
  profileDir: join(ROOT, 'profile'), port: 9600 + Math.floor(Math.random() * 40),
  appArgs: [DOC, `--inspect=${INSPECT_PORT}`]
})
const { send, evaluate } = app
const waitFor = async (expression, what, ms = 20000) => {
  for (const start = Date.now(); Date.now() - start < ms; await sleep(150)) if (await evaluate(expression)) return
  throw new Error(`timeout: ${what} — ${await evaluate(`[...document.querySelectorAll('.tab')].map((n) => n.textContent).join('|') + ' :: ' + document.body.innerText.slice(0, 300)`)}`)
}
const STUDIO = '.hm-pdf-studio'
const ready = async (previous = '') => {
  await waitFor(`(() => {
    const preview = document.querySelector('.hm-pdf-preview')
    return !!preview?.dataset.previewToken && preview.dataset.previewToken !== ${JSON.stringify(previous)} &&
      preview.dataset.loadedToken === preview.dataset.previewToken &&
      !document.querySelector('.hm-pdf-preview-progress') && !document.querySelector('.hm-pdf-studio-footer .primary')?.disabled
  })()`, 'preview not ready')
  return evaluate(`document.querySelector('.hm-pdf-preview').dataset.previewToken`)
}
// The preview's pages: size, text and where each text stands.
const readPreview = async () => {
  const bytes = await evaluate(`Array.from(window.__horsemdLastPdfPreviewData)`)
  const pdf = await getDocument({ data: Uint8Array.from(bytes), verbosity: 0 }).promise
  const pages = []
  for (let n = 1; n <= pdf.numPages; n += 1) {
    const page = await pdf.getPage(n)
    const { width, height } = page.getViewport({ scale: 1 })
    const items = (await page.getTextContent()).items.filter((item) => item.str.trim())
    pages.push({ width: Math.round(width), height: Math.round(height), items, text: items.map((item) => item.str).join(' ').replace(/\s+/g, ' ') })
  }
  return pages
}
const set = (label, value) => evaluate(`(() => {
  const button = [...document.querySelectorAll('.hm-pdf-settings [role="switch"]')].find((node) => ${label}.test(node.querySelector('b').textContent))
  if (button) { if (button.getAttribute('aria-checked') !== String(${JSON.stringify(value)})) button.click(); return true }
  const field = [...document.querySelectorAll('.hm-pdf-settings label')].find((node) => ${label}.test(node.textContent))
  const input = field?.querySelector('input, select')
  if (!input) return false
  const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, ${JSON.stringify(value)})
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  return true
})()`)
const change = async (label, value) => {
  const before = await ready()
  assert.ok(await set(label, value), `no setting ${label}`)
  await ready(before)
}
const tabMenu = async () => {
  const point = await evaluate(`(() => { const r = [...document.querySelectorAll('.tab')].find((node) => node.offsetParent && /print me/.test(node.textContent)).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...point, button: 'right', clickCount: 1 })
  await waitFor(`!!document.querySelector('[data-print]')`, 'no 打印 in the tab menu')
}
const openStudio = async () => {
  await tabMenu()
  await evaluate(`document.querySelector('[data-print]').click()`)
  await waitFor(`document.querySelector('${STUDIO}')?.dataset.purpose === 'print'`, 'no print studio')
  await ready()
}
const print = () => evaluate(`document.querySelector('.hm-pdf-studio-footer .primary').click()`)
const calls = () => mainEval(`globalThis.__hmTestPrintCalls || []`)

try {
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })
  await evaluate(`(window.__HORSEMD_TEST_CAPTURE_PDF_DATA__ = true, true)`)
  await waitFor(`[...document.querySelectorAll('.ProseMirror')].some((node) => node.offsetParent && node.textContent.includes('第 60 段'))`, 'document not open')

  // 1. The Studio in print mode: what paper has no use for is not offered.
  await openStudio()
  const look = await evaluate(`({
    title: document.querySelector('#hm-pdf-studio-title').textContent,
    button: document.querySelector('.hm-pdf-studio-footer .primary').textContent,
    settings: document.querySelector('.hm-pdf-settings').textContent
  })`)
  assert.match(look.title, /^(打印|Print)/)
  assert.match(look.button, /打印|Print/)
  assert.doesNotMatch(look.settings, /书签|Bookmark|页码范围|Page range/i)

  if (process.env.SHOT) { const shot = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(process.env.SHOT, Buffer.from(shot.data || shot.result.data, 'base64')) }

  // 2. Page numbers on every page, at the bottom right; no header.
  let pages = await readPreview()
  assert.ok(pages.length >= 3, `${pages.length} pages`)
  pages.forEach((page, index) => {
    assert.deepEqual([page.width, page.height], [595, 842], 'A4')
    const number = page.items.filter((item) => item.transform[5] < 57)
    assert.equal(number.map((item) => item.str).join('').replace(/\s/g, ''), `${index + 1}/${pages.length}`, 'page number')
    assert.ok(number.at(-1).transform[4] > 400, 'page number at the right')
    assert.ok(!page.items.some((item) => item.transform[5] > 842 - 50), 'nothing in the top margin')
  })
  const plain = pages

  // 3. Print: the system dialog gets this paper; the Studio closes.
  await print()
  await waitFor(`!document.querySelector('${STUDIO}')`, 'the studio stays open after printing')
  if (!process.env.HORSEMD_TEST_PRINTER) {
    assert.deepEqual(await calls(), [{ silent: false, printBackground: true, landscape: false, pageSize: 'A4', margins: { marginType: 'none' } }])
  }
  assert.deepEqual((await temps()).filter((name) => !tempsBefore.has(name)), [], 'temp folder left')

  // 4. The exported PDF of the same document breaks its pages at the same text.
  await tabMenu()
  await chooseContextExportFormat(evaluate, 'PDF')
  await waitFor(`document.querySelector('${STUDIO}')?.dataset.purpose === 'pdf'`, 'no PDF studio')
  await ready()
  const exported = await readPreview()
  const body = (list) => list.map((page) => page.items.filter((item) => item.transform[5] >= 57).map((item) => [item.str, Math.round(item.transform[4]), Math.round(item.transform[5])]))
  assert.deepEqual(body(plain), body(exported), 'print and PDF export lay the pages out differently')
  await evaluate(`document.querySelector('.hm-pdf-studio-footer button:not(.primary)').click()`)
  await waitFor(`!document.querySelector('${STUDIO}')`, 'cancel')

  // 5. Header, footer text, scale, landscape, another paper.
  await openStudio()
  await change('/^(页眉|Header)$/', true)
  await change('/页眉文字|Header text/i', '机密 "A" <x> \\ 1')
  await change('/页脚文字|Footer text/i', 'Foot note 7')
  pages = await readPreview()
  for (const page of pages) {
    const top = page.items.filter((item) => item.transform[5] > 842 - 50).map((item) => item.str).join(' ')
    // (Margin boxes are stored letter by letter.)
    assert.match(top.replace(/\s/g, ''), /^printme·机密"A"<x>\\1\d.*\d{2}:\d{2}/, 'title · header text, date and time')
    assert.match(page.text.replace(/\s/g, ''), /Footnote7/)
  }
  const before = await ready()
  await evaluate(`[...document.querySelectorAll('.hm-pdf-segmented button')].find((node) => /横向|Landscape/i.test(node.textContent)).click()`)
  await ready(before)
  await change('/页面尺寸|Page size/i', 'A3')
  pages = await readPreview()
  assert.deepEqual([pages[0].width, pages[0].height], [1191, 842], 'A3 landscape')
  const size = (list) => list.flatMap((page) => page.items).find((item) => item.str.includes('paragraph')).height
  const normal = size(pages)
  await change('/整体缩放|Overall scale/i', '150')
  pages = await readPreview()
  assert.ok(Math.abs(size(pages) / normal - 1.5) < 0.03, `scale: ${normal} → ${size(pages)}`)

  if (!process.env.HORSEMD_TEST_PRINTER) {
    // 6. Cancelled in the system dialog: the Studio stays; no printer: it says so.
    await mainEval(`(globalThis.__hmTestPrintResult = { ok: false, canceled: true }, true)`)
    await print()
    await sleep(500)
    await waitFor(`document.querySelector('.hm-pdf-studio-footer .primary')?.disabled === false`, 'the button stays disabled after a cancel')
    assert.equal(await evaluate(`document.querySelectorAll('${STUDIO} [role="alert"]').length`), 0)
    await mainEval(`(globalThis.__hmTestPrintResult = { ok: false, error: 'No printers available on the network', noPrinter: true }, true)`)
    await print()
    await waitFor(`/没有找到打印机|No printer found/.test(document.querySelector('${STUDIO}')?.textContent || '')`, 'no message without a printer')
    const last = (await calls()).at(-1)
    assert.equal(last.landscape, true)
    assert.equal(last.pageSize, 'A3')
  }
  await evaluate(`document.querySelector('.hm-pdf-studio-footer button:not(.primary)').click()`)
  await waitFor(`!document.querySelector('${STUDIO}')`, 'cancel')
  await sleep(400)
  assert.deepEqual((await temps()).filter((name) => !tempsBefore.has(name)), [], 'temp folder left')

  // 7. The palette has it too; the document is untouched.
  await evaluate(`[...document.querySelectorAll('button')].find((node) => /command palette|命令面板/i.test(node.title || node.getAttribute('aria-label') || ''))?.click()`)
  await waitFor(`[...document.querySelectorAll('.palette-item')].some((node) => /打印…|Print…/.test(node.textContent))`, 'not in the palette')
  assert.equal(await readFile(DOC, 'utf8'), TEXT)
  console.log('PASS print: preview = printed page, page numbers, header / footer, paper, scale, cancel, no printer')
} finally {
  await stopBuiltElectron(app)
  await rm(ROOT, { recursive: true, force: true })
}
