// Left / centre / right for an image on its own line (user request
// 2026-12-04), in the real app: the hover buttons and the context menu, where
// the image stands, the Markdown (`<p align="right"><img …></p>`; centred =
// the plain `![…](…)`), save + cold reopen, undo, a resized image, images in
// a list and a quote, a pasted image of an untitled document (moved into
// ./assets on the first save), other HTML left alone, reading mode, HTML
// export, the rich clipboard and what Pandoc gets; images inside a paragraph
// (a CSDN export) made blocks of their own.
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, readdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { pressKey } from './lib/human-input.mjs'

const root = await realpath(await mkdtemp(join(tmpdir(), 'horsemd-image-align-')))
const file = join(root, '图.md')
for (const name of ['a', 'b', 'c', 'd', 'e']) await copyFile('build/icons/128x128.png', join(root, `${name}.png`))
await copyFile('build/icons/128x128.png', join(root, '空 格&.png'))
const raw = '<p align="center"><img src="e.png" width="64"></p>'
const original = [
  '# 对齐', '', '第一段', '', '![说明](a.png)', '', '第二段', '',
  '![0.80](b.png "标题")', '',
  '- 项一', '', '  ![](c.png)', '', '  项内尾', '- 项二', '',
  '> 引用', '>', '> ![](d.png)', '',
  '![](<空 格&.png>)', '', raw, '', '尾段', ''
].join('\n')
await writeFile(file, original)
const port = 29900 + process.pid % 100
const mod = process.platform === 'darwin' ? 4 : 2
const launch = (args = [file]) => launchBuiltElectron({ profileDir: join(root, 'profile'), cleanProfile: false, port, appArgs: args })
let app = await launch()
const waitFor = async (check, message, attempts = 100) => {
  for (let i = 0; i < attempts; i += 1) { const value = await check(); if (value) return value; await sleep(100) }
  throw new Error(message)
}
const editor = "[...document.querySelectorAll('.ProseMirror')].find((e) => e.offsetParent)"
const block = (src) => `[...(${editor}).querySelectorAll('.milkdown-image-block')].find((n) => decodeURIComponent(n.querySelector('img')?.src || '').includes(${JSON.stringify(src)}))`
const loaded = (src) => app.evaluate(`(() => { const img = (${block(src)})?.querySelector('img'); return Boolean(img?.naturalWidth && img.parentElement.style.getPropertyValue('--hm-img-w')) })()`)
const mouse = (type, p, extra = {}) => app.send('Input.dispatchMouseEvent', { type, button: 'none', ...p, ...extra })
const click = async (p, button = 'left') => {
  await mouse('mouseMoved', p)
  await mouse('mousePressed', p, { button, clickCount: 1 })
  await mouse('mouseReleased', p, { button, clickCount: 1 })
}
const centreOf = (expression) => app.evaluate(`(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
const hover = async (src) => {
  await waitFor(() => loaded(src), `${src} did not load`)
  await app.evaluate(`(${block(src)}).scrollIntoView({ block: 'center' })`)
  await sleep(200)
  await mouse('mouseMoved', await centreOf(`(${block(src)}).querySelector('img')`))
  await waitFor(() => app.evaluate(`Boolean((${block(src)}).querySelector('.hm-image-align'))`), `no align buttons on ${src}`)
}
const button = async (src, align) => {
  await hover(src)
  await click(await centreOf(`(${block(src)}).querySelector('.hm-image-align button[data-align=${align}]')`))
  await sleep(300)
}
// Where the picture stands in its block: 'left' | 'center' | 'right'.
const stands = (src) => app.evaluate(`(() => {
  const b = (${block(src)}).getBoundingClientRect(); const i = (${block(src)}).querySelector('img').getBoundingClientRect()
  const l = i.left - b.left; const r = b.right - i.right
  return Math.abs(l - r) < 2 ? 'center' : l < 2 ? 'left' : r < 2 ? 'right' : l + '/' + r
})()`)
const pressed = (src) => app.evaluate(`(${block(src)}).querySelector('.hm-image-align button[aria-pressed=true]')?.dataset.align`)
const source = () => app.evaluate('globalThis.__hmSourceReprintHarness.liveSource()')
const healthy = async (when) => {
  const toasts = await app.evaluate("[...document.querySelectorAll('.hm-toast')].map((n) => n.textContent).filter((t) => /不一致|暂停|bug/.test(t)).join('|')")
  assert.equal(toasts, '', `warning ${when}`)
  assert.equal(await app.evaluate('globalThis.__hmLastSyncFailure?.reason ?? null'), null, `sync failure ${when}`)
}
const expectSource = async (expected, when) => {
  await waitFor(async () => (await source()) === expected, `source ${when}:\n${await source()}\n--- expected\n${expected}`, 60)
  await healthy(when)
}
const save = async () => {
  await waitFor(() => app.evaluate("(() => { const b = document.querySelector('.hm-save-fab'); if (!b) return false; b.click(); return true })()"), 'no save button (the tab is not dirty)')
  await waitFor(() => app.evaluate("!document.querySelector('.hm-save-fab')"), 'not saved')
}
const html = (align, src, alt = '', title = '') => `<p align="${align}"><img src="${src}" alt="${alt}"${title ? ` title="${title}"` : ''}></p>`
let viaMenuInline

try {
  await waitFor(() => app.evaluate('Boolean(globalThis.__hmSourceReprintHarness?.view())'), 'no editor')
  await waitFor(() => loaded('a.png'), 'image')

  // 1. The buttons: centred is the state shown, a click moves the image and
  // rewrites only its line.
  let expected = original
  assert.equal(await stands('a.png'), 'center')
  await hover('a.png')
  assert.equal(await pressed('a.png'), 'center')
  assert.equal(await app.evaluate("Boolean(document.querySelector('.hm-save-fab'))"), false, 'hovering made the tab dirty')
  if (process.env.SHOT) {
    await sleep(400)
    await writeFile(process.env.SHOT, Buffer.from((await app.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
  }
  await button('a.png', 'right')
  assert.equal(await stands('a.png'), 'right')
  assert.equal(await pressed('a.png'), 'right')
  expected = expected.replace('![说明](a.png)', html('right', 'a.png', '说明'))
  await expectSource(expected, 'after 右对齐')
  assert.equal(await app.evaluate("document.querySelector('.hm-lightbox') ? 1 : 0"), 0, 'a button opened the lightbox')

  // 2. Undo / redo, then a resized image with a caption keeps both.
  await app.evaluate(`(${editor}).focus()`)
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: mod })
  await waitFor(async () => (await stands('a.png')) === 'center', 'undo did not centre it')
  await expectSource(original, 'after undo')
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: mod | 8 })
  await waitFor(async () => (await stands('a.png')) === 'right', 'redo did not align it')
  await button('b.png', 'left')
  assert.equal(await stands('b.png'), 'left')
  assert.equal(await app.evaluate(`getComputedStyle((${block('b.png')}).querySelector('.caption-input')).textAlign`), 'left')
  expected = expected.replace('![0.80](b.png "标题")', html('left', 'b.png', '0.80', '标题'))
  await expectSource(expected, 'after aligning a resized image')

  // 3. The context menu, in a list item and in a quote.
  const viaMenu = async (src, align) => {
    await waitFor(() => loaded(src), src)
    await app.evaluate(`(${block(src)}).scrollIntoView({ block: 'center' })`)
    await sleep(200)
    await click(await centreOf(`(${block(src)}).querySelector('img')`), 'right')
    await waitFor(() => app.evaluate("Boolean(document.querySelector('[data-context-submenu-trigger=image-align]'))"), 'no 图片对齐 in the menu')
    await mouse('mouseMoved', await centreOf("document.querySelector('[data-context-submenu-trigger=image-align]')"))
    await waitFor(() => app.evaluate("Boolean(document.querySelector('[data-image-align=left]')?.offsetParent)"), 'the submenu did not open')
    const current = await app.evaluate("document.querySelector('[data-image-align][aria-checked=true]')?.dataset.imageAlign")
    await click(await centreOf(`document.querySelector('[data-image-align=${align}]')`))
    await sleep(300)
    return current
  }
  // The same through an image inside a paragraph (§11).
  viaMenuInline = async (src, align) => {
    await app.evaluate(`([...(${editor}).querySelectorAll('.milkdown-image-inline img')].find((i) => decodeURIComponent(i.src).endsWith('/' + ${JSON.stringify(src)}))).scrollIntoView({ block: 'center' })`)
    await sleep(200)
    await click(await centreOf(`[...(${editor}).querySelectorAll('.milkdown-image-inline img')].find((i) => decodeURIComponent(i.src).endsWith('/' + ${JSON.stringify(src)}))`), 'right')
    await waitFor(() => app.evaluate("Boolean(document.querySelector('[data-context-submenu-trigger=image-align]'))"), `no 图片对齐 in the menu of ${src}`)
    await mouse('mouseMoved', await centreOf("document.querySelector('[data-context-submenu-trigger=image-align]')"))
    await waitFor(() => app.evaluate("Boolean(document.querySelector('[data-image-align=left]')?.offsetParent)"), 'the submenu did not open')
    const current = await app.evaluate("document.querySelector('[data-image-align][aria-checked=true]')?.dataset.imageAlign")
    await click(await centreOf(`document.querySelector('[data-image-align=${align}]')`))
    await waitFor(() => app.evaluate(`Boolean(${block(src)})`), `${src} did not become an image block`)
    await waitFor(() => loaded(src), `${src} did not load as an image block`)
    await sleep(300)
    return current
  }
  assert.equal(await viaMenu('c.png', 'left'), 'center')
  assert.equal(await stands('c.png'), 'left')
  expected = expected.replace('![](c.png)', html('left', 'c.png'))
  await expectSource(expected, 'in a list item')
  await viaMenu('d.png', 'right')
  assert.equal(await stands('d.png'), 'right')
  expected = expected.replace('![](d.png)', html('right', 'd.png'))
  await expectSource(expected, 'in a quote')
  assert.equal(await viaMenu('a.png', 'left'), 'right', 'the menu shows the current alignment')
  expected = expected.replace(html('right', 'a.png', '说明'), html('left', 'a.png', '说明'))
  await expectSource(expected, 'left from right')
  // A path with a blank and an `&`.
  await button('空 格', 'right')
  expected = expected.replace('![](<空 格&.png>)', html('right', '空 格&amp;.png'))
  await expectSource(expected, 'a path with a blank')
  assert.equal(await loaded('空 格'), true)

  // 4. Text typed after an aligned image, save, cold reopen: the same bytes,
  // the same places; other HTML is still raw HTML.
  await app.evaluate(`(() => { const p = [...(${editor}).querySelectorAll('p')].find((n) => n.textContent === '项内尾'); p.scrollIntoView({ block: 'center' }) })()`)
  await sleep(200)
  const tail = await app.evaluate(`(() => { const p = [...(${editor}).querySelectorAll('p')].find((n) => n.textContent === '项内尾'); const r = document.createRange(); r.selectNodeContents(p); const b = r.getBoundingClientRect(); return { x: b.right - 2, y: b.y + b.height / 2 } })()`)
  await click(tail)
  await pressKey(app.send, { key: 'End', code: 'End' })
  await app.send('Input.insertText', { text: '巴' })
  expected = expected.replace('项内尾', '项内尾巴')
  await expectSource(expected, 'typing after an aligned image in a list item')
  await save()
  assert.equal(await readFile(file, 'utf8'), expected)
  await stopBuiltElectron(app)
  app = await launch()
  await waitFor(() => app.evaluate('Boolean(globalThis.__hmSourceReprintHarness?.view())'), 'no editor after reopening')
  for (const [src, align] of [['a.png', 'left'], ['b.png', 'left'], ['c.png', 'left'], ['d.png', 'right'], ['空 格', 'right']]) {
    await waitFor(() => loaded(src), `${src} after reopening`)
    assert.equal(await stands(src), align, `${src} after reopening`)
  }
  assert.equal(await app.evaluate("Boolean(document.querySelector('.hm-save-fab'))"), false, 'reopening made the tab dirty')
  assert.equal(await app.evaluate(`Boolean((${editor}).querySelector('.hm-html-block img[width="64"]'))`), true, 'an image with a width stays raw HTML')

  // 5. Centring writes the plain Markdown image again.
  for (const src of ['a.png', 'b.png', 'c.png', 'd.png']) await button(src, 'center')
  expected = expected
    .replace(html('left', 'a.png', '说明'), '![说明](a.png)').replace(html('left', 'b.png', '0.80', '标题'), '![0.80](b.png "标题")')
    .replace(html('left', 'c.png'), '![](c.png)').replace(html('right', 'd.png'), '![](d.png)')
  await expectSource(expected, 'after centring')
  await button('a.png', 'right')
  expected = expected.replace('![说明](a.png)', html('right', 'a.png', '说明'))
  await expectSource(expected, 'right again')

  // 6. Exports and the clipboard.
  await app.evaluate(`(${editor}).focus()`)
  await app.evaluate(`(() => { const v = globalThis.__hmSourceReprintHarness.view(); const range = document.createRange(); range.setStartBefore(v.dom.firstChild); range.setEndAfter(v.dom.lastChild); const s = getSelection(); s.removeAllRanges(); s.addRange(range) })()`)
  await waitFor(() => app.evaluate('!globalThis.__hmSourceReprintHarness.view().state.selection.empty'), 'nothing selected')
  const copied = await app.evaluate(`(() => {
    const v = globalThis.__hmSourceReprintHarness.view()
    const data = new DataTransfer(); v.dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
    return { html: data.getData('text/html'), md: data.getData('text/markdown') }
  })()`)
  const copiedImages = [...copied.html.matchAll(/<div style="text-align:(\w+);"><img[^>]*?\ssrc="([^"]+)"/g)].map((m) => `${m[1]} ${decodeURIComponent(m[2]).split('/').pop()}`)
  assert.deepEqual(copiedImages.filter((line) => /(?:a|b|d)\.png$/.test(line)), ['right a.png', 'center b.png', 'center d.png'], `rich copy: ${copied.html}`)
  assert.doesNotMatch(copied.html, /<button|<svg|<input/, 'editor controls went into the clipboard')
  assert.ok(copied.md.includes(html('right', 'a.png', '说明')), `copied Markdown: ${copied.md}`)

  // 7. Reading mode: no buttons, no menu entry.
  await app.evaluate(`(() => { const key = 'horsemd.settings.v1'; const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), readingMode: true }); localStorage.setItem(key, next); window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage })) })()`)
  await waitFor(() => app.evaluate(`(${editor}).getAttribute('contenteditable') === 'false'`), 'reading mode')
  await mouse('mouseMoved', { x: 5, y: 5 })
  await app.evaluate(`(${block('a.png')}).scrollIntoView({ block: 'center' })`)
  await sleep(200)
  await mouse('mouseMoved', await centreOf(`(${block('a.png')}).querySelector('img')`))
  await sleep(300)
  assert.equal(await app.evaluate(`[...(${block('a.png')}).querySelectorAll('.hm-image-align')].some((n) => n.offsetParent)`), false, 'align buttons in reading mode')
  await click(await centreOf(`(${block('a.png')}).querySelector('img')`), 'right')
  await waitFor(() => app.evaluate("Boolean(document.querySelector('[data-image-menu=copy]'))"), 'no image menu in reading mode')
  assert.equal(await app.evaluate("Boolean(document.querySelector('[data-context-submenu-trigger=image-align]'))"), false)
  await healthy('at the end')
  await stopBuiltElectron(app, { removeProfile: true })

  // 8. An untitled document with a picture pasted from the clipboard, aligned,
  // then saved: the file moves into ./assets and the link with it.
  app = await launch([])
  await waitFor(() => app.evaluate('Boolean(globalThis.__hmSourceReprintHarness?.view())'), 'no new document')
  const target = join(root, '新.md')
  const parked = await app.evaluate(`window.api.savePaste('p.png', new Uint8Array([137, 80, 78, 71]))`)
  if (parked?.ok) {
    const before = `正文\n\n${html('left', parked.url, '图')}\n`
    const moved = await app.evaluate(`window.api.inlineForSave(${JSON.stringify(before)}, ${JSON.stringify(target)}, null)`)
    const [name] = await readdir(join(root, 'assets'))
    assert.equal(moved.changed, true)
    assert.match(moved.content, new RegExp(`^正文\\n\\n<p align="left"><img src="(?:\\./)?assets/${name.replace('.', '\\.')}" alt="图"></p>\\n$`))
  } else throw new Error(`could not park a pasted image: ${JSON.stringify(parked)}`)
  await stopBuiltElectron(app, { removeProfile: true })

  // 9. A picture pasted on an empty line (Air 2026-12-05: Enter, Ctrl+V of a
  // screenshot — an inline image, no buttons until the file was reopened):
  // an image block at once, no file-name caption, the buttons align it,
  // undo takes the alignment off and then the picture.
  const pasted = join(root, '贴.md')
  const pastedOriginal = '正文\n\n尾段\n'
  await writeFile(pasted, pastedOriginal)
  app = await launch([pasted])
  await waitFor(() => app.evaluate('Boolean(globalThis.__hmSourceReprintHarness?.view())'), 'no editor for the paste')
  await waitFor(() => app.evaluate(`(${editor})?.textContent.includes('尾段')`), 'paste document')
  const lineEnd = await app.evaluate(`(() => { const p = [...(${editor}).querySelectorAll('p')].find((n) => n.textContent === '正文'); const r = document.createRange(); r.selectNodeContents(p); const b = r.getBoundingClientRect(); return { x: b.right - 2, y: b.y + b.height / 2 } })()`)
  await click(lineEnd)
  await pressKey(app.send, { key: 'End', code: 'End' })
  await pressKey(app.send, { key: 'Enter', code: 'Enter', text: '\r' })
  await sleep(300)
  const png = (await readFile('build/icons/128x128.png')).toString('base64')
  await app.evaluate(`(() => {
    const bytes = Uint8Array.from(atob(${JSON.stringify(png)}), (c) => c.charCodeAt(0))
    const data = new DataTransfer(); data.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
    ;(document.activeElement || ${editor}).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })()`)
  await waitFor(() => app.evaluate(`Boolean(${block('assets/')})`), 'the pasted picture is not an image block')
  assert.equal(await app.evaluate(`Boolean((${editor}).querySelector('p img'))`), false, 'an inline image is left')
  assert.equal(await app.evaluate(`Boolean((${block('assets/')}).querySelector('.caption-input'))`), false, 'a file-name caption')
  const pastedLink = await waitFor(async () => (await source()).match(/^正文\n\n!\[image\.png\]\((assets\/[^)\s]+\.png)\)\n\n尾段\n$/)?.[1], `pasted source: ${JSON.stringify(await source())}`)
  await healthy('after the paste')
  assert.equal(await stands('assets/'), 'center')
  await button('assets/', 'right')
  assert.equal(await stands('assets/'), 'right')
  await expectSource(`正文\n\n${html('right', pastedLink, 'image.png')}\n\n尾段\n`, 'a pasted picture aligned')
  await app.evaluate(`(${editor}).focus()`)
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: mod })
  await expectSource(`正文\n\n![image.png](${pastedLink})\n\n尾段\n`, 'undo the alignment')
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: mod })
  await waitFor(() => app.evaluate(`!(${block('assets/')})`), 'undo did not take the picture away')
  await healthy('after undoing the paste')
  await stopBuiltElectron(app, { removeProfile: true })

  // 10. Images right under / above a heading (user test 2026-12-08: aligned
  // images of an old document reopened centred). Milkdown sets the heading
  // ids after every load; each such change used to drop the alignment of the
  // image next to the heading, on screen and in exports / rich copies.
  const headed = join(root, '标题.md')
  const headedOriginal = `# 标题一\n\n${html('right', 'a.png')}\n\n## 标题二\n\n![](b.png)\n\n## 标题三\n\n尾段\n`
  await writeFile(headed, headedOriginal)
  app = await launch([headed])
  await waitFor(() => app.evaluate('Boolean(globalThis.__hmSourceReprintHarness?.view())'), 'no editor for the headings')
  await waitFor(() => loaded('a.png'), 'a.png under a heading')
  await sleep(500)
  assert.equal(await stands('a.png'), 'right', 'an aligned image right under a heading opened centred')
  await button('b.png', 'left')
  assert.equal(await stands('b.png'), 'left')
  const typeAtEnd = async (text, extra) => {
    const at = await app.evaluate(`(() => { const h = [...(${editor}).querySelectorAll('h1, h2')].find((n) => n.textContent === ${JSON.stringify(text)}); h.scrollIntoView({ block: 'center' }); const r = document.createRange(); r.selectNodeContents(h); const b = r.getBoundingClientRect(); return { x: b.right - 2, y: b.y + b.height / 2 } })()`)
    await click(at)
    await pressKey(app.send, { key: 'End', code: 'End' })
    await app.send('Input.insertText', { text: extra })
    await sleep(400)
  }
  await typeAtEnd('标题二', '改')
  await typeAtEnd('标题三', '改')
  await typeAtEnd('标题一', '改')
  assert.equal(await stands('a.png'), 'right', 'editing the heading above centred the image')
  assert.equal(await stands('b.png'), 'left', 'editing the headings around the image centred it')
  const headedExpected = `# 标题一改\n\n${html('right', 'a.png')}\n\n## 标题二改\n\n${html('left', 'b.png')}\n\n## 标题三改\n\n尾段\n`
  await expectSource(headedExpected, 'after editing the headings')
  const headedCopy = await app.evaluate(`(() => {
    const v = globalThis.__hmSourceReprintHarness.view(); v.focus()
    const range = document.createRange(); range.setStartBefore(v.dom.firstChild); range.setEndAfter(v.dom.lastChild); const s = getSelection(); s.removeAllRanges(); s.addRange(range)
    const data = new DataTransfer(); v.dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }))
    return data.getData('text/html')
  })()`)
  assert.deepEqual([...headedCopy.matchAll(/<div style="text-align:(\w+);"><img[^>]*?\ssrc="([^"]+)"/g)].map((m) => `${m[1]} ${decodeURIComponent(m[2]).split('/').pop()}`), ['right a.png', 'left b.png'], `rich copy under headings: ${headedCopy}`)
  await save()
  assert.equal(await readFile(headed, 'utf8'), headedExpected)
  await stopBuiltElectron(app)
  app = await launch([headed])
  await waitFor(() => app.evaluate('Boolean(globalThis.__hmSourceReprintHarness?.view())'), 'no editor after reopening the headings')
  for (const [src, align] of [['a.png', 'right'], ['b.png', 'left']]) {
    await waitFor(() => loaded(src), `${src} after reopening the headings`)
    await sleep(300)
    assert.equal(await stands(src), align, `${src} next to a heading after reopening`)
  }
  assert.equal(await app.evaluate("Boolean(document.querySelector('.hm-save-fab'))"), false, 'reopening the headings made the tab dirty')
  await healthy('next to headings')
  await stopBuiltElectron(app)

  // 11. Images inside a paragraph (user test 2026-12-08, a CSDN export:
  // `![](a)␣␣⏎![](b)␣␣⏎text`, `text![](c)text`). Any of the three makes the
  // image a block of its own with that alignment; the text before / after
  // stays as it was written. Not in a table cell, not a linked image, no
  // hover buttons on an icon inside a sentence.
  await copyFile('build/icons/128x128.png', join(root, 'f.png'))
  await copyFile('build/icons/128x128.png', join(root, 'g.png'))
  await copyFile('build/icons/16x16.png', join(root, 'icon.png'))
  const inPara = join(root, '段内.md')
  const inParaOriginal = [
    '前文', '', '![图一](a.png)  ', '![](b.png)  ', '说明文字  ', '第二行', '',
    '1.  第一步：  ', '    ![](c.png)后面的话', '2.  波特率![](d.png)', '',
    '文字![](e.png)文字', '', '| 表 |', '| --- |', '| ![](f.png) |', '',
    '[![](g.png)](https://example.com)', '', '图标![](icon.png)在句中', ''
  ].join('\n')
  await writeFile(inPara, inParaOriginal)
  app = await launch([inPara])
  await waitFor(() => app.evaluate('Boolean(globalThis.__hmSourceReprintHarness?.view())'), 'no editor for images inside paragraphs')
  const inline = (src) => `[...(${editor}).querySelectorAll('.milkdown-image-inline')].find((n) => decodeURIComponent(n.querySelector('img')?.src || '').endsWith('/' + ${JSON.stringify(src)}))`
  const layer = "[...document.querySelectorAll('.hm-image-align-layer')].find((l) => l.parentElement.offsetParent)"
  const floating = () => app.evaluate(`(${layer})?.querySelector('.hm-image-align')?.dataset.show === 'true'`)
  const hoverInline = async (src) => {
    await waitFor(() => app.evaluate(`Boolean((${inline(src)})?.querySelector('img')?.naturalWidth)`), `${src} did not load`)
    await app.evaluate(`(${inline(src)}).scrollIntoView({ block: 'center' })`)
    await sleep(200)
    await mouse('mouseMoved', { x: 4, y: 4 })
    await sleep(450)
    await mouse('mouseMoved', await centreOf(`(${inline(src)}).querySelector('img')`))
    await sleep(250)
  }
  const inlineButton = async (src, align) => {
    await hoverInline(src)
    await waitFor(floating, `no align buttons over ${src}`)
    assert.equal(await app.evaluate(`(${layer}).querySelector('[aria-pressed=true]')?.dataset.align ?? null`), null, `an image inside a paragraph shows no alignment (${src})`)
    await click(await centreOf(`(${layer}).querySelector('.hm-image-align button[data-align=${align}]')`))
    await waitFor(() => app.evaluate(`!(${inline(src)}) && Boolean(${block(src)})`), `${src} did not become an image block`)
    // The block's picture is a new <img>: measure once it has loaded (a
    // background window on Windows loads it seconds later; until then the
    // box is Crepe's empty 100 px placeholder).
    await waitFor(() => loaded(src), `${src} did not load as an image block`)
    await sleep(300)
  }
  let inParaExpected = inParaOriginal
  await inlineButton('a.png', 'center')
  assert.equal(await stands('a.png'), 'center')
  inParaExpected = inParaExpected.replace('![图一](a.png)  \n![](b.png)', '![图一](a.png)\n\n![](b.png)')
  await expectSource(inParaExpected, 'an image on its own line inside a paragraph centred')
  await inlineButton('b.png', 'right')
  assert.equal(await stands('b.png'), 'right')
  inParaExpected = inParaExpected.replace('![](b.png)  \n说明文字', `${html('right', 'b.png')}\n\n说明文字`)
  await expectSource(inParaExpected, 'the next image right-aligned')
  // The context menu: 图片对齐 with nothing chosen.
  assert.equal(await viaMenuInline('c.png', 'right'), undefined, 'the menu marked an alignment for an image inside a paragraph')
  assert.equal(await stands('c.png'), 'right')
  inParaExpected = inParaExpected.replace('1.  第一步：  \n    ![](c.png)后面的话', `1.  第一步：\n\n    ${html('right', 'c.png')}\n\n    后面的话`)
  await expectSource(inParaExpected, 'an image inside a list item, text after it')
  // The caret right before the image stays in the text: typing after the
  // split goes there, the picture stays.
  const caretAt = await app.evaluate(`(() => {
    const li = [...(${editor}).querySelectorAll('li')].find((n) => n.textContent.includes('波特率'))
    li.scrollIntoView({ block: 'center' })
    const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT); let text
    while ((text = walker.nextNode())) if (text.data.includes('波特率')) break
    const r = document.createRange(); const end = text.data.indexOf('波特率') + 3; r.setStart(text, end - 1); r.setEnd(text, end)
    const b = r.getBoundingClientRect(); return { x: b.right - 1, y: b.y + b.height / 2 }
  })()`)
  await click(caretAt)
  await sleep(300)
  await inlineButton('d.png', 'left')
  assert.equal(await stands('d.png'), 'left')
  assert.equal(await app.evaluate('globalThis.__hmSourceReprintHarness.view().state.selection.toJSON().type'), 'text', 'the caret became a selected picture')
  await app.send('Input.insertText', { text: '乙' })
  await sleep(300)
  inParaExpected = inParaExpected.replace('2.  波特率![](d.png)', `2.  波特率乙\n\n    ${html('left', 'd.png')}`)
  await expectSource(inParaExpected, 'an image after text in a list item, then typing at the caret')
  await inlineButton('e.png', 'right')
  inParaExpected = inParaExpected.replace('文字![](e.png)文字', `文字\n\n${html('right', 'e.png')}\n\n文字`)
  await expectSource(inParaExpected, 'an image between text')
  // One undo puts the image back between the text.
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: mod })
  await waitFor(() => app.evaluate(`Boolean(${inline('e.png')})`), 'undo did not put the image back into the paragraph')
  await expectSource(inParaExpected.replace(`文字\n\n${html('right', 'e.png')}\n\n文字`, '文字![](e.png)文字'), 'undo the split')
  await pressKey(app.send, { key: 'z', code: 'KeyZ', modifiers: mod | 8 })
  await expectSource(inParaExpected, 'redo the split')
  // Not alignable: a table cell, a linked image (no buttons, no menu entry),
  // an icon in a sentence (no hover buttons).
  for (const src of ['f.png', 'g.png', 'icon.png']) {
    await hoverInline(src)
    await sleep(300)
    assert.equal(await floating(), false, `align buttons over ${src}`)
  }
  for (const src of ['f.png', 'g.png']) {
    await click(await centreOf(`(${inline(src)}).querySelector('img')`), 'right')
    await waitFor(() => app.evaluate("Boolean(document.querySelector('[data-image-menu=copy]'))"), `no image menu on ${src}`)
    assert.equal(await app.evaluate("Boolean(document.querySelector('[data-context-submenu-trigger=image-align]'))"), false, `图片对齐 offered for ${src}`)
    await pressKey(app.send, { key: 'Escape', code: 'Escape' })
    await sleep(200)
  }
  await healthy('images inside paragraphs')
  await save()
  assert.equal(await readFile(inPara, 'utf8'), inParaExpected)
  await stopBuiltElectron(app)
  app = await launch([inPara])
  await waitFor(() => app.evaluate('Boolean(globalThis.__hmSourceReprintHarness?.view())'), 'no editor after reopening the split images')
  for (const [src, align] of [['a.png', 'center'], ['b.png', 'right'], ['c.png', 'right'], ['d.png', 'left'], ['e.png', 'right']]) {
    await waitFor(() => loaded(src), `${src} after reopening`)
    await sleep(200)
    assert.equal(await stands(src), align, `${src} after reopening`)
  }
  assert.equal(await app.evaluate("Boolean(document.querySelector('.hm-save-fab'))"), false, 'reopening the split images made the tab dirty')
  // Reading mode: no hover buttons.
  await app.evaluate(`(() => { const key = 'horsemd.settings.v1'; const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), readingMode: true }); localStorage.setItem(key, next); window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage })) })()`)
  await waitFor(() => app.evaluate(`(${editor}).getAttribute('contenteditable') === 'false'`), 'reading mode')
  await hoverInline('icon.png')
  await hoverInline('g.png')
  await mouse('mouseMoved', await centreOf(`(${inline('g.png')}).querySelector('img')`))
  assert.equal(await floating(), false, 'align buttons in reading mode')
  await healthy('split images reopened')
  console.log('PASS image align: hover buttons and context menu, bytes, undo, resized / list / quote / odd paths, save + reopen, centre = plain Markdown, clipboard, reading mode, pasted image on the first save, a picture pasted on an empty line, images next to headings, images inside paragraphs made blocks')
} finally {
  await stopBuiltElectron(app, { removeProfile: true })
}
