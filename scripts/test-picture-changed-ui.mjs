// A picture of an open document is replaced on disk (user report 2026-12-27:
// an agent makes a picture again under the same name, or the document names
// another one; the old picture stayed until the file was closed and opened).
// Every way a picture stands in a document, every way a program writes a
// file; the document is never touched by it: not unsaved, same links.
// A picture is told by its width.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync, crc32 } from 'node:zlib'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { toggleSource } from './lib/code-block-exit-test.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-picture-changed-'))
const EOL = process.env.EOL === 'CRLF' ? '\r\n' : '\n'
const png = (w, h, [r, g, b] = [200, 60, 60]) => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, Buffer.from([r, g, b]))])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(h).fill(row)))), chunk('IEND', Buffer.alloc(0))])
}
const wav = (seconds) => {
  const n = 8000 * seconds
  const b = Buffer.alloc(44 + n, 128)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40)
  return b
}
const svg = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#49b"/></svg>`
const at = (...parts) => join(root, ...parts)
await mkdir(at('图 片'), { recursive: true })
// name → where it stands in the document
const PLACES = {
  'block.png': '![](block.png)',
  'half.png': '![0.50](half.png)',
  'cap.png': '![1.00](cap.png "说明")',
  'inline.png': '文字 ![小图](inline.png) 后面还有字',
  'right.png': '<p align="right"><img src="right.png" alt="" title=""></p>',
  'raw.png': '<img src="raw.png" width="120">',
  'cell.png': `| 甲 | 乙 |${EOL}| --- | --- |${EOL}| ![](cell.png) | 字 |`,
  'item.png': `- 一项${EOL}${EOL}  ![](item.png)`,
  'quote.png': `> 引用${EOL}>${EOL}> ![](quote.png)`,
  'draw.svg': '![](draw.svg)',
  '图 片/空 格.png': '![](<图 片/空 格.png>)',
  'abs.png': `![](file://${encodeURI(at('abs.png').replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/'))})`
}
const names = Object.keys(PLACES)
const picture = (name, w) => (name.endsWith('.svg') ? svg(w, 40) : png(w, 40))
for (const name of names) await writeFile(at(name), picture(name, 100))
await writeFile(at('b.png'), png(333, 40))
const text = (...extra) => [`# 图片会变`, ...Object.values(PLACES), ...extra, '尾段', ''].join(EOL + EOL)
const file = at('文稿.md')
const other = at('另一篇.md')
await writeFile(at('voice.wav'), wav(2))
const voice = '<audio src="voice.wav" controls></audio>'
await writeFile(file, text('![](later.png)', voice))
await writeFile(other, ['# 另一篇', '![](block.png)', '尾段', ''].join(EOL + EOL))

const app = await launchBuiltElectron({
  profileDir: join(root, 'profile'), port: Number(process.env.CDP_PORT || 29300 + process.pid % 100), appArgs: [other, file],
  // NET=1: as on a share (looked up again before every question).
  env: { ...process.env, ...(process.env.NET === '1' ? { HORSEMD_TEST_NETWORK_PATHS: root } : {}) }
})
const { send, evaluate } = app
const pm = "[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)"
const widths = () => evaluate(`Object.fromEntries([...((${pm})?.querySelectorAll('img') || [])].map((n) => [decodeURI(n.src).split('/').pop().replace(/\\?.*/, ''), n.complete ? n.naturalWidth : -1]))`)
const waitFor = async (check, what, ms = 6000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await check()) return; await sleep(80) }
  throw new Error(`timeout: ${what}; ${JSON.stringify(await widths())}`)
}
const base = (name) => name.split('/').pop()
const all = (w) => async () => { const now = await widths(); return names.every((name) => now[base(name)] === w) }
const dirty = () => evaluate("Boolean(document.querySelector('.hm-save-fab'))")
const showTab = (part) => evaluate(`[...document.querySelectorAll('.tab')].find((n) => n.title.includes(${JSON.stringify(part)})).click()`)
const shot = async (name) => {
  if (!process.env.SHOTS) return
  await mkdir(process.env.SHOTS, { recursive: true })
  await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
}
const failures = []
// ONLY=<words>: the steps whose name holds them.
const step = async (name, run) => {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return
  try { await run(); console.log('ok  ', name) } catch (error) { failures.push(name); console.log('FAIL', name, '—', error.message) }
}

