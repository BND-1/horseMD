// A picture follows the column (user report 2026-12-25: made narrower, the
// text wraps but the picture was cut off at both sides: its height had been
// fixed in pixels when it loaded, `object-fit: cover` cropped the rest).
// Wide, small, resized (0.50, 1.50), banner and badge pictures, aligned, in a
// list and in a quote: at every window width, narrower and wider again, each
// shows whole (its own proportions), at min(own width, column) × ratio, never
// wider than the column. The same after opening in a narrow window.
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-image-column-'))
const file = join(root, 'column.md')
// Coloured edges: a picture that is cut off shows it in a screenshot.
const svg = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#c33"/><rect x="${w * 0.03}" y="${h * 0.05}" width="${w * 0.94}" height="${h * 0.9}" fill="#8bd"/><circle cx="${w / 2}" cy="${h / 2}" r="${h * 0.3}" fill="#fff"/></svg>`
const PICTURES = { wide: [1600, 900], small: [300, 200], half: [1600, 900], bigger: [300, 200], banner: [1600, 120], badge: [200, 20], right: [900, 600], list: [1200, 700], quote: [1200, 700] }
for (const [name, [w, h]] of Object.entries(PICTURES)) await writeFile(join(root, `${name}.svg`), svg(w, h))
const RATIO = { half: 0.5, bigger: 1.5 }
await writeFile(file, ['# 图片跟着正文', '', '一段文字，变窄时自动换行。'.repeat(12), '', '![](wide.svg)', '', '![](small.svg)', '', '![0.50](half.svg)', '', '![1.50](bigger.svg)', '', '![](banner.svg)', '', '![](badge.svg)', '', '<p align="right"><img src="right.svg" alt="" title=""></p>', '', '- 一项', '', '  ![](list.svg)', '', '> 引用', '>', '> ![](quote.svg)', '', '尾段', ''].join('\n'))

let app = null
const open = async () => {
  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), cleanProfile: false, port: 29700 + process.pid % 90, appArgs: [file] })
}
const width = async (value) => {
  await app.send('Emulation.setDeviceMetricsOverride', { width: value, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(350)
}
const measure = () => app.evaluate(`(() => {
  const out = {}
  for (const block of document.querySelectorAll('.milkdown-image-block')) {
    const img = block.querySelector('img')
    if (!img?.naturalWidth || !block.offsetParent) continue
    const rect = img.getBoundingClientRect()
    const box = block.getBoundingClientRect()
    out[/([a-z]+)\\.svg/.exec(img.src)?.[1]] = { w: rect.width, h: rect.height, natural: [img.naturalWidth, img.naturalHeight], column: box.width, left: rect.left - box.left, right: box.right - rect.right }
  }
  return out
})()`)
const loaded = async () => {
  for (let i = 0; i < 150; i += 1) {
    if (Object.keys(await measure()).length === Object.keys(PICTURES).length) return
    await sleep(100)
  }
  throw new Error(`pictures did not load: ${JSON.stringify(await measure())}`)
}
const wrong = []
const check = async (when) => {
  const all = await measure()
  for (const [name, { w, h, natural, column, left, right }] of Object.entries(all)) {
    const expected = Math.min(column, (RATIO[name] || 1) * Math.min(natural[0], column))
    if (Math.abs(w / h - natural[0] / natural[1]) > 0.02 * natural[0] / natural[1]) wrong.push(`${when}: ${name} is cut off or squeezed: ${w.toFixed(1)}×${h.toFixed(1)} of ${natural.join('×')}`)
    if (Math.abs(w - expected) > 1) wrong.push(`${when}: ${name} is ${w.toFixed(1)} wide, not ${expected.toFixed(1)} (column ${column})`)
    if (name === 'right' ? right > 1 : Math.abs(left - right) > 1) wrong.push(`${when}: ${name} has left its side: ${left.toFixed(1)} / ${right.toFixed(1)}`)
  }
  return all
}

try {
  await open()
  await width(1400)
  await loaded()
  const columns = []
  for (const value of [1400, 1000, 760, 620, 520, 760, 1400]) {
    await width(value)
    columns.push((await check(`window ${value}`)).wide.column)
    if (process.env.SHOTS && value === 620) await writeFile(join(process.env.SHOTS, 'image-column.png'), Buffer.from((await app.send('Page.captureScreenshot')).result.data, 'base64'))
  }
  assert.ok(Math.min(...columns) < Math.max(...columns) - 150, `the column did change: ${columns}`)
  assert.equal(await app.evaluate(`Boolean(document.querySelector('.hm-save-fab'))`), false, 'nothing is edited')
  await stopBuiltElectron(app)
  app = null
  // Opened narrow, then wider.
  await open()
  await width(560)
  await loaded()
  await check('opened narrow')
  await width(1400)
  await check('opened narrow, then wide')
  assert.deepEqual(wrong, [])
  console.log(`PASS image column width: ${Object.keys(PICTURES).length} pictures whole at columns ${columns.map(Math.round).join(', ')}`)
} finally {
  if (app) await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
