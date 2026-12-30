// What `[[…]]` links are looked up in, for every editor of this window: the
// Markdown files of the workspace (useWorkspace.js), those of the vault the
// document is in when the workspace does not hold all of it
// (main/note-folder.js), and for a document that is in no workspace folder the
// files beside it.
import { dirName, normalizePathKey } from '../paths.js'
import { isOtherFile, resolveWikiPath, splitWikiTarget } from './wiki-links.js'

let enabled = true
let files = []
let roots = []
let listed = false
// A folder's list stops at 5000 files (main/filesystem.js): beyond it, a file
// that is not in the list may still be there.
const LIST_LIMIT = 5000
const beside = new Map() // folder → its files; null while they are read
const listeners = new Set()

const tell = () => { for (const listener of [...listeners]) listener() }

export function onWikiFilesChanged(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const wikiLinksEnabled = () => enabled
export function setWikiLinksEnabled(value) {
  if (enabled === (value !== false)) return
  enabled = value !== false
  tell()
}

// `ready` false: the folders are still being read (minutes over a share).
export function setWikiWorkspace(nextFiles, nextRoots, ready) {
  files = nextFiles
  if (nextRoots.join('\n') !== roots.join('\n')) vaults.clear()
  roots = nextRoots
  listed = ready
  tell()
}
export const wikiRoots = () => roots
export const wikiListing = () => !listed

export const inWikiWorkspace = (path) => {
  const key = normalizePathKey(path)
  return roots.some((root) => key.startsWith(`${normalizePathKey(root)}/`))
}

const readBeside = (dir) => Promise.resolve(window.api.readDir(dir))
  .then((nodes) => (nodes || []).filter((node) => node.type === 'file'))
  .catch(() => [])
  .then((found) => { beside.set(dir, found); tell() })

function filesBeside(docPath) {
  const dir = dirName(docPath)
  if (!beside.has(dir)) {
    beside.set(dir, null)
    readBeside(dir)
  }
  return beside.get(dir)
}
// The document's vault: { root, covered, files, complete, ms }, null when it is
// in none; undefined while it is read. By the document's folder.
const vaults = new Map()
const readVault = (dir, docPath) => {
  const started = Date.now()
  return Promise.resolve(window.api.noteVault(docPath, roots)).catch(() => null)
    .then((vault) => { vaults.set(dir, vault && { ...vault, ms: Date.now() - started, docPath }); tell() })
}
function vaultAround(docPath) {
  if (!docPath || !window.api?.noteVault) return null
  const dir = dirName(docPath)
  if (!vaults.has(dir)) {
    vaults.set(dir, undefined)
    readVault(dir, docPath)
  }
  return vaults.get(dir)
}

// Files made or renamed elsewhere: read again when the window comes back (what
// was known stands until then); not a vault that took long.
if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => {
    for (const dir of beside.keys()) readBeside(dir)
    for (const [dir, vault] of vaults) if (vault && !vault.covered && vault.ms < 2000) readVault(dir, vault.docPath)
  })
}

// → { state: 'found', path, anchor } (path '' = this document),
//   'missing', or 'unknown' (cannot be told yet, or not a Markdown file; a
//   click looks for it).
export function lookUpWikiLink(target, docPath) {
  const { path, anchor } = splitWikiTarget(target)
  if (!path) return { state: 'found', path: '', anchor }
  const vault = vaultAround(docPath)
  const outside = Boolean(docPath) && !inWikiWorkspace(docPath)
  const near = outside ? filesBeside(docPath) : []
  const found = resolveWikiPath(path, docPath, vault?.files) || resolveWikiPath(path, docPath, near) || resolveWikiPath(path, docPath, files)
  if (found) return { state: 'found', path: found, anchor }
  // All of what it can be in was read.
  const known = listed && files.length <= LIST_LIMIT && (vault ? vault.complete && (!vault.covered || files.length > 0) : vault === null && !outside && files.length > 0)
  return { state: known && !isOtherFile(path) ? 'missing' : 'unknown', path, anchor }
}
