// AI services in the main process (docs/ai-and-agent-prd.md §5, §8.4).
// The renderer sends messages and gets text; keys never leave this process:
// the list says only that one is saved. Keys are encrypted by the system
// (CredentialStore, its own file under userData/ai).
import fs from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import { CredentialStore } from '../sync/credential-store.js'
import { aiServiceById, checkAiBaseUrl, writesText } from '../../shared/ai/services.js'
import { thinkingBodies, thinkingLevel } from '../../shared/ai/thinking.js'
import { aboutLmStudio, aboutModel, aboutOllama, contextSize, levelFor } from '../../shared/ai/model-about.js'
import { lineReader, tokensAtLeast } from '../../shared/ai/tokens.js'
import { createSseReader, createThinkFilter } from '../../shared/ai/stream.js'

// Nothing at all from the service for this long: give up. Long, because a
// local model may first be loaded from disk and a large one may think.
const IDLE_MS = 180_000
const MAX_CHARS = 1_000_000
const MAX_TOKENS = 16_000
// Thoughts count as answer: room for both, and time without a word.
const DEEP = { high: { tokens: 32_000, wait: 3 }, xhigh: { tokens: 64_000, wait: 5 }, max: { tokens: 64_000, wait: 5 } }

export class AiError extends Error {
  constructor(code, detail = '') {
    super(code)
    this.code = code
    this.detail = String(detail || '').replace(/\s+/g, ' ').trim().slice(0, 300)
  }
}

// A model that takes text only says so in many ways, some services with 500.
const PICTURE = 'image|vision|visual|multi-?modal|picture|图片|图像|视觉|多模态'
const NO = "not|n't|\\bno\\b|without|only|unknown|unsupported|missing|invalid|不支持|不能|无法|仅支持|不接受"
const NO_PICTURES = new RegExp(`(${NO}).{0,100}(${PICTURE})|(${PICTURE}).{0,100}(${NO})|unknown variant|(content|expected).{0,60}(must be|to be|expected|a|valid) string`, 'i')
const PICTURE_ITSELF = /too (large|big|small)|exceed|dimension|resolution|corrupt|could not process|decode|download|过大|太大|超过|尺寸/i
export const refusesPictures = (code, text) => (code === 'rejected' || code === 'model' || code === 'server') && NO_PICTURES.test(text) && !PICTURE_ITSELF.test(text)

// The depth of thinking is what it did not take (or it says nothing about why).
const refusesThinking = ({ code, detail }) => (code === 'rejected' && !refusesPictures(code, detail)) || ((code === 'server' || code === 'model') && /think|reason|effort|思考|推理/i.test(detail))

const codeForStatus = (status, text) => {
  if (status === 402 || /insufficient|balance|quota|余额|欠费/i.test(text)) return 'quota'
  // Gemini and Grok answer a wrong key with 400.
  if (status === 401 || status === 403 || (status === 400 && /api[ _-]?key/i.test(text))) return 'auth'
  if (status === 429) return 'rate-limit'
  if (/context.{0,20}length|too long|maximum context|too many tokens|exceed.{0,40}token|token.{0,40}exceed|input length|超长/i.test(text)) return 'too-long'
  if (status === 404 || /model.{0,40}(not found|not exist)|模型不存在/i.test(text)) return 'model'
  if (status >= 500) return 'server'
  return 'rejected'
}

// What the service counted: { input, output }, or null.
const countOf = (input, output) => (Number(input) > 0 ? { input: Number(input), output: Number(output) || 0 } : null)
// Services that count without being asked; Mistral does not know the field.
const COUNTS_ALONE = ['mistral', 'openrouter']

const errorText = (body) => {
  try {
    const parsed = JSON.parse(body)
    const json = Array.isArray(parsed) ? parsed[0] : parsed
    if (typeof json?.detail === 'string') return json.detail
    return json?.error?.message || (typeof json?.error === 'string' ? json.error : '') || json?.message || body
  } catch { return body }
}

const cleanMessages = (messages) => {
  const out = []
  for (const message of Array.isArray(messages) ? messages : []) {
    const content = String(message?.content || '')
    const role = message?.role === 'assistant' ? 'assistant' : 'user'
    const pictures = role === 'user' && Array.isArray(message?.pictures) ? message.pictures : []
    if (!content.trim() && !pictures.length) continue
    const before = out[out.length - 1]
    // A stopped or failed answer leaves two questions in a row.
    if (before?.role === role) {
      before.content += `\n\n${content}`
      before.pictures = [...before.pictures, ...pictures]
    } else out.push({ role, content, pictures })
  }
  while (out[0]?.role === 'assistant') out.shift()
  return out
}

