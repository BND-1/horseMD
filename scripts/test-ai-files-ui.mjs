// Word, Excel, slides, PDF and pictures in AI 对话 (docs/ai-and-agent-prd.md §5.7), in the
// real app against a stand-in service: what is attached, shown and sent.
//   1. .docx / .doc / PDF (Chinese by a named font) / a scan / a locked PDF;
//   2. pictures from the disk and pasted: small ones in the field, sent before
//      the text, small enough, the right way up, without what a phone wrote in;
//   3. a question of pictures only, large view, follow-up, retry, edit, restart;
//   4. a model that cannot see; the files go away with the conversation;
//   5. Excel, slides, OpenDocument, text in any encoding.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { startMockAi } from './lib/mock-ai-server.mjs'

const onWindows = process.platform === 'win32'
const root = await mkdtemp(join(tmpdir(), 'horsemd-ai-files-'))
const fixtures = resolve('scripts/fixtures/ai-files')
const ai = await startMockAi()
let app = null
const js = (code) => app.evaluate(code)
const shot = async (name) => { if (process.env.SHOTS) await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((await app.send('Page.captureScreenshot')).result.data, 'base64')) }
const until = async (code, what, ms = onWindows ? 30_000 : 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  await shot('failed')
  throw new Error(`${what}\n${await js(`document.querySelector('.hm-assistant')?.innerText.slice(-900) + '\\n--- ' + [...document.querySelectorAll('.hm-toast')].map((n) => n.innerText).join(' | ')`)}`)
}
const place = (selector) => until(`(() => { const n = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((n) => n.offsetParent || n.closest('[data-chat-viewer]')).at(-1); if (!n) return null; n.scrollIntoView({ block: 'nearest' }); const b = n.getBoundingClientRect(); return b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null })()`, selector)
const click = async (selector) => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...(await place(selector)) })
  await sleep(onWindows ? 400 : 60)
  const at = await place(selector)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 })
  await sleep(150)
}
const drop = async (...files) => {
  const at = await place('.hm-chat-composer textarea')
  for (const type of ['dragEnter', 'dragOver', 'drop']) { await app.send('Input.dispatchDragEvent', { type, ...at, data: { items: [], files, dragOperationsMask: 1 } }); await sleep(80) }
}
const paste = (parts) => js(`(async () => {
  const data = new DataTransfer()
  for (const part of [${parts.map(blobOf)}]) data.items.add(new File([part], 'image.png', { type: 'image/png' }))
  document.querySelector('.hm-chat-composer textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
})()`)
const ask = async (text) => {
  const before = ai.requests.length
  if (text) { await click('.hm-chat-composer textarea'); await app.send('Input.insertText', { text }) }
  await until(`!document.querySelector('.hm-chat-send').disabled`, 'can be sent')
  await click('.hm-chat-send')
  for (const end = Date.now() + 30_000; ai.requests.length === before && Date.now() < end;) await sleep(50)
  await until(`['done', 'failed'].includes([...document.querySelectorAll('.hm-chat-answer')].at(-1).dataset.state)`, 'answered', 40_000)
  return ai.requests.at(-1).body.messages
}
const pictures = (message) => (Array.isArray(message.content) ? message.content.filter((part) => part.type === 'image_url').map((part) => part.image_url.url) : [])
const words = (message) => (Array.isArray(message.content) ? message.content.filter((part) => part.type === 'text').map((part) => part.text).join('') : message.content)
const field = `document.querySelectorAll('.hm-chat-composer [data-picture=ready]').length`
const chip = (name) => `[...document.querySelectorAll('[data-chip=file]')].find((n) => n.innerText.includes(${JSON.stringify(name)}))`
// Size and the colours of the four corners.
// The page's own rules allow no fetch of a data: URL.
const blobOf = (url) => `new Blob([Uint8Array.from(atob(${JSON.stringify(url.split(',')[1])}), (c) => c.charCodeAt(0))])`
const look = (url) => js(`(async () => { const b = await createImageBitmap(${blobOf(url)}); const c = new OffscreenCanvas(b.width, b.height).getContext('2d'); c.drawImage(b, 0, 0); const at = (x, y) => { const [r, g, l] = c.getImageData(x, y, 1, 1).data; return r > 200 && g > 200 && l > 200 ? 'white' : r > 150 && g < 110 ? 'red' : l > 150 && r < 110 ? 'blue' : [r, g, l].join() }; const [w, h] = [b.width, b.height]; return { w, h, corners: [at(3, 3), at(w - 4, 3), at(3, h - 4), at(w - 4, h - 4)] } })()`)
const makePicture = (w, h, type, colours) => js(`(() => { const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h}; const x = c.getContext('2d'); const k = ${JSON.stringify(colours)}; k.forEach((colour, i) => { if (!colour) return; x.fillStyle = colour; x.fillRect(i % 2 * ${w} / 2, Math.floor(i / 2) * ${h} / 2, ${w} / 2, ${h} / 2) }); return c.toDataURL(${JSON.stringify(type)}) })()`)
const bytesOf = (url) => Buffer.from(url.split(',')[1], 'base64')

