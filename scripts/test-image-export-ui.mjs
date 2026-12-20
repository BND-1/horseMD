// 导出图片 (#134; Typora: File › Export › Image), end to end in the built app:
// the tab menu's Export › 图片 and the palette open the HTML Studio in image
// mode; 导出 PNG writes what the preview shows — a PNG as wide as the page ×
// 清晰度 (pHYs to match), the document's own picture in its colours (byte
// order), text from the top to the bottom — and a long document becomes
// several images cut between blocks, never over an existing file. The
// choices are remembered, 停止 leaves nothing behind, the source files are
// untouched, the capture window and its temp folder are gone.
import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { chooseContextExportFormat } from './lib/context-menu.mjs'
import { sleep } from './lib/cdp.mjs'
import { decodePng } from './lib/png-decode.mjs'
import { createPngEncoder } from '../src/main/png-encoder.js'
import { imageLayoutWidth, MAX_IMAGE_HEIGHT } from '../src/shared/export/image-export-plan.js'

const ROOT = join(tmpdir(), 'horsemd-image-export-ui')
const PROFILE = join(ROOT, 'profile')
const OUT = join(ROOT, 'out')
const SHORT = join(ROOT, 'short.md')
const LONG = join(ROOT, 'long.md')
const INSPECT_PORT = 9640 + Math.floor(Math.random() * 40)
const CDP_PORT = 9700 + Math.floor(Math.random() * 100)

const SHORT_DOC = [
  '# 图片导出测试',
  '',
  '第一段：中文与 English text，用来看字在图里清不清楚。',
  '',
  '![red](red.png)',
  '',
  '## 小节',
  '',
  '- 列表一',
  '- 列表二',
  '',
  '```js',
  'const answer = 42',
  '```',
  '',
  '<span style="color:#1f7a3a">绿色的字 ■■■■</span>',
  '',
  '最后一段 END-OF-SHORT。',
  ''
].join('\n')
const paragraph = (section, index) => `第 ${section} 节第 ${index} 段：这一段用来把文档撑长，长到一张图放不下。The export must cut it between paragraphs, never through a line of text, and every image must stay within the limit.`
// Sections of a heading and ten paragraphs (flattened: an array inside the
// join made each section one long heading).
const LONG_DOC = ['# long', '', ...Array.from({ length: 50 }, (_, section) => [
  `## 第 ${section + 1} 节`, '', ...Array.from({ length: 10 }, (_, index) => [paragraph(section + 1, index + 1), ''])
].flat(2)).flat(), '最后一段 LONG-END。', ''].join('\n')

// At a fractional screen scale (Windows 125 %) a window size is a whole
// number of DIP and screen pixels: the page, and so the image, may be a few
// page px wider or narrower (measured: 1772 px for 1768 at 2×, 747 for 744
// at 1×). On a whole scale it is exact.
const nearWidth = (actual, expected, scale, label) => assert.ok(Math.abs(actual - expected) <= 5 * scale, `${label}: ${actual} px, expected ${expected}`)

async function mainEval(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${INSPECT_PORT}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description || reply.result.exceptionDetails.text)
  return reply.result?.result?.value
}

// Pixels of a decoded PNG.
const at = (image, x, y) => {
  const index = (y * image.width + x) * 3
  return [image.pixels[index], image.pixels[index + 1], image.pixels[index + 2]]
}
const isDark = ([r, g, b]) => Math.max(r, g, b) < 110
const isRed = ([r, g, b]) => r > 225 && g < 35 && b < 35
const isBlue = ([r, g, b]) => b > 225 && r < 35 && g < 35
// #1f7a3a, the text colour of one paragraph (#210).
const isInk = ([r, g, b]) => Math.abs(r - 31) < 12 && Math.abs(g - 122) < 12 && Math.abs(b - 58) < 12
const rowHas = (image, y, test) => {
  for (let x = 0; x < image.width; x += 1) if (test(at(image, x, y))) return true
  return false
}
const firstRow = (image, test) => { for (let y = 0; y < image.height; y += 1) if (rowHas(image, y, test)) return y; return -1 }
const lastRow = (image, test) => { for (let y = image.height - 1; y >= 0; y -= 1) if (rowHas(image, y, test)) return y; return -1 }
const count = (image, test) => {
  let found = 0
  for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) if (test(at(image, x, y))) found += 1
  return found
}
const row = (image, y) => image.pixels.subarray(y * image.width * 3, (y + 1) * image.width * 3)
const physDpi = (image) => {
  const chunk = image.chunks.find((item) => item.type === 'pHYs')
  return chunk ? Math.round(chunk.data.readUInt32BE(0) * 0.0254) : 0
}
const exists = (file) => stat(file).then(() => true, () => false)
const exportTemps = async () => (await readdir(tmpdir())).filter((name) => name.startsWith('horsemd-image-export-') && name !== 'horsemd-image-export-ui')

