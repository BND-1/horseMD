import fs from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

const STORE_VERSION = 1

export class CredentialStore {
  // `folder`: sync connections and AI services keep their secrets in separate
  // files under userData; `purpose` names them in messages.
  constructor({ userDataPath, safeStorage, folder = 'sync', purpose = '同步' }) {
    this.path = join(userDataPath, folder, 'credentials.json')
    this.purpose = purpose
    this.safeStorage = safeStorage
  }

  // Electron 45 deprecates the synchronous safeStorage methods (removed in 46,
  // Chromium dropped the synchronous OSCrypt backend) and its synchronous
  // isEncryptionAvailable() answers false on macOS: every sync connection
  // failed with the message below. The asynchronous methods use the same key
  // stores; what encryptString() wrote, decryptStringAsync() reads.
  get asyncApi() {
    return typeof this.safeStorage?.isAsyncEncryptionAvailable === 'function'
  }

  async assertAvailable() {
    const available = this.asyncApi
      ? await this.safeStorage.isAsyncEncryptionAvailable()
      : this.safeStorage?.isEncryptionAvailable?.()
    if (!available) {
      throw new Error(`当前系统无法安全保存${this.purpose}密码，请先启用系统钥匙串或凭据服务。`)
    }
  }

  async encrypt(text) {
    return this.asyncApi ? this.safeStorage.encryptStringAsync(text) : this.safeStorage.encryptString(text)
  }

  async decrypt(buffer) {
    if (!this.asyncApi) return this.safeStorage.decryptString(buffer)
    const { result } = await this.safeStorage.decryptStringAsync(buffer)
    return result
  }

  async readAll() {
    try {
      const raw = JSON.parse(await fs.readFile(this.path, 'utf8'))
      return raw?.version === STORE_VERSION && raw.items && typeof raw.items === 'object' ? raw.items : {}
    } catch (error) {
      if (error?.code === 'ENOENT') return {}
      throw new Error(`无法读取${this.purpose}凭据：${error?.message || error}`)
    }
  }

  async writeAll(items) {
    const { path } = this
    await fs.mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
    await fs.writeFile(temp, JSON.stringify({ version: STORE_VERSION, items }, null, 2) + '\n', {
      encoding: 'utf8', mode: 0o600
    })
    await fs.rename(temp, path)
  }

  async set(id, value) {
    await this.assertAvailable()
    const items = await this.readAll()
    items[id] = Buffer.from(await this.encrypt(JSON.stringify(value))).toString('base64')
    await this.writeAll(items)
  }

  async get(id) {
    await this.assertAvailable()
    const encrypted = (await this.readAll())[id]
    if (!encrypted) return null
    try {
      return JSON.parse(await this.decrypt(Buffer.from(encrypted, 'base64')))
    } catch {
      throw new Error(this.purpose === '同步' ? '同步凭据无法解密，请重新连接云端。' : `${this.purpose}凭据无法解密，请重新填写。`)
    }
  }

  async remove(id) {
    const items = await this.readAll()
    delete items[id]
    await this.writeAll(items)
  }
}
