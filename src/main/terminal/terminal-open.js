// A file address clicked in the terminal (⌘ + click; user 2026-12-28): which
// file it is, and what shows it. HorseMD is no IDE: Markdown and text open as
// a tab, pictures, films and sound are only looked at, the rest is the
// system's. Nothing in a terminal is trusted: a program is never started, only
// shown in its folder.
//
// The terminal may be another computer's. Its file is opened itself when it is
// in a folder shared with this one — the same size and time say it is the same
// file — else a copy is fetched, to look at only.
import { createHash } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { decodeText } from '../ai/attachments.js'
import { isNetworkMountType, lookUpAgain, mountFor, parseMacMounts } from '../network-volume.js'
import { shareOf } from '../share-places.js'
import { herdrPanesCommand, isDiskPath, parseHerdrPanes, quotePosix, quoteRemotePath } from './terminal-commands.js'

const MAX_COPY_BYTES = 300 * 1024 * 1024
const MAX_TAB_BYTES = 20 * 1024 * 1024
const MAX_LOOK_CHARS = 1_000_000
const KEEP_DAYS = 7

const PICTURE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico'])
const VIDEO = new Set(['mp4', 'm4v', 'mov', 'webm', 'ogv'])
const AUDIO = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'])
// What the system may open: documents and media, nothing that runs.
const SYSTEM = new Set(['html', 'htm', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'tsv', 'ppt', 'pptx', 'pps', 'ppsx', 'key', 'pages', 'numbers', 'wps', 'et', 'dps', 'odt', 'ods', 'odp', 'rtf', 'epub', 'heic', 'heif', 'tif', 'tiff', 'psd', 'ai', 'eps', 'sketch', 'fig', 'xmind', 'drawio', 'mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'aiff', 'wma', 'opus'])
// .ts is code far more often than a film: text is asked first.
const TEXT_FIRST = new Set(['ts', 'key'])

const extensionOf = (path) => extname(path).slice(1).toLowerCase()

// → folder | picture | video | audio | app | text | reveal
export async function kindOf(path, stat) {
  if (stat.isDirectory()) return 'folder'
  if (!stat.isFile()) return 'reveal'
  // A link named x.pdf may lead to a program.
  const real = await fs.realpath(path).catch(() => path)
  const ext = extensionOf(real)
  if (PICTURE.has(ext)) return 'picture'
  if (VIDEO.has(ext)) return 'video'
  if (AUDIO.has(ext)) return 'audio'
  if (SYSTEM.has(ext) && !TEXT_FIRST.has(ext)) return 'app'
  if (await isText(path)) return 'text'
  return SYSTEM.has(ext) ? 'app' : 'reveal'
}
async function isText(path) {
  const file = await fs.open(path)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(8192), 0, 8192, 0)
    const bytes = buffer.subarray(0, bytesRead)
    return /^\xff\xfe|^\xfe\xff/.test(bytes.toString('latin1', 0, 2)) || !bytes.includes(0)
  } finally { await file.close() }
}

const WHERE = '--hm-address--'
const DATA = '--hm-data--'
const inSh = (lines) => `/bin/sh -c ${quotePosix(lines.join('\n'))}`

// The first of `paths` there is on the other computer, its size and time.
export function locateCommand(paths, bases) {
  const at = (path) => (isDiskPath(path) ? [quoteRemotePath(path)] : bases.map((base) => `${quoteRemotePath(base)}/${quotePosix(path)}`))
  return inSh([
    `try() { [ -e "$1" ] || return 0; k=f; [ -d "$1" ] && k=d; printf '\\n${WHERE}%s %s %s\\n' "$k" "$(stat -Lc '%s %Y' "$1" 2>/dev/null || stat -Lf '%z %m' "$1")" "$1"; exit 0; }`,
    ...paths.flatMap(at).map((path) => `try ${path}`),
    `printf '\\n${WHERE}none\\n'`
  ])
}
export function parseLocated(out) {
  const match = new RegExp(`^${WHERE}([fd]) (\\d+) (\\d+) (/.*)$`, 'm').exec(String(out || ''))
  return match ? { folder: match[1] === 'd', size: Number(match[2]), time: Number(match[3]), path: match[4] } : null
}

// A path of the other computer as it may be here: Settings' shared folder,
// else the shares mounted here, found by their name in the path.
export function placesHere(path, { maps = [], mounts = [] } = {}) {
  const places = []
  for (const { local, remote } of maps) {
    const top = String(remote || '').replace(/\/+$/, '')
    if (local && top && (path === top || path.startsWith(`${top}/`))) places.push(join(local, ...path.slice(top.length).split('/')))
  }
  for (const mount of mounts) {
    const name = shareOf(mount)?.name.split('/').pop()
    if (!name) continue
    for (let at = `${path}/`.indexOf(`/${name}/`); at >= 0; at = `${path}/`.indexOf(`/${name}/`, at + 1)) places.push(join(mount.mountPoint, path.slice(at + name.length + 2)))
  }
  return [...new Set(places)]
}

