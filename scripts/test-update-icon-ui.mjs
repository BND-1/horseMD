// The status bar's update icon (user request 2026-12-24): while a newer
// release exists, the GitHub icon at the bottom right is an update icon
// (circle-arrow-up, accent colour, a red badge dot, tooltip with the version); it stays after
// the prompt was closed (the dismissed version no longer vanishes for good);
// a click shows the prompt AND starts the download (progress in the prompt);
// a second click while it downloads starts nothing new. Without a newer
// release, and with update mode 'manual' (no check), the GitHub icon stays.
// Any desktop OS: the release lists this OS's asset (random bytes, checksum
// from SHA256SUMS.txt); nothing is installed (an unpackaged run refuses).
import assert from 'node:assert/strict'
import http from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const VERSION = '99.0.1'
const root = await mkdtemp(join(tmpdir(), 'horsemd-update-icon-'))
const body = randomBytes(2 * 1024 * 1024)
const sha = createHash('sha256').update(body).digest('hex')
const names = [
  `HorseMD-Setup-${VERSION}.exe`,
  `HorseMD-${VERSION}-mac.zip`, `HorseMD-${VERSION}-arm64-mac.zip`,
  `HorseMD-${VERSION}.dmg`, `HorseMD-${VERSION}-arm64.dmg`,
  `horse_${VERSION}_amd64.deb`, `horse-${VERSION}-x86_64.pkg.tar.xz`
]
let newer = true
const downloads = []
const server = http.createServer(async (req, res) => {
  const base = `http://127.0.0.1:${server.address().port}`
  if (req.url === '/release') {
    res.writeHead(200, { 'content-type': 'application/json' })
    const tag = newer ? VERSION : '0.0.1'
    return res.end(JSON.stringify({
      tag_name: `v${tag}`,
      html_url: `${base}/page`,
      name: `HorseMD v${tag}`,
      body: '## 🐛 修复\n- 图标',
      assets: [
        ...names.map((name) => ({ name: name.replaceAll(VERSION, tag), size: body.length, browser_download_url: `${base}/dl/${name.replaceAll(VERSION, tag)}` })),
        { name: 'SHA256SUMS.txt', size: 100, browser_download_url: `${base}/dl/SHA256SUMS.txt` }
      ]
    }))
  }
  if (req.url === '/dl/SHA256SUMS.txt') {
    res.writeHead(200, { 'content-type': 'text/plain' })
    return res.end(names.map((name) => `${sha}  ${name}`).join('\n') + '\n')
  }
  const name = decodeURIComponent((/^\/dl\/(.+)$/.exec(req.url) || [])[1] || '')
  if (names.includes(name)) {
    const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '')
    if (!range) downloads.push(name)
    const part = range ? body.subarray(Number(range[1]), Number(range[2]) + 1) : body
    res.writeHead(range ? 206 : 200, { 'content-type': 'application/octet-stream', 'content-length': part.length })
    // Slow enough to see the prompt's progress while it downloads.
    for (let off = 0; off < part.length; off += 64 * 1024) {
      if (res.destroyed) return
      res.write(part.subarray(off, off + 64 * 1024))
      if (!range) await sleep(150)
    }
    return res.end()
  }
  res.writeHead(404); res.end()
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const feed = `http://127.0.0.1:${server.address().port}/release`

let app = null
const state = () => app.evaluate(`(() => {
  const bar = document.querySelector('.statusbar') || document.body
  const icon = document.querySelector('.hm-update-available')
  // Hidden windows run no CSS transitions: read the end state.
  if (icon) icon.style.transition = 'none'
  const github = [...document.querySelectorAll('.status-btn')].find((b) => /^GitHub/.test(b.title || ''))
  const toast = document.querySelector('.update-toast')
  return {
    icon: icon && {
      version: icon.dataset.updateAvailable,
      title: icon.title,
      color: getComputedStyle(icon).color,
      barColor: getComputedStyle(icon.parentElement).color,
      path: [...icon.querySelectorAll('path')].map((p) => p.getAttribute('d')).join(' '),
      visible: !!icon.offsetParent,
      dot: (() => { const d = getComputedStyle(icon, '::after'); return { content: d.content, bg: d.backgroundColor, w: d.width, radius: d.borderRadius } })()
    },
    github: !!github,
    toast: !!toast,
    progress: toast?.querySelector('[role=progressbar]') ? Number(toast.querySelector('[role=progressbar]').getAttribute('aria-valuenow')) : null,
    buttons: toast ? [...toast.querySelectorAll('.update-toast-foot button')].map((b) => b.textContent.trim()) : []
  }
})()`)
const waitFor = async (check, message, ms = 20000) => {
  const started = Date.now()
  let s = null
  while (Date.now() - started < ms) {
    s = await state()
    if (check(s)) return s
    await sleep(100)
  }
  throw new Error(`${message}: ${JSON.stringify(s)}`)
}
const launch = async (name, { mode } = {}) => {
  app = await launchBuiltElectron({
    profileDir: join(root, `profile-${name}`), port: 29770 + process.pid % 50,
    appArgs: ['--horsemd-input-trace'],
    env: { ...process.env, HORSEMD_TEST_UPDATE_FEED: feed }
  })
  if (mode) {
    // As test-update-mode-ui: store the mode, reload, wait for the new page.
    const oldOrigin = await app.evaluate('performance.timeOrigin')
    await app.evaluate(`(() => {
      const key = 'horsemd.settings.v1'
      const s = JSON.parse(localStorage.getItem(key) || '{}')
      localStorage.setItem(key, JSON.stringify({ ...s, updateMode: ${JSON.stringify(mode)} }))
    })()`)
    await app.send('Page.reload')
    for (let i = 0; i < 150; i++) {
      try { if (await app.evaluate('performance.timeOrigin') !== oldOrigin) break } catch { /* reloading */ }
      await sleep(100)
    }
    for (let i = 0; i < 100 && !(await app.evaluate('!!document.querySelector(".status-btn")').catch(() => false)); i++) await sleep(100)
  }
}
const updateDir = join(tmpdir(), 'horsemd-update', VERSION)

try {
  await rm(updateDir, { recursive: true, force: true })

  // 1. A newer release: the icon takes the GitHub icon's place.
  await launch('newer')
  const first = await waitFor((s) => s.icon && s.toast, 'no update icon with the prompt')
  assert.equal(first.icon.version, VERSION)
  assert.equal(first.github, false, 'the GitHub icon is replaced')
  assert.ok(first.icon.visible, 'the update icon is visible')
  assert.match(first.icon.title, new RegExp(`v${VERSION.replaceAll('.', '\\.')}`))
  assert.match(first.icon.path, /M16 12l-4-4-4 4/, 'an up arrow')
  assert.notEqual(first.icon.color, first.icon.barColor, 'the accent colour, not the bar text colour')
  // The red badge dot (user request: "more visible, a small red dot").
  assert.notEqual(first.icon.dot.content, 'none', 'a badge dot')
  assert.equal(first.icon.dot.radius, '50%')
  const [r, g, b] = first.icon.dot.bg.match(/\d+/g).map(Number)
  assert.ok(r > 150 && r > g + 60 && r > b + 60, `the dot is red: ${first.icon.dot.bg}`)

  // 2. Closing the prompt (the version is dismissed) keeps the icon.
  const closed = await app.evaluate(`(() => { const b = document.querySelector('.update-toast .update-toast-close'); b?.click(); return !!b })()`)
  assert.ok(closed, 'the prompt has a close button')
  const afterClose = await waitFor((s) => !s.toast, 'the prompt did not close')
  assert.ok(afterClose.icon, 'the icon stays after the prompt was closed')
  assert.equal(afterClose.github, false)

  // 3. A click shows the prompt and starts the download.
  const hasAsset = await app.evaluate(`window.api.checkUpdate().then((r) => !!r.download)`)
  await app.evaluate(`document.querySelector('.hm-update-available').click()`)
  const opened = await waitFor((s) => s.toast, 'a click did not show the prompt', 5000)
  assert.ok(opened.toast)
  if (hasAsset) {
    await waitFor((s) => s.progress !== null && downloads.length === 1, 'a click did not start the download', 10000)
    // 4. A second click while it downloads starts nothing new.
    await app.evaluate(`(() => { document.querySelector('.update-toast .update-toast-close')?.click() })()`)
    await sleep(300)
    await app.evaluate(`document.querySelector('.hm-update-available').click()`)
    await waitFor((s) => s.toast, 'the second click did not show the prompt', 5000)
    await sleep(800)
    assert.equal(downloads.length, 1, `one download only: ${JSON.stringify(downloads)}`)
    await app.evaluate(`window.api.updateCancel?.()`)
  } else {
    console.log(`note: no installable asset on ${process.platform} in an unpackaged run; the click shows the prompt only`)
  }
  await stopBuiltElectron(app)
  app = null
  await sleep(800)

  // 5. Update mode 'manual': no check, the GitHub icon.
  await launch('manual', { mode: 'manual' })
  await sleep(3000)
  const manual = await state()
  assert.equal(manual.icon, null, 'no check in manual mode')
  assert.equal(manual.github, true)
  await stopBuiltElectron(app)
  app = null
  await sleep(800)

  // 6. No newer release: the GitHub icon.
  newer = false
  await launch('current')
  await sleep(4000)
  const current = await state()
  assert.equal(current.icon, null, 'no update icon without a newer release')
  assert.equal(current.github, true)
  assert.equal(current.toast, false)

  console.log(`PASS update icon: the GitHub icon becomes the update icon while v${VERSION} is available (accent, red badge dot, tooltip with the version), stays after the prompt is closed, a click shows the prompt and ${hasAsset ? 'starts the download (one download for two clicks)' : 'offers the choices'}; manual mode and no newer release keep the GitHub icon`)
} finally {
  if (app) await stopBuiltElectron(app).catch(() => {})
  server.close()
  await rm(updateDir, { recursive: true, force: true }).catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
