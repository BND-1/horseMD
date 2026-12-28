// What the terminal panel starts (src/main/terminal/terminal-commands.js),
// with a real shell where the quoting matters.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { terminalPixels } from '../src/renderer/src/lib/assistant/terminal-pixels.js'
import { clipboardText } from '../src/renderer/src/lib/assistant/terminal-clipboard.js'
import { wheelRows } from '../src/renderer/src/lib/assistant/terminal-wheel.js'

// What a program copies (OSC 52). A question, nothing, or no text: nothing.
{
  const sent = (text) => Buffer.from(text).toString('base64')
  assert.equal(clipboardText(`c;${sent('复制 ✓\nline 2')}`), '复制 ✓\nline 2')
  assert.equal(clipboardText(`;${sent('tmux')}`), 'tmux')
  for (const data of ['c;?', 'c;', 'c', '', 'c;***', `c;${Buffer.from([0xff, 0xfe]).toString('base64')}`]) assert.equal(clipboardText(data), null, data)
}

// A trackpad as in Ghostty: twice the distance, every row counted, the rest
// kept; a slow notch of a mouse wheel is three rows.
{
  const swipe = (deltas, cell = 18.5, zoom) => { const rows = wheelRows(); return deltas.reduce((sum, delta) => sum + rows(delta, cell, zoom), 0) }
  assert.equal(swipe(Array(30).fill(3)), 9)
  assert.equal(swipe([8, 20, 45, 80, 110, 120, 100, 80, 60, 45, 30, 20, 12, 8, 5, 3, 2, 1, 1]), 81)
  assert.equal(swipe([5, 5, -5, -5]), 0)
  assert.equal(swipe([4.000244140625]), 3)
  assert.equal(swipe([-4.000244140625 / 1.5], 18.5, 1.5), -3)
  assert.equal(swipe([4]), 0)
  assert.equal(swipe([100], 0), 0)
}
import { isSshHost, parseHerdr, parseHerdrSessions, quotePosix, quoteRemotePath, sshConfigHosts, terminalCommand, terminalEnv } from '../src/main/terminal/terminal-commands.js'

const mac = { platform: 'darwin', shell: '/bin/zsh' }
assert.deepEqual(terminalCommand({ kind: 'local', cwd: '/w' }, mac), { file: '/bin/zsh', args: ['-il'], cwd: '/w' })
assert.deepEqual(terminalCommand({ kind: 'local', cwd: '/w', command: 'claude' }, mac).args, ['-ilc', "claude\nexec '/bin/zsh' -il"])
assert.deepEqual(terminalCommand({ kind: 'local', command: 'claude' }, { platform: 'win32' }).args, ['-NoLogo', '-NoExit', '-Command', 'claude'])
assert.deepEqual(terminalCommand({ kind: 'ssh', host: 'mini' }, mac).args, ['-t', 'mini'])
assert.match(terminalCommand({ kind: 'ssh', host: 'mini', cwd: '~/稿 子', command: 'claude' }, mac).args[2], /^cd "\$HOME"\/'稿 子' 2>\/dev\/null; exec /)
assert.match(terminalCommand({ kind: 'herdr', host: 'mini', terminalId: 'term_1' }, mac).args[2], /herdr terminal attach term_1$/)
assert.match(terminalCommand({ kind: 'herdr', terminalId: 'term_1', takeover: true }, mac).args[1], /term_1 --takeover$/)
assert.match(terminalCommand({ kind: 'herdr', host: 'mini', session: 'default' }, mac).args[2], /COLORTERM=truecolor herdr$/)
assert.match(terminalCommand({ kind: 'herdr', session: 'side.job' }, mac).args[1], /^exec env .* herdr session attach side\.job$/)
for (const host of ['mini', 'me@10.0.0.2', 'ssh://me@host:22', 'mac-mini.ts.net']) assert.ok(isSshHost(host), host)
for (const host of ['', '-oProxyCommand=x', 'a b', 'a;b', '$(x)', 'a`b`', "a'b", 'a\nb']) assert.ok(!isSshHost(host), host)
for (const spec of [{ kind: 'ssh' }, { kind: 'ssh', host: '-oX' }, { kind: 'herdr', terminalId: 'a; rm' }, { kind: 'herdr', terminalId: '--x' }, { kind: 'herdr' }, { kind: 'herdr', session: '--x' }, { kind: 'herdr', session: 'a;b' }, { kind: 'x' }, { kind: 'local', command: 'a\nb' }]) assert.throws(() => terminalCommand(spec, mac), JSON.stringify(spec))

