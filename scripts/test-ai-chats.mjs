// AI 对话 without the app: drawing an unfinished answer (stream-text.js), kept
// conversations (chat-store.js), attached files and folders (attachments.js).
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { nextLength, settleMarkdown, splitBlocks } from '../src/renderer/src/lib/assistant/stream-text.js'
import { chatSystem } from '../src/renderer/src/lib/assistant/ai-client.js'
import { createThinkFilter } from '../src/shared/ai/stream.js'
import { createChatStore } from '../src/main/ai/chat-store.js'
import { collectAttachments } from '../src/main/ai/attachments.js'

// 1. Half-written Markdown.
for (const [from, to] of [
  ['说**重', '说**重**'], ['说**', '说'], ['说*', '说'], ['说**重点**，', '说**重点**，'], ['用 `npm', '用 `npm`'], ['用 `', '用 '],
  ['~~旧', '~~旧~~'], ['*斜', '*斜*'], ['2 * 3', '2 * 3'], ['看 [站点](https://a', '看 站点'], ['看 [站', '看 站'], ['图 ![a](http', '图 '],
  ['一\n\n#', '一\n'], ['一\n\n- ', '一\n'], ['一\n\n- 二\n-', '一\n\n- 二'], ['一\n\n1', '一\n'],
  ['一\n\n| a | b |', '一\n\n'], ['一\n\n| a | b |\n| -', '一\n\n'], ['一\n\n| a | b |\n| - | - |\n| 1', '一\n\n| a | b |\n| - | - |\n| 1'],
  ['```js\nlet a = `x', '```js\nlet a = `x'], ['```js\na\n``', '```js\na'], ['**a `b', '**a `b`**'], ['好', '好'], ['', '']
]) assert.equal(settleMarkdown(from).trimEnd(), to.trimEnd(), JSON.stringify(from))

