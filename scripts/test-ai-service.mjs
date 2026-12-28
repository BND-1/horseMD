// AI services in the main process against local servers: both protocols,
// stop, silence, errors, and where a key may go (src/main/ai/ai-service.js).
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAiService, refusesPictures } from '../src/main/ai/ai-service.js'

const seen = []
let mode = 'ok'
const chunk = (content, extra = {}) => `data: ${JSON.stringify({ choices: [{ delta: { content, ...extra } }] })}\n\n`
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const server = createServer(async (req, res) => {
  let body = ''
  for await (const part of req) body += part
  seen.push({ url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null })
  const json = (status, value, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(value)) }
  if (mode === 'redirect') { res.writeHead(307, { location: 'http://127.0.0.1:9/steal' }); res.end(); return }
  if (typeof mode === 'number') { json(mode, { error: { message: mode === 400 ? "maximum context length is 8192" : `status ${mode}` } }); return }
  if (mode === 'badkey') { json(400, [{ error: { code: 400, message: 'Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }]); return }
  if (mode === 'dated') { json(200, { data: [{ id: 'models/old', created: 1 }, { id: 'models/new', created: 2 }, { id: 'models/new', created: 2 }] }); return }
  if (req.url.startsWith('/v1/models')) { json(200, { data: [{ id: 'm1', type: 'model', display_name: 'M1', created_at: '2026-01-01T00:00:00Z' }, { id: 'm2', type: 'model', display_name: 'M2', created_at: '2026-01-01T00:00:00Z' }], has_more: false, first_id: 'm1', last_id: 'm2' }); return }
  if (mode === 'html') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<h1>router</h1>'); return }
  if (mode === 'plain') { json(200, { choices: [{ message: { content: '整段' }, finish_reason: 'length' }] }); return }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  if (req.url === '/v1/messages') {
    const send = (type, value) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`)
    send('message_start', { message: { id: 'x', type: 'message', role: 'assistant', model: 'm1', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } })
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    for (const text of ['你', '好']) send('content_block_delta', { index: 0, delta: { type: 'text_delta', text } })
    send('content_block_stop', { index: 0 })
    send('message_delta', { delta: { stop_reason: mode === 'refusal' ? 'refusal' : 'end_turn' }, usage: { output_tokens: 3 } })
    send('message_stop', {})
    res.end()
    return
  }
  if (mode === 'silent') { res.write(chunk('半')); return }
  res.write(chunk('', { reasoning_content: '想' }))
  res.write(chunk('<think>别给用户看</think>\n\n你'))
  if (mode === 'slow') for (let i = 0; i < 100 && !res.destroyed; i += 1) { res.write(chunk('慢')); await wait(20) }
  const bytes = Buffer.from(`${chunk('好')}data: [DONE]\n\n`)
  for (const byte of bytes) res.write(Buffer.from([byte])) // Chinese cut mid-character
  res.end()
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const dir = await mkdtemp(join(tmpdir(), 'hm-ai-'))
// A key on this computer must never be picked up by itself.
process.env.ANTHROPIC_API_KEY = 'from-the-environment'
const safeStorage = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (text) => Buffer.from(text).map((byte) => byte ^ 0x5a),
  decryptStringAsync: async (buffer) => ({ result: Buffer.from(buffer.map((byte) => byte ^ 0x5a)).toString() })
}
const traces = []
const service = createAiService({ getUserDataPath: () => dir, safeStorage, request: fetch, idleMs: 300, trace: (step, extra) => traces.push(extra) })
const code = (promise) => promise.then(() => 'ok', (error) => error.code)
const ask = async (payload = {}, id = 'r') => {
  let text = ''
  let thinking = 0
  const result = await service.run(id, { messages: [{ role: 'user', content: '你好' }], ...payload }, (part) => { if (part.type === 'text') text += part.text; else thinking += 1 })
  assert.equal(result.text, text, 'the result carries the whole answer')
  return { ...result, text, thinking }
}
try {
  assert.deepEqual(await service.list(), { defaultId: null, items: [] })
  assert.equal((await ask()).code, 'no-service')
  assert.equal(await code(service.save({ service: 'deepseek', model: 'x' })), 'no-key')
  assert.equal(await code(service.save({ service: 'custom', baseUrl: 'http://api.example.com', model: 'x' })), 'http-public')
  assert.equal(await code(service.save({ service: 'custom', baseUrl: `${base}/v1`, key: 'k' })), 'no-model')
  assert.deepEqual(await service.models({ service: 'custom', baseUrl: `${base}/v1` }), ['m1', 'm2'])
  mode = 'dated' // Gemini's prefix; newest first
  assert.deepEqual(await service.models({ service: 'custom', baseUrl: `${base}/v1` }), ['new', 'old'])
  mode = 'badkey' // Gemini and Grok say 400 to a wrong key
  assert.equal(await code(service.models({ service: 'custom', baseUrl: `${base}/v1`, key: 'x' })), 'auth')
  assert.equal(await service.models({ service: 'custom', baseUrl: `${base}/v1`, key: 'x' }).catch((error) => error.detail), 'Please pass a valid API key.')
  mode = 'ok'

  let list = await service.save({ service: 'custom', baseUrl: `${base}/v1/`, model: 'm1', key: 'sk-secret' })
  const first = list.items[0]
  assert.equal(list.defaultId, first.id)
  assert.equal(first.hasKey, true)
  assert.ok(!JSON.stringify(list).includes('sk-secret'))
  for (const file of ['services.json', 'credentials.json']) assert.ok(!(await readFile(join(dir, 'ai', file), 'utf8')).includes('sk-secret'), file)

  let answer = await ask({ system: '文档', messages: [{ role: 'assistant', content: '丢掉' }, { role: 'user', content: 'a' }, { role: 'user', content: 'b' }] })
  assert.deepEqual([answer.ok, answer.text, answer.truncated], [true, '你好', false])
  assert.ok(answer.thinking >= 1)
  assert.equal(seen.at(-1).headers.authorization, 'Bearer sk-secret')
  assert.deepEqual(seen.at(-1).body.messages, [{ role: 'system', content: '文档' }, { role: 'user', content: 'a\n\nb' }])
  mode = 'plain'
  answer = await ask()
  assert.deepEqual([answer.text, answer.truncated], ['整段', true])

  for (const [status, want] of [[401, 'auth'], [402, 'quota'], [404, 'model'], [429, 'rate-limit'], [500, 'server'], [400, 'too-long']]) {
    mode = status
    answer = await ask()
    assert.deepEqual([answer.ok, answer.code], [false, want])
  }
  mode = 'html'
  assert.equal((await ask()).code, 'not-ai')
  mode = 'redirect'
  assert.equal((await ask()).code, 'network')
  mode = 'silent'
  answer = await ask()
  assert.deepEqual([answer.code, answer.text], ['timeout', '半'])
  mode = 'slow'
  const slow = ask({}, 'slow')
  await wait(120)
  service.cancel('slow')
  answer = await slow
  assert.equal(answer.code, 'canceled')
  assert.ok(answer.text.startsWith('你慢'))
  mode = 'ok'

  // The saved key goes only to the host it was saved for.
  const before = seen.length
  assert.equal(await code(service.models({ id: first.id, baseUrl: 'http://127.0.0.1:1/v1' })), 'key-again')
  assert.equal(await code(service.save({ id: first.id, baseUrl: 'https://evil.example', model: 'm1' })), 'key-again')
  assert.equal(seen.length, before)
  list = await service.save({ id: first.id, service: 'custom', baseUrl: `${base}/v1`, model: 'm2', name: '我的' })
  assert.deepEqual([list.items.length, list.items[0].name, list.items[0].model, list.items[0].hasKey], [1, '我的', 'm2', true])

  list = await service.save({ service: 'claude', baseUrl: base, model: 'claude-x', key: 'sk-ant' })
  const claude = list.items[1]
  answer = await ask({ serviceId: claude.id, system: '文档' })
  assert.deepEqual([answer.ok, answer.text], [true, '你好'])
  assert.equal(seen.at(-1).headers.authorization, 'Bearer sk-ant')
  assert.ok(!JSON.stringify(seen.at(-1).headers).includes('from-the-environment'))
  assert.equal(seen.at(-1).body.system[0].text, '文档')
  assert.deepEqual(await service.models({ id: claude.id }), ['m1', 'm2'])
  // Pictures come before the text; a message without any stays as it was.
  const eye = { type: 'image/png', data: 'QUJD' }
  const seeing = [{ role: 'user', content: '', pictures: [eye] }, { role: 'assistant', content: '猫' }, { role: 'user', content: '几只', pictures: [eye, eye] }]
  await ask({ serviceId: claude.id, messages: seeing })
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } }
  assert.deepEqual(seen.at(-1).body.messages.map((message) => message.content), [[image], '猫', [image, image, { type: 'text', text: '几只' }]])
  await ask({ serviceId: first.id, messages: seeing })
  const url = { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }
  assert.deepEqual(seen.at(-1).body.messages.map((message) => message.content), [[url], '猫', [url, url, { type: 'text', text: '几只' }]])
  for (const [text, want] of [
    ['messages[1]: unknown variant `image_url`, expected `text`', true], ['No endpoints found that support image input', true], ['this model does not support vision', true],
    ['当前模型不支持图片输入', true], ['messages.content must be a string', true], ['image dimensions exceed max allowed size', false], ['Could not process image', false], ['maximum context length is 8192', false]
  ]) assert.equal(refusesPictures('rejected', text), want, text)
  assert.equal(refusesPictures('auth', 'no image'), false)
  mode = 'refusal'
  assert.equal((await ask({ serviceId: claude.id })).code, 'refusal')
  mode = 401
  assert.equal((await ask({ serviceId: claude.id })).code, 'auth')
  mode = 'ok'

  list = await service.setDefault(claude.id)
  assert.equal(list.defaultId, claude.id)
  list = await service.remove(claude.id)
  assert.equal(list.defaultId, first.id)
  assert.ok(!(await readFile(join(dir, 'ai', 'credentials.json'), 'utf8')).includes(claude.id))
  assert.ok(!/sk-|你好|127\.0/.test(JSON.stringify(traces)))
  console.log(`ai service: ok (${seen.length} requests)`)
} finally {
  server.closeAllConnections()
  server.close()
  await rm(dir, { recursive: true, force: true })
}
