// The conversations of AI 对话 (docs/ai-and-agent-prd.md §5.6): one JSON file
// each under userData/ai/chats, on this computer only. Attached documents are
// kept by name, never their text. `index.json` is only what the list shows and
// is made again from the files when it does not fit them.
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const MAX_BYTES = 20 * 1024 * 1024
const ID = /^[A-Za-z0-9-]{1,64}$/
const FILE = /^([A-Za-z0-9-]{1,64})\.json$/

const metaOf = (chat) => ({
  id: chat.id,
  title: String(chat.title || '').slice(0, 200),
  about: String(chat.about || '').slice(0, 200),
  created: Number(chat.created) || 0,
  updated: Number(chat.updated) || 0,
  count: Array.isArray(chat.messages) ? chat.messages.length : 0
})

export function createChatStore({ getUserDataPath }) {
  const folder = () => join(getUserDataPath(), 'ai', 'chats')
  const pathOf = (id) => {
    if (typeof id !== 'string' || !ID.test(id) || id === 'index') throw new Error('Not a conversation.')
    return join(folder(), `${id}.json`)
  }
  let queue = Promise.resolve()
  const exclusive = (run) => {
    const result = queue.then(run, run)
    queue = result.catch(() => {})
    return result
  }
  const write = async (path, value) => {
    const text = JSON.stringify(value)
    if (Buffer.byteLength(text) > MAX_BYTES) throw new Error('The conversation is too long to keep.')
    await fs.mkdir(folder(), { recursive: true, mode: 0o700 })
    const temp = `${path}.${randomUUID()}.tmp`
    await fs.writeFile(temp, text, { mode: 0o600 })
    await fs.rename(temp, path)
  }
  const readJson = async (path) => {
    try { return JSON.parse(await fs.readFile(path, 'utf8')) } catch { return null }
  }

  let index = null
  const load = async () => {
    if (index) return index
    const names = await fs.readdir(folder()).catch(() => [])
    const ids = names.map((name) => FILE.exec(name)?.[1]).filter((id) => id && id !== 'index')
    const saved = await readJson(join(folder(), 'index.json'))
    const known = new Map((Array.isArray(saved) ? saved : []).filter((meta) => meta?.id).map((meta) => [meta.id, meta]))
    index = new Map()
    for (const id of ids) {
      const meta = known.get(id) || await readJson(pathOf(id)).then((chat) => chat && metaOf({ ...chat, id }))
      if (meta) index.set(id, meta)
    }
    return index
  }
  const list = async () => [...(await load()).values()].sort((a, b) => b.updated - a.updated)
  const keep = () => write(join(folder(), 'index.json'), [...index.values()]).catch(() => {})

  return {
    list: () => exclusive(list),
    read: (id) => exclusive(async () => {
      const chat = await readJson(pathOf(id))
      return chat && Array.isArray(chat.messages) ? { ...chat, id } : null
    }),
    save: (chat) => exclusive(async () => {
      const path = pathOf(chat?.id)
      if (!Array.isArray(chat.messages)) throw new Error('Not a conversation.')
      await load()
      await write(path, chat)
      index.set(chat.id, metaOf(chat))
      await keep()
      return list()
    }),
    remove: (id) => exclusive(async () => {
      const path = pathOf(id)
      await load()
      await fs.rm(path, { force: true })
      index.delete(id)
      await keep()
      return list()
    })
  }
}
