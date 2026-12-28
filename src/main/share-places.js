import fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { dirname } from 'node:path'
import { isNetworkMountType, mountFor, parseMacMounts } from './network-volume.js'
import { volumeAway } from './moved-file.js'

// Where the folders of a network share are now (user report 2026-12-28: after
// the share dropped or the Mac restarted, the folder "was gone" from the
// workspace and had to be added again). macOS mounts a share as
// /Volumes/<name>, or as <name>-1 while the old place is still taken — after
// a dropped connection it often is — and as <name> again after a restart. The
// address changes, the share does not. So the share behind an address is kept
// (server, share name, when its top folder was made: the server's own date,
// the same through any address), and an address whose share is mounted
// elsewhere is answered with the place it has now.

const REMEMBERED = 100
const LOOK_MS = 3000

const decode = (text) => {
  try { return decodeURIComponent(text) } catch { return text }
}

// `//user@server/Share%20name` (smbfs, afpfs), `server:/export` (nfs).
// Never a password: macOS does not list one, and one would be dropped here.
export function shareOf(mount) {
  if (!mount || !isNetworkMountType(mount.type)) return null
  const device = String(mount.device || '')
  if (mount.type === 'nfs') {
    const match = /^([^:/]+):(\/.*)$/.exec(device)
    return match ? { type: 'nfs', host: match[1].toLowerCase(), name: match[2], url: `nfs://${match[1]}${match[2]}` } : null
  }
  const match = /^\/\/(?:([^@/]*)@)?([^/]+)\/(.+)$/.exec(device)
  if (!match) return null
  const [, login = '', host, path] = match
  const scheme = { smbfs: 'smb', afpfs: 'afp' }[mount.type]
  // The Apple Account name macOS made up for the login is no name to give.
  const user = login.split(':')[0]
  const who = user && !/^com\.apple\./i.test(user) ? `${user}@` : ''
  return {
    type: mount.type,
    host: host.toLowerCase(),
    name: decode(path),
    url: scheme ? `${scheme}://${who}${host}/${path}` : ''
  }
}

// `born`: when the share's top folder was made (0 = the server does not say).
export const sameShare = (a, b) => Boolean(a && b) &&
  a.name.toLowerCase() === b.name.toLowerCase() &&
  (a.host === b.host || (a.born > 0 && a.born === b.born))

// Two servers can share a folder of the same name.
const otherShare = (a, b) => a.name.toLowerCase() !== b.name.toLowerCase() ||
  (a.host !== b.host && a.born > 0 && b.born > 0 && a.born !== b.born)

const inside = (path, dir) => path === dir || path.startsWith(dir.endsWith('/') ? dir : `${dir}/`)
const volumeOf = (path) => /^\/Volumes\/[^/]+/.exec(path)?.[0] || ''
const withoutNumber = (point) => point.replace(/-\d+$/, '')

const readMacMounts = () => new Promise((resolve, reject) => {
  execFile('/sbin/mount', [], { timeout: LOOK_MS }, (error, stdout) => (error ? reject(error) : resolve(parseMacMounts(stdout))))
})

// null: no answer in time (a server that went away without a word).
const within = (promise, ms) => {
  let timer
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms) })])
    .finally(() => clearTimeout(timer))
}

