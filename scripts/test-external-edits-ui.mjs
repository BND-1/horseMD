// An agent changes files that are open here (user report 2026-12-26: folders
// were renumbered on another machine and the open tabs kept their old text
// without a word; wanted: say while an agent edits, then show the new text).
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { toggleSource } from './lib/code-block-exit-test.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-external-edits-'))
const EOL = process.env.EOL === 'CRLF' ? '\r\n' : '\n'
const doc = (...lines) => `${lines.join('\n\n')}\n`.replaceAll('\n', EOL)
const put = async (parts, text) => { await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true }); const p = join(root, ...parts); await writeFile(p, text); return p }
// The way agents and the sync save.
const agentWrites = async (path, text) => { await writeFile(`${path}.tmp`, text); await rename(`${path}.tmp`, path) }

const plain = await put(['普通.md'], doc('# 普通', '第一段', '第二段', '第三段'))
const episode = await put(['期末周', '第09集-零下', '剧本.md'], doc('# 第 9 集 零下', '旧稿一', '旧稿二'))
const moving = await put(['稿子', 'v4.md'], doc('# 第四版', '内容四'))

const app = await launchBuiltElectron({
  profileDir: join(root, 'profile'), port: Number(process.env.CDP_PORT || 29500 + process.pid % 100),
  appArgs: [moving, episode, plain, '--horsemd-input-trace']
})
const { send, evaluate } = app
const dialogs = []
app.ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  if (message.method !== 'Page.javascriptDialogOpening') return
  dialogs.push(message.params.message)
  send('Page.handleJavaScriptDialog', { accept: true })
})
const waitFor = async (check, what, ms = 15000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { const value = await check(); if (value) return value; await sleep(100) }
  throw new Error(`timeout: ${what}; notice=${JSON.stringify(await notice())} text=${JSON.stringify(await text())} dialogs=${JSON.stringify(dialogs)}`)
}
const pm = "[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)"
const text = () => evaluate(`[...((${pm})?.children || [])].map((n) => n.textContent).filter(Boolean)`)
const notice = () => evaluate(`(() => { const n = document.querySelector('.hm-file-notice, .hm-file-pulse'); return n && { kind: n.className.replace(/.*is-/, ''), text: n.textContent, buttons: [...n.querySelectorAll('button')].map((b) => b.textContent.trim()) } })()`)
const kind = async () => (await notice())?.kind || ''
const dirty = () => evaluate("Boolean(document.querySelector('.hm-save-fab'))")
const tabs = () => evaluate("[...document.querySelectorAll('.tab')].map((n) => ({ title: n.querySelector('.tab-title').textContent, missing: Boolean(n.querySelector('.tab-title.is-missing')), active: n.classList.contains('active'), path: n.title }))")
const clickAt = async (expression) => {
  const p = await evaluate(`(() => { const n = ${expression}; n.scrollIntoView({ block: 'nearest' }); const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...p })
}
const caretAtEndOf = async (start) => {
  await clickAt(`[...(${pm}).querySelectorAll('p')].find((n) => n.textContent.startsWith(${JSON.stringify(start)}))`)
  await pressKey(send, { key: 'End', code: 'End' })
}
const showTab = async (part) => { await clickAt(`[...document.querySelectorAll('.tab')].find((n) => n.title.includes(${JSON.stringify(part)}))`); await sleep(500) }
const shot = async (name) => {
  if (!process.env.SHOTS) return
  await mkdir(process.env.SHOTS, { recursive: true })
  await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
}

try {
  await send('Page.enable')
  await showTab('普通.md')
  await waitFor(async () => (await text()).includes('第三段'), 'document')
  await sleep(1500)

  // 1. Nothing unsaved here: the new text comes in, the notice comes and goes.
  await agentWrites(plain, doc('# 普通', '第一段', '第二段 甲', '第三段'))
  await waitFor(async () => (await text()).includes('第二段 甲'), 'new text shown')
  assert.equal(await kind(), 'busy')
  assert.equal((await notice()).text, '', 'a mark, no words')
  await shot('busy')
  await sleep(2500)
  await agentWrites(plain, doc('# 普通', '第一段', '第二段 甲乙', '第三段'))
  await waitFor(async () => (await text()).includes('第二段 甲乙'), 'second change shown')
  await sleep(2000)
  assert.equal(await kind(), 'busy', 'still at it: the wait starts again with each change')
  await waitFor(async () => (await kind()) === 'done', 'done')
  await waitFor(async () => (await kind()) === '', 'the notice is gone')
  assert.equal(await dirty(), false)

  // 2. Unsaved edits in another place: both are there, nothing asked.
  await caretAtEndOf('第一段')
  await typeTextLikeUser(send, ' 我改')
  await agentWrites(plain, doc('# 普通', '第一段', '第二段 甲乙', '第三段 它改'))
  await waitFor(async () => JSON.stringify(await text()) === JSON.stringify(['普通', '第一段 我改', '第二段 甲乙', '第三段 它改']), 'merged')
  assert.equal(await dirty(), true)
  await typeTextLikeUser(send, '了')
  assert.deepEqual((await text())[1], '第一段 我改了', 'the caret stayed')
  await evaluate("document.querySelector('.hm-save-fab').click()")
  await waitFor(async () => (await readFile(plain, 'utf8')) === doc('# 普通', '第一段 我改了', '第二段 甲乙', '第三段 它改'), 'both saved')
  assert.deepEqual(dialogs, [])

  // 3. An input method composing: nothing is replaced under it.
  await caretAtEndOf('第二段')
  await send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
  await agentWrites(plain, doc('# 普通', '第一段 我改了', '第二段 甲乙', '第三段 它又改'))
  await sleep(3500)
  assert.equal((await text())[3], '第三段 它改', 'waits for the composition')
  await send('Input.insertText', { text: '你' })
  await waitFor(async () => JSON.stringify((await text()).slice(2)) === JSON.stringify(['第二段 甲乙你', '第三段 它又改']), 'taken in after the composition')
  await evaluate("document.querySelector('.hm-save-fab').click()")
  await waitFor(async () => (await readFile(plain, 'utf8')) === doc('# 普通', '第一段 我改了', '第二段 甲乙你', '第三段 它又改'), 'composed word saved')

  // 4. Replaced by an OLDER file (mv / cp -p / a restored version).
  await sleep(1500)
  const older = join(root, 'older.md')
  await writeFile(older, doc('# 普通', '旧版本'))
  await utimes(older, new Date(Date.now() - 86400000), new Date(Date.now() - 86400000))
  await rename(older, plain)
  await waitFor(async () => (await text()).includes('旧版本'), 'an older file is shown too')

  // 5. Deleted and written again at once: a change, not a missing file.
  await sleep(1500)
  await rm(plain)
  await sleep(500)
  await writeFile(plain, doc('# 普通', '重写'))
  let sawMissing = false
  await waitFor(async () => { sawMissing ||= (await kind()) === 'missing'; return (await text()).includes('重写') }, 'rewritten')
  assert.equal(sawMissing, false)

  // 6. Source mode: merged as well, and typing goes on.
  await toggleSource(app)
  await waitFor(() => evaluate("Boolean([...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent))"), 'source mode')
  const area = "[...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)"
  await sleep(400)
  await evaluate(`(() => { const a = ${area}; a.focus(); a.setSelectionRange(a.value.length, a.value.length) })()`)
  await typeTextLikeUser(send, '源')
  await agentWrites(plain, doc('# 普通 改题', '重写'))
  await waitFor(() => evaluate(`(${area}).value.startsWith('# 普通 改题')`), 'merged in the source')
  await typeTextLikeUser(send, '码')
  await waitFor(() => evaluate(`(${area}).value.endsWith('源码')`), 'typing goes on after the merge')
  await toggleSource(app)
  await waitFor(async () => (await text())?.at(-1)?.endsWith('源码'), 'back in rich text')

  // 7. The user's case: the folder renumbered, the new text written later.
  await showTab('第09集-零下')
  await waitFor(async () => (await text()).includes('旧稿一'), 'episode')
  await sleep(1200)
  await rename(join(root, '期末周', '第09集-零下'), join(root, '期末周', '_旧'))
  await rename(join(root, '期末周', '_旧', '剧本.md'), join(root, '期末周', '_旧', '归档.md'))
  await waitFor(async () => (await kind()) === 'missing', 'said that the file is gone')
  assert.deepEqual((await notice()).buttons, ['另存为…', '关闭标签', ''])
  assert.equal((await tabs()).find((t) => t.active).missing, true, 'its tab is struck through')
  await shot('missing')
  const renumbered = await put(['期末周', '第10集-零下', '剧本.md'], doc('# 第 10 集 零下', '新稿一'))
  await waitFor(async () => (await notice()).buttons.includes('打开'), 'the new place offered')
  assert.match((await notice()).text, /第10集-零下\/剧本\.md/)
  assert.ok((await text()).includes('旧稿一'), 'nothing is followed without a click')
  await shot('renumbered')
  await clickAt("document.querySelector('.hm-file-notice .primary')")
  await waitFor(async () => (await text()).includes('新稿一'), 'the tab shows the new file')
  const now = (await tabs()).find((t) => t.active)
  assert.equal(now.missing, false)
  assert.ok(now.path.includes('第10集-零下'))
  await sleep(1500)
  await agentWrites(renumbered, doc('# 第 10 集 零下', '新稿二'))
  await waitFor(async () => (await text()).includes('新稿二'), 'and follows its changes')

  // 8. Moved with the same bytes; gone and back.
  await showTab('v4.md')
  await waitFor(async () => (await text()).includes('内容四'), 'draft')
  await sleep(1500)
  await mkdir(join(root, '稿子', '旧稿'))
  await rename(moving, join(root, '稿子', '旧稿', 'v4.md'))
  await waitFor(async () => /旧稿\/v4\.md/.test((await notice())?.text || ''), 'moved file found')
  await writeFile(moving, doc('# 第四版', '又回来了'))
  await waitFor(async () => (await text()).includes('又回来了'), 'back at its place')
  await waitFor(async () => (await kind()) !== 'missing', 'the notice went with it')
  assert.equal((await tabs()).some((t) => t.missing), false)
  assert.deepEqual(dialogs, [], 'no dialog in any of this')
  console.log(`PASS external edits (${EOL === '\n' ? 'LF' : 'CRLF'}): new text + notice that passes, merge with unsaved edits (rich, source, IME), older file, delete + write, renumbered folder, moved, back again`)
} finally {
  await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
