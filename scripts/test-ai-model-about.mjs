// What a service says about a model → the levels of reasoning and the context
// length offered (shared/ai/model-about.js, main/ai/ai-service.js `about`),
// Ollama's own address when a length was chosen, and what is sent within it
// (lib/assistant/fit-question.js). Samples have the fields of each service's
// documentation; OpenRouter's are entries of its public list (2026-12-30).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAiService } from '../src/main/ai/ai-service.js'
import { aboutLmStudio, aboutModel, aboutOllama, contextLimit, contextSize, contextSteps, levelFor, levelsFor, tokenCount } from '../src/shared/ai/model-about.js'
import { cutToTokens, tokensAtLeast, tokensOf } from '../src/shared/ai/tokens.js'
import { fitQuestion } from '../src/renderer/src/lib/assistant/fit-question.js'
import { thinkingBodies } from '../src/shared/ai/thinking.js'

const yes = { supported: true }
const no = { supported: false }
const CASES = [
  ['deepseek', { id: 'x', context_window: 1048576, max_output_tokens: 393216, effort: { supported_levels: ['low', 'high', 'max'], default_level: 'high' } }, { context: 1048576, output: 393216, levels: ['off', 'low', 'high', 'max'] }],
  ['kimi', { id: 'x', context_length: 262144, supports_reasoning: true }, { context: 262144 }],
  ['kimi', { id: 'x', context_length: 8192, supports_reasoning: false }, { context: 8192, levels: [] }],
  ['openrouter', { context_length: 1048576, top_provider: { max_completion_tokens: 943718 }, supported_parameters: ['reasoning'], reasoning: { mandatory: true, supported_efforts: ['max', 'xhigh', 'high', 'medium', 'low'] } }, { context: 1048576, output: 943718, levels: ['low', 'medium', 'high', 'xhigh', 'max'] }],
  ['openrouter', { context_length: 1048576, supported_parameters: ['reasoning'], reasoning: { mandatory: false, supported_efforts: ['high', 'none'] } }, { context: 1048576, levels: ['off', 'high'] }],
  ['openrouter', { context_length: 32000, supported_parameters: ['reasoning'], reasoning: { mandatory: false } }, { context: 32000, levels: ['off', 'on'] }],
  ['openrouter', { context_length: 32000, supported_parameters: ['reasoning'], reasoning: { mandatory: true } }, { context: 32000, levels: [] }],
  ['openrouter', { context_length: 32000, supported_parameters: ['reasoning'], reasoning: { mandatory: true, supported_efforts: null } }, { context: 32000, levels: ['low', 'medium', 'high', 'max'] }],
  ['openrouter', { context_length: 32000, supported_parameters: ['max_tokens'] }, { context: 32000, levels: [] }],
  ['claude', { max_input_tokens: 1000000, max_tokens: 128000, capabilities: { effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: null, max: yes }, thinking: { supported: true, types: { adaptive: yes, disabled: yes } } } }, { context: 1000000, output: 128000, levels: ['off', 'low', 'medium', 'high', 'max'] }],
  ['claude', { max_input_tokens: 1000000, max_tokens: 128000, capabilities: { effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: yes, max: yes }, thinking: { supported: true, types: { adaptive: yes, disabled: no } } } }, { context: 1000000, output: 128000, levels: ['low', 'medium', 'high', 'xhigh', 'max'] }],
  ['claude', { max_input_tokens: 200000, max_tokens: 64000, capabilities: { effort: { supported: false, low: no }, thinking: { supported: true, types: { enabled: yes } } } }, { context: 200000, output: 64000, levels: [] }],
  ['mistral', { max_context_length: 32768, reasoning_efforts: ['none', 'high'], capabilities: { reasoning: true } }, { context: 32768, levels: ['off', 'high'] }],
  ['mistral', { max_context_length: 32768, reasoning_efforts: null, capabilities: { reasoning: true } }, { context: 32768 }],
  ['mistral', { max_context_length: 32768, reasoning_efforts: null, capabilities: { reasoning: false } }, { context: 32768, levels: [] }],
  ['gemini', { inputTokenLimit: 1048576, outputTokenLimit: 65536, thinking: true }, { context: 1048576, output: 65536 }],
  ['custom', { id: 'x', object: 'model', max_model_len: 40960 }, { context: 40960 }], // vLLM
  // Names only.
  ['openai', { id: 'x', object: 'model', created: 1, owned_by: 'openai', shutdown_date: null }, {}],
  ['minimax', { id: 'x', object: 'model', created: 1, owned_by: 'minimax' }, {}],
  // Nonsense is not a number of tokens.
  ['custom', { id: 'x', context_length: 'big', max_tokens: 5, capabilities: ['chat'], reasoning: true, effort: 'high' }, {}]
]
for (const [service, raw, want] of CASES) assert.deepEqual(aboutModel(service, raw), want, `${service} ${JSON.stringify(raw).slice(0, 90)}`)
assert.deepEqual(aboutOllama({ model_info: { 'general.architecture': 'gemma4', 'gemma4.context_length': 131072 }, capabilities: ['completion', 'thinking'], thinking: { values: [false, true], default: true }, parameters: 'temperature 0.7\nnum_ctx 2048' }), { context: 131072, levels: ['off', 'on'], applies: 2048 })
assert.deepEqual(aboutOllama({ model_info: { 'gptoss.context_length': 131072 }, thinking: { values: ['low', 'medium', 'high'] } }), { context: 131072, levels: ['low', 'medium', 'high'], applies: 0 })
assert.deepEqual(aboutOllama({ model_info: {}, capabilities: ['completion'] }), { levels: [], applies: 0 })
assert.deepEqual(aboutLmStudio({ models: [{ key: 'a/b', max_context_length: 262144, loaded_instances: [{ id: 'a/b', config: { context_length: 4096 } }] }] }, 'a/b'), { context: 4096 })
assert.deepEqual([aboutLmStudio({ models: [{ key: 'a/b', max_context_length: 262144, loaded_instances: [] }] }, 'a/b'), aboutLmStudio({}, 'x')], [{ context: 262144 }, {}])