try {
  await showTab('文稿')
  await waitFor(all(100), 'opened')
  await sleep(2500)

  await step('written over in place', async () => {
    const started = Date.now()
    // At every frame: no picture is empty, the page does not move.
    await evaluate(`(() => {
      const pane = (${pm}).closest('.editor-scroll')
      pane.scrollTop = 300
      const seen = globalThis.__seen = { empty: 0, frames: 0, tops: [], heights: new Set() }
      const look = () => {
        seen.frames += 1
        if ([...(${pm}).querySelectorAll('img')].some((n) => n.src.startsWith('file:') && !n.src.includes('later') && !n.naturalWidth)) seen.empty += 1
        if (seen.tops.at(-1) !== pane.scrollTop) seen.tops.push(pane.scrollTop)
        seen.heights.add(pane.scrollHeight)
        if (globalThis.__seen === seen) requestAnimationFrame(look)
      }
      look()
    })()`)
    for (const name of names) await writeFile(at(name), picture(name, 140))
    await waitFor(all(140), 'new pictures')
    console.log('      shown after', Date.now() - started, 'ms')
    await sleep(300)
    const seen = await evaluate('(() => { const s = globalThis.__seen; globalThis.__seen = null; return { empty: s.empty, frames: s.frames, tops: s.tops, heights: [...s.heights] } })()')
    // A hidden window on Windows draws one frame a second.
    assert.ok(seen.frames > (process.platform === 'win32' ? 0 : 5), JSON.stringify(seen))
    assert.equal(seen.empty, 0, JSON.stringify(seen))
    assert.equal(seen.tops.length, 1, JSON.stringify(seen))
    // Before and after (raw.png is drawn 120 wide: a wider file is lower).
    assert.ok(seen.heights.length <= 2, JSON.stringify(seen))
  })
  await step('replaced by a rename (agents, editors)', async () => {
    for (const name of names) { await writeFile(at('tmp'), picture(name, 180)); await rename(at('tmp'), at(name)) }
    await waitFor(all(180), 'new pictures')
  })
  await step('deleted, written again later', async () => {
    for (const name of names) await rm(at(name))
    await sleep(2500)
    for (const name of names) await writeFile(at(name), picture(name, 220))
    await waitFor(all(220), 'new pictures')
  })
  await step('an older file put back (cp -p, a restored version)', async () => {
    const old = new Date(Date.now() - 86400000)
    for (const name of names) { await writeFile(at('tmp'), picture(name, 90)); await utimes(at('tmp'), old, old); await rename(at('tmp'), at(name)) }
    await waitFor(all(90), 'old pictures')
  })
  await step('a picture that was not there yet', async () => {
    assert.equal((await widths())['later.png'], 0)
    await writeFile(at('later.png'), png(170, 40))
    await waitFor(async () => (await widths())['later.png'] === 170, 'the new picture')
  })
  await step('half written: the old one stays until the new one is whole', async () => {
    const whole = png(260, 400)
    await writeFile(at('block.png'), whole.subarray(0, 20))
    await sleep(2500)
    assert.equal((await widths())['block.png'], 90)
    await writeFile(at('block.png'), whole)
    await waitFor(async () => (await widths())['block.png'] === 260, 'the whole picture')
    // The block has the new picture's size, not the old one's.
    const box = await evaluate(`(() => { const r = [...(${pm}).querySelectorAll('img')].find((n) => n.src.includes('block.png')).getBoundingClientRect(); return [r.width, r.height] })()`)
    assert.deepEqual(box.map(Math.round), [260, 400])
  })
  await step('a recording', async () => {
    const seconds = () => evaluate(`(${pm}).querySelector('audio').duration`)
    assert.equal(await seconds(), 2)
    await writeFile(at('voice.wav'), wav(5))
    await waitFor(async () => await seconds() === 5, 'the new recording')
  })
  await step('nothing of it reaches the document', async () => {
    assert.equal(await dirty(), false)
    assert.equal(await readFile(file, 'utf8'), text('![](later.png)', voice))
    // Links as they were: what is copied out must be a plain file address.
    assert.equal(await evaluate(`[...(${pm}).querySelectorAll('img')].some((n) => /[?#]/.test(n.src))`), false)
  })
  await step('changed while another document is shown, which has it too', async () => {
    await showTab('另一篇')
    await waitFor(async () => (await widths())['block.png'] === 260, 'the other document')
    await sleep(1500)
    await writeFile(at('block.png'), png(310, 40))
    await writeFile(at('half.png'), png(310, 40))
    await waitFor(async () => (await widths())['block.png'] === 310, 'shown here')
    await showTab('文稿')
    await waitFor(async () => { const now = await widths(); return now['block.png'] === 310 && now['half.png'] === 310 }, 'and there')
  })
  await step('the document names another picture', async () => {
    let now = text('![](later.png)', voice)
    const swaps = [['![](block.png)', '![](b.png)'], ['![小图](inline.png)', '![小图](b.png)'], ['src="right.png"', 'src="b.png"'], ['src="raw.png"', 'src="b.png"'], ['![](cell.png)', '![](b.png)']]
    for (const [from, to] of swaps) {
      now = now.replace(from, to)
      await writeFile(`${file}.tmp`, now); await rename(`${file}.tmp`, file)
      await waitFor(async () => evaluate(`(() => { const list = [...(${pm}).querySelectorAll('img')]; return !list.some((n) => n.src.includes(${JSON.stringify(/(\w+)\.png/.exec(from)[0])})) && list.filter((n) => n.src.endsWith('/b.png')).every((n) => n.naturalWidth === 333) && list.some((n) => n.src.endsWith('/b.png')) })()`), `${from} → ${to}`)
    }
    assert.equal(await dirty(), false)
  })
  await step('changed while the source is shown', async () => {
    await toggleSource(app)
    await sleep(1500)
    await writeFile(at('half.png'), png(150, 40))
    await sleep(500)
    await toggleSource(app)
    await waitFor(async () => (await widths())['half.png'] === 150, 'after the switch')
  })
  await shot('end')
  assert.deepEqual(failures, [])
  console.log('picture-changed: PASS')
} finally {
  await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