// A PDF that only names its Chinese font, as many do: needs the character maps.
const chinesePdf = (pages) => {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Kids[${pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}]/Count ${pages.length}>>`, '<</Type/Font/Subtype/Type0/BaseFont/STSong-Light/Encoding/UniGB-UCS2-H/DescendantFonts[4 0 R]>>', '<</Type/Font/Subtype/CIDFontType0/BaseFont/STSong-Light/CIDSystemInfo<</Registry(Adobe)/Ordering(GB1)/Supplement 2>>/FontDescriptor 5 0 R>>', '<</Type/FontDescriptor/FontName/STSong-Light/Flags 6/FontBBox[-25 -254 1000 880]/ItalicAngle 0/Ascent 880/Descent -120/CapHeight 880/StemV 93>>']
  for (const text of pages) {
    const stream = `BT /F1 20 Tf 60 700 Td <${Buffer.from(text, 'utf16le').swap16().toString('hex')}> Tj ET`
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>>>/Contents ${objects.length + 2} 0 R>>`, `<</Length ${stream.length}>>stream\n${stream}\nendstream`)
  }
  let out = '%PDF-1.4\n'
  const at = objects.map((body, i) => { const start = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return start })
  const table = out.length
  return Buffer.from(`${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`, 'latin1')
}
// What a phone writes: held sideways (6), and a text in place of a position.
const asPhone = (jpeg) => {
  const note = Buffer.from('GPS 51.5007N 0.1246W\0')
  const tiff = Buffer.alloc(38 + note.length)
  tiff.write('MM\0*\0\0\0\x08\0\x02', 0, 'latin1')
  tiff.set([0x01, 0x0e, 0, 2, 0, 0, 0, note.length, 0, 0, 0, 38, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0], 10)
  note.copy(tiff, 38)
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const head = Buffer.from([0xff, 0xe1, 0, 0]); head.writeUInt16BE(body.length + 2, 2)
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)])
}