// What is offered.
assert.deepEqual(contextSteps({ context: 128000 }).map((n) => n / 1024), [0, 8, 16, 32, 64])
assert.deepEqual(contextSteps({ context: 131072, applies: 0 }).map((n) => n / 1024), [0, 8, 16, 32, 64, 128])
assert.equal(contextSteps({}).length, 9)
assert.deepEqual([contextLimit(0, { context: 1000 }), contextLimit(8192, { context: 4096 }), contextLimit(0, { context: 131072, applies: 0 }), contextLimit(0, {}), contextLimit(8192, {})], [1000, 4096, 0, 0, 8192])
assert.deepEqual([contextSize('8192'), contextSize(8192), contextSize(-1), contextSize(1.5)], [0, 8192, 0, 0])
assert.deepEqual([8192, 131072, 200000, 1048576, 1050000, 1000000, 128000].map(tokenCount), ['8K', '128K', '200K', '1M', '1M', '1M', '128K'])
assert.deepEqual([levelFor('high', { levels: ['off', 'low'] }), levelFor('low', { levels: ['off', 'low'] }), levelFor('high', {}), levelsFor({ levels: [] })], ['', 'low', 'high', ['']])
// A level the service named goes out as it is, first.
for (const service of ['deepseek', 'openrouter', 'claude', 'mistral', 'ollama', 'hunyuan']) for (const level of ['low', 'medium', 'high', 'xhigh', 'max']) {
  assert.ok(JSON.stringify(thinkingBodies(service, level, { known: true })[0].body).includes(`"${level}"`), `${service} ${level}`)
}

// Within a length: random conversations, never more than fits, the question
// always there, the newest messages first.
assert.equal(cutToTokens('短', 10), '短')
assert.ok(tokensOf('你好 hello') >= tokensAtLeast('你好 hello'))
let seed = 7
const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
const words = (n) => Array.from({ length: n }, (_, i) => (random(9) ? '写字' : random(2) ? 'word ' : i % 3 ? '\n' : '😀')).join('')
for (let round = 0; round < 400; round += 1) {
  const limit = [8192, 16384, 32768, 131072][random(4)]
  const count = random(12)
  const messages = [...Array.from({ length: count * 2 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: words(random(3000)) })), { role: 'user', content: words(random(400) + 1), pictures: random(4) ? [] : [{ id: 'p' }] }]
  const input = { limit, rules: words(random(100)), markdown: words(random(4) ? random(4000) : 60000), selection: random(3) ? '' : words(random(500)), files: Array.from({ length: random(4) }, (_, i) => ({ rel: `f${i}`, text: words(random(9000) + 1) })), pages: Array.from({ length: random(5) }, () => ({ bytes: 1 })), messages }
  const out = fitQuestion(input)
  const total = tokensOf(out.markdown) + tokensOf(out.selection) + out.files.reduce((sum, file) => sum + tokensOf(file.text), 0) + out.messages.reduce((sum, message) => sum + tokensOf(message.content) + (message.pictures?.length || 0) * 1500, 0) + out.pages.length * 1500 + tokensOf(input.rules)
  assert.ok(total <= limit * 0.75, `${round}: ${total} of ${limit}`)
  assert.equal(out.messages.at(-1), messages.at(-1))
  assert.equal(out.messages[0].role, 'user')
  assert.deepEqual(out.messages, messages.slice(-out.messages.length))
  assert.equal(out.left.messages, messages.length - out.messages.length)
  assert.ok(input.markdown.startsWith(out.markdown) && (out.left.document === null) === (out.markdown === input.markdown))
  assert.equal(out.left.files.length, input.files.filter((file) => out.files.find((each) => each.rel === file.rel)?.text !== file.text).length)
}
const all = { markdown: 'x', selection: '', files: [], pages: [], messages: [{ role: 'user', content: '问' }] }
assert.equal(fitQuestion(all).messages, all.messages)

