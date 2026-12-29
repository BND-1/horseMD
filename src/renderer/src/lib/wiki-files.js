// What `[[…]]` links are looked up in, for every editor of this window: the
// Markdown files of the workspace (useWorkspace.js), and for a document that
// is in none of its folders the files beside it.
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
// Files made or renamed elsewhere: read again when the window comes back (what
// was known stands until then).
if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => { for (const dir of beside.keys()) readBeside(dir) })
}

// → { state: 'found', path, anchor } (path '' = this document),
//   'missing', or 'unknown' (cannot be told yet, or not a Markdown file).
export function lookUpWikiLink(target, docPath) {
  const { path, anchor } = splitWikiTarget(target)
  if (!path) return { state: 'found', path: '', anchor }
  const outside = Boolean(docPath) && !inWikiWorkspace(docPath)
  const near = outside ? filesBeside(docPath) : []
  const found = (near?.length && resolveWikiPath(path, docPath, near)) || resolveWikiPath(path, docPath, files)
  if (found) return { state: 'found', path: found, anchor }
  const sure = near && listed && (outside || files.length > 0) && files.length <= LIST_LIMIT && !isOtherFile(path)
  return { state: sure ? 'missing' : 'unknown', path, anchor }
}