// `pictures`: [{ type, data }], base64. A message without any stays a plain
// string: not every service takes a list of parts.
const openAiMessage = ({ role, content, pictures }) => ({
  role,
  content: pictures.length ? [...pictures.map(({ type, data }) => ({ type: 'image_url', image_url: { url: `data:${type};base64,${data}` } })), ...(content.trim() ? [{ type: 'text', text: content }] : [])] : content
})
const claudeMessage = ({ role, content, pictures }) => ({
  role,
  content: pictures.length ? [...pictures.map(({ type, data }) => ({ type: 'image', source: { type: 'base64', media_type: type, data } })), ...(content.trim() ? [{ type: 'text', text: content }] : [])] : content
})

export function createAiService({ getUserDataPath, safeStorage, request, trace = () => {}, idleMs = IDLE_MS }) {
  const configPath = () => join(getUserDataPath(), 'ai', 'services.json')
  let store = null
  const keys = () => (store ??= new CredentialStore({ userDataPath: getUserDataPath(), safeStorage, folder: 'ai', purpose: 'AI 服务' }))
  const running = new Map()
  let queue = Promise.resolve()
  // One change of the file at a time.
  const exclusive = (run) => {
    const result = queue.then(run, run)
    queue = result.catch(() => {})
    return result
  }

  const read = async () => {
    try {
      const raw = JSON.parse(await fs.readFile(configPath(), 'utf8'))
      const items = (Array.isArray(raw?.items) ? raw.items : []).filter((item) => item?.id && aiServiceById(item.service) && checkAiBaseUrl(item.baseUrl).ok)
      return { items, defaultId: items.some((item) => item.id === raw.defaultId) ? raw.defaultId : items[0]?.id || null }
    } catch (error) {
      if (error?.code === 'ENOENT') return { items: [], defaultId: null }
      throw new AiError('config', error?.message)
    }
  }
  const write = async (config) => {
    const path = configPath()
    await fs.mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
    await fs.writeFile(temp, JSON.stringify({ version: 1, ...config }, null, 2) + '\n', { mode: 0o600 })
    await fs.rename(temp, path)
  }

  const list = async () => {
    const config = await read()
    return {
      defaultId: config.defaultId,
      items: config.items.map((item) => {
        const { host, local, insecure } = checkAiBaseUrl(item.baseUrl)
        return { ...item, hasKey: Boolean(item.hasKey), host, local, insecure }
      })
    }
  }

  // A form (or a saved service) as something a request can be sent to. A saved
  // key goes only to the address it was saved for: with another host the key
  // has to be typed again.
  const resolve = async (draft) => {
    const saved = draft?.id ? (await read()).items.find((item) => item.id === draft.id) : null
    if (draft?.id && !saved) throw new AiError('not-found')
    const service = aiServiceById(draft?.service || saved?.service)
    if (!service) throw new AiError('not-found')
    const checked = checkAiBaseUrl(draft?.baseUrl || saved?.baseUrl || service.baseUrl)
    if (!checked.ok) throw new AiError(checked.error)
    let key = String(draft?.key || '').trim()
    if (!key && saved?.hasKey) {
      if (checkAiBaseUrl(saved.baseUrl).host !== checked.host) throw new AiError('key-again')
      key = (await keys().get(saved.id))?.key || ''
    }
    if (!key && service.key) throw new AiError('no-key')
    return { service, protocol: service.protocol, baseUrl: checked.url, model: String(draft?.model || saved?.model || '').trim(), thinking: thinkingLevel(draft?.thinking ?? saved?.thinking), context: contextSize(draft?.context ?? saved?.context), key }
  }

  const save = (draft) => exclusive(async () => {
    const target = await resolve(draft)
    if (!target.model) throw new AiError('no-model')
    const config = await read()
    const id = draft.id || randomUUID()
    const typed = String(draft.key || '').trim()
    const old = config.items.find((item) => item.id === id)
    if (typed) await keys().set(id, { key: typed })
    const item = {
      id,
      service: target.service.id,
      name: String(draft.name || '').trim().slice(0, 60) || target.service.name || checkAiBaseUrl(target.baseUrl).host,
      baseUrl: target.baseUrl,
      model: target.model.slice(0, 200),
      ...(target.thinking ? { thinking: target.thinking } : {}),
      ...(target.context ? { context: target.context } : {}),
      hasKey: Boolean(typed || old?.hasKey)
    }
    const items = old ? config.items.map((entry) => (entry.id === id ? item : entry)) : [...config.items, item]
    await write({ items, defaultId: config.defaultId || id })
    return list()
  })
  const remove = (id) => exclusive(async () => {
    const config = await read()
    const items = config.items.filter((item) => item.id !== id)
    await write({ items, defaultId: config.defaultId === id ? items[0]?.id || null : config.defaultId })
    await keys().remove(id)
    return list()
  })
  const setDefault = (id) => exclusive(async () => {
    const config = await read()
    if (config.items.some((item) => item.id === id)) await write({ ...config, defaultId: id })
    return list()
  })

  // redirect 'error': a key is never sent on to another address.
  const send = (url, options) => request(url, { ...options, redirect: 'error' })
  const claude = (target, alive = () => {}) => new Anthropic({
    apiKey: target.key,
    authToken: null,
    baseURL: target.baseUrl,
    maxRetries: 1,
    logLevel: 'off',
    fetch: async (url, init = {}) => {
      const response = await send(String(url), {
        method: init.method, headers: Object.fromEntries(new Headers(init.headers)), body: init.body ?? null, signal: init.signal
      })
      if (!response.ok || !response.body) return response
      // While it thinks only pings come, which the SDK keeps to itself.
      const body = response.body.pipeThrough(new TransformStream({ transform: (chunk, out) => { alive(); out.enqueue(chunk) } }))
      return new Response(body, { status: response.status, headers: response.headers })
    }
  })
  const bearer = (target) => (target.key ? { Authorization: `Bearer ${target.key}` } : {})

  const failure = (error, signal) => {
    if (error instanceof AiError) return error
    if (signal?.aborted) return signal.reason instanceof AiError ? signal.reason : new AiError('canceled')
    if (error instanceof Anthropic.APIError && error.status) {
      const text = error.error?.error?.message || error.message
      return new AiError(codeForStatus(error.status, text), text)
    }
    return new AiError('network', error?.cause?.message || error?.message)
  }

  // Reading can be asked twice: one dropped connection is common.
  const readJson = async (target, url, signal, options = {}) => {
    const get = () => send(url, { headers: bearer(target), signal, ...options })
    const response = await get().catch((error) => {
      if (signal.aborted || checkAiBaseUrl(target.baseUrl).local) throw error
      return new Promise((done) => setTimeout(done, 500)).then(get)
    })
    const body = await response.text()
    if (!response.ok) throw new AiError(codeForStatus(response.status, body), errorText(body))
    return JSON.parse(body)
  }
  // The service's list as it is, newest first where it says when.
  const readList = async (target, signal) => {
    if (target.protocol === 'anthropic') {
      const out = []
      for await (const model of claude(target).models.list({}, { signal })) {
        out.push(model)
        if (out.length >= 200) break
      }
      return out
    }
    const json = await readJson(target, `${target.baseUrl}/models`, signal)
    const list = (Array.isArray(json?.data) ? json.data : []).filter((model) => model?.id)
    if (list.every((model) => Number(model.created) > 0)) list.sort((a, b) => b.created - a.created)
    // Gemini writes "models/…".
    return list.map((model) => ({ ...model, id: String(model.id).replace(/^models\//, '') }))
  }
  // What is known of the models, for as long as the program runs; asked again
  // after a while (a model is loaded anew, a service answers again).
  const abouts = new Map()
  const markOf = (target, model = target.model) => JSON.stringify([target.service.id, target.baseUrl, model])
  const keep = (target, model, about, ms = 600_000) => { abouts.set(markOf(target, model), { about, until: Date.now() + ms }); return about }
  const known = (target) => abouts.get(markOf(target))?.about || {}

  // → { models, aside }: every name, and those that write no text.
  const listModels = async (draft) => {
    const target = await resolve(draft)
    const signal = AbortSignal.timeout(20_000)
    try {
      const list = (await readList(target, signal)).slice(0, 1000)
      for (const model of list) {
        const about = aboutModel(target.service.id, model)
        if (Object.keys(about).length && target.service.group !== 'local') keep(target, model.id, about)
      }
      return { models: [...new Set(list.map((model) => model.id))], aside: list.filter((model) => !writesText(model)).map((model) => model.id) }
    } catch (error) {
      if (signal.aborted) throw new AiError('timeout')
      if (error instanceof SyntaxError) throw new AiError('not-ai')
      throw failure(error)
    }
  }

  const models = async (draft) => (await listModels(draft)).models

  // What a service says about one model; {} when it says nothing, `failed`
  // when it could not be asked (the two are told apart on screen). Never an
  // error: a question is asked all the same.
  const asking = new Map()
  const about = async (draft) => {
    const target = await resolve(draft)
    if (!target.model) return {}
    const before = abouts.get(markOf(target))
    if (before && before.until > Date.now() && !(draft.again && before.about.failed)) return before.about
    const mark = markOf(target)
    if (!asking.has(mark)) asking.set(mark, ask(target, before).finally(() => asking.delete(mark)))
    return asking.get(mark)
  }
  const ask = async (target, before) => {
    const started = Date.now()
    const signal = AbortSignal.timeout(10_000)
    const { service: { id }, baseUrl, model } = target
    const origin = baseUrl.replace(/\/v1$/, '')
    // Which fields came, for the diagnosis; never a value of the user's.
    const done = (about, extra) => { trace('about', { service: id, ms: Date.now() - started, fields: Object.keys(about), ...extra }); return about }
    try {
      if (id === 'ollama') return done(keep(target, model, aboutOllama(await readJson(target, `${origin}/api/show`, signal, { method: 'POST', headers: { 'Content-Type': 'application/json', ...bearer(target) }, body: JSON.stringify({ model }) })), 60_000))
      if (id === 'lmstudio') return done(keep(target, model, aboutLmStudio(await readJson(target, `${origin}/api/v1/models`, signal), model), 60_000))
      // One model by its name or alias, not page after page of the list.
      if (target.protocol === 'anthropic') {
        const raw = await claude(target).models.retrieve(model, {}, { signal })
        return done(keep(target, model, aboutModel(id, raw)), { told: Object.keys(raw).filter((name) => raw[name] != null) })
      }
      // Gemini's OpenAI address gives names only, its own one the sizes.
      const list = id === 'gemini' && baseUrl.endsWith('/openai')
        ? ((await readJson(target, `${baseUrl.slice(0, -7)}/models?pageSize=1000`, signal, { headers: { 'x-goog-api-key': target.key } })).models || []).map((each) => ({ ...each, id: String(each.name).replace(/^models\//, '') }))
        : await readList(target, signal)
      for (const each of list) keep(target, each.id, aboutModel(id, each))
      const listed = list.some((each) => each.id === model)
      return done(listed ? known(target) : keep(target, model, {}), { listed })
    } catch (error) {
      const code = signal.aborted ? 'timeout' : error instanceof SyntaxError ? 'not-ai' : failure(error).code
      const silent = code === 'model' || code === 'rejected' || code === 'not-ai'
      if (silent) return done(keep(target, model, before?.about || {}, 60_000), { code, status: error?.status })
      const last = before && !before.about.failed ? before.about : { failed: true }
      return done(keep(target, model, last, 10_000), { code, status: error?.status })
    }
  }

  // Address → whether it takes the wish to count (stream_options).
  const counting = new Map()
  const streamOpenAi = async (target, { system, messages, extra }, { signal, alive, emit }) => {
    const post = (count) => send(`${target.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...bearer(target) },
      body: JSON.stringify({ model: target.model, stream: true, ...(count ? { stream_options: { include_usage: true } } : {}), messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages.map(openAiMessage)], ...extra }),
      signal
    })
    const count = !COUNTS_ALONE.includes(target.service.id) && counting.get(target.baseUrl) !== false
    let response = await post(count)
    alive()
    if (!response.ok) {
      const body = await response.text()
      const error = new AiError(codeForStatus(response.status, body), errorText(body))
      if (!count || error.code !== 'rejected' || (counting.get(target.baseUrl) && !/stream_options|include_usage/i.test(body))) throw error
      response = await post(false)
      alive()
      if (!response.ok) throw error
      counting.set(target.baseUrl, false)
    } else if (count) counting.set(target.baseUrl, true)
    let used = null
    const think = createThinkFilter()
    let reason = null
    let events = 0
    const take = (data) => {
      if (data === '[DONE]') return
      let json
      try { json = JSON.parse(data) } catch { return }
      events += 1
      if (json.error) throw new AiError(codeForStatus(Number(json.error.code) || 400, json.error.message || ''), json.error.message)
      const choice = json.choices?.[0]
      const usage = json.usage || choice?.usage
      used = countOf(usage?.prompt_tokens, usage?.completion_tokens) || used
      if (!choice) return
      const part = choice.delta || choice.message || {}
      const text = think.push(typeof part.content === 'string' ? part.content : '')
      const thought = [part.reasoning_content, part.reasoning, think.takeThought()].find((value) => typeof value === 'string' && value) || ''
      if (thought || (think.thinking && !text)) emit({ type: 'thinking', text: thought })
      if (text) emit({ type: 'text', text })
      if (choice.finish_reason) reason = choice.finish_reason
    }
    if (/application\/json/i.test(response.headers.get('content-type') || '')) take(await response.text())
    else {
      const sse = createSseReader()
      const decoder = new TextDecoder()
      for await (const chunk of response.body) {
        alive()
        for (const data of sse.push(decoder.decode(chunk, { stream: true }))) take(data)
      }
      for (const data of sse.end()) take(data)
    }
    const rest = think.end()
    if (rest) emit({ type: 'text', text: rest })
    if (!events) throw new AiError('not-ai')
    if (reason === 'content_filter') throw new AiError('refusal')
    return { truncated: reason === 'length', used }
  }

  const streamClaude = async (target, { system, messages, extra }, { signal, alive, emit }) => {
    const stream = claude(target, alive).messages.stream({
      model: target.model,
      max_tokens: Math.min(DEEP[target.thinking]?.tokens || MAX_TOKENS, known(target).output || Infinity),
      // The document stands in the system text: the next question about it
      // reads it from the cache.
      ...(system ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] } : {}),
      messages: messages.map(claudeMessage),
      ...extra
    }, { signal })
    stream.on('streamEvent', (event) => {
      alive()
      if (event.type === 'content_block_start' && event.content_block.type === 'thinking') emit({ type: 'thinking' })
      if (event.type === 'content_block_delta' && event.delta.type === 'thinking_delta' && event.delta.thinking) emit({ type: 'thinking', text: event.delta.thinking })
    })
    stream.on('text', (text) => emit({ type: 'text', text }))
    const message = await stream.finalMessage()
    if (message.stop_reason === 'refusal') throw new AiError('refusal')
    const { input_tokens: fresh = 0, cache_read_input_tokens: read = 0, cache_creation_input_tokens: written = 0, output_tokens: output } = message.usage || {}
    return { truncated: message.stop_reason === 'max_tokens' || message.stop_reason === 'model_context_window_exceeded', used: countOf(fresh + (read || 0) + (written || 0), output) }
  }

  // Ollama's own address: the OpenAI one has no way to say how long the context
  // is, and what does not fit is dropped without a word.
  const streamOllama = async (target, { system, messages, extra }, { signal, alive, emit }) => {
    const response = await send(`${target.baseUrl.replace(/\/v1$/, '')}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...bearer(target) },
      body: JSON.stringify({
        model: target.model, stream: true, options: { num_ctx: target.context },
        messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages.map(({ role, content, pictures }) => ({ role, content, ...(pictures.length ? { images: pictures.map(({ data }) => data) } : {}) }))],
        ...extra
      }),
      signal
    })
    alive()
    if (!response.ok) {
      const body = await response.text()
      throw new AiError(codeForStatus(response.status, body), errorText(body))
    }
    const think = createThinkFilter()
    let reason = ''
    let used = null
    let events = 0
    const take = (line) => {
      let json
      try { json = JSON.parse(line) } catch { return }
      events += 1
      if (json.error) throw new AiError(codeForStatus(500, String(json.error)), json.error)
      const text = think.push(String(json.message?.content || ''))
      const thought = json.message?.thinking || think.takeThought()
      if (thought || (think.thinking && !text)) emit({ type: 'thinking', text: thought || '' })
      if (text) emit({ type: 'text', text })
      if (json.done) { reason = json.done_reason || ''; used = countOf(json.prompt_eval_count, json.eval_count) }
    }
    const lines = lineReader()
    const decoder = new TextDecoder()
    for await (const chunk of response.body) {
      alive()
      for (const line of lines.push(decoder.decode(chunk, { stream: true }))) take(line)
    }
    for (const line of lines.end()) take(line)
    const rest = think.end()
    if (rest) emit({ type: 'text', text: rest })
    if (!events) throw new AiError('not-ai')
    return { truncated: reason === 'length', used }
  }

  // What this service and model took last time for a depth: no second refusal.
  const taken = new Map()
  // The request with the depth of thinking in the service's words; refused, in
  // the next ones, at last without. `thinking` in the result: 'least' (it
  // cannot be off), 'own' (the model takes no depth), or nothing.
  const sendThinking = async (send, target, request, use) => {
    const own = send === streamOllama
    const ways = [...thinkingBodies(target.service.id, target.thinking, { known: Boolean(known(target).levels), own }), { body: {}, own: true }]
    if (ways.length === 1) return send(target, request, use)
    const mark = JSON.stringify([target.baseUrl, target.model, target.thinking, own, Boolean(known(target).levels)])
    for (let at = taken.get(mark) || 0; ; at += 1) {
      let begun = false
      try {
        const result = await send(target, { ...request, extra: ways[at].body }, { ...use, emit: (part) => { begun = true; use.emit(part) } })
        taken.set(mark, at)
        return { ...result, ...(ways[at].least ? { thinking: 'least' } : ways[at].own ? { thinking: 'own' } : {}) }
      } catch (error) {
        if (begun || use.signal.aborted || at === ways.length - 1 || !refusesThinking(failure(error, use.signal))) throw error
      }
    }
  }

  // Sends one conversation; emit() gets { type: 'text' | 'thinking' } while it
  // runs. Resolves { ok, text, truncated } or { ok: false, text, code, detail }.
  // `text` is everything the model wrote: the parts travel to the window on
  // another channel than this answer and the last ones can come AFTER it (a
  // rewrite was once accepted with its first six characters only).
  const run = async (requestId, { serviceId, model = '', thinking, context, system = '', messages }, emit) => {
    if (running.has(requestId)) return { ok: false, code: 'busy' }
    const controller = new AbortController()
    running.set(requestId, controller)
    const started = Date.now()
    let timer = null
    let wait = 1
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => controller.abort(new AiError('timeout')), idleMs * wait)
    }
    let result
    let answer = ''
    let service = ''
    let pictures = 0
    const pass = (part) => {
      if (part.type === 'text') answer += part.text
      emit(part)
    }
    try {
      const text = String(system || '')
      const clean = cleanMessages(messages)
      if (!clean.length) throw new AiError('empty')
      pictures = clean.reduce((sum, message) => sum + message.pictures.length, 0)
      if (clean.reduce((sum, message) => sum + message.content.length, text.length) > MAX_CHARS) throw new AiError('too-long')
      const id = serviceId || (await read()).defaultId
      if (!id) throw new AiError('no-service')
      const target = await resolve({ id, model, thinking, context })
      target.thinking = levelFor(target.thinking, known(target))
      const ollama = target.service.id === 'ollama' && target.context > 0
      if (ollama) {
        target.context = Math.min(target.context, known(target).context || Infinity)
        // It would drop the beginning, and answer as if nothing were missing.
        if (tokensAtLeast([text, ...clean.map((message) => message.content)].join('\n')) > target.context) throw new AiError('too-long')
      }
      wait = DEEP[target.thinking]?.wait || 1
      service = target.service.id
      controller.signal.throwIfAborted()
      alive()
      const send = target.protocol === 'anthropic' ? streamClaude : ollama ? streamOllama : streamOpenAi
      result = { ok: true, ...(await sendThinking(send, target, { system: text, messages: clean }, { signal: controller.signal, alive, emit: pass })) }
    } catch (error) {
      const cause = failure(error, controller.signal)
      result = { ok: false, code: pictures && refusesPictures(cause.code, cause.detail) ? 'no-pictures' : cause.code, detail: cause.detail }
    } finally {
      clearTimeout(timer)
      running.delete(requestId)
    }
    // Never the text, the address or the key.
    trace('request', { service, ms: Date.now() - started, ok: result.ok, ...(pictures ? { pictures } : {}), ...(result.used ? { used: result.used } : {}), ...(result.ok ? {} : { code: result.code }) })
    return { ...result, text: answer }
  }

  return {
    list, save, remove, setDefault, models, listModels, about, run,
    cancel: (requestId) => running.get(requestId)?.abort(new AiError('canceled')),
    cancelAll: () => { for (const controller of running.values()) controller.abort(new AiError('canceled')) }
  }
}

export function registerAiIpc(ipcMain, { service, chats, pictures, collect, readMedia, readCMap, isTrustedSender, broadcast }) {
  const handle = (channel, run) => ipcMain.handle(channel, async (event, ...args) => {
    if (!isTrustedSender(event)) return { ok: false, code: 'untrusted' }
    try { return await run(event, ...args) } catch (error) {
      return { ok: false, code: error instanceof AiError ? error.code : 'failed', detail: error instanceof AiError ? error.detail : String(error?.message || error).slice(0, 300) }
    }
  })
  const changed = (value) => { broadcast('ai:changed', value); return { ok: true, ...value } }
  handle('ai:list', async () => ({ ok: true, ...(await service.list()) }))
  handle('ai:save', async (_event, draft) => changed(await service.save(draft)))
  handle('ai:remove', async (_event, id) => changed(await service.remove(id)))
  handle('ai:setDefault', async (_event, id) => changed(await service.setDefault(id)))
  handle('ai:models', async (_event, draft) => ({ ok: true, ...(await service.listModels(draft)) }))
  handle('ai:about', async (_event, draft) => ({ ok: true, about: await service.about(draft) }))
  // A question names its pictures; pages of a scanned PDF come along as bytes.
  const load = async (chatId, message) => ({
    ...message,
    pictures: (await Promise.all((Array.isArray(message?.pictures) ? message.pictures : []).slice(0, 40).map(async (picture) => {
      const { type, bytes } = picture.id ? await pictures.read(chatId, picture.id).catch(() => ({})) : { type: 'image/jpeg', bytes: picture.bytes }
      return bytes && { type, data: Buffer.from(bytes).toString('base64') }
    }))).filter(Boolean)
  })
  let swept = false
  handle('ai:chats', async () => {
    const list = await chats.list()
    if (!swept) { swept = true; pictures.sweep(new Set(list.map((chat) => chat.id))) }
    return { ok: true, chats: list }
  })
  handle('ai:pictureSave', async (_event, chatId, bytes, type) => ({ ok: true, id: await pictures.save(chatId, bytes, type) }))
  handle('ai:pictureRead', async (_event, chatId, id) => ({ ok: true, ...(await pictures.read(chatId, id)) }))
  handle('ai:pictureRemove', async (_event, chatId, id) => { await pictures.remove(chatId, id); return { ok: true } })
  handle('ai:readMedia', (_event, path, known) => readMedia(path, known))
  handle('ai:cMap', async (_event, name) => ({ ok: true, bytes: await readCMap(name) }))
  handle('ai:chatRead', async (_event, id) => ({ ok: true, chat: await chats.read(id) }))
  handle('ai:chatSave', async (_event, chat) => ({ ok: true, chats: await chats.save(chat) }))
  handle('ai:chatRemove', async (_event, id) => {
    const list = await chats.remove(id)
    // Its pictures a little later: 撤销 brings the conversation back.
    setTimeout(async () => { const now = await chats.list().catch(() => null); if (now && !now.some((chat) => chat.id === id)) pictures.removeChat(id).catch(() => {}) }, 15_000).unref?.()
    return { ok: true, chats: list }
  })
  handle('ai:collect', async (_event, items, options) => ({ ok: true, items: await collect(items, options || {}) }))
  handle('ai:run', async (event, requestId, payload) => {
    const { sender } = event
    const id = `${sender.id}:${requestId}`
    const gone = () => service.cancel(id)
    sender.once('destroyed', gone)
    const messages = await Promise.all((Array.isArray(payload?.messages) ? payload.messages : []).map((message) => load(payload.chatId, message)))
    return service.run(id, { ...payload, messages }, (part) => {
      if (!sender.isDestroyed()) sender.send('ai:event', { requestId, ...part })
    }).finally(() => sender.removeListener('destroyed', gone))
  })
  ipcMain.on('ai:cancel', (event, requestId) => {
    if (isTrustedSender(event)) service.cancel(`${event.sender.id}:${requestId}`)
  })
}