// Against local servers.
const seen = []
let show = { model_info: { 'q.context_length': 40960 }, capabilities: ['completion', 'thinking'], thinking: { values: [false, true] }, parameters: '' }
let list = { data: [] }
let refuse = false
const server = createServer(async (req, res) => {
  let body = ''
  for await (const part of req) body += part
  seen.push({ url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null })
  const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
  if (req.url === '/api/show') return show ? json(200, show) : json(404, { error: 'no' })
  if (req.url === '/api/chat') {
    if (refuse && seen.at(-1).body.think !== undefined) return json(400, { error: '"q" does not support thinking' })
    res.writeHead(200, { 'content-type': 'application/x-ndjson' })
    const bytes = Buffer.from([{ message: { role: 'assistant', content: '', thinking: '想' }, done: false }, { message: { content: '你' }, done: false }, { message: { content: '好' }, done: false }, { message: { content: '' }, done: true, done_reason: 'length' }].map((line) => JSON.stringify(line)).join('\n'))
    for (const byte of bytes) res.write(Buffer.from([byte]))
    return res.end()
  }
  if (req.url.startsWith('/v1beta/models')) return json(200, { models: [{ name: 'models/g', inputTokenLimit: 1048576, thinking: false }] })
  if (req.url === '/api/v1/models') return json(200, { models: [{ key: 'lm', max_context_length: 262144, loaded_instances: [{ id: 'lm', config: { context_length: 8192 } }] }] })
  // Claude: one model, as documented for GET /v1/models/{model_id}.
  if (req.url === '/v1/models/claude-haiku-5-5') return json(200, { type: 'model', id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', lifecycle: 'active', line: 'haiku', max_input_tokens: 1000000, max_tokens: 128000, capabilities: { effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true }, xhigh: { supported: true }, max: { supported: true } }, thinking: { supported: true, types: { adaptive: { supported: true }, disabled: { supported: true }, enabled: { supported: false } } } } })
  if (req.url === '/v1/models/claude-gone') return json(404, { type: 'error', error: { type: 'not_found_error', message: 'model: claude-gone' } })
  if (req.url === '/v1/models') return json(list ? 200 : 500, list || {})
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: '好' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const dir = await mkdtemp(join(tmpdir(), 'hm-about-'))
const safeStorage = { isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (text) => Buffer.from(text), decryptStringAsync: async (buffer) => ({ result: buffer.toString() }) }
const service = createAiService({ getUserDataPath: () => dir, safeStorage, request: fetch })
const ask = async (payload, text = '你好') => ({ ...(await service.run('r', { messages: [{ role: 'user', content: text, pictures: [{ type: 'image/png', data: 'QUJD' }] }], system: '规则', ...payload }, () => {})), at: seen.at(-1) })
try {
  const ollama = (await service.save({ service: 'ollama', baseUrl: `${base}/v1`, model: 'q' })).items.at(-1)
  assert.deepEqual(await service.about({ id: ollama.id }), { context: 40960, levels: ['off', 'on'], applies: 0 })
  const asked = seen.length
  await service.about({ id: ollama.id }); assert.equal(seen.length, asked, 'asked once')
  // Nothing chosen: as before.
  assert.equal((await ask({ serviceId: ollama.id })).at.url, '/v1/chat/completions')
  let result = await ask({ serviceId: ollama.id, context: 16384, thinking: 'off' })
  assert.deepEqual([result.ok, result.text, result.truncated, result.at.url], [true, '你好', true, '/api/chat'])
  assert.deepEqual(result.at.body, { model: 'q', stream: true, options: { num_ctx: 16384 }, messages: [{ role: 'system', content: '规则' }, { role: 'user', content: '你好', images: ['QUJD'] }], think: false })
  assert.equal((await ask({ serviceId: ollama.id, context: 1048576 })).at.body.options.num_ctx, 40960, 'never more than the model holds')
  // A level it does not have is not sent.
  assert.equal((await ask({ serviceId: ollama.id, context: 16384, thinking: 'high' })).at.body.think, undefined)
  // What cannot fit is refused here: Ollama would drop the beginning.
  result = await ask({ serviceId: ollama.id, context: 8192 }, '字'.repeat(20000))
  assert.deepEqual([result.ok, result.code, result.at.body.messages.at(-1).content], [false, 'too-long', '你好'])
  // Saved with the service: the rewrite sends no choice of its own.
  await service.save({ id: ollama.id, context: 32768 })
  assert.equal((await ask({ serviceId: ollama.id })).at.body.options.num_ctx, 32768)
  assert.equal((await service.save({ id: ollama.id, model: 'q2' })).items.at(-1).context, 32768)
  // An older Ollama says nothing about levels: tried, then without.
  show = { model_info: {} }; refuse = true
  result = await ask({ serviceId: ollama.id, model: 'old', thinking: 'high' })
  assert.deepEqual([result.ok, result.thinking, result.at.body.think], [true, 'own', undefined])

  const lm = (await service.save({ service: 'lmstudio', baseUrl: `${base}/v1`, model: 'lm' })).items.at(-1)
  assert.deepEqual(await service.about({ id: lm.id }), { context: 8192 })
  assert.equal((await ask({ serviceId: lm.id, thinking: 'high' })).at.body.reasoning_effort, undefined)

  const gemini = (await service.save({ service: 'gemini', baseUrl: `${base}/v1beta/openai`, model: 'g', key: 'k1' })).items.at(-1)
  assert.deepEqual(await service.about({ id: gemini.id }), { context: 1048576, levels: [] })
  assert.deepEqual([seen.at(-1).headers['x-goog-api-key'], seen.at(-1).url.includes('k1')], ['k1', false], 'never in the address')

  list = { data: [{ id: 'd1', context_window: 1000000, effort: { supported_levels: ['high', 'max'] } }, { id: 'd2', context_window: 64000 }] }
  const deep = (await service.save({ service: 'deepseek', baseUrl: `${base}/v1`, model: 'd1', key: 'k' })).items.at(-1)
  assert.deepEqual(await service.about({ id: deep.id }), { context: 1000000, levels: ['off', 'high', 'max'] })
  const before = seen.length
  assert.deepEqual(await service.about({ id: deep.id, model: 'd2' }), { context: 64000 })
  assert.equal(seen.length, before, 'one list tells about all of them')
  assert.deepEqual((await ask({ serviceId: deep.id, thinking: 'max' })).at.body.reasoning_effort, 'max')
  assert.equal((await ask({ serviceId: deep.id, thinking: 'medium' })).at.body.reasoning_effort, undefined)

  // A service that does not answer, or not with a list: nothing known, no error.
  list = null
  const other = (await service.save({ service: 'custom', baseUrl: `${base}/v1`, model: 'z' })).items.at(-1)
  assert.deepEqual(await service.about({ id: other.id }), { failed: true })
  assert.equal((await ask({ serviceId: other.id })).ok, true)
  const claude = (await service.save({ service: 'claude', baseUrl: base, model: 'claude-haiku-5-5', key: 'k' })).items.at(-1)
  assert.deepEqual(await service.about({ id: claude.id }), { context: 1000000, output: 128000, levels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'] })
  assert.deepEqual(await service.about({ id: claude.id, model: 'claude-gone' }), {}, 'answered, and says nothing')
  // … and one that could not be asked is another thing, asked again on demand.
  const away = (await service.save({ service: 'custom', baseUrl: 'http://127.0.0.1:9/v1', model: 'z' })).items.at(-1)
  assert.deepEqual(await service.about({ id: away.id }), { failed: true })
  console.log(`PASS AI model settings: ${CASES.length} kinds of answer, 400 conversations within a length, Ollama's own address`)
} finally {
  server.closeAllConnections(); server.close()
  await rm(dir, { recursive: true, force: true })
}