export function createSharePlaces({
  file,
  platform = process.platform,
  readMounts = readMacMounts,
  stat = fs.stat,
  lookMs = LOOK_MS,
  onMoved = () => {},
  // The mount table is another one than at the last look.
  onMountsChanged = () => {}
}) {
  let lastTable = ''
  // { "<mount point>": { type, host, name, url, born } }
  let known = null
  const load = async () => {
    if (known) return known
    try {
      const saved = JSON.parse(await fs.readFile(file(), 'utf8'))
      known = new Map(Object.entries(saved?.mounts || {}).filter(([, share]) => share?.name && share?.host))
    } catch {
      known = new Map()
    }
    return known
  }
  const save = async () => {
    const path = file()
    const mounts = Object.fromEntries([...known].slice(-REMEMBERED))
    await fs.mkdir(dirname(path), { recursive: true })
    await fs.writeFile(`${path}.tmp`, JSON.stringify({ mounts }))
    await fs.rename(`${path}.tmp`, path)
  }

  // 'there', 'gone' or null (no answer: nothing is known).
  const look = async (path) => {
    try {
      return await within(stat(path).then(() => 'there'), lookMs)
    } catch (error) {
      return error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? 'gone' : null
    }
  }

  const shares = async () => {
    if (platform !== 'darwin') return null
    const mounts = await readMounts()
    const text = JSON.stringify(mounts)
    if (text !== lastTable) {
      lastTable = text
      onMountsChanged()
    }
    const found = []
    for (const mount of mounts) {
      const share = shareOf(mount)
      if (share) found.push({ point: mount.mountPoint, share })
    }
    return { mounts, found }
  }
  const born = async (point) => {
    try {
      return Math.floor((await within(stat(point), lookMs))?.birthtimeMs / 1000) || 0
    } catch {
      return 0
    }
  }

  const rememberedFor = (path) => [...known.keys()]
    .filter((point) => inside(path, point))
    .sort((a, b) => b.length - a.length)[0] || ''

  // `roots` (folders) and `files`: absolute paths.
  // → moved: [{ from, to }] mount points; away: the paths that cannot be
  //   reached; canConnect: those of them whose share is known; shares: a path
  //   is on a share (ask again now and then).
  const checkNow = async ({ roots = [], files = [] }) => {
    await load()
    const answer = { moved: [], away: [], canConnect: [], shares: false }
    let table = null
    try { table = await shares() } catch { /* no mount table: only what is there */ }
    const identified = new Map()
    const identify = async (entry) => {
      if (!identified.has(entry.point)) identified.set(entry.point, { ...entry.share, born: await born(entry.point) })
      return identified.get(entry.point)
    }
    let changed = false
    const moves = new Map()
    const away = (path, point) => {
      answer.away.push(path)
      if (known.get(point)?.url) answer.canConnect.push(path)
    }
    const all = [...roots.map((path) => ({ path, root: true })), ...files.map((path) => ({ path, root: false }))]
    for (const { path, root } of all) {
      if (!table) {
        const gone = root ? await look(path) === 'gone' : await volumeAway(path, { platform, stat })
        if (gone) away(path, '')
        continue
      }
      const point = rememberedFor(path)
      const before = known.get(point) || null
      const here = table.found.find((entry) => entry.point === mountFor(path, table.mounts)?.mountPoint)
      if (here) {
        answer.shares = true
        const share = await identify(here)
        // Another share may have taken the place of the one that was here.
        if (!before || here.point !== point || !otherShare(before, share)) {
          const keep = before && here.point === point ? { ...share, born: share.born || before.born } : share
          if (JSON.stringify(known.get(here.point)) !== JSON.stringify(keep)) {
            known.delete(here.point)
            known.set(here.point, keep)
            changed = true
          }
          if (root && await look(path) === 'gone') away(path, here.point)
          continue
        }
      }
      const old = point || volumeOf(path)
      if (!old || (!before && mountFor(path, table.mounts)?.mountPoint === old)) {
        // An ordinary folder, or a disk that is plugged in.
        if (root && await look(path) === 'gone') away(path, '')
        continue
      }
      if (!before && await look(old) !== 'gone') continue
      if (!moves.has(old)) {
        const fits = []
        for (const entry of table.found) {
          if (entry.point === old) continue
          // An address from before shares were remembered: the same name but
          // for the number macOS adds.
          const same = before
            ? sameShare(before, await identify(entry))
            : withoutNumber(entry.point) === withoutNumber(old)
          if (same) fits.push(entry.point)
        }
        moves.set(old, fits.length === 1 ? fits[0] : '')
      }
      if (!moves.get(old)) {
        if (before) answer.shares = true
        away(path, old)
      }
    }
    // Two shares that changed places: never one half of it.
    answer.moved = [...moves].filter(([, to]) => to).map(([from, to]) => ({ from, to }))
      .filter(({ to }) => !moves.get(to))
    if (answer.moved.length) answer.shares = true
    for (const { from, to } of answer.moved) {
      const entry = table.found.find((candidate) => candidate.point === to)
      // `from` stays known: another window may still ask about it.
      known.set(to, await identify(entry))
      changed = true
      await Promise.resolve(onMoved(from, to)).catch(() => {})
    }
    if (changed) await save().catch(() => {})
    return answer
  }

  // One at a time: two windows, or a slow server.
  let queue = Promise.resolve()
  const inTurn = (work) => (queue = queue.catch(() => {}).then(work))

  return {
    check: (query) => inTurn(() => checkNow(query || {})),
    // The address macOS connects to again, or ''.
    urlFor: async (path) => {
      await load()
      return known.get(rememberedFor(path))?.url || ''
    },
    // Is the disk / share of this file gone, rather than the file? A dropped
    // share can leave an empty folder behind at its old place.
    fileAway: async (path) => {
      if (await volumeAway(path, { platform, stat })) return true
      await load()
      const point = rememberedFor(path)
      if (!point) return false
      try {
        const table = await shares()
        return Boolean(table) && !table.found.some((entry) => entry.point === point)
      } catch {
        return false
      }
    }
  }
}

const absolute = (paths, max) => (Array.isArray(paths) ? paths : [])
  .filter((path) => typeof path === 'string' && /^(\/|[a-zA-Z]:[\\/]|\\\\)/.test(path)).slice(0, max)

export function registerSharePlacesIpc(ipcMain, { places, shell, isTrustedSender = () => true }) {
  ipcMain.handle('places:check', (event, query) => (isTrustedSender(event)
    ? places.check({ roots: absolute(query?.roots, 200), files: absolute(query?.files, 2000) })
    : null))
  // The system connects (its own dialog asks for a password when needed).
  ipcMain.handle('places:connect', async (event, path) => {
    if (!isTrustedSender(event) || typeof path !== 'string') return false
    const url = await places.urlFor(path)
    if (!url) return false
    await shell.openExternal(url)
    return true
  })
}

// Tests (HORSEMD_TEST_RUN=1): a file with `mount`'s output stands in for it.
export const testMountReader = () => {
  const path = process.env.HORSEMD_TEST_RUN === '1' ? process.env.HORSEMD_TEST_MOUNTS : ''
  return path ? { platform: 'darwin', readMounts: async () => parseMacMounts(await fs.readFile(path, 'utf8')) } : {}
}
