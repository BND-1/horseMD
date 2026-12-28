// A path or URL an Agent broke over several rows, copied by a double click on
// one of them (lib/assistant/terminal-wrapped.js). The screens are laid out as
// Claude Code 2.1.358 draws them, alone and in herdr 0.9.3 (recorded 2026-12-27).
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTerminalService } from '../src/main/terminal/terminal-service.js'
import { chosen, wholeOf } from '../src/renderer/src/lib/assistant/terminal-wrapped.js'
import { isDiskPath } from '../src/main/terminal/terminal-commands.js'

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60]/
const cellsOf = (text) => [...text].flatMap((char) => (WIDE.test(char) ? [char, ''] : [char]))
const screen = (cols, lines) => lines.map((line) => { const row = cellsOf(line); assert.ok(row.length <= cols, `${row.length} > ${cols}: ${line}`); return [...row, ...Array(cols - row.length).fill(' ')] })
// What Claude Code copies for a double click on `word` (its n-th place).
const click = (rows, y, part, link) => {
  const cells = cellsOf(part)
  const x = rows[y].findIndex((_, at) => cells.every((cell, i) => rows[y][at + i] === cell))
  assert.ok(x >= 0, part)
  return wholeOf(rows, x + Math.floor(cells.length / 2), y, part, link)
}
const PATH = '/Volumes/shared_project/demo示例相关内容/05-项目/2026-12-春季学期-AI入门培训/评审页/进度-张小明.html'
const [ONE, TWO] = [PATH.slice(0, -8), '张小明.html']

// The report: 92 columns, both rows, both directions.
{
  const rows = screen(92, ['⏺ 网页做好了：', '', `  ${ONE}`, `  ${TWO}`, '', '  页面里有什么'])
  assert.equal(click(rows, 2, ONE).text, PATH)
  assert.equal(click(rows, 3, TWO).text, PATH)
  assert.deepEqual(click(rows, 2, ONE).cells, [{ y: 3, from: 2, to: 12 }])
  assert.equal(click(rows, 0, '网页做好了：'), null)
  assert.equal(click(rows, 5, '页面里有什么'), null)
  // Something else copied than what was clicked: left alone.
  assert.equal(wholeOf(rows, 10, 2, 'vibe_the_wrold'), null)
  assert.equal(wholeOf(rows, 10, 2, '网页 做好了'), null)
}
// In herdr: its sidebar on the left (words in the same rows), another pane on the right.
{
  const side = ['spaces', '● horseMD', '  feat/ai-and-agent', '○ 课程大纲', '  main', '']
  const text = ['⏺ 网页做好了：', '', `  ${ONE}`, `  ${TWO}`, '', '  好']
  const pad = (line, width) => line + ' '.repeat(width - cellsOf(line).length)
  const rows = screen(140, text.map((line, i) => `${pad(side[i], 25)}│${pad(line, 92)}│~/work % ls`))
  assert.equal(click(rows, 2, ONE).text, PATH)
  assert.equal(click(rows, 3, TWO).text, PATH)
  assert.equal(click(rows, 3, '课程大纲'), null)
}
// Three rows, clicked in each; a list item; a word after it; a row that ends
// before the edge is not broken.
{
  const parts = ['/Users/someone/projects/horseMD/src/rend', 'erer/src/lib/assistant/very-long-folder-', 'name/terminal-clipboard.js']
  const rows = screen(46, [`- 在 `, `  ${parts[0]}`, `  ${parts[1]}`, `  ${parts[2]} 里，看一下`])
  for (const [i, part] of parts.entries()) assert.equal(click(rows, i + 1, part).text, parts.join(''), part)
  const item = screen(60, ['- 文件在 /Users/someone/horseMD/src/renderer/src/lib/term', '  inal-clipboard.js 里'])
  assert.equal(click(item, 0, '/Users/someone/horseMD/src/renderer/src/lib/term').text, '/Users/someone/horseMD/src/renderer/src/lib/terminal-clipboard.js')
  assert.equal(click(item, 1, 'inal-clipboard.js').text, '/Users/someone/horseMD/src/renderer/src/lib/terminal-clipboard.js')
  assert.equal(click(screen(60, ['  看 /Users/someone/a/b', '  c 是另一句']), 0, '/Users/someone/a/b'), null)
  // The next item, the next path, the next paragraph.
  const long = '/Users/someone/horseMD/src/renderer/src/lib/assistant/x'
  assert.equal(click(screen(60, [`- ${long}`, '- 下一条']), 0, long), null)
  assert.equal(click(screen(60, [`  ${long}`, `  ${long}`]), 0, long), null)
  assert.equal(click(screen(60, [`  ${long}`, '', '  下一段']), 0, long), null)
  // Cut right before a slash.
  const slash = screen(40, ['  /Users/someone/projects/horseMD/abcdef', '  /src/main.js'])
  assert.equal(click(slash, 0, '/Users/someone/projects/horseMD/abcdef').text, '/Users/someone/projects/horseMD/abcdef/src/main.js')
  assert.equal(click(slash, 1, '/src/main.js').text, '/Users/someone/projects/horseMD/abcdef/src/main.js')
  // A table's column; a relative path; brackets and quotes around it.
  const table = screen(60, ['│ 文件                         │ 说明           │', '│ src/renderer/src/lib/assist  │ 说明一二三四五 │', '│ ant/terminal-wrapped.js      │ 六七           │'])
  assert.equal(click(table, 1, 'src/renderer/src/lib/assist').text, 'src/renderer/src/lib/assistant/terminal-wrapped.js')
  assert.equal(click(screen(40, ['见（/Users/someone/projects/horseMD/src/', '  terminal-wrapped.js）。然后']), 1, 'terminal-wrapped.js').text, '/Users/someone/projects/horseMD/src/terminal-wrapped.js')
}
// Brackets of a name; what only looks like a path (a drawing, prose).
{
  const rows = screen(46, ['  /Users/someone/稿子/第01集（改）/第02集（再', '  改）/剧本.md）之后'])
  assert.equal(click(rows, 0, '/Users/someone/稿子/第01集（改）/第02集（再').text, '/Users/someone/稿子/第01集（改）/第02集（再改）/剧本.md')
  assert.equal(click(screen(20, ['       (,_,)_//    ', '       >>>         ']), 0, '(,_,)_//'), null)
  assert.equal(click(screen(20, ['  今天我们说一下终端', '  里面的双击复制功能']), 0, '今天我们说一下终端'), null)
}
// The file's name ends with the row by chance, or Chinese follows it at once.
{
  const rows = screen(60, ['  /Users/someone/horseMD/src/renderer/src/lib/assistant/a.md', '  里面写了'])
  const plan = click(rows, 0, '/Users/someone/horseMD/src/renderer/src/lib/assistant/a.md')
  assert.equal(plan.text, '/Users/someone/horseMD/src/renderer/src/lib/assistant/a.md')
  const cut = screen(60, ['  /Users/someone/horseMD/src/renderer/src/lib/assistant/a.ht', '  ml'])
  const half = click(cut, 0, '/Users/someone/horseMD/src/renderer/src/lib/assistant/a.ht')
  assert.ok(half.others.includes('/Users/someone/horseMD/src/renderer/src/lib/assistant/a.html'), 'the longer one is asked for')
  assert.equal(chosen(half, '/Users/someone/horseMD/src/renderer/src/lib/assistant/a.html'), '/Users/someone/horseMD/src/renderer/src/lib/assistant/a.html')
  assert.equal(chosen(half, ''), half.text)
  const after = screen(60, ['  /Users/someone/horseMD/src/renderer/src/lib/assistant/note', '  s.md里面写了'])
  assert.equal(click(after, 0, '/Users/someone/horseMD/src/renderer/src/lib/assistant/note').text, '/Users/someone/horseMD/src/renderer/src/lib/assistant/notes.md')
  // A folder that exists: words after it are not part of it, a deleted file is.
  assert.equal(chosen({ text: '/a/b/然后看' }, '/a/b/'), '/a/b/')
  assert.equal(chosen({ text: '/a/b/gone.js' }, '/a/b/'), '/a/b/gone.js')
}
// URLs: from the screen, and the address itself where the program marks it.
{
  const url = 'https://example.com/a/very/long/path/that/does/not/fit/in/one/line/index.html?x=1&y=2'
  const rows = screen(62, [`  ${url.slice(0, 58)}`, `  ${url.slice(58)}，看一下`])
  for (const [y, part] of [[0, url.slice(0, 58)], [1, url.slice(58)]]) {
    assert.equal(click(rows, y, part).text, url)
    assert.equal(click(rows, y, part, `${url}#there`).text, `${url}#there`)
  }
}
// What may be looked for on a disk.
for (const path of ['/a/b', '~/a', 'C:\\a', 'c:/a']) assert.ok(isDiskPath(path), path)
for (const path of ['//server/share', '\\\\server\\share', 'a/b', '', null, '/a\nb', '/a\0', 'https://a.b/c']) assert.ok(!isDiskPath(path), String(path))