const parser = unified().use(remarkParse).use(remarkGfm)
const visible = (node) => (node.type === 'code' ? '' : node.value !== undefined && node.type !== 'inlineCode' ? node.value : (node.children || []).map(visible).join('\n'))
const answer = '## 结论\n\n**18 公里**，比 `旧路线` 短，见 [站点](https://example.com/a_b)。\n\n1. 第一*点*\n2. 第二点 ~~旧~~\n   - 里面 **粗**\n\n| 段 | 长 |\n| --- | ---: |\n| 一 | **3** |\n| 二 | 5 |\n\n```js\nconst a = `**x**`\n\nb()\n```\n\n> 引用 **一句**\n\n- [ ] 要做\n- [x] 做了\n\n结尾。'
let shown = ''
for (let end = 0; end <= answer.length; end += 1) {
  const settled = settleMarkdown(answer.slice(0, end))
  const text = splitBlocks(settled).map((block) => visible(parser.parse(block))).join('\n')
  assert.ok(!/\*\*|~~|`|\]\(|\| ?-/.test(text), `symbols show after ${end}: ${JSON.stringify(text.slice(-40))}`)
  // What is on screen only grows (a word may wait, never go away again).
  const words = text.replace(/\s/g, '')
  assert.ok(words.startsWith(shown.slice(0, -2)), `text went back at ${end}: ${shown.slice(-12)} → ${words.slice(-12)}`)
  shown = words
}
// Pieces: the same as reading it whole.
const plain = (tree) => JSON.stringify(tree, (key, value) => (key === 'position' ? undefined : value))
assert.equal(plain(splitBlocks(answer).flatMap((block) => parser.parse(block).children)), plain(parser.parse(answer).children))
assert.equal(splitBlocks('[a][x]\n\n[x]: https://a.b').length, 1)
assert.deepEqual(splitBlocks('- a\n\n- b\n\n  c\n\nd'), ['- a\n\n- b\n\n  c', 'd'])
{ let at = 0; let steps = 0; const text = '好😀'.repeat(200); while (at < text.length) { const next = nextLength(text, at, steps > 20); assert.ok(next > at && !/[\uDC00-\uDFFF]/.test(text[next] || '')); at = next; steps += 1 } assert.ok(steps > 20 && steps < 60, String(steps)) }

// 2. The thinking of a model, in parts of any size.
for (const size of [1, 3, 7, 200]) {
  const think = createThinkFilter()
  let thought = ''
  let text = ''
  for (const part of '<think>先想\n再想</think>\n\n答案 <think>'.match(new RegExp(`[^]{1,${size}}`, 'g'))) { text += think.push(part); thought += think.takeThought() }
  assert.deepEqual([thought, text + think.end()], ['先想\n再想', '答案 <think>'], `size ${size}`)
}

const root = await mkdtemp(join(tmpdir(), 'horsemd-chats-'))
try {
  // 3. Kept conversations.
  const make = () => createChatStore({ getUserDataPath: () => root })
  const store = make()
  assert.deepEqual(await store.list(), [])
  const chat = (id, updated, title = id) => ({ id, title, about: '稿子', created: 1, updated, messages: [{ role: 'user', text: '问' }] })
  await Promise.all([store.save(chat('a', 1)), store.save(chat('b', 3)), store.save(chat('c', 2))])
  assert.deepEqual((await store.list()).map((meta) => meta.id), ['b', 'c', 'a'])
  assert.equal((await store.read('a')).messages[0].text, '问')
  const folder = join(root, 'ai', 'chats')
  if (process.platform !== 'win32') assert.equal((await stat(join(folder, 'a.json'))).mode & 0o777, 0o600)
  for (const id of ['../x', 'index', '', 'a/b', null]) { await assert.rejects(() => store.read(id)); await assert.rejects(() => store.save(chat(id, 1))); await assert.rejects(() => store.remove(id)) }
  // The list is made again from the files.
  await rm(join(folder, 'index.json'))
  await writeFile(join(folder, 'broken.json'), '{')
  assert.deepEqual((await make().list()).map((meta) => meta.id), ['b', 'c', 'a'])
  await writeFile(join(folder, 'index.json'), 'nonsense')
  const again = make()
  assert.equal((await again.remove('b')).length, 2)
  assert.equal(await again.read('b'), null)
  assert.ok(!(await readdir(folder)).some((name) => name.endsWith('.tmp')))
  assert.equal(JSON.parse(await readFile(join(folder, 'index.json'), 'utf8')).length, 2)

  // 4. Attached files and folders.
  const trip = join(root, '行程')
  for (const dir of ['第2天', '第10天', 'node_modules', '.hidden']) await mkdir(join(trip, dir), { recursive: true })
  const files = { '总览.md': '\uFEFF总览', '第2天/早.md': '早饭', '第2天/图.png': '\0png', '第10天/晚.md': '晚饭', 'node_modules/x.md': '不要', '.hidden/x.md': '不要' }
  for (const [name, text] of Object.entries(files)) await writeFile(join(trip, name), text)
  const options = { markdownPattern: /\.(md|txt)$/i }
  const [all] = await collectAttachments([{ path: trip }], options)
  assert.deepEqual([all.kind, all.name, all.total, all.complete], ['folder', '行程', 3, true])
  assert.deepEqual(all.files.map((file) => [file.rel, file.text]), [['行程/总览.md', '总览'], ['行程/第2天/早.md', '早饭'], ['行程/第10天/晚.md', '晚饭']])
  // Open text counts as on screen, the current document is not sent twice.
  const open = join(trip, '第2天', '早.md')
  const some = await collectAttachments([{ path: open }, { path: trip }], { ...options, live: { [open]: '早饭改了' }, exclude: [join(trip, '总览.md')] })
  assert.deepEqual(some.flatMap((item) => item.files.map((file) => file.text)), ['早饭改了', '晚饭'])
  const [little] = await collectAttachments([{ path: trip }], { ...options, budget: 3 })
  assert.deepEqual([little.files.map((file) => file.text), little.complete], [['总览', '早'], false])
  const bad = await collectAttachments([{ path: join(trip, '第2天', '图.png') }, { path: join(root, 'no.md') }], options)
  assert.deepEqual(bad.map((item) => item.error), ['not-text', 'missing'])
  const [count] = await collectAttachments([{ path: trip }], { ...options, texts: false })
  assert.deepEqual([count.total, count.files.length], [3, 0])

  // What goes out names the files, never where they are.
  const { system } = chatSystem({ title: '稿"子', markdown: '正文', selection: '选中', files: all.files, folders: [all] })
  assert.ok(system.includes('<folder name="行程" files="3">') && system.includes('<file path="行程/第2天/早.md">\n早饭\n</file>') && system.includes('<document title="稿子">'))
  assert.ok(!system.includes(root))
} finally {
  await rm(root, { recursive: true, force: true })
}
console.log('ai chats: ok')
