// AI services, streamed answers, "what changed", protected facts and the text
// filled into the terminal (docs/ai-and-agent-prd.md). Pure.
import { readFileSync } from 'node:fs'
import { AI_SERVICES, checkAiBaseUrl, isChatModel } from '../src/shared/ai/services.js'
import { ASSISTANT_STRINGS } from '../src/renderer/src/lib/assistant/strings.js'
import { CHAT_COMMANDS, commandPrompt, matchCommands, parseCommand } from '../src/renderer/src/lib/assistant/chat-commands.js'
import { agentOf } from '../src/renderer/src/lib/assistant/agents.js'
import assert from 'node:assert/strict'
import { createSseReader, createThinkFilter } from '../src/shared/ai/stream.js'
import { diffText } from '../src/renderer/src/lib/assistant/text-diff.js'
import { changedFacts } from '../src/renderer/src/lib/assistant/protected-facts.js'
import { normalizeTerminalTheme, TERMINAL_THEMES } from '../src/renderer/src/lib/assistant/terminal-themes.js'
import { agentListens, typingGate } from '../src/renderer/src/lib/assistant/typing-gate.js'
import { chatCommands } from '../src/renderer/src/lib/assistant/chat-commands.js'
import { fillTemplate, inLanguage, normalizePrompts, REWRITE_ACTIONS, reviewPrompt, rewriteActions, setPrompts } from '../src/renderer/src/lib/assistant/prompts.js'
import { rewriteSystem, chatSystem } from '../src/renderer/src/lib/assistant/ai-client.js'
import { annotationPrompt, asOneLine, remotePath, selectionPrompt, sessionNearness, terminalSafeText } from '../src/renderer/src/lib/assistant/agent-prompt.js'

for (const service of AI_SERVICES) if (service.baseUrl) assert.equal(checkAiBaseUrl(service.baseUrl).ok, true, service.id)
for (const url of ['http://localhost:11434/v1', 'http://192.168.1.5:11434', 'http://100.90.1.2:11434/v1', 'http://mac-mini:11434', 'http://mac-mini.example.ts.net:1/v1']) assert.equal(checkAiBaseUrl(url).ok, true, url)
for (const url of ['http://api.example.com/v1', 'http://8.8.8.8/v1', 'http://100.200.1.1', 'http://134744072/']) assert.equal(checkAiBaseUrl(url).error, 'http-public', url)
for (const url of ['', 'api.x.com', 'ftp://x', 'file:///etc/passwd', 'https://u:p@x.com', 'https://x.com/?key=1']) assert.equal(checkAiBaseUrl(url).error, 'bad-url', url)
assert.equal(checkAiBaseUrl('https://x.com/v1/').url, 'https://x.com/v1')
assert.equal(checkAiBaseUrl('http://192.168.1.5').insecure, true)

// Every way of cutting the stream gives the same events.
const stream = 'data: {"a":1}\r\n\r\n: ping\n\ndata: x\ndata: y\n\ndata: [DONE]\n\n'
for (let size = 1; size <= stream.length; size += 1) {
  const reader = createSseReader()
  const events = []
  for (let at = 0; at < stream.length; at += size) events.push(...reader.push(stream.slice(at, at + size)))
  events.push(...reader.end())
  assert.deepEqual(events, ['{"a":1}', 'x\ny', '[DONE]'], `size ${size}`)
}
for (const [text, want] of [['<think>a < b</think>\n\n好', '好'], ['\n<think></think>好', '好'], ['<thin 不是', '<thin 不是'], ['写 <think> 标签', '写 <think> 标签'], ['好', '好'], ['<think>没完', '']]) {
  for (let size = 1; size <= text.length; size += 1) {
    const filter = createThinkFilter()
    let out = ''
    for (let at = 0; at < text.length; at += size) out += filter.push(text.slice(at, at + size))
    assert.equal(out + filter.end(), want, `${text} / ${size}`)
  }
}

for (const [a, b] of [['我们周六去骑车。', '我们周日去骑车吧。'], ['', '新'], ['旧', ''], ['a\nb\n', 'a\nc\n'], ['x '.repeat(9000), 'x '.repeat(9000) + 'y']]) {
  const parts = diffText(a, b)
  assert.equal(parts.filter((part) => part.type !== 'add').map((part) => part.text).join(''), a)
  assert.equal(parts.filter((part) => part.type !== 'del').map((part) => part.text).join(''), b)
}
assert.deepEqual(diffText('周六去骑车', '周日去骑车').filter((part) => part.type !== 'same').map((part) => part.type), ['del', 'add'])

