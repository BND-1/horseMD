// AI services in the main process (docs/ai-and-agent-prd.md §5, §8.4).
// The renderer sends messages and gets text; keys never leave this process:
// the list says only that one is saved. Keys are encrypted by the system
// (CredentialStore, its own file under userData/ai).
import fs from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import { CredentialStore } from '../sync/credential-store.js'
import { aiServiceById, checkAiBaseUrl } from '../../shared/ai/services.js'
import { createSseReader, createThinkFilter } from '../../shared/ai/stream.js'

// Nothing at all from the service for this long: give up. Long, because a
// local model may first be loaded from disk and a large one may think.
const IDLE_MS = 180_000
const MAX_CHARS = 1_000_000
const MAX_TOKENS = 16_000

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

const codeForStatus = (status, text) => {
  if (status === 402 || /insufficient|balance|quota|余额|欠费/i.test(text)) return 'quota'
  // Gemini and Grok answer a wrong key with 400.
  if (status === 401 || status === 403 || (status === 400 && /api[ _-]?key/i.test(text))) return 'auth'
  if (status === 429) return 'rate-limit'
  if (/context.{0,20}length|too long|maximum context|too many tokens/i.test(text)) return 'too-long'
  if (status === 404 || /model.{0,40}(not found|not exist)|模型不存在/i.test(text)) return 'model'
  if (status >= 500) return 'server'
  return 'rejected'
}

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
    return { service, protocol: service.protocol, baseUrl: checked.url, model: String(draft?.model || saved?.model || '').trim(), key }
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
  const claude = (target) => new Anthropic({
    apiKey: target.key,
    authToken: null,
    baseURL: target.baseUrl,
    maxRetries: 1,
    logLevel: 'off',
    fetch: async (url, init = {}) => send(String(url), {
      method: init.method, headers: Object.fromEntries(new Headers(init.headers)), body: init.body ?? null, signal: init.signal
    })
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

  const models = async (draft) => {
    const target = await resolve(draft)
    const signal = AbortSignal.timeout(20_000)
    try {
      if (target.protocol === 'anthropic') {
        const out = []
        for await (const model of claude(target).models.list({}, { signal })) {
          out.push(model.id)
          if (out.length >= 200) break
        }
        return out
      }
      const get = () => send(`${target.baseUrl}/models`, { headers: bearer(target), signal })
      // Reading a list can be asked twice: one dropped connection is common.
      const response = await get().catch((error) => {
        if (signal.aborted || checkAiBaseUrl(target.baseUrl).local) throw error
        return new Promise((done) => setTimeout(done, 500)).then(get)
      })
      const body = await response.text()
      if (!response.ok) throw new AiError(codeForStatus(response.status, body), errorText(body))
      const json = JSON.parse(body)
      // Newest first where the service says when; Gemini writes "models/…".
      const list = (Array.isArray(json?.data) ? json.data : []).filter((model) => model?.id)
      if (list.every((model) => Number(model.created) > 0)) list.sort((a, b) => b.created - a.created)
      return [...new Set(list.map((model) => String(model.id).replace(/^models\//, '')))].slice(0, 1000)
    } catch (error) {
      if (signal.aborted) throw new AiError('timeout')
      if (error instanceof SyntaxError) throw new AiError('not-ai')
      throw failure(error)
    }
  }

  const streamOpenAi = async (target, { system, messages }, { signal, alive, emit }) => {
    const response = await send(`${target.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...bearer(target) },
      body: JSON.stringify({ model: target.model, stream: true, messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages.map(openAiMessage)] }),
      signal
    })
    alive()
    if (!response.ok) {
      const body = await response.text()
      throw new AiError(codeForStatus(response.status, body), errorText(body))
    }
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
    return { truncated: reason === 'length' }
  }

  const streamClaude = async (target, { system, messages }, { signal, alive, emit }) => {
    const stream = claude(target).messages.stream({
      model: target.model,
      max_tokens: MAX_TOKENS,
      // The document stands in the system text: the next question about it
      // reads it from the cache.
      ...(system ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] } : {}),
      messages: messages.map(claudeMessage)
    }, { signal })
    stream.on('streamEvent', (event) => {
      alive()
      if (event.type === 'content_block_start' && event.content_block.type === 'thinking') emit({ type: 'thinking' })
    })
    stream.on('text', (text) => emit({ type: 'text', text }))
    const message = await stream.finalMessage()
    if (message.stop_reason === 'refusal') throw new AiError('refusal')
    return { truncated: message.stop_reason === 'max_tokens' || message.stop_reason === 'model_context_window_exceeded' }
  }

  // Sends one conversation; emit() gets { type: 'text' | 'thinking' } while it
  // runs. Resolves { ok, text, truncated } or { ok: false, text, code, detail }.
  // `text` is everything the model wrote: the parts travel to the window on
  // another channel than this answer and the last ones can come AFTER it (a
  // rewrite was once accepted with its first six characters only).
  const run = async (requestId, { serviceId, model = '', system = '', messages }, emit) => {
    if (running.has(requestId)) return { ok: false, code: 'busy' }
    const controller = new AbortController()
    running.set(requestId, controller)
    const started = Date.now()
    let timer = null
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => controller.abort(new AiError('timeout')), idleMs)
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
      const target = await resolve({ id, model })
      service = target.service.id
      controller.signal.throwIfAborted()
      alive()
      const send = target.protocol === 'anthropic' ? streamClaude : streamOpenAi
      result = { ok: true, ...(await send(target, { system: text, messages: clean }, { signal: controller.signal, alive, emit: pass })) }
    } catch (error) {
      const cause = failure(error, controller.signal)
      result = { ok: false, code: pictures && refusesPictures(cause.code, cause.detail) ? 'no-pictures' : cause.code, detail: cause.detail }
    } finally {
      clearTimeout(timer)
      running.delete(requestId)
    }
    // Never the text, the address or the key.
    trace('request', { service, ms: Date.now() - started, ok: result.ok, ...(pictures ? { pictures } : {}), ...(result.ok ? {} : { code: result.code }) })
    return { ...result, text: answer }
  }

  return {
    list, save, remove, setDefault, models, run,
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
  handle('ai:models', async (_event, draft) => ({ ok: true, models: await service.models(draft) }))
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