const readMacMounts = () => new Promise((resolve) => {
  execFile('/sbin/mount', [], { timeout: 3000 }, (error, out) => resolve(error ? [] : parseMacMounts(out)))
})
// Where a shell of this computer is now (it may have been moved with cd).
const cwdOf = (pid, platform) => (platform === 'linux'
  ? fs.readlink(`/proc/${pid}/cwd`).catch(() => '')
  : platform !== 'darwin' ? '' : new Promise((resolve) => {
    execFile('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-Fn', '-p', String(pid)], { timeout: 3000 }, (_error, out) => resolve(/^n(\/.*)$/m.exec(String(out || ''))?.[1] || ''))
  }))

// `runOnce(host, command)`: terminal-service.js. `shell`: Electron's.
export function createTerminalOpener({ runOnce, childEnv, shell, platform = process.platform, home = homedir, folder = () => join(tmpdir(), 'horsemd-opened'), readMounts = platform === 'darwin' ? readMacMounts : async () => [], trace = () => {} }) {
  const mountsHere = async () => (await readMounts().catch(() => [])).filter((mount) => isNetworkMountType(mount.type))
  const statHere = async (path, mounts) => {
    if (mountFor(path, mounts)) await lookUpAgain(path)
    return fs.stat(path).catch(() => null)
  }

  // Folders a relative path may start in, the likeliest first.
  const basesOf = async (entry, relative) => {
    if (!relative) return []
    const { spec } = entry
    const bases = [spec.sessionCwd]
    if (spec.kind === 'herdr') {
      const { out } = await runOnce(entry.host, herdrPanesCommand(spec.session))
      bases.unshift(...parseHerdrPanes(out, spec.terminalId))
    } else if (!entry.host && entry.pid) bases.unshift(await cwdOf(entry.pid, platform))
    bases.push(entry.cwd || spec.cwd, entry.host ? '~' : home())
    return [...new Set(bases.filter((base) => typeof base === 'string' && base && !/[\0-\x1f]/.test(base)))].slice(0, 8)
  }

  const findHere = async (paths, bases, mounts) => {
    for (const path of paths) {
      const places = path.startsWith('~/') ? [join(home(), path.slice(2))] : isAbsolute(path) ? [path] : isDiskPath(path) ? [] : bases.map((base) => join(base, path))
      for (const place of places) {
        const stat = await statHere(place, mounts)
        if (stat) return { path: place, stat }
      }
    }
    return null
  }

  // The bytes of a file there, in a file here that cannot be written: an edit
  // would never get back.
  const fetchCopy = async (host, { path, size, time }) => {
    const top = folder()
    const dir = join(top, createHash('sha256').update(`${host}\0${path}\0${size}\0${time}`).digest('hex').slice(0, 24))
    // eslint-disable-next-line no-control-regex
    const target = join(dir, basename(path).replace(/[<>:"|?*\\\0-\x1f]/g, '_'))
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    for (const old of await fs.readdir(top)) {
      const stat = await fs.stat(join(top, old)).catch(() => null)
      if (stat && Date.now() - stat.mtimeMs > KEEP_DAYS * 86_400_000) await fs.rm(join(top, old), { recursive: true, force: true }).catch(() => {})
    }
    if ((await fs.stat(target).catch(() => null))?.size === size) return target
    const part = `${target}.part`
    const command = inSh([`printf '\\n${DATA}\\n'`, `exec head -c ${Number(size)} ${quotePosix(path)}`])
    const child = spawn('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', host, command], { env: await childEnv(), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    const ended = new Promise((resolve) => { child.on('error', () => resolve(-1)); child.on('close', resolve) })
    // Nothing for a minute: the other side is gone.
    let quiet
    const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => child.kill(), 60_000) }
    alive()
    const mark = Buffer.from(`\n${DATA}\n`)
    try {
      await pipeline(child.stdout, async function* (chunks) {
        let head = Buffer.alloc(0)
        for await (const chunk of chunks) {
          alive()
          if (!head) { yield chunk; continue }
          // The login shell there may print things of its own first.
          head = Buffer.concat([head, chunk])
          const at = head.indexOf(mark)
          if (at < 0 && head.length > 1_000_000) throw new Error('no data')
          if (at < 0) continue
          yield head.subarray(at + mark.length)
          head = null
        }
      }, createWriteStream(part, { mode: 0o600 }))
      if (await ended !== 0 || (await fs.stat(part)).size !== size) throw new Error('cut off')
      await fs.rename(part, target)
      await fs.chmod(target, 0o444)
      return target
    } catch {
      child.kill()
      await fs.rm(part, { force: true }).catch(() => {})
      return null
    } finally { clearTimeout(quiet) }
  }

  const locate = async (entry, paths, maps, onFetch) => {
    const mounts = await mountsHere()
    const bases = await basesOf(entry, paths.some((path) => !isDiskPath(path)))
    if (!entry.host) return findHere(paths, bases, mounts)
    // Written as it is on this computer (/Volumes/…): no need to ask.
    const shared = await findHere(paths.filter((path) => mountFor(path, mounts)), [], mounts)
    if (shared) return shared
    const { code, out } = await runOnce(entry.host, locateCommand(paths, bases))
    const there = code === 'ok' ? parseLocated(out) : null
    if (!there) {
      for (const path of paths) {
        // Not to be asked now: the shared folder is there all the same.
        const place = code === 'ok' ? null : await findHere(placesHere(path, { maps, mounts }), [], mounts)
        if (place) return place
      }
      return (code === 'ok' && await findHere(paths.filter((path) => isAbsolute(path)), [], mounts)) || { code: code === 'ok' ? 'missing' : code }
    }
    for (const place of placesHere(there.path, { maps, mounts })) {
      const stat = await statHere(place, mounts)
      if (stat && stat.isDirectory() === there.folder && (there.folder || (stat.size === there.size && Math.abs(stat.mtimeMs / 1000 - there.time) <= 2))) return { path: place, stat }
    }
    if (there.folder) return { code: 'folder-there', name: basename(there.path) }
    if (there.size > MAX_COPY_BYTES) return { code: 'too-large', name: basename(there.path) }
    onFetch(basename(there.path))
    const path = await fetchCopy(entry.host, there)
    return path ? { path, stat: await fs.stat(path), copy: true, there: there.path } : { code: 'failed', name: basename(there.path) }
  }

  // → { ok, did, path, name, copy … } | { ok: false, code, name }
  //   did: 'tab' (the window opens `path`), 'look' (`url` or `text`), 'app', 'folder', 'reveal'
  return async function openAddress(entry, { paths, maps } = {}, onFetch = () => {}) {
    const asked = (Array.isArray(paths) ? paths : []).filter((path) => typeof path === 'string' && path && path.length < 4096 && !/[\0-\x1f\x7f]/.test(path) && !/^[\\/]{2}/.test(path)).slice(0, 60)
    const started = Date.now()
    const done = (result) => { trace('address', { ok: result.ok, did: result.did, file: result.kind, code: result.code, copy: Boolean(result.copy), remote: Boolean(entry.host), ms: Date.now() - started }); return result }
    if (!asked.length) return done({ ok: false, code: 'missing' })
    try {
      const found = await locate(entry, asked, Array.isArray(maps) ? maps : [], onFetch)
      if (!found?.path) return done({ ok: false, code: found?.code || 'missing', name: found?.name })
      const { path, stat, copy, there } = found
      const kind = await kindOf(path, stat)
      const result = { ok: true, kind, path, name: basename(there || path) || path, url: pathToFileURL(path).href, copy, there }
      if (kind === 'picture' || kind === 'video' || kind === 'audio') return done({ ...result, did: 'look' })
      if (kind === 'text' && stat.size <= MAX_TAB_BYTES) {
        const bytes = await fs.readFile(path)
        let utf8 = true
        try { new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { utf8 = false }
        // A tab reads and writes UTF-8: another encoding would be saved broken.
        if (utf8 && !copy) return done({ ...result, did: 'tab' })
        const text = utf8 ? bytes.toString('utf8') : decodeText(bytes)
        if (text !== null) return done({ ...result, did: 'look', text: text.slice(0, MAX_LOOK_CHARS), cut: text.length > MAX_LOOK_CHARS, encoding: !utf8 })
      }
      if (kind === 'app') {
        const error = await shell.openPath(path)
        if (!error) return done({ ...result, did: 'app' })
      }
      // On a Mac a folder may be a program (Name.app).
      if (kind === 'folder' && platform !== 'darwin') {
        const error = await shell.openPath(path)
        if (!error) return done({ ...result, did: 'folder' })
      }
      shell.showItemInFolder(path)
      return done({ ...result, did: kind === 'folder' ? 'folder' : 'reveal' })
    } catch {
      return done({ ok: false, code: 'failed' })
    }
  }
}
