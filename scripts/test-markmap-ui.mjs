// ```markmap code blocks (user request 2026-12-30): a Markdown outline drawn as
// a mind map with the 图 | 代码 switch; a click closes and opens a branch, a link
// opens, a double click enlarges; the page's colours; saved byte for byte;
// exported as a picture. Nothing of the document becomes a script or a request.
//   SHOTS=<dir>  screenshots
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { chooseContextExportFormat } from './lib/context-menu.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const MAPS = {
  群里的例子: ['# 数据结构', '', '## 数据类型', '- 基本数据类型', '- 结构体', '- 指针', '', '## 线性结构(线性表)', '- 数组(array)', '- 链表', '  - 单链表', '  - 双链表', '', '## 树形结构', '- 二叉树(Binary Tree)', '- 堆(Heap)'],
  只有列表: ['- 甲', '  - 乙', '- 丙'],
  标记: ['# 根', '- **粗** 和 `代码`', '- [官网](https://example.com/a)', '- [x] 做完', `- ${'很长的一句话'.repeat(20)}`],
  旧写法: ['---', 'markmap:', '  colorFreezeLevel: 2', '  initialExpandLevel: 1', '  maxWidth: 200', '---', '# 顶', '## 收着', '### 底下'],
  注释收起: ['# 上', '## 里 <!-- markmap: fold -->', '- 看不见'],
  危险: ['# 好 <script>window.__bad = 1</script><img src="https://example.com/x.png" onerror="window.__bad = 2">', '- [点](javascript:window.__bad=3)', '- ![图](https://example.com/y.png)', '- "引号" & <b>尖</b>']
}
const NAMES = Object.keys(MAPS)
const fence = (lines) => ['```markmap', ...lines, '```', '']
const lines = ['# 脑图', '', '第一段。', '', ...NAMES.flatMap((name) => fence(MAPS[name])), ...fence(['只有一句话']), '结尾', '']
const editor = "[...document.querySelectorAll('.ProseMirror')].find(e => e.offsetParent)"
const blocks = `[...(${editor}).querySelectorAll('.milkdown-code-block')]`
const root = await mkdtemp(join(tmpdir(), 'horsemd-markmap-'))

