// A file address clicked in the terminal (user 2026-12-28).
//   1. lib/assistant/terminal-paths.js: whatever cell of it is clicked, the
//      readings hold the path — every path × the words around it × every width;
//      what is no address gets no line;
//   2. main/terminal/terminal-open.js: which file it is (here, in a folder
//      shared with the other computer, a copy) and what shows it; never a program.
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { addressAt } from '../src/renderer/src/lib/assistant/terminal-paths.js'
import { createTerminalOpener, kindOf, placesHere } from '../src/main/terminal/terminal-open.js'
import { parseHerdrPanes } from '../src/main/terminal/terminal-commands.js'

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60]/
const size = (char) => (WIDE.test(char) ? 2 : 1)
// Rows of `cols` cells, broken wherever the text gets to the edge.
const lay = (text, cols, indent = 2) => {
  const rows = [[]]
  const spots = []
  for (const char of text) {
    let row = rows[rows.length - 1]
    if (!row.length && indent) row.push(...Array(indent).fill(' '))
    if (row.length + size(char) > cols) { row = Array(indent).fill(' '); rows.push(row) }
    spots.push({ y: rows.length - 1, x: row.length, char })
    row.push(char, ...(size(char) === 2 ? [''] : []))
  }
  return { rows: rows.map((row) => [...row, ...Array(Math.max(0, cols - row.length)).fill(' ')]), spots }
}
const at = (text, part, cols = 120, link = '') => {
  const { rows, spots } = lay(text, cols)
  const start = [...text.slice(0, text.indexOf(part) + part.length / 2 | 0)].length
  const { x, y } = spots[start]
  return addressAt(rows, x, y, link)
}

