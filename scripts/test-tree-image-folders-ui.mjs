// #194: image folders (`assets`, `<name>.assets`) showed in the file tree
// and opened empty (the tree lists Markdown only). Real app: they are left
// out unless they hold Markdown; Settings › 文件与图片 › 显示隐藏文件 shows
// them; an `assets` folder made by a paste does not appear either.
import assert from 'node:assert/strict'
import { access, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'

const root = join(tmpdir(), `horsemd-tree-image-folders-${process.pid}`)
const ws = join(root, 'ws')
const port = Number(process.env.CDP_PORT || 9640 + (process.pid % 50))
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
let app = null

const waitFor = async (check, message, attempts = 100) => {
  for (let i = 0; i < attempts; i++) {
    const value = await check()
    if (value) return value
    await sleep(100)
  }
  throw new Error(message)
}
const exists = (p) => access(p).then(() => true, () => false)
const click = async (point) => {
  await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point })
  await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point })
  await sleep(250)
}
const centerOf = (expr) => app.evaluate(`(() => { const n = ${expr}; if (!n) return null; n.scrollIntoView?.({ block: 'center' }); const r = n.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
const rowExpr = (label) => `[...document.querySelectorAll('.sidebar[data-variant=workspace] .tree-row, .tree-row')].find((n) => n.offsetParent && n.querySelector('.tree-label')?.textContent === ${JSON.stringify(label)})`
const labels = () => app.evaluate(`[...document.querySelectorAll('.tree-row')].filter((n) => n.offsetParent).map((n) => n.querySelector('.tree-label')?.textContent)`)
const clickRow = async (label) => {
  const point = await waitFor(() => centerOf(rowExpr(label)), `tree row ${label} not found`)
  await click({ x: point.x - 20, y: point.y })
}
const setShowHidden = async (on) => {
  await click(await centerOf(`[...document.querySelectorAll('button')].find((b) => b.offsetParent && /^(设置|Settings)$/.test(b.getAttribute('aria-label') || b.title || ''))`))
  await waitFor(() => app.evaluate(`Boolean(document.querySelector('.settings-nav-item'))`), 'settings did not open')
  await click(await centerOf(`[...document.querySelectorAll('.settings-nav-item')].find((b) => /文件与图片|Files/.test(b.textContent))`))
  const toggle = `[...document.querySelectorAll('[role=switch]')].find((b) => b.offsetParent && /显示隐藏文件|Show hidden files/.test(b.getAttribute('aria-label') || ''))`
  const state = await waitFor(() => app.evaluate(`${toggle}?.getAttribute('aria-checked') || null`), 'no 显示隐藏文件 switch')
  if ((state === 'true') !== on) await click(await centerOf(toggle))
  assert.equal(await app.evaluate(`${toggle}.getAttribute('aria-checked')`), String(on))
  // Back to the document: the tree shows beside it, not beside Settings.
  await click(await centerOf(`[...document.querySelectorAll('.tab')].find((t) => t.offsetParent && t.textContent.includes('new.md'))`))
  // Settings closed the sidebar (App.jsx); the files button brings it back.
  if (!(await centerOf(rowExpr('a.md')))) await click(await centerOf(`document.querySelector('.activity-item[aria-label="${await app.evaluate(`document.querySelectorAll('.activity-item')[1]?.getAttribute('aria-label')`)}"]')`))
  try {
    await waitFor(() => centerOf(rowExpr('a.md')), 'tree not back')
  } catch (error) {
    console.log(JSON.stringify(await app.evaluate(`({ tabs: [...document.querySelectorAll('.tab')].map((t) => (t.classList.contains('active') ? '*' : '') + t.textContent.trim().slice(0, 20)), sidebars: [...document.querySelectorAll('.sidebar')].map((n) => n.dataset.variant + ':' + Boolean(n.offsetParent)), rows: document.querySelectorAll('.tree-row').length, visibleRows: [...document.querySelectorAll('.tree-row')].filter((n) => n.offsetParent).length, panes: [...document.querySelectorAll('.pane-left, .sidebar-panes, .activity-bar button')].map((n) => (n.className || '').toString().slice(0, 40) + ':' + Boolean(n.offsetParent)).slice(0, 8) })`)))
    throw error
  }
}

try {
  await rm(root, { recursive: true, force: true })
  for (const d of ['assets', 'a.assets', 'kept.assets', 'empty', 'pictures', 'sub/assets', 'sub2']) await mkdir(join(ws, d), { recursive: true })
  await writeFile(join(ws, 'a.md'), '# A\n\n![x](assets/x.png)\n')
  await writeFile(join(ws, 'assets', 'x.png'), PNG)
  await writeFile(join(ws, 'a.assets', 'y.png'), PNG)
  await writeFile(join(ws, 'kept.assets', 'readme.md'), '# kept\n')
  await writeFile(join(ws, 'pictures', 'p.png'), PNG)
  await writeFile(join(ws, 'sub', 'b.md'), '# B\n')
  await writeFile(join(ws, 'sub', 'assets', 'c.png'), PNG)
  await writeFile(join(ws, 'sub2', 'new.md'), '# New\n\n粘贴到这里\n')

  app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port, appArgs: [ws] })
  await app.send('Runtime.enable')
  await waitFor(() => centerOf(rowExpr('a.md')), 'workspace tree did not load')
  await sleep(500)

  // 1) Root: assets and a.assets are gone; a folder holding Markdown, an
  //    empty folder and a non-image folder stay.
  let shown = await labels()
  for (const name of ['kept.assets', 'empty', 'pictures', 'sub', 'sub2', 'a.md']) assert.ok(shown.includes(name), `${name} shown: ${shown}`)
  for (const name of ['assets', 'a.assets']) assert.ok(!shown.includes(name), `${name} hidden: ${shown}`)

  // 2) A subfolder's assets too.
  await clickRow('sub')
  await waitFor(async () => (await labels()).includes('b.md'), 'sub did not expand')
  assert.equal((await labels()).filter((n) => n === 'assets').length, 0, 'sub/assets hidden')

  // 3) A paste into a saved document makes sub2/assets; it does not show.
  await clickRow('sub2')
  await clickRow('new.md')
  const editor = "[...document.querySelectorAll('.milkdown .ProseMirror')].find((n) => n.offsetParent)"
  await waitFor(() => app.evaluate(`Boolean(${editor}) && ${editor}.textContent.includes('粘贴到这里')`), 'new.md did not open')
  await app.evaluate(`(() => { const e = ${editor}; e.focus(); const p = [...e.querySelectorAll('p')].pop(); const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r) })()`)
  await sleep(300)
  await app.evaluate(`(() => {
    const data = new DataTransfer(); data.items.add(new File([new Uint8Array(${JSON.stringify([...PNG])})], 'shot.png', { type: 'image/png' }))
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
  })()`)
  await waitFor(async () => (await exists(join(ws, 'sub2', 'assets'))) && (await readdir(join(ws, 'sub2', 'assets'))).length > 0, 'the paste wrote no sub2/assets')
  await sleep(1500) // watcher → tree refresh
  shown = await labels()
  assert.ok(shown.includes('new.md'), `sub2 expanded: ${shown}`)
  assert.equal(shown.filter((n) => n === 'assets').length, 0, `no assets row after the paste: ${shown}`)

  // 4) 显示隐藏文件 shows every image folder; off hides them again.
  await setShowHidden(true)
  await waitFor(async () => (await labels()).includes('a.assets'), `image folders not shown with hidden files: ${await labels()}`)
  // The sidebar came back with only the open file's folders expanded. A
  // click while it is still sliding in can miss the row: retry.
  for (let i = 0; i < 4 && !(await labels()).includes('b.md'); i++) {
    await clickRow('sub')
    await sleep(800)
  }
  await waitFor(async () => {
    const now = await labels()
    return now.includes('b.md') && now.filter((n) => n === 'assets').length === 3
  }, `root, sub and sub2 assets not all shown: ${await labels()}`)
  await setShowHidden(false)
  await waitFor(async () => {
    const now = await labels()
    return !now.includes('a.assets') && !now.includes('assets')
  }, `image folders still shown: ${await labels()}`)
  console.log('PASS tree image folders UI (#194): assets / *.assets hidden at the root, in a subfolder and after a paste made one; a folder with Markdown, an empty and a non-image folder stay; 显示隐藏文件 shows them')
} finally {
  await stopBuiltElectron(app).catch(() => {})
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
