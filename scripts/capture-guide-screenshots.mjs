// Every screenshot of the guide, the website and the README, taken from the
// real app with real clicks and keys:
//   npm run build && npm run guide:capture        (all)
//   ONLY=ai-chat,terminal npm run guide:capture   (some)
//   HM_TEST_APP_EXE=… npm run guide:capture       (an installed build)
// It starts HorseMD itself with a new profile, on a copy of the guide's own
// example workspace in /tmp/HorseMD (the path is seen in the pictures: it has
// to be a neutral one). The AI service, the other computer and the Agent are
// stand-ins: no key, no account and none of the user's sessions are touched.
// 1440 × 900 at 2×; ffmpeg (when there) reduces the colours: a fifth the size.
import { chmod, cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { chooseContextExportFormat } from './lib/context-menu.mjs'
import { sleep } from './lib/cdp.mjs'
import { startMockAi } from './lib/mock-ai-server.mjs'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { version } = JSON.parse(await readFile(path.join(repo, 'guide/package.json'), 'utf8'))
const guideDir = path.join(repo, `guide/public/images/v${version}`)
const siteDir = path.join(repo, 'website/assets')
const docsDir = path.join(repo, 'docs/screenshots')
const only = (process.env.ONLY || '').split(',').filter(Boolean)
const wants = (...names) => !only.length || names.some((name) => only.includes(name))

const demo = '/tmp/HorseMD'
const work = path.join(demo, '我的文档')
const home = path.join(demo, 'home')
const there = path.join(demo, 'there')
const bin = path.join(demo, 'bin')
const file = (name) => path.join(work, name)
const route = file('周末徒步/路线.md')
const diary = file('周末徒步/游记.md')
const tutorial = file('HorseMD-教程示例.md')
const diagrams = file('资料/图表示例.md')

const script = async (name, text) => { await mkdir(path.dirname(name), { recursive: true }); await writeFile(name, text); await chmod(name, 0o755) }
await rm(demo, { recursive: true, force: true })
await cp(path.join(repo, 'guide/public/downloads/HorseMD 教程工作区'), work, { recursive: true })
// An Agent's input box, in plain Node: what HorseMD fills in is what is seen.
await mkdir(home, { recursive: true })
await writeFile(path.join(demo, 'agent.mjs'), `
const dim = (s) => '\\x1b[2m' + s + '\\x1b[0m', bold = (s) => '\\x1b[1m' + s + '\\x1b[0m', accent = (s) => '\\x1b[38;5;173m' + s + '\\x1b[0m'
let text = ''
const draw = () => {
  const line = dim('─'.repeat(process.stdout.columns - 2))
  process.stdout.write('\\x1b[2J\\x1b[H\\r\\n' + [
    ' ' + accent('●') + ' ' + bold('改稿助手') + dim('   ~/我的文档/周末徒步'), '',
    dim(' › ') + '先看一下游记.md，别动手改', '',
    ' 看完了。稿子里有 3 条批注，', ' 把批注发给我，我按批注来改。', '',
    ' ' + line, accent(' › ') + text.replace(/\\r\\n?|\\n/g, '\\r\\n   ')
  ].join('\\r\\n'))
}
process.stdin.setRawMode(true)
process.stdout.write('\\x1b[?2004h\\x1b]0;改游记\\x07')
process.stdin.on('data', (data) => { text += data.toString().replace(/\\x1b\\[20[01]~/g, ''); draw() })
process.stdout.on('resize', draw)
draw()
`)
await script(path.join(bin, 'claude'), `#!/bin/bash\nexec ${process.execPath} ${demo}/agent.mjs\n`)
await script(path.join(bin, 'ssh'), `#!/bin/bash\nfor last; do :; done\nexport HOME=${there}\nexec /bin/sh -c "$last"\n`)
await script(path.join(home, '.local/bin/herdr'), '#!/bin/sh\necho "no server" >&2\nexit 1\n')
await mkdir(path.join(there, '文档/周末徒步'), { recursive: true })
await writeFile(path.join(there, 'agents.json'), JSON.stringify({ result: { agents: [
  { agent: 'claude', agent_status: 'idle', cwd: path.join(there, '文档/周末徒步'), foreground_cwd: path.join(there, '文档/周末徒步'), terminal_id: 't1', terminal_title_stripped: '改游记' },
  { agent: 'codex', agent_status: 'working', cwd: path.join(there, '网站'), terminal_id: 't2', terminal_title_stripped: '整理网站的图片' }
] } }))
await script(path.join(there, '.local/bin/herdr'), `#!/bin/bash
if [ "$1 $2" = "agent list" ]; then cat ${there}/agents.json; exit 0; fi
if [ "$1 $2" = "session list" ]; then echo '{"sessions":[{"name":"default","running":true}]}'; exit 0; fi
exec cat
`)
for (const dir of [home, there]) await writeFile(path.join(dir, '.zshrc'), `export PATH="${bin}:$PATH"\nPS1='%F{173}%1~%f %% '\n`)

const ai = await startMockAi({ key: 'demo' })
const port = 29600 + process.pid % 90
const mod = process.platform === 'darwin' ? 4 : 2
const editor = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
let app = null
const js = (code) => app.evaluate(code)
const until = async (code, what = code, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) { const value = await js(`(() => { const v = (${code}); return v instanceof Node ? true : v })()`); if (value) return value }
  await writeFile(path.join(demo, 'failed.png'), Buffer.from((await app.send('Page.captureScreenshot')).result.data, 'base64'))
  throw new Error(`${what} (see ${demo}/failed.png)`)
}
const at = async (code, what) => {
  const find = `(() => { const n = ${code}; if (!n) return null; n.scrollIntoView({ block: 'nearest' }); const b = n.getBoundingClientRect(); return b.width ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null })()`
  let point = await until(find, what)
  for (;;) { await sleep(60); const now = await until(find, what); if (now.x === point.x && now.y === point.y) return now; point = now }
}
const move = (point) => app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point })
const mouse = async (point, { button = 'left', count = 1 } = {}) => {
  await move(point)
  for (let click = 1; click <= count; click += 1) for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...point, button, clickCount: click })
  await sleep(200)
}
const one = (selector) => `document.querySelector(${JSON.stringify(selector)})`
const click = async (selector) => mouse(await at(one(selector), selector))
const button = async (scope, label) => mouse(await at(`[...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((n) => n.innerText.trim().startsWith(${JSON.stringify(label)}))`, label))
const key = async (name, code, vk, modifiers = 0, text) => {
  await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, modifiers, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) })
  await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers })
  await sleep(120)
}
const enter = () => key('Enter', 'Enter', 13, 0, '\r')
const type = async (text) => { await app.send('Input.insertText', { text }); await sleep(120) }
const pointIn = (text, offset = 0) => until(`(() => {
  const w = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); let n; let i = -1
  while ((n = w.nextNode())) { i = n.data.indexOf(${JSON.stringify(text)}); if (i >= 0) break }
  if (!n) return null
  const r = document.createRange(); r.setStart(n, i + ${offset}); r.setEnd(n, i + ${offset} + 1); const b = r.getBoundingClientRect()
  return { x: b.left + 1, y: b.top + b.height / 2 } })()`, `「${text}」`)

