import fs from 'node:fs/promises'
import { basename, dirname, extname, join, parse, sep } from 'node:path'

// Where an open file went when it is no longer at its path (user report
// 2026-12-26: an agent renumbered folders, 第09集-零下/剧本.md became
// 第10集-零下/剧本.md, and the open tab kept the old text without a word).
// Only a suggestion for a button, never followed by itself: a copy in an
// archive folder has the same bytes as the file that is gone.

const MAX_ENTRIES = 200
const MAX_BYTES = 5 * 1024 * 1024

// A folder's name without its numbers; '' when nothing telling is left
// (第1章 → 第2章 is another chapter, not the same one renumbered).
export function renumberedKey(name) {
  const key = String(name || '').normalize('NFC').toLowerCase().replace(/[0-9０-９]+/g, '#')
  const telling = key.replace(/第#[\p{Script=Han}]?/gu, '').replace(/#/g, '').replace(/[\s\p{P}\p{S}]+/gu, '')
  return key.includes('#') && telling.length >= 2 ? key : ''
}

const list = async (dir) => {
  try {
    return (await fs.readdir(dir, { withFileTypes: true })).filter((entry) => !entry.name.startsWith('.')).slice(0, 2000)
  } catch {
    return null
  }
}

// 'same' (these bytes), 'other' (a file with another text) or ''.
const compare = async (path, bytes) => {
  try {
    const st = await fs.stat(path)
    if (!st.isFile()) return ''
    if (!bytes.length || st.size !== bytes.length || st.size > MAX_BYTES) return 'other'
    return (await fs.readFile(path)).equals(bytes) ? 'same' : 'other'
  } catch {
    return ''
  }
}

// `content`: the text the tab read from / wrote to `path` last.
// → { path, exact } (exact: the same bytes; else the same file name in the
// same folder under another number), or null when nothing or more than one
// place fits.
export async function findMovedFile(path, content) {
  if (typeof path !== 'string' || !path || typeof content !== 'string') return null
  const bytes = content.trim() ? Buffer.from(content, 'utf8') : Buffer.alloc(0)
  // The deepest folder that is still there, and the first part that is not.
  const root = parse(path).root
  let there = dirname(path)
  let gone = basename(path)
  const rest = []
  let entries = await list(there)
  while (!entries) {
    if (there === root || dirname(there) === there) return null
    rest.unshift(gone)
    gone = basename(there)
    there = dirname(there)
    entries = await list(there)
  }
  const same = []
  const likely = []
  const look = async (candidate, folder = '') => {
    if (candidate === path) return
    const result = await compare(candidate, bytes)
    if (result === 'same') same.push(candidate)
    else if (result && folder && renumberedKey(folder) && renumberedKey(folder) === renumberedKey(gone)) likely.push(candidate)
  }
  const folders = (items) => items.filter((entry) => entry.isDirectory()).slice(0, MAX_ENTRIES)
  if (rest.length) {
    // A folder on the way was renamed / moved: the same path below another one.
    for (const entry of folders(entries)) await look(join(there, entry.name, ...rest), entry.name)
  } else {
    // The folder is there: renamed in it, or moved one folder down / up / over.
    const ext = extname(path).toLowerCase()
    if (bytes.length) {
      for (const entry of entries.filter((item) => item.isFile() && extname(item.name).toLowerCase() === ext).slice(0, MAX_ENTRIES)) await look(join(there, entry.name))
      for (const entry of folders(entries)) await look(join(there, entry.name, gone))
      const up = dirname(there)
      if (up !== there) {
        await look(join(up, gone))
        for (const entry of folders(await list(up) || [])) {
          if (join(up, entry.name) !== there) await look(join(up, entry.name, gone))
        }
      }
    }
  }
  if (same.length === 1) return { path: same[0], exact: true }
  if (!same.length && likely.length === 1) return { path: likely[0], exact: false }
  return null
}

// Is the disk / share the file was on gone, rather than the file (a laptop
// that slept, an unplugged drive)? Then nothing is known about the file.
export async function volumeAway(path, { platform = process.platform, stat = fs.stat } = {}) {
  let mount = parse(path).root
  if (platform === 'darwin') mount = /^\/Volumes\/[^/]+/.exec(path)?.[0] || mount
  else if (platform === 'linux') mount = /^\/(?:mnt|media\/[^/]+|run\/media\/[^/]+)\/[^/]+/.exec(path)?.[0] || mount
  if (!mount || mount === path) return false
  try {
    await stat(mount.endsWith(sep) || platform !== 'win32' ? mount : mount + sep)
    return false
  } catch {
    return true
  }
}
