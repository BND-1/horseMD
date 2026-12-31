// Compacting a conversation and counting its context (lib/assistant/compact.js,
// the counting in main/ai/ai-service.js), without a window.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cutTalk, inForce, planCompact, ratioOf, summarize, usageNow } from '../src/renderer/src/lib/assistant/compact.js'
import { createAiService } from '../src/main/ai/ai-service.js'
import { tokensOf } from '../src/shared/ai/tokens.js'

const user = (n) => ({ role: 'user', text: '问'.repeat(n) })
const answer = (n) => ({ role: 'assistant', text: '答'.repeat(n) })
const talk = [user(10), answer(90), user(20), answer(180), user(5), answer(95)]

// The last exchange stays, more of them where there is room; whole exchanges.
assert.equal(cutTalk(talk, 0), 4)
assert.equal(cutTalk(talk, 0, { keep: 299 }), 4)
assert.equal(cutTalk(talk, 0, { keep: 300 }), 2)
assert.equal(cutTalk(talk, 0, { keep: 9999 }), 0)
assert.equal(cutTalk(talk, 4), 4)
assert.equal(cutTalk(talk, 0, { most: 99 }), 6, 'an exchange that takes too much alone goes too')
assert.equal(planCompact(talk.slice(0, 2), []), null)
assert.deepEqual(planCompact(talk, []), { from: 0, upto: 4, before: '', tokens: 300 })
assert.equal(planCompact(talk, [{ upto: 4, text: '短' }]), null)
assert.equal(planCompact(talk, [], { auto: true, limit: 100_000 }), null, 'too little to be worth a request')
// By itself: 15 % of the context stays word for word.
assert.equal(planCompact([user(100), answer(900), user(100), answer(900), user(100), answer(900)], [], { auto: true, limit: 10_000 }).upto, 4)
// A question changed above a summary takes it out of force.
const compacts = [{ upto: 2, text: '一' }, { upto: 4, text: '一二' }]
assert.deepEqual([6, 4, 3, 1].map((n) => inForce(compacts, n)?.upto), [4, 4, 2, undefined])
assert.equal(inForce(undefined, 5), null)

// Every character of the talk reaches the model, in as many parts as it takes,
// each with the summary so far; one too long for the model is made smaller.
for (const [limit, holds] of [[0, 3000], [0, 1400], [4096, Infinity], [8192, 2000]]) {
  const seen = []
  const list = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `第${i}句\n${String.fromCharCode(0x4e00 + i).repeat(200)}` }))
  const result = await summarize({
    messages: list, before: '更早', limit, instruction: '留下要点', focus: '标题',
    run: async ({ system, content }) => {
      if (tokensOf(system + content) > holds) return { ok: false, code: 'too-long' }
      if (limit) assert.ok(tokensOf(system + content) < limit, 'fits the model')
      assert.match(content, /^要求：留下要点\n\n这次特别要留下：标题\n\n<earlier>\n/)
      seen.push(/<talk>\n([^]*)\n<\/talk>$/.exec(content)[1])
      return { ok: true, text: ` <summary>\n摘要${seen.length}\n</summary>` }
    }
  })
  assert.deepEqual(result, { ok: true, text: `摘要${seen.length}` })
  const all = seen.join('').replace(/\s/g, '')
  assert.equal(all, list.map((m) => `【${m.role === 'user' ? '用户' : 'AI'}】${m.text}`).join('').replace(/\s/g, ''), `${limit} ${holds}: nothing lost, nothing twice`)
}
for (const said of [{ ok: false, code: 'auth', detail: 'x' }, { ok: false, code: 'canceled' }, { ok: true, text: ' ' }, { ok: false, code: 'too-long' }]) {
  let asked = 0
  const result = await summarize({ messages: talk, instruction: 'x', run: async () => { asked += 1; assert.ok(asked < 40); return said } })
  assert.equal(result.ok, false)
}

// A summary is shorter than what it is for, however much the model holds; one
// that got longer than asked keeps its end.
for (const [n, limit, most] of [[30, 1_048_576, 100], [600, 1_048_576, 410], [600, 0, 410], [60_000, 1_048_576, 2500], [600, 8192, 410], [6000, 8192, 819]]) {
  let words = 0
  const long = '记'.repeat(most + 60) + '末尾'
  const { text } = await summarize({ messages: [user(n), answer(n)], limit, instruction: 'x', run: async ({ system }) => { words = Number(/不超过 (\d+) 字/.exec(system)[1]); return { ok: true, text: long } } })
  assert.ok(words <= most && words >= Math.min(most, 100), `${n} ${limit}: ${words}`)
  assert.ok(text.endsWith('末尾'))
}