async function run(eol, port) {
  const source = lines.join(eol)
  const file = join(root, `doc-${port}.md`)
  await writeFile(file, source)
  const app = await launchBuiltElectron({ profileDir: join(root, `profile-${port}`), port, appArgs: [file, '--horsemd-input-trace'] })
  const send = app.send.bind(app)
  const js = (code) => app.evaluate(code)
  const waitFor = async (check, message, ms = 15_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) { const value = await check(); if (value) return value }
    throw new Error(message)
  }
  const mouse = async (point, clicks = 1) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
    await Promise.all(Array.from({ length: clicks }, (_, i) => i + 1).flatMap((clickCount) => ['mousePressed', 'mouseReleased'].map((type) => send('Input.dispatchMouseEvent', { type, button: 'left', clickCount, ...point }))))
    await sleep(150)
  }
  const centre = async (expression) => {
    await js(`(${expression}).scrollIntoView({ block: 'center' })`); await sleep(250)
    return js(`(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  }
  const map = (i) => `${blocks}[${i}].querySelector('.preview svg.hm-markmap')`
  const words = (i) => js(`[...(${map(i)}?.querySelectorAll('text') || [])].map((n) => n.textContent)`)
  const node = (i, text) => `[...${map(i)}.querySelectorAll('g[data-node-id][transform]')].find((g) => g.querySelector('text')?.textContent === ${JSON.stringify(text)})`
  const dirty = () => js(`Boolean(document.querySelector('.hm-save-fab'))`)
  const shot = async (name) => {
    if (!process.env.SHOTS) return
    await mkdir(process.env.SHOTS, { recursive: true })
    const answer = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((answer.result || answer).data, 'base64'))
  }
  const theme = (names) => js(`(() => { const b = document.body; b.className = b.className.replace(/\\b(light|dark|theme-\\S+)\\b/g, '').trim() + ' ${names}' })()`)
  try {
    await waitFor(() => js(`(${editor})?.dataset.horsemdReady === 'true' && ${blocks}.slice(0, ${NAMES.length}).every((b) => b.querySelector('.preview svg.hm-markmap')) && Boolean(${blocks}[${NAMES.length}].querySelector('.hm-svg-code-error'))`), 'maps not drawn')

    // 1. Drawn: every line of the outline, as the map says itself.
    assert.deepEqual((await words(0)).sort(), MAPS.群里的例子.filter(Boolean).map((line) => line.replace(/^\s*(#+|-) /, '')).sort())
    assert.deepEqual((await words(1)).sort(), ['丙', '乙', '甲'])
    assert.deepEqual(await words(3), ['顶', '收着']); assert.deepEqual(await words(4), ['上', '里'])
    assert.match(await js(`${blocks}[${NAMES.length}].querySelector('.hm-svg-code-error').textContent`), /标题|headings/)
    const danger = await js(`(() => { const s = ${map(5)}; return { bad: window.__bad ?? null, html: s.outerHTML, media: s.querySelectorAll('script, image, img, foreignObject').length } })()`)
    assert.equal(danger.bad, null); assert.equal(danger.media, 0); assert.doesNotMatch(danger.html, /javascript:|onerror="|example\.com\/[xy]/)
    // The long line is wrapped, and no map is wider than the text.
    const widths = await js(`(() => { const w = ${editor}.getBoundingClientRect().width; return ${blocks}.slice(0, ${NAMES.length}).map((b) => { const r = b.querySelector('.preview svg').getBoundingClientRect(); return [r.width, r.height, w] }) })()`)
    for (const [w, h, column] of widths) assert.ok(w > 60 && w <= column && h > 20, JSON.stringify(widths))
    // No label is drawn over another, none outside its map.
    const clashes = await js(`${blocks}.slice(0, ${NAMES.length}).flatMap((b, i) => { const s = b.querySelector('.preview svg'); const all = s.getBoundingClientRect(); const t = [...s.querySelectorAll('text')].map((n) => [n.textContent, n.getBoundingClientRect()]); return t.flatMap(([a, p], x) => [...(p.left < all.left - 1 || p.right > all.right + 1 || p.top < all.top - 1 || p.bottom > all.bottom + 1 ? [[i, a, 'outside']] : []), ...t.slice(x + 1).filter(([, q]) => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 3 && q.top < p.bottom - 3).map(([c]) => [i, a, c])]) })`)
    assert.deepEqual(clashes, [])
    assert.equal(await dirty(), false)
    await centre(map(0)); await shot(`${eol.length}-light`)
    console.log('ok   drawn, wrapped, nothing loaded or run')

    // 2. A click closes a branch, another opens it; a leaf does nothing.
    const all = await words(0)
    await mouse(await centre(node(0, '链表')))
    await waitFor(async () => !(await words(0)).includes('单链表'), 'not closed')
    assert.equal((await words(0)).length, all.length - 2)
    await shot(`${eol.length}-closed`)
    await mouse(await centre(node(0, '链表')))
    await waitFor(async () => (await words(0)).length === all.length, 'not opened again')
    await mouse(await centre(node(0, '指针'))); assert.equal((await words(0)).length, all.length)
    await mouse(await centre(node(3, '收着'))); await waitFor(async () => (await words(3)).includes('底下'), 'closed by the map itself, opened by a click')
    // A link opens in the browser and closes nothing.
    const before = await words(2)
    await mouse(await centre(`${map(2)}.querySelector('a')`))
    assert.deepEqual(await words(2), before)
    assert.equal(await js(`Boolean(document.querySelector('.hm-image-lightbox'))`), false)
    assert.equal(await dirty(), false)
    console.log('ok   a click closes and opens a branch, a link closes nothing')

    // 3. Every page: words 4.5 : 1, lines to be seen; circles in the page's colour.
    for (const look of ['light', 'light theme-green', 'dark', 'dark theme-midnight']) {
      await theme(look); await sleep(700)
      const low = await js(`(() => {
        const px = (color) => { const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data] }
        const lum = (c) => { const [r, g, b] = px(c).map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
        let page = ${editor}; while (px(getComputedStyle(page).backgroundColor)[3] < 255 && page.parentElement) page = page.parentElement
        const back = getComputedStyle(page).backgroundColor
        const ratio = (c) => { const [a, b] = [lum(c), lum(back)].sort((m, n) => n - m); return (a + 0.05) / (b + 0.05) }
        const s = ${map(0)}
        return { text: Math.min(...[...s.querySelectorAll('tspan')].map((n) => ratio(getComputedStyle(n).fill))), circle: getComputedStyle(s.querySelector('rect')).fill, back } })()`)
      assert.ok(low.text >= 4.5, `${look}: ${JSON.stringify(low)}`)
      assert.equal(low.circle, low.back, look)
      if (look === 'dark') await shot(`${eol.length}-dark`)
    }
    // Enlarged: drawn for white, all of it.
    await mouse(await centre(node(0, '链表'))); await waitFor(async () => !(await words(0)).includes('单链表'), 'closed')
    await mouse(await centre(node(0, '指针')), 2)
    const big = decodeURIComponent(await waitFor(() => js(`document.querySelector('.hm-image-lightbox img')?.getAttribute('src') || null`), 'not enlarged'))
    assert.ok(big.includes('单链表') && big.includes('--mm-bg:#fff') && !big.includes('var(--page'), big.slice(0, 300))
    await sleep(300); await shot(`${eol.length}-enlarged`)
    await pressKey(send, { key: 'Escape' }); await theme('light'); await sleep(300)
    assert.equal(await dirty(), false)
    console.log('ok   four themes, enlarged on white')

    // 4. 代码: typing draws again, what is closed stays closed; only that line changes.
    const button = (mode) => `${blocks}[0].querySelector('.hm-svg-mode > button[data-mode="${mode}"]')`
    await mouse(await centre(button('code')))
    await mouse(await centre(`[...${blocks}[0].querySelectorAll('.cm-line')].find((l) => l.textContent.includes('指针'))`))
    await pressKey(send, { key: 'End' }); await typeTextLikeUser(send, '变量')
    await waitFor(async () => (await words(0)).includes('指针变量'), 'typed text not drawn')
    assert.ok(!(await words(0)).includes('单链表'), 'still closed')
    await mouse(await centre(button('image'))); await sleep(600)
    await js(`document.querySelector('.hm-save-fab')?.click()`)
    const expected = source.replace('- 指针', '- 指针变量')
    assert.equal(await waitFor(async () => { const text = await readFile(file, 'utf8'); return text.includes('指针变量') && text }, 'not saved'), expected)
    assert.equal(await js(`JSON.stringify(globalThis.__hmLastSyncFailure ? __hmLastSyncFailure.reason : null)`), 'null')

    // 5. `/脑图` makes one.
    await mouse(await centre(`[...(${editor}).querySelectorAll('p')].find((p) => p.textContent === '结尾')`))
    await pressKey(send, { key: 'End' }); await pressKey(send, { key: 'Enter' }); await sleep(200)
    await typeTextLikeUser(send, '/markmap'); await sleep(400)
    await pressKey(send, { key: 'Enter' })
    const last = NAMES.length + 1
    await waitFor(() => js(`${blocks}.length === ${last + 1}`), 'no block'); await sleep(300)
    await typeTextLikeUser(send, '# a'); await pressKey(send, { key: 'Enter' }); await typeTextLikeUser(send, '## b')
    await waitFor(async () => (await words(last)).join() === 'a,b', `new map: ${await words(last)}`)
    console.log('ok   typed, saved, /markmap')

    // 6. Exports carry the whole map as a picture, drawn for white; what cannot be drawn stays code.
    const tab = await js(`(() => { const r = document.querySelector('.tab.active').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button: 'right', clickCount: 1, ...tab })
    await chooseContextExportFormat(app.evaluate, 'HTML')
    const html = await waitFor(() => js(`[...document.querySelectorAll('iframe')].map((f) => f.getAttribute('srcdoc') || '').find((x) => x.includes('第一段')) || null`), 'HTML preview did not render', 30_000)
    const pictures = [...html.matchAll(/<img[^>]*src="data:image\/svg\+xml[^,]*,([^"]*)"/g)].map((match) => decodeURIComponent(match[1]))
    assert.equal(pictures.length, NAMES.length + 1)
    for (const word of ['单链表', '底下', '看不见']) assert.ok(pictures.some((picture) => picture.includes(word)), `${word} in the export`)
    assert.ok(pictures.every((picture) => picture.includes('--mm-bg:#fff') && !picture.includes('var(--page')))
    assert.match(html, /只有一句话/)
    console.log('ok   exported as pictures, all of each map')
  } catch (error) { await shot('failed'); throw error } finally { await stopBuiltElectron(app) }
}
try {
  const port = 29400 + process.pid % 80
  await Promise.all([run('\n', port), run('\r\n', port + 100)])
  console.log('PASS markmap UI: drawn, closed, opened, enlarged, typed, saved, exported')
} finally { await rm(root, { recursive: true, force: true }).catch(() => {}) }