if (process.platform !== 'win32') {
  const sh = (command) => execFileSync('/bin/sh', ['-c', command], { encoding: 'utf8', env: { ...process.env, HOME: '/home/me' } })
  for (const text of ["it's", '$(id)', '`id`', '"', '\\', '中 文', "''"]) assert.equal(sh(`printf %s ${quotePosix(text)}`), text)
  assert.equal(sh(`printf %s ${quoteRemotePath("~/a'b $(id)")}`), "/home/me/a'b $(id)")
}

const row = { agent: 'claude', agent_status: 'idle', cwd: '/w', foreground_cwd: '/w/a', terminal_id: 'term_1', terminal_title_stripped: '写稿' }
assert.deepEqual(parseHerdrSessions(JSON.stringify({ result: { agents: [row, { terminal_id: 'x; y' }] } })), [{ terminalId: 'term_1', agent: 'claude', status: 'idle', title: '写稿', cwd: '/w/a' }])
assert.equal(parseHerdrSessions('error'), null)
assert.equal(parseHerdrSessions('{}'), null)
// Which herdrs run there: all of them can be opened whole.
const answer = (sessions, agents) => `${sessions ? JSON.stringify({ sessions }) : ''}\n\n--hm-agents--\n${agents ? JSON.stringify({ result: { agents } }) : ''}`
const up = (name, running = true) => ({ name, running })
assert.deepEqual(parseHerdr(answer([up('default'), up('side'), up('old', false), up('a;b')], [row])), { herdrs: ['default', 'side'], sessions: parseHerdrSessions(JSON.stringify([row])) })
assert.deepEqual(parseHerdr(answer([up('default', false), up('side')], null)), { herdrs: ['side'], sessions: [] })
assert.deepEqual(parseHerdr(answer(null, [])), { herdrs: ['default'], sessions: [] }, 'an older herdr without session list')
for (const text of ['', answer(null, null), answer([up('default', false)], null)]) assert.equal(parseHerdr(text), null)

// Mouse positions in pixels: cells of 7.8 × 17.6 px told as 8 × 18.
{
  const handlers = {}
  const replies = []
  const term = { cols: 100, rows: 40, parser: { registerCsiHandler: ({ final }, run) => { handlers[final] = run } } }
  const pixels = terminalPixels(term, () => ({ width: 780, height: 704 }))
  pixels.answers((text) => replies.push(text))
  assert.deepEqual(pixels.size(), { width: 800, height: 720 })
  assert.ok(handlers.t([14]) && handlers.t([16]) && !handlers.t([18]) && !handlers.t([14, 2]))
  assert.deepEqual(replies, ['\x1b[4;720;800t', '\x1b[6;18;8t'])
  const at = (col, row) => `\x1b[<0;${Math.floor((col + 0.5) * 7.8)};${Math.floor((row + 0.5) * 17.6)}M`
  assert.equal(pixels.input(at(9, 9)), at(9, 9), 'cells: as they are')
  assert.equal(handlers.h([1003, 1016]), false, 'xterm sees the mode too')
  for (let col = 0; col < 100; col += 1) {
    const [, x, y] = /;(\d+);(\d+)M$/.exec(pixels.input(at(col, col % 40)))
    assert.deepEqual([Math.floor((x - 1) / 8), Math.floor((y - 1) / 18)], [col, col % 40])
  }
  assert.equal(pixels.input('\x1b[A'), '\x1b[A')
  handlers.h([1006])
  assert.equal(pixels.input(at(9, 9)), at(9, 9), 'cells again')
}
assert.deepEqual(sshConfigHosts('Host mini air\n  HostName 1.2.3.4\nHost *\nhost=x\nHost !no a*b\n'), ['mini', 'air', 'x'])