const shot = async (name, { site = false } = {}) => {
  if (!wants(name)) return
  await sleep(700)
  const { result } = await app.send('Page.captureScreenshot', { format: 'png' })
  const raw = path.join(demo, 'raw.png')
  await writeFile(raw, Buffer.from(result.data, 'base64'))
  for (const target of site ? [path.join(siteDir, `${site}.png`), path.join(docsDir, `${site}.png`)] : [path.join(guideDir, `${name}.png`)]) {
    await mkdir(path.dirname(target), { recursive: true })
    const small = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', raw, '-vf', 'split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none', target])
    if (small.status !== 0) await cp(raw, target)
    console.log(`${path.relative(repo, target)}  ${Math.round((await stat(target)).size / 1024)} KB`)
  }
}

// The window with these documents, freshly loaded.
const open = async (files, { theme = 'light', sidebar = 'files', panel, settings = {} } = {}) => {
  const session = { folderRoots: [work], theme, lang: 'zh', sidebarOpen: Boolean(sidebar), sidebarMode: sidebar || 'files', paneWidth: 230, openPaths: files, activePath: files.at(-1), recents: files }
  const source = `localStorage.setItem('horsemd.onboarded.v1', '1')
    localStorage.setItem('minimd.session.v1', ${JSON.stringify(JSON.stringify(session))})
    { const now = JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}'); localStorage.setItem('horsemd.settings.v1', JSON.stringify({ ...now, ...${JSON.stringify(settings)} })) }
    ${panel ? `localStorage.setItem('horsemd.assistant.v1', ${JSON.stringify(JSON.stringify({ tab: panel, width: 470 }))})` : ''}`
  const { result } = await app.send('Page.addScriptToEvaluateOnNewDocument', { source })
  await app.send('Page.reload')
  await sleep(600)
  await until(`document.querySelectorAll('.tab').length === ${files.length} && ${editor}?.dataset.horsemdReady === 'true'`, 'document open')
  await app.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: result.identifier })
  await dress()
  await sleep(900)
}
// macOS draws the window's three buttons over the page: they are not in a
// picture of the page itself.
const dress = () => (process.platform === 'darwin' ? js(`(() => { if (document.getElementById('hm-shot-lights')) return; const d = document.createElement('div'); d.id = 'hm-shot-lights'; d.style.cssText = 'position:fixed;left:14px;top:14px;display:flex;gap:8px;z-index:99999;pointer-events:none'; for (const c of ['#ff5f57', '#febc2e', '#28c840']) { const i = document.createElement('i'); i.style.cssText = 'width:12px;height:12px;border-radius:50%;background:' + c + ';box-shadow:inset 0 0 0 .5px rgba(0,0,0,.16)'; d.append(i) } document.body.append(d) })()`) : null)
const folder = (name) => js(`(() => { const row = [...document.querySelectorAll('.tree-row')].find((n) => n.innerText.trim() === ${JSON.stringify(name)}); const open = row?.nextElementSibling && row.getAttribute('aria-expanded') === 'true'; if (row && !open) row.click() })()`)
const settingsPage = async (section) => { await mouse(await at(`[...document.querySelectorAll('.activity-bar button')].pop()`, 'settings')); await button('.settings-nav', section); await sleep(500) }
const exportAs = async (label) => { await mouse(await at(one('.tab.active'), 'tab'), { button: 'right' }); await until(one('.tab-ctxmenu'), 'tab menu'); await chooseContextExportFormat(js, label) }

