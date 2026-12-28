// A stand-in for an OpenAI-compatible AI service on this computer.
// `answers`: text → what to answer, matched against the last user message.
import { createServer } from 'node:http'

export async function startMockAi({ key = 'sk-good' } = {}) {
  const requests = []
  const state = { answer: () => '好', delay: 0, thoughts: '', refuse: null }
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    const json = body ? JSON.parse(body) : null
    requests.push({ url: req.url, auth: req.headers.authorization, body: json })
    if (req.headers.authorization !== `Bearer ${key}`) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Incorrect API key' } }))
      return
    }
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'mock-large' }, { id: 'mock-small' }, { id: 'mock-embedding-1' }, { id: 'mock-image-1' }] }))
      return
    }
    if (state.refuse) {
      res.writeHead(state.refuse.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: state.refuse.message } }))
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
    res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { requests, state, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => { server.closeAllConnections(); server.close() } }
}
