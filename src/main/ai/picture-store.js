// The pictures of a conversation (docs/ai-and-agent-prd.md §5.7), in a folder
// of its own beside the conversation's file: userData/ai/pictures/<chat>/<id>.
// They go with every later question, as in any chat, so they have to stay; they
// go away with the conversation. The window has made them small already.
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const CHAT = /^[A-Za-z0-9-]{1,64}$/
const NAME = /^[a-f0-9-]{36}\.(png|jpg)$/
const TYPES = { png: 'image/png', jpg: 'image/jpeg' }
const MAX_BYTES = 12 * 1024 * 1024

export function createPictureStore({ getUserDataPath }) {
  const root = () => join(getUserDataPath(), 'ai', 'pictures')
  const folderOf = (chat) => { if (typeof chat !== 'string' || !CHAT.test(chat)) throw new Error('Not a conversation.'); return join(root(), chat) }
  const pathOf = (chat, id) => { if (typeof id !== 'string' || !NAME.test(id)) throw new Error('Not a picture.'); return join(folderOf(chat), id) }
  return {
    async save(chat, bytes, type) {
      const extension = type === 'image/png' ? 'png' : 'jpg'
      const data = Buffer.from(bytes)
      const isPicture = extension === 'png' ? data.readUInt32BE(0) === 0x89504e47 : data.readUInt16BE(0) === 0xffd8
      if (!isPicture || data.length > MAX_BYTES) throw new Error('Not a picture.')
      const id = `${randomUUID()}.${extension}`
      await fs.mkdir(folderOf(chat), { recursive: true, mode: 0o700 })
      await fs.writeFile(pathOf(chat, id), data, { mode: 0o600 })
      return id
    },
    async read(chat, id) {
      return { type: TYPES[NAME.exec(id)?.[1]], bytes: await fs.readFile(pathOf(chat, id)) }
    },
    remove: (chat, id) => fs.rm(pathOf(chat, id), { force: true }),
    removeChat: (chat) => fs.rm(folderOf(chat), { recursive: true, force: true }),
    // Folders whose conversation is gone, or was never asked anything.
    async sweep(kept) {
      for (const chat of await fs.readdir(root()).catch(() => [])) {
        if (!CHAT.test(chat) || kept.has(chat)) continue
        const stat = await fs.stat(join(root(), chat)).catch(() => null)
        if (stat && Date.now() - stat.mtimeMs > 60 * 60 * 1000) await fs.rm(join(root(), chat), { recursive: true, force: true }).catch(() => {})
      }
    }
  }
}
