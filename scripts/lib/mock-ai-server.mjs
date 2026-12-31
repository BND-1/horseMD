// A stand-in for an OpenAI-compatible AI service on this computer.
// `answers`: text → what to answer, matched against the last user message.
import { createServer } from 'node:http'

export async function startMockAi({ key = 'sk-good' } = {}) {
  const requests = []
  const state = { answer: () => '好', delay: 0, thoughts: '', refuse: null, badKey: false, models: null, limit: 0, count: (json) => Math.round(JSON.stringify(json.messages).length * 0.6) }
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    const json = body ? JSON.parse(body) : null
    requests.push({ url: req.url, auth: req.headers.authorization, body: json })
    if (state.badKey || req.headers.authorization !== `Bearer ${key}`) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Incorrect API key' } }))
      return
    }
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: state.models || [{ id: 'mock-large' }, { id: 'mock-small' }, { id: 'mock-embedding-1' }, { id: 'mock-image-1' }, { id: 'mock-painter', output_modalities: ['image'] }] }))
      return
    }
    if (state.refuse) {
      res.writeHead(state.refuse.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: state.refuse.message } }))
      return
    }
    // Holds no more than that, and says so as OpenAI does.
    if (state.limit && state.count(json) > state.limit) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: `This model's maximum context length is ${state.limit} tokens.` } }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const answer = state.answer(json.messages.at(-1).content, json)
    for (const piece of state.thoughts.match(/[^]{1,6}/g) || []) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: piece } }] })}\n\n`)
      if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay))
    }
    for (const piece of answer.match(/[^]{1,6}/g) || []) {
      if (res.destroyed) return
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`)
      if (state.delay) await new Promise((resolve) => setTimeout(resolve, state.delay))
    }
    res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n${json.stream_options?.include_usage && state.count ? `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: state.count(json), completion_tokens: answer.length } })}\n\n` : ''}data: [DONE]\n\n`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { requests, state, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => { server.closeAllConnections(); server.close() } }
}