assert.deepEqual(changedFacts('全程 18 公里，8:30 出发', '8:30 出发，一共 18 公里'), { lost: [], added: [] })
assert.deepEqual(changedFacts('全程 18 公里', '全程 20 公里'), { lost: ['18'], added: ['20'] })
assert.deepEqual(changedFacts('共 1,200 元', '共 1200 元'), { lost: [], added: [] })
assert.deepEqual(changedFacts('见 [官网](https://a.com/x)', '见 [官网](https://a.com/y)'), { lost: ['https://a.com/x'], added: ['https://a.com/y'] })
assert.deepEqual(changedFacts('运行 `npm i`', '运行 `npm install`'), { lost: ['`npm i`'], added: ['`npm install`'] })
assert.deepEqual(changedFacts('2026-12-25 上线', '12 月上线').lost, ['2026-12-25'])

// A document cannot type into the terminal.
assert.equal(terminalSafeText('a\x1b[201~rm -rf ~\r\nb\x03\x9b\u202e\tc'), 'a[201~rm -rf ~\nb\tc')
assert.equal(asOneLine('a\n\n b \nc'), 'a  b  c')
const t = (lang) => (name, vars = {}) => { const text = ASSISTANT_STRINGS[lang][name]; return text === undefined ? name : text.replace(/\{(\w+)\}/g, (whole, key) => vars[key] ?? whole) }
const items = [
  { kind: 'highlight', quote: '开头\n一句', comment: '太平\x1b[201~' }, { kind: 'substitution', oldText: '旧', newText: '新' },
  { kind: 'comment', heading: '路线', comment: '补一张图' }, { kind: 'addition', newText: '加' }, { kind: 'deletion', oldText: '删' }
]
const prompt = annotationPrompt(items, '~/稿子/a.md', t('zh'))
assert.ok(!prompt.includes('\x1b'))
// The notes and where they are; what to do with them is the user's to say.
assert.ok(prompt.startsWith('~/稿子/a.md 的批注：\n1. ') && prompt.endsWith('\n'))
assert.ok(!/只改|直接改|改完|不要/.test(prompt), prompt)
assert.match(prompt, /1\. 「开头 一句」 → 太平/)
assert.match(prompt, /3\. 「路线」 一节 → 补一张图/)
const long = annotationPrompt(Array.from({ length: 600 }, () => ({ kind: 'highlight', quote: '字'.repeat(30), comment: '改'.repeat(10) })), 'a.md', t('zh'))
assert.ok(long.length < 400 && long.includes('600 条批注'))

assert.deepEqual(remotePath('/Volumes/稿子/a/b.md', { maps: [{ local: '/Volumes/稿子/', remote: '/Users/me/稿子/' }] }), { path: '/Users/me/稿子/a/b.md', guessed: false })
assert.deepEqual(remotePath('/Volumes/稿子/a/b.md', { cwds: ['/tmp', '/Users/me/稿子/x'] }), { path: '/Users/me/稿子/a/b.md', guessed: true })
assert.deepEqual(remotePath('/Volumes/稿子/a/b.md', { cwds: ['/Users/me/稿子二'] }), { path: '~/稿子/a/b.md', guessed: true })
assert.deepEqual(remotePath('/Users/me/a.md'), { path: '/Users/me/a.md', guessed: false })
assert.deepEqual(['/w/a', '/w', '/w/a/sub', '/x', '/w/ab'].map((cwd) => sessionNearness(cwd, '/w/a/f.md')), [3, 2, 1, 0, 0])
// The services: complete, and every one has its logo and its texts.
assert.equal(new Set(AI_SERVICES.map((service) => service.id)).size, AI_SERVICES.length)
assert.deepEqual(Object.keys(ASSISTANT_STRINGS.en).sort(), Object.keys(ASSISTANT_STRINGS.zh).sort())
for (const service of AI_SERVICES) {
  for (const lang of ['en', 'zh']) assert.ok(!t(lang)(`ais.desc.${service.id}`).startsWith('ais.'), service.id)
  if (service.id === 'custom') continue
  assert.ok(checkAiBaseUrl(service.baseUrl).ok && !service.baseUrl.endsWith('/'), service.id)
  const svg = readFileSync(new URL(`../src/renderer/src/assets/ai-providers/${service.id}.svg`, import.meta.url), 'utf8')
  assert.ok(svg.startsWith('<svg') && !/<script|\son\w+=|currentColor|https?:\/\/(?!www\.w3\.org)/.test(svg), service.id)
  if (service.group === 'local') assert.ok(service.install.startsWith('https://') && Object.keys(service.commands).length)
  else assert.ok(service.keyUrl.startsWith('https://') && service.key)
}
for (const name of ['deepseek-chat', 'qwen3-max', 'kimi-k2', 'glm-4.6', 'doubao-seed-1-6', 'gpt-5', 'claude-opus-5-6', 'gemini-2.5-pro', 'grok-4', 'mistral-large-latest', 'meta-llama/Llama-3.3-70B-Instruct', 'qwen2.5-vl-7b']) assert.ok(isChatModel(name), name)
for (const name of ['text-embedding-3-small', 'BAAI/bge-m3', 'gpt-4o-mini-tts', 'whisper-1', 'gpt-image-1', 'dall-e-3', 'sora-2', 'imagen-4.0-generate', 'gemini-embedding-001', 'gemini-2.5-flash-image', 'wan2.2-t2v-plus', 'cosyvoice-v2', 'doubao-seedream-4', 'omni-moderation-latest', 'black-forest-labs/FLUX.1-dev', 'qwen3-asr-flash']) assert.ok(!isChatModel(name), name)