const PATHS = [
  '/Volumes/shared/课程/第1集（改）/剧本.md', '/Users/someone/projects/horseMD/src/main/index.js', '~/notes/2026-12-28.md', './docs/a.md', '../out/封面 图.png',
  'src/renderer/src/lib/a-b_c.js', 'docs/计划.md', '第10集-零下/剧本.md', 'README.md', '剧本(终稿).docx', '/Volumes/shared/HorseMD 介绍 v2.md', 'C:\\work\\a.md', '/tmp/shot@2x.png', 'a.b/c.d.html'
]
const AROUND = [['', ''], ['文件在 ', ' 里'], ['⏺ Update(', ')'], ['见「', '」。'], ['改好了：', '，你看下'], ['- `', '`'], ['"', '"'], ['', ':120:5 error'], ['（', '）'], ['改了', '里的第三段']]
let cases = 0
for (const path of PATHS) {
  for (const [before, after] of AROUND) {
    // Two Chinese words without anything between them, or a blank in a name
    // that starts nowhere: nobody can tell.
    if (/\s/.test(path) && /^\.\.|^[^/~.]/.test(path) && !/[(「（"`]$/.test(before)) continue
    const text = before + path + after
    for (const cols of [200, 60, 41, 34, 27]) {
      // A blank at the end of a row is gone from the screen.
      if (/\s/.test(path) && cols < 200) continue
      const { rows, spots } = lay(text, cols)
      const first = [...before].length
      for (let i = first; i < first + [...path].length; i += 1) {
        const { x, y, char } = spots[i]
        const found = addressAt(rows, x, y)
        // A word in the middle of a name with blanks says nothing by itself.
        if (/\s/.test(path) && !found) continue
        const where = `${JSON.stringify(text)} at ${char} (${i}), ${cols} columns`
        assert.ok(found?.paths, where)
        // The disk decides: the first reading that is there.
        assert.equal(found.paths.find((one) => one === path), path, `${where}\n${found.paths.join('\n')}`)
        cases += 1
      }
    }
  }
}
// The line stands under the path alone.
const under = (text, part, cols) => { const { rows } = lay(text, cols || 120); return at(text, part, cols)?.cells.map(({ y, from, to }) => rows[y].slice(from, to + 1).join('')).join('') }
assert.equal(under('⏺ Update(src/main/index.js)', 'main'), 'src/main/index.js')
assert.equal(under('改好了：/Volumes/x/docs/a.md。你看下', 'docs'), '/Volumes/x/docs/a.md')
assert.equal(under('src/a/b.js:120:5 error', '120'), 'src/a/b.js')
assert.equal(under('在 /Users/someone/projects/horseMD/src/main/index.js 里', 'main', 36), '/Users/someone/projects/horseMD/src/main/index.js')
// No address: nothing under it, the click is the program's.
for (const [text, part] of [['用 /help 和 and/or 24/7', 'help'], ['用 /help 和 and/or 24/7', 'and/or'], ['24/7 on', '24/7'], ['v1.2.3 e.g. 3.14 ok', 'v1.2'], ['v1.2.3 e.g. 3.14 ok', 'e.g'], ['看一下这个，好吗', '这个'], ['foo.bar() baz', 'foo'], ['//server/share/x.md', 'share']]) assert.equal(at(text, part), null, `${text} ${part}`)
assert.equal(addressAt(lay('a', 20).rows, 9, 0), null)
// URLs, whole; the program's own links.
assert.equal(at('见 https://a.com/x(y)，然后', 'a.com').url, 'https://a.com/x(y)')
assert.equal(at('https://example.com/a/very/long/path/xy/z/index.html?x=1&y=2.', 'index', 30).url, 'https://example.com/a/very/long/path/xy/z/index.html?x=1&y=2')
assert.equal(at('看这里', '这里', 80, 'https://x.com/').url, 'https://x.com/')
assert.deepEqual(at('看这里', '这里', 80, 'file://mini/Users/a%20b/%E5%89%A7.md').paths, ['/Users/a b/剧.md'])
assert.equal(at('看这里', '这里', 80, 'javascript:alert(1)'), null)
// A sidebar beside it.
{
  const rows = ['○ side │  docs/very/lon', '○ two  │  g/name.md 好'].map((line) => { const row = [...line].flatMap((char) => (size(char) === 2 ? [char, ''] : [char])); return [...row, ...Array(24 - row.length).fill(' ')] })
  assert.ok(addressAt(rows, 12, 0).paths.includes('docs/very/long/name.md'))
}

// ---- which file, and what shows it ----
const root = await realpath(await mkdtemp(join(tmpdir(), 'hm-open-')))
const windows = process.platform === 'win32'
try {
  const [here, there, share, copies] = ['here', 'there', 'mnt', 'copies'].map((name) => join(root, name))
  for (const dir of [join(here, 'docs'), join(here, 'Evil.app'), join(there, 'team', 'docs'), join(there, 'private'), join(share, 'docs')]) await mkdir(dir, { recursive: true })
  await writeFile(join(here, 'docs', 'a.md'), '# a\n')
  await writeFile(join(here, 'run.command'), '#!/bin/sh\necho hi\n')
  await writeFile(join(here, 'tool.exe'), Buffer.from([0x4d, 0x5a, 0, 0, 1]))
  await writeFile(join(here, 'old.txt'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4]))
  for (const name of ['p.png', 'v.mp4', 's.mp3', 'w.docx', 'page.html', 'x.pdf', 'code.ts', 'film.ts']) await writeFile(join(here, name), name === 'code.ts' ? 'let a = 1\n' : name === 'film.ts' ? Buffer.from([0x47, 0, 0]) : 'x')
  const calls = []
  const shell = { openPath: async (path) => { calls.push(`open:${path}`); return '' }, showItemInFolder: (path) => calls.push(`show:${path}`) }
  const local = createTerminalOpener({ shell, home: () => here, childEnv: async () => process.env, runOnce: async () => ({ code: 'none', out: '' }), readMounts: async () => [] })
  const entry = { host: '', cwd: here, spec: { kind: 'local' } }
  const open = (...paths) => local(entry, { paths })
  const did = async (name) => { calls.length = 0; const { did } = await open(name); return [did, calls.map((call) => call.replace(join(here, name), '*')).join()] }
  assert.deepEqual(await did('docs/a.md').catch(() => 0), ['tab', ''])
  assert.deepEqual(await did('p.png'), ['look', ''])
  assert.deepEqual(await did('v.mp4'), ['look', ''])
  assert.deepEqual(await did('s.mp3'), ['look', ''])
  for (const name of ['w.docx', 'page.html', 'x.pdf', 'film.ts']) assert.deepEqual(await did(name), ['app', 'open:*'], name)
  assert.deepEqual(await did('code.ts'), ['tab', ''])
  // Nothing that runs is started: a script is text, a program is shown.
  assert.deepEqual(await did('run.command'), ['tab', ''])
  assert.deepEqual(await did('tool.exe'), ['reveal', 'show:*'])
  if (process.platform === 'darwin') assert.deepEqual(await did('Evil.app'), ['folder', 'show:*'])
  if (!windows) {
    await symlink(join(here, 'tool.exe'), join(here, 'nice.pdf'))
    await symlink(join(here, 'Evil.app'), join(here, 'nice.docx'))
    assert.deepEqual(await did('nice.pdf'), ['reveal', 'show:*'])
    assert.equal(await kindOf(join(here, 'nice.docx'), await stat(join(here, 'nice.docx'))), 'folder')
  }
  // Another encoding: a tab would save it broken.
  const old = await open('old.txt')
  assert.deepEqual([old.did, old.text, old.encoding], ['look', '中文', true])
  // The longest reading that is there; none of them.
  assert.equal((await open('docs/a.md里的', 'docs/a.md', 'a.md')).path, join(here, 'docs', 'a.md'))
  assert.equal((await open('~/docs/a.md')).path, join(here, 'docs', 'a.md'))
  assert.deepEqual(await open('docs/none.md').then(({ ok, code }) => [ok, code]), [false, 'missing'])
  for (const bad of [[], null, ['//server/x'], ['a\u0007b'], [5]]) assert.equal((await local(entry, { paths: bad })).ok, false)

  // herdr: the pane in front, those beside it, never another project's.
  const panes = JSON.stringify({ result: { panes: [
    { cwd: '/far', tab_id: 'b', workspace_id: '2', terminal_id: 't4' }, { cwd: '/space', tab_id: 'c', workspace_id: '1', terminal_id: 't3' },
    { cwd: '/beside', tab_id: 'a', workspace_id: '1', terminal_id: 't2' }, { cwd: '/front', foreground_cwd: '/front/now', focused: true, tab_id: 'a', workspace_id: '1', terminal_id: 't1' }] } })
  assert.deepEqual(parseHerdrPanes(panes), ['/front/now', '/front', '/beside', '/space'])
  assert.deepEqual(parseHerdrPanes(panes, 't4'), ['/far'])
  assert.deepEqual([parseHerdrPanes('no server'), parseHerdrPanes('{}')], [[], []])

  // Where a path of the other computer may be here.
  const mounts = [{ device: '//me@mini.local/team%20work', mountPoint: '/Volumes/team work-1', type: 'smbfs' }]
  if (!windows) {
    assert.deepEqual(placesHere('/Users/x/team work/docs/a.md', { mounts }), ['/Volumes/team work-1/docs/a.md'])
    assert.deepEqual(placesHere('/Users/x/teamwork/a.md', { mounts }), [])
    assert.deepEqual(placesHere('/srv/a/b.md', { maps: [{ local: '/mnt/a', remote: '/srv/a/' }] }), ['/mnt/a/b.md'])
  }

  if (!windows) {
    // The other computer: a stand-in ssh with a home of its own.
    const stub = join(root, 'bin')
    await mkdir(stub)
    await writeFile(join(stub, 'ssh'), `#!/bin/bash\nfor last; do :; done\necho "welcome to this computer"\nexport HOME=${there}\n# Its disk has nothing of this one.\nexec /bin/sh -c "\${last//${here.replaceAll('/', '\\/')}//nowhere}"\n`)
    await chmod(join(stub, 'ssh'), 0o755)
    const env = { ...process.env, PATH: `${stub}${delimiter}${process.env.PATH}` }
    const { execFile } = await import('node:child_process')
    let down = ''
    const runOnce = (host, command) => new Promise((resolve) => (down ? resolve({ code: down, out: '' }) : execFile(host ? 'ssh' : '/bin/sh', host ? [host, command] : ['-c', command], { env }, (error, out) => resolve({ code: error ? 'failed' : 'ok', out }))))
    const net = [{ device: '//me@mini/team', mountPoint: share, type: 'smbfs' }]
    const remote = createTerminalOpener({ shell, home: () => here, folder: () => copies, childEnv: async () => env, runOnce, readMounts: async () => net })
    const away = { host: 'mini', cwd: '', spec: { kind: 'ssh', host: 'mini', cwd: `${there}/team` } }
    const fetched = []
    const get = (...paths) => remote(away, { paths }, (name) => fetched.push(name))
    const when = new Date(1_760_000_000_000)
    for (const dir of [join(there, 'team', 'docs'), join(share, 'docs')]) { await writeFile(join(dir, '剧本.md'), '# 剧本\n'); await utimes(join(dir, '剧本.md'), when, when) }
    // In the shared folder: the file itself, whichever way it is written.
    for (const path of [`${there}/team/docs/剧本.md`, 'docs/剧本.md', '~/team/docs/剧本.md', join(share, 'docs', '剧本.md')]) {
      const found = await get(path)
      assert.deepEqual([found.did, found.path, found.copy], ['tab', join(share, 'docs', '剧本.md'), undefined], path)
    }
    assert.deepEqual(fetched, [])
    // Another file of the same name there: not that one.
    await writeFile(join(share, 'docs', '剧本.md'), '# 别的稿子\n')
    const copy = await get('docs/剧本.md')
    assert.deepEqual([copy.did, copy.copy, copy.text, copy.name], ['look', true, '# 剧本\n', '剧本.md'])
    assert.ok(copy.path.startsWith(copies))
    // Not shared: a copy that cannot be written, fetched once; big; with noise before it.
    const bytes = Buffer.from(Array.from({ length: 3_000_000 }, (_, i) => (i * 7919) & 255))
    await writeFile(join(there, 'private', "it's 图.png"), bytes)
    const picture = await get(`${there}/private/it's 图.png`)
    assert.deepEqual([picture.did, picture.copy, picture.name], ['look', true, "it's 图.png"])
    assert.ok(bytes.equals(await readFile(picture.path)), 'the same bytes')
    assert.equal(picture.url, pathToFileURL(picture.path).href)
    assert.equal((await stat(picture.path)).mode & 0o222, 0, 'not to be written')
    assert.equal((await get(`${there}/private/it's 图.png`)).path, picture.path)
    // Its home is not this one's.
    await writeFile(join(there, 'mine.txt'), 'there')
    await writeFile(join(here, 'mine.txt'), 'here')
    assert.equal((await get('~/mine.txt')).text, 'there')
    // A script there is looked at, a folder said, an address of this computer opened.
    await writeFile(join(there, 'go.command'), '#!/bin/sh\n')
    assert.equal((await get('~/go.command')).did, 'look')
    assert.equal((await get('~/private')).code, 'folder-there')
    assert.equal((await get('~/team/docs')).path, join(share, 'docs'))
    assert.equal((await get(join(here, 'docs', 'a.md'))).path, join(here, 'docs', 'a.md'))
    assert.equal((await get('docs/none.md')).code, 'missing')
    // It does not answer: what is shared is there all the same.
    down = 'unreachable'
    assert.equal((await get('docs/剧本.md')).code, 'unreachable')
    assert.equal((await get(`${there}/team/docs/剧本.md`)).path, join(share, 'docs', '剧本.md'))
    down = 'login'
    assert.equal((await get('~/mine.txt')).code, 'login')
  }
  console.log(`terminal addresses: ok (${cases} clicks)`)
} finally { await rm(root, { recursive: true, force: true }) }
