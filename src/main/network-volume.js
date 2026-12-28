import { EventEmitter } from 'node:events'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import { delimiter, dirname } from 'node:path'

// Files on a network share (a Mac's SMB share opened on another Mac).
// macOS's SMB client keeps answering stat / open / read for a path with the
// file it looked up before, for seconds after the machine that serves it
// replaced the file by a rename — the way agents and most editors save.
// Measured Air ⇄ mini 2026-12-10: a stat poll saw a replaced file 2–3 s
// late (up to 13 s in a day of edits), so an open document reloaded late
// and an auto-save's "changed on disk?" check could miss the change. Reading
// the folder makes the client look the name up again: the next stat / read
// is the server's file (0.1–0.2 s). Opening or stat-ing the folder does not;
// reading its first entry is enough, also in a folder of 600 files.
// Only macOS (measured there); elsewhere nothing changes.
const NETWORK_TYPES = new Set(['smbfs', 'nfs', 'afpfs', 'webdav', 'ftp'])

// `/sbin/mount` lines: "<device> on <mount point> (<type>, <flags>…)".
export function parseMacMounts(text) {
  const mounts = []
  for (const line of String(text || '').split('\n')) {
    const match = /^(.*?) on (.+) \(([^,()]+)(?:,[^()]*)?\)$/.exec(line.trim())
    if (match) mounts.push({ device: match[1], mountPoint: match[2], type: match[3].trim().toLowerCase() })
  }
  return mounts
}

// The mount a path is on: the longest mount point it is inside.
export function mountFor(path, mounts) {
  let best = null
  for (const mount of mounts) {
    const point = mount.mountPoint
    const prefix = point.endsWith('/') ? point : `${point}/`
    if (path !== point && !path.startsWith(prefix)) continue
    if (!best || point.length > best.mountPoint.length) best = mount
  }
  return best
}

export const isNetworkMountType = (type) => NETWORK_TYPES.has(String(type || '').toLowerCase())

const readMacMounts = () => new Promise((resolve, reject) => {
  execFile('/sbin/mount', [], { timeout: 3000 }, (error, stdout) => {
    if (error) reject(error)
    else resolve(parseMacMounts(stdout))
  })
})

// Make the next stat / read of `path` see the file the server has now.
export async function lookUpAgain(path) {
  let dir = null
  try {
    dir = await fs.opendir(dirname(path))
    await dir.read()
  } catch {
    /* folder gone or unreadable: the stat that follows says so */
  } finally {
    if (dir) await dir.close().catch(() => {})
  }
}

// Tests (HORSEMD_TEST_RUN=1): the folders in HORSEMD_TEST_NETWORK_PATHS
// (separated like PATH) count as on a share, on any system.
const testNetworkFolders = () =>
  process.env.HORSEMD_TEST_RUN === '1'
    ? String(process.env.HORSEMD_TEST_NETWORK_PATHS || '').split(delimiter).filter(Boolean)
    : []
const insideFolder = (path, folder) => {
  const a = path.replace(/\\/g, '/')
  const b = folder.replace(/\\/g, '/').replace(/\/+$/, '')
  return a === b || a.startsWith(b + '/')
}

export function createNetworkVolumes({
  platform = process.platform,
  readMounts = readMacMounts,
  // Shares come and go (a laptop wakes up, a share is mounted again as
  // "name-1"): the mount table is read again after this long.
  ttlMs = 30000,
  now = Date.now,
  lookUp = lookUpAgain,
  testFolders = testNetworkFolders()
} = {}) {
  let cache = null
  let pending = null
  const mounts = () => {
    if (cache && now() - cache.at < ttlMs) return Promise.resolve(cache.mounts)
    if (!pending) {
      pending = readMounts()
        .catch(() => [])
        .then((list) => {
          cache = { at: now(), mounts: list }
          pending = null
          return list
        })
    }
    return pending
  }
  const isNetworkPath = async (path) => {
    if (typeof path === 'string' && testFolders.some((folder) => insideFolder(path, folder))) return true
    if (platform !== 'darwin' || typeof path !== 'string' || !path.startsWith('/')) return false
    const mount = mountFor(path, await mounts())
    return Boolean(mount && isNetworkMountType(mount.type))
  }
  // Before reading a file / its mtime: on a share, look it up again first.
  const refresh = async (path) => {
    if (!(await isNetworkPath(path))) return false
    await lookUp(path)
    return true
  }
  // The mount table changed (share-places.js reads it more often).
  const forget = () => { cache = null }
  return { isNetworkPath, refresh, forget }
}

export const networkVolumes = createNetworkVolumes()

// An open file on a share, polled like chokidar's polling watcher
// (watch:file: 1 s, `awaitWriteFinish` 200 ms) but with a fresh look-up
// before every stat. Emits 'change' / 'add' / 'unlink' with the path. An
// error other than "not found" (the share asleep or reconnecting) keeps the
// last state instead of reporting the file gone.
export function watchNetworkFile(path, {
  interval = 1000,
  stableMs = 200,
  lookUp = lookUpAgain,
  stat = (p) => fs.stat(p)
} = {}) {
  const watcher = new EventEmitter()
  let closed = false
  let busy = false
  let last
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const read = async () => {
    await lookUp(path)
    try {
      const st = await stat(path)
      return `${st.size}:${st.mtimeMs}:${st.ino}`
    } catch (error) {
      return error?.code === 'ENOENT' ? 'missing' : null
    }
  }
  const tick = async () => {
    if (closed || busy) return
    busy = true
    try {
      const key = await read()
      if (closed || key === null || key === last) return
      if (last === undefined) {
        last = key
        return
      }
      // A writer may still be at it: take the new state once two reads agree.
      await sleep(stableMs)
      if (closed || await read() !== key) return
      const before = last
      last = key
      if (key === 'missing') watcher.emit('unlink', path)
      else watcher.emit(before === 'missing' ? 'add' : 'change', path)
    } finally {
      busy = false
    }
  }
  void tick()
  const timer = setInterval(() => { void tick() }, interval)
  watcher.close = async () => {
    closed = true
    clearInterval(timer)
  }
  return watcher
}