const env = terminalEnv({ HOME: '/h', PATH: '/bin', HERDR_ENV: '1', ELECTRON_RUN_AS_NODE: '1', CLAUDECODE: '1', TERM_PROGRAM: 'x', TMUX: '1' }, { path: '/p', locale: 'zh-CN', platform: 'darwin' })
assert.deepEqual(env, { HOME: '/h', PATH: '/p', TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'HorseMD', TERM_PROGRAM_VERSION: '', LANG: 'zh_CN.UTF-8' })
assert.equal(terminalEnv({ LANG: 'C.UTF-8' }, { platform: 'linux' }).LANG, 'C.UTF-8')
assert.equal(terminalEnv({}, { platform: 'win32' }).LANG, undefined)

// Pictures: a file on the terminal's computer.
{
  const { imageFileName, putImageCommand, putImagePath, saveImageHere } = await import('../src/main/terminal/terminal-images.js')
  const { imageExtension, pastedImages, pathWord } = await import('../src/renderer/src/lib/assistant/terminal-images.js')
  const { spawnSync } = await import('node:child_process')
  const { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  assert.match(imageFileName('PNG'), /^image-\d{17}-\d+\.png$/)
  assert.match(imageFileName('png; rm -rf ~'), /^image-\d{17}-\d+\.png$/)
  assert.notEqual(imageFileName('png'), imageFileName('png'))
  assert.equal(imageExtension({ name: 'a.JPG', type: '' }), 'jpg')
  assert.equal(imageExtension({ name: 'image', type: 'image/svg+xml' }), 'svg')
  assert.equal(pathWord("/a b/图 (1)$x'.png", 'darwin'), "/a\\ b/图\\ \\(1\\)\\$x\\'.png")
  assert.equal(pathWord('C:\\a b\\c.png', 'win32'), '"C:\\a b\\c.png"')
  const data = (files, text = '') => ({ files, getData: () => text })
  const shot = { name: 'image.png', type: 'image/png' }
  assert.equal(pastedImages(data([shot])).length, 1)
  assert.equal(pastedImages(data([shot], 'A1\tB1')).length, 0, 'cells from Excel are text')
  assert.equal(pastedImages(data([shot], 'image.png'), () => '/x/image.png').length, 1, 'a file from Finder')
  assert.equal(pastedImages(data([shot, { name: 'a.pdf', type: 'application/pdf' }])).length, 0)
  assert.equal(pastedImages(data([], 'words')).length, 0)
  const home = mkdtempSync(join(tmpdir(), 'horsemd-term-img-'))
  try {
    const bytes = Buffer.from(Array.from({ length: 70_000 }, (_, i) => i % 256))
    if (process.platform !== 'win32') {
      const folder = join(home, '.cache', 'horsemd', 'images')
      const put = (name, size, input = bytes) => spawnSync('/bin/sh', ['-c', putImageCommand(name, size)], { env: { ...process.env, HOME: home }, input })
      const first = put('image-1.png', bytes.length)
      const path = putImagePath(`welcome!\n${first.stdout}`)
      assert.equal(path, join(folder, 'image-1.png'))
      assert.ok(readFileSync(path).equals(bytes))
      utimesSync(path, 1, 1)
      writeFileSync(join(folder, 'mine.png'), 'x'); utimesSync(join(folder, 'mine.png'), 1, 1)
      const cut = put('image-2.png', bytes.length, bytes.subarray(0, 100))
      assert.notEqual(cut.status, 0)
      assert.equal(putImagePath(cut.stdout), '')
      assert.deepEqual(readdirSync(folder), ['mine.png'], 'old ones of ours go, a half one stays not')
    }
    const here = join(home, 'here')
    const old = await saveImageHere(here, 'image-a.png', bytes)
    utimesSync(old, 1, 1)
    assert.ok(readFileSync(await saveImageHere(here, 'image-b.png', bytes)).equals(bytes))
    assert.ok(!existsSync(old))
  } finally { rmSync(home, { recursive: true, force: true }) }
}
console.log('terminal commands: ok')