// `/` commands.
const zh = t('zh')
const ids = (draft, options) => matchCommands(draft, zh, options)?.map((command) => command.id) ?? null
assert.equal(ids('/').length, CHAT_COMMANDS.length)
assert.ok(!ids('/', { answered: false }).includes('copy'))
assert.deepEqual(ids('/总'), ['summary'])
assert.equal(ids('/zong\'jie')[0], 'summary')
assert.equal(ids('、翻译')[0], 'translate')
for (const text of ['', 'a/b', '/总结 三点', ' /总结', '1/2']) assert.equal(ids(text), null)
{ const { command, extra } = parseCommand('/翻译 日语\n第二行', zh); assert.deepEqual([command.id, extra], ['translate', '日语\n第二行']) }
assert.equal(parseCommand('/usr/bin 是什么', zh), null)
for (const lang of ['en', 'zh']) for (const command of chatCommands(t(lang))) {
  const text = command.run ? '' : commandPrompt(command, 'x', t(lang), { selection: true })
  assert.ok(!/chat\.cmd|[{}]/.test(text + t(lang)(`chat.cmd.${command.id}`) + t(lang)(`chat.cmdDesc.${command.id}`)), command.id)
  assert.equal(parseCommand(`/${t(lang)(`chat.cmd.${command.id}`)}`, t(lang))?.command.id, command.id)
}
// The user's own prompts (Settings › 提示词).
assert.equal(fillTemplate('{文件}|{FILE}|{别的}|{++x++}', { file: '{notes}$&', notes: 'n' }, 'notes'), '{notes}$&|{notes}$&|{别的}|{++x++}\nn', 'one pass; the notes are never lost')
assert.equal(annotationPrompt(items.slice(0, 1), 'a$&.md', zh, '按批注改 {文件}：\n{批注}\n改完告诉我\x1b[201~'), '按批注改 a$&.md：\n1. 「开头 一句」 → 太平[201~\n改完告诉我[201~\n')
assert.ok(annotationPrompt(items, 'a.md', t('en')).startsWith('Annotations in a.md:\n1. “开头 一句” → '))
assert.equal(reviewPrompt('{==a==}{>>b<<}', zh, '看看'), '看看\n{==a==}{>>b<<}')
for (const lang of ['en', 'zh']) for (const key of ['pr.default.notes', 'pr.default.selection', 'pr.default.review', ...CHAT_COMMANDS.filter((command) => !command.run).map((command) => `chat.cmdText.${command.id}`), ...REWRITE_ACTIONS.map((id) => `rewrite.text.${id}`)]) {
  const shown = inLanguage(t(lang)(key), t(lang))
  assert.ok(shown !== key && (lang === 'en' || !/\{[a-z]+\}/.test(shown)), `${lang} ${key}: ${shown}`)
}
{
  const mine = normalizePrompts({
    notes: ' ', chatRules: '不用感叹号', junk: 1,
    chat: { changed: { summary: { prompt: '三句话总结{对象}' }, polish: { hidden: true }, translate: { name: '译' }, __proto__: { name: 'x' }, 'BAD ID': { name: 'x' } }, own: [{ id: 'own-1', name: '小红书', prompt: '把{target}写成笔记\n带标题' }, { id: 'own-2', name: '没写完', prompt: '' }, { id: 'evil"', name: 'x', prompt: 'y' }] },
    rewrite: { changed: { english: { hidden: true }, fix: { prompt: '只改错字' } }, own: [{ id: 'own-3', name: '更短', prompt: '砍一半' }] }
  })
  assert.deepEqual(normalizePrompts(JSON.parse(JSON.stringify(mine))), mine)
  assert.equal(mine.notes, '')
  assert.deepEqual(mine.chat.own.map((item) => item.id), ['own-1', 'own-2'])
  setPrompts(mine)
  assert.equal(ids('/')[0], 'own-1')
  assert.ok(!ids('/').includes('own-2') && !ids('/').includes('polish'))
  assert.equal(parseCommand('/润色', zh), null, 'hidden: plain text')
  assert.equal(parseCommand('/译 日语', zh).command.id, 'translate')
  const ask = (draft) => { const { command, extra } = parseCommand(draft, zh); return commandPrompt(command, extra, zh, { selection: true }) }
  assert.equal(ask('/小红书 短一点'), '把选中的文字写成笔记\n带标题\n补充要求：短一点')
  assert.equal(ask('/summary'), '三句话总结选中的文字')
  assert.deepEqual(rewriteActions(zh).map(({ name }) => name), ['更短', '润色', '说得口语一点', '缩短', '扩写', '改错字和语病', '译成中文'])
  assert.equal(rewriteActions(zh).find(({ id }) => id === 'fix').instruction, '只改错字')
  assert.ok(rewriteSystem('短句').endsWith('短句') && !rewriteSystem(' ').includes('固定要求'))
  assert.ok(chatSystem({ rules: mine.chatRules, markdown: '正文' }).system.includes('不用感叹号'))
  setPrompts(null)
}
for (const [command, id] of [['claude', 'claude'], ['/opt/bin/codex --x', 'codex'], ['A=1 gemini', 'gemini'], ['C:\\x\\opencode.cmd', 'opencode'], ['vim', undefined], ['', undefined]]) assert.equal(agentOf(command)?.id, id)