try {
  app = await launchBuiltElectron({
    profileDir: path.join(demo, 'profile'), port, appArgs: ['--force-device-scale-factor=2', '--lang=zh-CN'],
    env: { ...process.env, HOME: home, SHELL: '/bin/zsh', ZDOTDIR: home, HERDR_SOCKET_PATH: '/nonexistent' }
  })
  await app.send('Page.enable')
  await app.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 0, mobile: false })
  await until(`${editor}?.dataset.horsemdReady === 'true'`, 'first start')
  await dress()
  await shot('first-launch')

  // The main window, and the six themes of the website.
  const both = [diary, route]
  for (const [theme, name] of [['light', 'hero_light'], ['dark', 'theme_dark'], ['morandi', 'theme_morandi_sage'], ['morandi-rose', 'theme_morandi_rose'], ['morandi-blue', 'theme_morandi_mist'], ['morandi-dark', 'theme_morandi_dusk']]) {
    if (!wants(name)) continue
    await open(both, { theme })
    await shot(name, { site: name })
  }
  await open(both)
  await shot('interface-overview')
  await folder('资料'); await folder('项目笔记')
  await shot('workspace')
  await mouse(await at(`[...document.querySelectorAll('.activity-item')].find((n) => /大纲/.test(n.title))`, 'outline'))
  await shot('outline')
  await key('p', 'KeyP', 80, mod)
  if (!await js(`Boolean(${one('.palette, .command-palette, .palette-backdrop')})`)) await mouse(await at(`[...document.querySelectorAll('.topbar button')].find((n) => /命令面板/.test(n.title || n.ariaLabel || ''))`, 'palette'))
  await type('导出')
  await shot('command-palette')
  await key('Escape', 'Escape', 27)

  if (wants('review-panel')) { await open([diary], { sidebar: 'review' }); await shot('review-panel') }
  if (wants('slash-command')) {
    await open([file('周末徒步/装备清单.md')])
    await mouse(await pointIn('充电宝', 2)); await key('End', 'End', 35); await enter(); await enter()
    for (const letter of ['/', 'b', 'g']) { await key(letter, letter === '/' ? 'Slash' : `Key${letter.toUpperCase()}`, letter === '/' ? 191 : letter.toUpperCase().charCodeAt(0), 0, letter) }
    await until(one('.milkdown-slash-menu[data-show="true"]'), 'slash menu')
    await shot('slash-command')
  }
  if (wants('source-mode')) {
    await open([route])
    await mouse(await at(`[...document.querySelectorAll('.status-btn')].find((n) => /富文本/.test(n.innerText))`, 'source'))
    await until(`[...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)`, 'source mode')
    await shot('source-mode')
  }
  if (wants('diagrams')) { await open([diagrams], { sidebar: null }); await until(`document.querySelectorAll('.ProseMirror img[src^="data:image/svg"], .ProseMirror [data-hm-diagram-engine]').length >= 2`, 'diagrams', 30000); await shot('diagrams') }
  if (wants('settings')) { await open([route]); await settingsPage('外观'); await shot('settings') }
  if (wants('pdf-export')) {
    await open([route]); await exportAs('PDF')
    await until(`${one('.hm-pdf-preview')}?.dataset.previewToken && ${one('.hm-pdf-page canvas')}`, 'PDF', 40000); await sleep(800); await shot('pdf-export')
  }
  if (wants('html-export')) { await open([route]); await exportAs('HTML'); await until(`document.querySelector('iframe')?.srcdoc?.length > 500`, 'HTML', 30000); await sleep(1500); await shot('html-export') }

  // AI and terminal: both are off until switched on in the settings.
  if (wants('ai-services', 'ai-prompts', 'ai-chat', 'ai-files', 'ai-rewrite', 'ai-commands', 'ai_chat', 'ai_rewrite', 'terminal-picker', 'terminal', 'terminal_agent')) {
    const computer = { id: 'study', name: '书房的 Mac', host: 'study', command: 'claude', local: path.join(work, '周末徒步'), remote: path.join(there, '文档/周末徒步') }
    await open([route], { settings: { aiEnabled: true, terminalEnabled: true, terminalComputers: [computer] } })
    await settingsPage('AI 与 Agent')
    await until(one('[data-ai-gallery]'), 'services')
    await js(`document.querySelector('[data-settings-assistant=ai]').scrollIntoView()`)
    await shot('ai-services')
    await click('[data-ai-provider=custom]')
    const form = '[data-ai-panel] form'
    for (const [name, text] of [['baseUrl', ai.url], ['key', 'demo'], ['model', '示例模型']]) { await click(`${form} [name=${name}]`); await js(`document.activeElement.select()`); await type(text) }
    if (!await js(`Boolean(${one(`${form} [name=name]`)})`)) await click('[data-ai-advanced]')
    await click(`${form} [name=name]`); await js(`document.activeElement.select()`); await type('示例服务')
    await button(form, '测试并保存')
    await until(one('[data-ai-service]'), 'service saved')
    if (wants('ai-prompts')) { await button('.settings-nav', '提示词'); await shot('ai-prompts') }

    const ask = async (question) => { await click('.hm-chat-composer textarea'); await type(question); await enter(); await until(`[...document.querySelectorAll('.hm-chat-answer')].at(-1)?.dataset.state === 'done'`, 'answer'); await sleep(1500) }
    ai.state.answer = () => ['时间够，**不算赶**。', '', '| 路段 | 走路 | 余量 |', '| --- | --- | --- |', '| 停车场 → 北岸码头 | 1.5 小时 | 30 分钟 |', '| 北岸码头 → 观景台 | 1 小时 15 分 | 15 分钟 |', '| 观景台 → 停车场 | 1 小时 45 分 | 下午没有别的安排 |', '', '有两点要留意：', '', '1. **到观景台前只剩 15 分钟余量**，拍照最好放在前半段。', '2. 「下载离线地图」还没勾，出发前先做完。'].join('\n')
    if (wants('ai-chat', 'ai_chat', 'ai-files', 'ai-commands')) {
      await open(both, { sidebar: 'files', panel: 'chat' })
      await click('[data-assistant-toggle=chat]')
      await ask('这个安排赶不赶？帮我看看时间够不够')
      await move({ x: 200, y: 700 })
      await shot('ai-chat')
      if (wants('ai_chat')) await shot('ai_chat', { site: 'ai_chat' })
      await click('.hm-chat-composer textarea'); await type('/')
      await until(one('[data-chat-commands]'), 'commands'); await shot('ai-commands')
      await key('Escape', 'Escape', 27); await js(`document.querySelector('.hm-chat-composer textarea').select()`); await key('Backspace', 'Backspace', 8)
      await click('[data-chat-attach]'); await until(one('[data-chat-picker]'), 'picker'); await shot('ai-files')
      await key('Escape', 'Escape', 27)
    }
    if (wants('ai-rewrite', 'ai_rewrite')) {
      ai.state.answer = () => '下午的路全在太阳底下。最后两公里，谁也不说话，只剩鞋底踩过石子的声音。'
      await open([route, diary])
      const line = await pointIn('下午的路晒得多', 2)
      await mouse(line, { count: 3 }); await key('j', 'KeyJ', 74, mod)
      await until(one('.hm-rewrite-card'), 'card'); await button('.hm-rewrite-actions', '润色')
      await until(`${one('.hm-rewrite-card')}?.dataset.state === 'done'`, 'rewritten')
      await js(`document.querySelector('.hm-rewrite-card').scrollIntoView({ block: 'center' })`)
      await move({ x: 200, y: 700 })
      await shot('ai-rewrite')
      if (wants('ai_rewrite')) await shot('ai_rewrite', { site: 'ai_rewrite' })
    }
    if (wants('terminal-picker', 'terminal', 'terminal_agent')) {
      await open([route, diary], { panel: 'terminal' })
      await click('[data-assistant-toggle=terminal]')
      await until(`document.querySelectorAll('[data-terminal-host=study] [data-terminal-session]').length === 2`, 'sessions')
      await shot('terminal-picker')
      await click('[data-terminal-host=here] [data-terminal-shell]')
      const screen = `(() => { const t = document.querySelector('.hm-terminal')?.__hmTerminal; if (!t) return ''; const b = t.buffer.active; return Array.from({ length: b.length }, (_, i) => b.getLine(i)?.translateToString(true) || '').join('\\n') })()`
      await until(`${screen}.includes('%')`, 'prompt')
      await type('claude'); await enter()
      await until(`${screen}.includes('3 条批注')`, 'the Agent')
      await click('[data-fill=notes]')
      await until(`${screen}.includes('面包差点')`, 'filled in')
      await sleep(1200); await type('只改第 1、2 条，其他别动')
      await move({ x: 200, y: 700 })
      await shot('terminal')
      if (wants('terminal_agent')) await shot('terminal_agent', { site: 'terminal_agent' })
    }
  }
  console.log('screenshots: ok')
} finally {
  await js(`window.confirm = () => true`).catch(() => {})
  await stopBuiltElectron(app).catch(() => {})
  ai.close()
  if (!process.env.KEEP) await rm(demo, { recursive: true, force: true }).catch(() => {})
}