// Which of them there is: here first, else on the terminal's computer (a
// stand-in ssh that runs the command here).
if (process.platform !== 'win32') {
  const root = await mkdtemp(join(tmpdir(), 'hm-first-path-'))
  try {
    await writeFile(join(root, 'ssh'), `#!/bin/sh\nfor last; do :; done\nexport HOME='${root}/there'\nexec /bin/sh -c "$last"\n`)
    await chmod(join(root, 'ssh'), 0o755)
    await mkdir(join(root, 'there', "it's 稿子"), { recursive: true })
    await writeFile(join(root, 'there', "it's 稿子", 'a.md'), '')
    await writeFile(join(root, 'here.md'), '')
    const service = createTerminalService({ fork: () => ({ on() {}, postMessage() {}, kill() {} }), modulePath: '', getPath: async () => `${root}:/usr/bin:/bin` })
    const here = await service.open({ kind: 'local' }, { send() {} })
    const remote = await service.open({ kind: 'ssh', host: 'hm-test' }, { send() {} })
    const paths = ["~/it's 稿子/a.md里", "~/it's 稿子/a.md", "~/it's 稿子"]
    assert.equal(await service.firstPath(remote, paths), paths[1], 'there, the first of two that exist')
    assert.equal(await service.firstPath(here, paths), '')
    assert.equal(await service.firstPath(remote, ['/nowhere/x', join(root, 'here.md')]), join(root, 'here.md'))
    assert.equal(await service.firstPath(remote, ['//server/x', '/no\nwhere', 5]), '')
    assert.equal(await service.firstPath(remote, null), '')
  } finally { await rm(root, { recursive: true, force: true }) }
}
console.log('terminal wrapped copies: ok')