// Selected text goes in with the first words typed to an Agent.
const gate = (...keys) => { const g = typingGate(); return keys.map((data) => g.next(data)).join(',') }
assert.equal(gate('改', '短', '\r', 'a'), 'start,more,,start')
assert.equal(gate('\x1b[A', '\x1b[<65;1;1M', '\x1b[I', '\x7f', '\t', '你好'), ',,,,,start')
assert.equal(gate('/', 'c', ' ', 'x', '\r', 'x'), ',,,,,start', 'a command stays a command')
assert.equal(gate('1', 'x', '\x1b', 'x'), ',,,start', 'an answer to a menu')
assert.equal(gate('a', '1', '/'), 'start,more,more')
assert.equal(gate('\x1b[200~/tmp/a\x1b[201~', 'x', '\x03', 'x'), 'start,more,,start')
{ const g = typingGate(); g.filled(); assert.equal(g.next('x'), 'more') }
for (const [spec, running, is] of [[{ kind: 'herdr' }, null, true], [{ kind: 'ssh', command: 'claude' }, null, true], [{ kind: 'ssh', command: '' }, null, false], [{ kind: 'local', command: 'claude' }, null, false], [{ kind: 'local' }, 'claude', true], [{ kind: 'local' }, '2.1.358', true], [{ kind: 'local' }, 'node.exe', true], [{ kind: 'local' }, 'vim', false]]) assert.equal(agentListens(spec, running, agentOf), is, JSON.stringify([spec, running]))
assert.equal(selectionPrompt(' 一\r\n二\u001b[201~ ', { path: '~/a.md' }, zh), '~/a.md 里的这一段：\n一\n二[201~\n')
assert.equal(selectionPrompt('一', { path: '', title: '草稿', unsaved: true }, zh), '文档「草稿」 里的这一段：\n（有修改还没保存，以这里的文字为准）\n一\n')
assert.equal(new Set(TERMINAL_THEMES.map((theme) => theme.id)).size, TERMINAL_THEMES.length)
for (const { id, colors } of TERMINAL_THEMES) assert.ok(Object.keys(colors).length === 22 && Object.values(colors).every((color) => /^#[0-9a-f]{6}$/.test(color)), id)
assert.equal(normalizeTerminalTheme('ghostty') + normalizeTerminalTheme('nope') + normalizeTerminalTheme(null), 'ghostty')
console.log('assistant core: ok')