await rm(ROOT, { recursive: true, force: true })
await mkdir(OUT, { recursive: true })
await writeFile(SHORT, SHORT_DOC, 'utf8')
await writeFile(LONG, LONG_DOC, 'utf8')
{
  // The document's picture: 80 × 40, pure red.
  const encoder = createPngEncoder({ width: 80, height: 40 })
  await encoder.writeRows(Buffer.alloc(80 * 40 * 3).fill(Buffer.from([255, 0, 0])))
  await writeFile(join(ROOT, 'red.png'), await encoder.finish())
}
const sources = { short: await readFile(SHORT), long: await readFile(LONG) }
const tempsBefore = new Set(await exportTemps())

const app = await launchBuiltElectron({ profileDir: PROFILE, cleanProfile: false, port: CDP_PORT, appArgs: [SHORT, LONG, `--inspect=${INSPECT_PORT}`] })
const { send, evaluate } = app
const waitFor = async (expression, what, ms = 60000) => {
  const start = Date.now()
  while (Date.now() - start < ms) {
    if (await evaluate(expression)) return
    await sleep(150)
  }
  throw new Error(`timeout: ${what}`)
}
try {
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false })
  await waitFor(`[...document.querySelectorAll('.tab')].filter((node) => /short|long/.test(node.textContent)).length === 2`, 'both tabs')
  // Main: the save dialog answers with the next path, the shell only records.
  await mainEval(`(() => {
    const { dialog, shell } = require('electron')
    globalThis.__hmSaveCalls = []
    globalThis.__hmOpened = []
    globalThis.__hmShown = []
    dialog.showSaveDialog = async (...args) => {
      globalThis.__hmSaveCalls.push(args.at(-1))
      return { canceled: false, filePath: globalThis.__hmNextSave }
    }
    shell.openPath = async (file) => { globalThis.__hmOpened.push(file); return '' }
    shell.showItemInFolder = (file) => { globalThis.__hmShown.push(file) }
    return true
  })()`)
  const windowCount = () => mainEval(`require('electron').BrowserWindow.getAllWindows().length`)
  const windowsBefore = await windowCount()

  const studio = '.hm-html-studio.hm-image-studio'
  const ready = (extra = 'true') => waitFor(`document.querySelector('${studio} .hm-html-preview')?.dataset.previewStatus === 'ready' && (${extra})`, `preview not ready: ${extra}`)
  const openFromTab = async (name) => {
    const point = await evaluate(`(() => { const tab = [...document.querySelectorAll('.tab')].find((node) => node.offsetParent && node.textContent.includes(${JSON.stringify(name)})); const r = tab.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...point, button: 'right', clickCount: 1 })
    await sleep(300)
    await chooseContextExportFormat(evaluate, '(.png)')
    await waitFor(`!!document.querySelector('${studio}')`, 'no image studio from the tab menu')
    await ready()
  }
  const openFromPalette = async () => {
    await evaluate(`[...document.querySelectorAll('button')].find((node) => /command palette|命令面板/i.test(node.title || node.getAttribute('aria-label') || ''))?.click()`)
    await waitFor(`!!document.querySelector('.palette')`, 'no palette')
    await evaluate(`([...document.querySelectorAll('.palette-item')].find((node) => /导出为图片|Export as Image/i.test(node.textContent || ''))?.click(), true)`)
    await waitFor(`!!document.querySelector('${studio}')`, 'no image studio from the palette')
    await ready()
  }
  const chooseWidth = async (value, px) => {
    await evaluate(`(() => {
      const select = document.querySelector('${studio} [data-image-width]')
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)})
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await ready(`document.querySelector('${studio} .hm-html-preview iframe')?.srcdoc.includes('max-width:${px}px')`)
  }
  const chooseScale = (value) => evaluate(`document.querySelector('${studio} [data-image-scale="${value}"]').click()`)
  const exportTo = async (file, ms = 120000) => {
    await mainEval(`globalThis.__hmNextSave = ${JSON.stringify(file)}`)
    await waitFor(`!!document.querySelector('${studio} footer button.primary:not(:disabled)')`, 'export disabled')
    await evaluate(`document.querySelector('${studio} footer button.primary').click()`)
    await waitFor(`!!document.querySelector('.hm-image-export-status') || !!document.querySelector('${studio} [role="alert"]')`, `export of ${file}`, ms)
    const failed = await evaluate(`document.querySelector('${studio} [role="alert"]')?.textContent || ''`)
    assert.equal(failed, '', 'the export failed')
    assert.equal(await evaluate(`!!document.querySelector('${studio}')`), false, 'the Studio closes')
    return evaluate(`document.querySelector('.hm-image-export-status').textContent`)
  }
  const closeStatus = async () => {
    await evaluate(`[...document.querySelectorAll('.hm-image-export-status button')].find((node) => !node.classList.contains('primary')).click()`)
    await waitFor(`!document.querySelector('.hm-image-export-status')`, 'status stays')
  }

  // 1. From the tab menu, 2× (the default), standard width.
  await openFromTab('short')
  assert.equal(await evaluate(`document.querySelector('${studio} h2').textContent`).then((text) => /导出图片|Export Image/.test(text)), true)
  assert.equal(await evaluate(`document.querySelectorAll('${studio} [data-image-scale]').length`), 3)
  assert.equal(await evaluate(`document.querySelector('${studio} [data-image-scale].active')?.dataset.imageScale`), '2')
  assert.equal(await evaluate(`document.querySelector('${studio} [data-image-width]').value`), 'standard')
  assert.equal(await evaluate(`[...document.querySelector('${studio} [data-image-width]').options].some((option) => option.value === 'full')`), false, 'no 全宽')
  assert.equal(await evaluate(`!!document.querySelector('${studio} [data-html-toc-position]')`), false, 'no place to choose for the contents')
  assert.equal(await evaluate(`document.querySelector('${studio} .hm-html-preview iframe').style.width`), `${imageLayoutWidth({ contentWidth: 'standard' })}px`, 'the preview is the image width')
  const status = await exportTo(join(OUT, 'short.png'))
  assert.match(status, /short\.png/)
  const save = await mainEval(`globalThis.__hmSaveCalls.at(-1)`)
  assert.match(save.defaultPath, /short\.png$/, 'named after the document')
  assert.deepEqual(save.filters, [{ name: 'PNG', extensions: ['png'] }])
  const short = decodePng(await readFile(join(OUT, 'short.png')))
  nearWidth(short.width, imageLayoutWidth({ contentWidth: 'standard' }) * 2, 2, 'the page width × 2')
  assert.ok(short.height > 400, `height ${short.height}`)
  assert.equal(physDpi(short), 192, 'pHYs: 2 × 96 dpi')
  // The picture, in its colours: 80 × 40 CSS px = 160 × 80 at 2× (or more,
  // should the template widen it).
  const red = count(short, isRed)
  assert.ok(red >= 160 * 80 * 0.9, `red pixels: ${red}`)
  assert.ok(count(short, isBlue) < 50, 'red is not drawn blue (byte order)')
  assert.ok(count(short, isInk) > 400, `coloured text keeps its colour: ${count(short, isInk)} pixels`)
  // Text from the top (the title) to the bottom (the last paragraph).
  const top = firstRow(short, isDark)
  const bottom = lastRow(short, isDark)
  assert.ok(top >= 0 && top < 400 * 2, `title near the top: ${top}`)
  assert.ok(bottom > short.height - 400 * 2, `last paragraph near the bottom: ${bottom} of ${short.height}`)
  assert.ok(!rowHas(short, 0, isDark) && !rowHas(short, short.height - 1, isDark), 'the page margin around it')
  // 打开文件: the file main wrote.
  await evaluate(`document.querySelector('.hm-image-export-status button.primary').click()`)
  await waitFor(`!document.querySelector('.hm-image-export-status')`, 'status stays after 打开文件')
  assert.deepEqual(await mainEval(`globalThis.__hmOpened`), [join(OUT, 'short.png')])

  // 2. From the palette: the width decides the image width, 1× and 3×.
  await openFromPalette()
  await chooseWidth('compact', 680)
  await chooseScale(1)
  await exportTo(join(OUT, 'compact.png'))
  await closeStatus()
  const compact = decodePng(await readFile(join(OUT, 'compact.png')))
  nearWidth(compact.width, imageLayoutWidth({ contentWidth: 'compact' }), 1, 'compact')
  assert.equal(physDpi(compact), 96)
  await openFromPalette()
  assert.equal(await evaluate(`document.querySelector('${studio} [data-image-width]').value`), 'compact', 'width remembered')
  assert.equal(await evaluate(`document.querySelector('${studio} [data-image-scale].active')?.dataset.imageScale`), '1', 'scale remembered')
  await chooseWidth('wide', 1040)
  await exportTo(join(OUT, 'wide.png'))
  await closeStatus()
  const wide = decodePng(await readFile(join(OUT, 'wide.png')))
  nearWidth(wide.width, imageLayoutWidth({ contentWidth: 'wide' }), 1, 'wide')
  await openFromPalette()
  await chooseWidth('compact', 680)
  await chooseScale(3)
  await exportTo(join(OUT, 'sharp.png'))
  await closeStatus()
  const sharp = decodePng(await readFile(join(OUT, 'sharp.png')))
  nearWidth(sharp.width, imageLayoutWidth({ contentWidth: 'compact' }) * 3, 3, 'compact 3×')
  assert.equal(physDpi(sharp), 288)
  assert.ok(Math.abs(sharp.height - compact.height * 3) <= 3, `3× is the same page: ${sharp.height} vs ${compact.height} × 3`)
  const red3 = count(sharp, isRed)
  assert.ok(red3 >= 240 * 120 * 0.9, `the picture at 3×: ${red3} red pixels`)
  assert.ok(count(sharp, isBlue) < 50, 'red is not drawn blue at 3× either')
  const stored = JSON.parse(await evaluate(`localStorage.getItem('horsemd.settings.v1') || '{}'`))
  assert.equal(stored.imageExportWidth, 'compact')
  assert.equal(stored.imageExportScale, 3)

  // 3. A long document: several images, cut between blocks, beside an
  //    image of the same name that is left alone.
  await writeFile(join(OUT, 'long-1.png'), 'not mine', 'utf8')
  await openFromTab('long')
  await chooseWidth('standard', 820)
  await chooseScale(1)
  const longStatus = await exportTo(join(OUT, 'long.png'), 240000)
  const imageCount = Number(await evaluate(`document.querySelector('.hm-image-export-status').dataset.imageCount`))
  assert.ok(imageCount >= 2, `several images: ${imageCount}`)
  assert.match(longStatus, /long \(2\)-1\.png/)
  assert.equal(await readFile(join(OUT, 'long-1.png'), 'utf8'), 'not mine', 'an existing image is never replaced')
  assert.equal(await exists(join(OUT, 'long.png')), false)
  const parts = []
  for (let index = 1; index <= imageCount; index += 1) parts.push(decodePng(await readFile(join(OUT, `long (2)-${index}.png`))))
  assert.equal(await exists(join(OUT, `long (2)-${imageCount + 1}.png`)), false)
  for (const [index, part] of parts.entries()) {
    nearWidth(part.width, imageLayoutWidth({ contentWidth: 'standard' }), 1, `image ${index + 1} width`)
    assert.ok(part.height <= MAX_IMAGE_HEIGHT, `image ${index + 1} within the limit: ${part.height}`)
    if (index > 0) {
      const above = parts[index - 1]
      assert.ok(!rowHas(above, above.height - 1, isDark) && !rowHas(part, 0, isDark), `cut ${index} is not through text`)
      assert.ok(row(above, above.height - 1).equals(row(part, 0)), `cut ${index} is in the space between two blocks`)
    }
  }
  const total = parts.reduce((sum, part) => sum + part.height, 0)
  assert.ok(total > MAX_IMAGE_HEIGHT, `the whole page: ${total}`)
  assert.ok(Math.max(...parts.map((part) => part.height)) - Math.min(...parts.map((part) => part.height)) < total / imageCount, 'about the same height')
  assert.ok(firstRow(parts[0], isDark) < 400, 'the title starts the first image')
  assert.ok(lastRow(parts.at(-1), isDark) > parts.at(-1).height - 400, 'the last paragraph ends the last image')
  // Several images: 在文件夹中显示 is the button.
  assert.equal(await evaluate(`document.querySelectorAll('.hm-image-export-status button').length`), 2)
  await evaluate(`document.querySelector('.hm-image-export-status button.primary').click()`)
  await waitFor(`!document.querySelector('.hm-image-export-status')`, 'status stays after 在文件夹中显示')
  assert.deepEqual(await mainEval(`globalThis.__hmShown`), [join(OUT, 'long (2)-1.png')])

  // 4. 停止 while it draws: nothing written, the Studio stays.
  await openFromTab('long')
  await chooseScale(3)
  await mainEval(`globalThis.__hmNextSave = ${JSON.stringify(join(OUT, 'stopped.png'))}`)
  await waitFor(`!!document.querySelector('${studio} footer button.primary:not(:disabled)')`, 'export disabled')
  await evaluate(`document.querySelector('${studio} footer button.primary').click()`)
  await waitFor(`document.querySelector('${studio}')?.getAttribute('aria-busy') === 'true'`, 'not drawing')
  await sleep(600)
  await evaluate(`document.querySelector('${studio} footer button:not(.primary)').click()`)
  await waitFor(`document.querySelector('${studio}')?.getAttribute('aria-busy') === 'false' && !!document.querySelector('${studio} footer button.primary:not(:disabled)')`, 'did not stop', 60000)
  assert.equal(await evaluate(`!!document.querySelector('.hm-image-export-status')`), false)
  await evaluate(`document.querySelector('${studio} .hm-pdf-close').click()`)
  await waitFor(`!document.querySelector('${studio}')`, 'Studio stays')
  const written = (await readdir(OUT)).sort()
  assert.ok(!written.some((name) => name.startsWith('stopped')), `a stopped export leaves no image: ${written}`)
  assert.ok(!written.some((name) => name.includes('horsemd-part')), `no parts left: ${written}`)

  // The documents were only read; the capture window and its folder are gone.
  assert.ok((await readFile(SHORT)).equals(sources.short), 'short.md unchanged')
  assert.ok((await readFile(LONG)).equals(sources.long), 'long.md unchanged')
  assert.equal(await windowCount(), windowsBefore, 'the capture window is destroyed')
  await sleep(500)
  assert.deepEqual((await exportTemps()).filter((name) => !tempsBefore.has(name)), [], 'temp folders removed')

  console.log(`PASS image export: ${short.width}×${short.height} at 2× (picture, pHYs, text top to bottom), widths ${compact.width} / ${wide.width} / ${sharp.width} (1× / 1× / 3×), long document in ${imageCount} images cut between blocks (${parts.map((part) => part.height).join(' + ')} px), stop, remembered choices, sources unchanged`)
} finally {
  await stopBuiltElectron(app)
  // KEEP=1 leaves the exported files for a look.
  if (process.env.KEEP) console.log(`kept: ${ROOT}`)
  else await rm(ROOT, { recursive: true, force: true }).catch(() => {})
}