const start = async () => {
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), cleanProfile: false, port: Number(process.env.CDP_PORT || 29700 + process.pid % 90), appArgs: [join(root, 'doc.md')] })
  await app.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await until(`[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)?.dataset.horsemdReady === 'true'`, 'editor ready', 20_000)
}
try {
  await writeFile(join(root, 'doc.md'), '# 文档\n\n正文。\n')
  await start()
  await js(`(() => { const key = 'horsemd.settings.v1', old = localStorage.getItem(key), next = JSON.stringify({ ...JSON.parse(old || '{}'), aiEnabled: true }); localStorage.setItem(key, next); window.dispatchEvent(new StorageEvent('storage', { key, oldValue: old, newValue: next, storageArea: localStorage })) })()`)
  await js(`window.api.aiSave({ service: 'custom', name: 'Mock', baseUrl: ${JSON.stringify(ai.url)}, model: 'mock-large', key: 'sk-good' })`)
  await click('[data-assistant-toggle=chat]')
  await until(`document.querySelector('.hm-chat-composer textarea')`, 'the field')

  // 1. Word and PDF.
  const phone = asPhone(bytesOf(await makePicture(3000, 1500, 'image/jpeg', ['red', 'blue', 'white', 'white'])))
  await writeFile(join(root, '照片.jpg'), phone)
  await writeFile(join(root, '透明.png'), bytesOf(await makePicture(400, 200, 'image/png', ['red', null, null, 'blue'])))
  await writeFile(join(root, '图.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="100" height="100" fill="red"/></svg>')
  await writeFile(join(root, '报告.pdf'), chinesePdf(['第一季度收入一百二十万元，比去年高。', '第二季度预计增长两成，成本持平。']))
  const scan = await PDFDocument.create()
  const page = await scan.embedPng(await readFile(join(root, '透明.png')))
  for (let i = 0; i < 2; i += 1) scan.addPage([400, 200]).drawImage(page, { x: 0, y: 0, width: 400, height: 200 })
  await writeFile(join(root, '扫描.pdf'), await scan.save())
  await writeFile(join(root, '坏的.docx'), 'no word file')

  await drop(join(fixtures, 'contract.docx'), join(fixtures, 'contract.doc'), join(root, '报告.pdf'), join(root, '扫描.pdf'))
  await until(`${chip('报告.pdf')}?.innerText.includes('2 页') && ${chip('扫描.pdf')}?.innerText.includes('扫描件，2 页')`, 'pages counted')
  await drop(join(fixtures, 'locked.pdf'))
  await until(`!${chip('locked.pdf')} && document.body.innerText.includes('有密码')`, 'locked: said')
  await drop(join(root, '坏的.docx'))
  await until(`!${chip('坏的.docx')} && document.body.innerText.includes('没能读取')`, 'damaged: said')
  await shot('files')
  let sent = await ask('讲了什么')
  const system = sent[0].content
  assert.match(system, /<file path="contract\.docx">\n[^]*<h1>第一章 总则<\/h1>[^]*<strong>经协商<\/strong>[^]*<li>首付 30%<\/li>[^]*<td>80,000<\/td>[^]*\[图片\]/)
  assert.match(system, /<file path="contract\.doc">\n[^]*甲方与乙方经协商[^]*80,000[^]*这是脚注内容/)
  assert.match(system, /<file path="报告\.pdf" about="PDF，共 2 页">\n\[第 1 页\]\n第一季度收入一百二十万元，比去年高。\n\n\[第 2 页\]\n第二季度预计增长两成，成本持平。/)
  assert.match(system, /<file path="扫描\.pdf" about="PDF，共 2 页；第 1、2 页没有文字/)
  assert.equal(words(sent.at(-1)), '讲了什么')
  assert.equal(pictures(sent.at(-1)).length, 2, 'the pages of the scan')
  assert.deepEqual((await look(pictures(sent.at(-1))[0])).corners, ['red', 'white', 'white', 'blue'], 'drawn')
  for (const name of ['contract.docx', 'contract.doc', '报告.pdf', '扫描.pdf']) await js(`${chip(name)}.querySelector('button').click()`)
  await until(`!document.querySelector('[data-chip=file]')`, 'taken away')

  // 2. Pictures.
  await drop(join(root, '照片.jpg'), join(root, '透明.png'), join(root, '图.svg'))
  await until(`${field} === 3`, 'three small ones')
  if (process.platform === 'darwin') {
    execFileSync('sips', ['-s', 'format', 'heic', join(root, '照片.jpg'), '--out', join(root, 'IMG_1.heic')], { stdio: 'ignore' })
    await drop(join(root, 'IMG_1.heic'))
    await until(`${field} === 4`, 'HEIC')
    await click('.hm-chat-composer .hm-chat-picture:last-child .hm-chat-picture-remove')
  }
  await paste([await makePicture(300, 150, 'image/png', ['blue', 'blue', 'white', 'white'])])
  await until(`${field} === 4`, 'pasted')
  await shot('pictures')
  await click('.hm-chat-composer .hm-chat-picture:nth-child(3) .hm-chat-picture-remove')
  await until(`${field} === 3`, 'one taken away')
  sent = await ask()
  assert.equal(await js(field), 0, 'the field is empty again')
  let urls = pictures(sent.at(-1))
  assert.equal(urls.length, 3)
  assert.ok(sent.at(-1).content.every((part) => part.type !== 'text'), 'no empty text')
  // Held sideways: red was at the left end of the sensor, now it is on top.
  assert.deepEqual(await look(urls[0]), { w: 1000, h: 2000, corners: ['white', 'red', 'white', 'blue'] })
  assert.ok(urls[0].startsWith('data:image/jpeg') && !bytesOf(urls[0]).includes('GPS') && !bytesOf(urls[0]).includes('Exif'), 'nothing of the phone')
  assert.deepEqual(await look(urls[1]), { w: 400, h: 200, corners: ['red', 'white', 'white', 'blue'] })
  assert.ok(urls[1].startsWith('data:image/png'))
  assert.equal(await js(`document.querySelectorAll('.hm-chat-message.user')[1].querySelectorAll('.hm-chat-picture').length + ' ' + Boolean(document.querySelectorAll('.hm-chat-message.user')[1].querySelector('.hm-chat-question'))`), '3 false')
  await shot('sent')

  // 3. Large, follow-up, retry, edit.
  await click('.hm-chat-message.user .hm-chat-picture-open')
  await until(`document.querySelector('[data-chat-viewer] img')?.naturalWidth === 300`, 'the picture itself')
  await shot('viewer')
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  await until(`!document.querySelector('[data-chat-viewer]')`, 'closed')
  sent = await ask('左上角什么颜色')
  assert.equal(pictures(sent.at(-3)).length, 3, 'still there for a follow-up')
  assert.equal(sent.at(-1).content, '左上角什么颜色', 'plain text stays a string')
  // Windows: stopping is TerminateProcess, and Chromium writes the key that
  // encrypts the saved API key 10 s after the very first start.
  if (onWindows) for (const end = Date.now() + 15_000; Date.now() < end && !(await readFile(join(root, 'profile', 'Local State'), 'utf8').catch(() => '')).includes('encrypted_key');) await sleep(200)
  await stopBuiltElectron(app)
  await start()
  if (!(await js(`Boolean(document.querySelector('.hm-chat')?.offsetParent)`))) await click('[data-assistant-toggle=chat]')
  await until(`document.querySelectorAll('.hm-chat-message.user .hm-chat-picture img').length === 3`, 'back after a restart', 20_000)
  await js(`document.querySelectorAll('[data-chat-edit]')[1].click()`)
  await until(`${field} === 3`, 'in the field again')
  sent = await ask('这是什么')
  assert.deepEqual([pictures(sent.at(-1)), words(sent.at(-1))], [urls, '这是什么'])
  await js(`document.querySelector('[data-chat-retry]').click()`)
  await sleep(300)
  await until(`document.querySelector('.hm-chat-answer.last')?.dataset.state === 'done'`, 'again')
  assert.deepEqual(pictures(ai.requests.at(-1).body.messages.at(-1)), urls)

  // 4. A model that reads text only.
  ai.state.refuse = { status: 400, message: 'Failed to deserialize the JSON body into the target type: messages[1]: unknown variant `image_url`, expected `text`' }
  await js(`document.querySelector('[data-chat-retry]').click()`)
  await until(`document.querySelector('.hm-assistant-error')?.innerText.includes('看不了图片')`, 'said')
  await shot('cannot-see')
  if (process.env.SHOTS) {
    await drop(join(root, '照片.jpg')); await until(`${field} === 1`, 'one')
    await js(`document.body.classList.replace('light', 'dark')`); await sleep(300); await shot('dark'); await js(`document.body.classList.replace('dark', 'light')`)
    await click('.hm-chat-composer .hm-chat-picture-remove')
  }
  await click('[data-chat-models]')
  await until(`document.querySelector('[data-chat-service][aria-expanded=true]')`, 'the models open')
  ai.state.refuse = null
  await js(`document.querySelector('[data-chat-models]').click()`)
  // 5. Excel, slides, any text; what cannot be read is said and goes away.
  await writeFile(join(root, '中文表.csv'), Buffer.from([0xb3, 0xc7, 0xca, 0xd0, 0x2c, 0x31, 0x32]))
  await writeFile(join(root, '老.ppt'), 'old')
  await drop(join(fixtures, 'budget.xlsx'), join(fixtures, 'launch.pptx'), join(fixtures, 'contract.odt'), join(root, '中文表.csv'))
  await until(`${chip('budget.xlsx')}?.innerText.includes('4 个工作表') && ${chip('launch.pptx')}?.innerText.includes('5 页')`, 'sheets and slides counted')
  for (const [file, words] of [[join(fixtures, 'locked.xlsx'), '有密码'], [join(root, '老.ppt'), '先另存为'], [join(fixtures, 'only-pictures.pptx'), '里只有图片']]) {
    await drop(file)
    await until(`document.body.innerText.includes(${JSON.stringify(words)}) && !${chip(basename(file))}`, `${words}: said`)
  }
  await shot('office')
  const office = (await ask('总共多少'))[0].content
  assert.match(office, /<file path="budget\.xlsx" about="电子表格，共 4 个工作表[^"]*">\n\[工作表：一季度\]\n日期\t项目[^]*12,000\.00\t25%/)
  assert.match(office, /<file path="launch\.pptx" about="演示文稿，共 5 页">\n\[第 1 页\]\n# 新品发布[^]*\| 二月 \| 180 \|/)
  assert.match(office, /<file path="contract\.odt">\n[^]*第一章 总则/)
  assert.match(office, /<file path="中文表\.csv">\n城市,12\n/)
  for (const name of ['budget.xlsx', 'launch.pptx', 'contract.odt', '中文表.csv']) await js(`${chip(name)}.querySelector('button').click()`)
  await until(`!document.querySelector('[data-chip=file]')`, 'taken away again')

  const folder = join(root, 'profile', 'ai', 'pictures')
  const [chat] = await readdir(folder)
  assert.equal((await readdir(join(folder, chat))).length, 3, 'only what was sent is kept')
  await sleep(1000) // the last change is written; the window's own remove cancels it
  await js(`window.api.aiChatRemove(${JSON.stringify(chat)})`)
  await access(join(folder, chat)) // 撤销 can still bring it back
  await sleep(16_000)
  await assert.rejects(access(join(folder, chat)), 'gone with the conversation')
  console.log('ai files: PASS')
} finally {
  if (app) await stopBuiltElectron(app)
  ai.close()
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}