// What the context holds now: the service's own count, shared out over the
// parts, with the answer that came and with a summary instead of what it is for.
const parts = { other: 700, document: 1000, files: 0, talk: 300 }
const counted = [...talk.slice(0, 5), { ...answer(95), used: { model: 'm', input: 1000, parts } }]
assert.equal(ratioOf({ input: 1000, parts }), 0.5)
assert.equal(ratioOf({ input: 10, parts }), 0, 'Ollama left out what it still had')
assert.deepEqual(usageNow(counted, []), { total: 350 + 500 + 200, parts: { other: 350, document: 500, files: 0, talk: 200 }, exact: true })
assert.equal(usageNow(counted, [{ upto: 4, text: '摘'.repeat(20) }]).parts.talk, 60)
assert.equal(usageNow([...talk.slice(0, 5), { ...answer(95), used: { model: 'm', input: 0, parts } }], []).exact, false)
assert.equal(usageNow(talk, []), null)

// The service's count, as each one tells it; one that does not know the wish is
// asked without it from then on.
const seen = []
let how = 'last'
const server = createServer(async (req, res) => {
  let body = ''
  for await (const part of req) body += part
  const json = JSON.parse(body)
  seen.push(json)
  if (how === 'unknown' && json.stream_options) { res.writeHead(422, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'extra fields not permitted' } })); return }
  if (how === 'wrong') { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'bad temperature' } })); return }
  if (how === 'kimi') { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'Invalid request: Your request exceeded model token limit: 8192' } })); return }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const event = (value) => res.write(`data: ${JSON.stringify(value)}\n\n`)
  const usage = { prompt_tokens: 120, completion_tokens: 7 }
  event({ choices: [{ delta: { content: '好' } }], usage: how === 'every' ? { prompt_tokens: 120, completion_tokens: 1 } : null })
  event({ choices: [{ delta: {}, finish_reason: 'stop', ...(how === 'choice' ? { usage } : {}) }], ...(how === 'every' ? { usage } : {}) })
  if (how === 'last') event({ choices: [], usage })
  res.end('data: [DONE]\n\n')
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const root = await mkdtemp(join(tmpdir(), 'hm-compact-'))
try {
  const service = createAiService({ getUserDataPath: () => root, safeStorage: { isEncryptionAvailable: () => true, encryptString: (v) => Buffer.from(v), decryptString: (v) => v.toString() }, request: fetch })
  const base = `http://127.0.0.1:${server.address().port}/v1`
  const save = async (path, id = 'custom') => (await service.save({ service: id, baseUrl: base + path, model: 'm', key: 'k' })).items.at(-1).id
  const ask = (serviceId) => service.run(crypto.randomUUID(), { serviceId, messages: [{ role: 'user', content: '问' }] }, () => {})
  const one = await save('')
  for (how of ['last', 'every', 'choice']) assert.deepEqual((await ask(one)).used, { input: 120, output: 7 }, how)
  assert.deepEqual(seen.at(-1).stream_options, { include_usage: true })
  how = 'kimi'
  assert.equal((await ask(one)).code, 'too-long')
  how = 'wrong'
  let before = seen.length
  assert.equal((await ask(one)).code, 'rejected')
  assert.equal(seen.length, before + 1, 'known to take it: not asked twice')
  how = 'unknown'
  const two = await save('/other')
  before = seen.length
  let result = await ask(two)
  assert.deepEqual([result.ok, result.text, result.used, seen.length], [true, '好', null, before + 2])
  result = await ask(two)
  assert.deepEqual([result.ok, seen.length, seen.at(-1).stream_options], [true, before + 3, undefined])
  how = 'choice'
  assert.deepEqual((await ask(await save('/mistral', 'mistral'))).used, { input: 120, output: 7 })
  assert.equal(seen.at(-1).stream_options, undefined, 'Mistral does not know the field')
} finally { server.close(); await rm(root, { recursive: true, force: true }) }
console.log('chat compact: ok')
