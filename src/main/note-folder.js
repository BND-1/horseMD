// Where a `[[笔记]]` is looked for beyond the workspace's list (user report
// 2026-12-30: `wiki_daily/projects/company/专利评审.md` names a file in
// `wiki_daily/events/专利`, which Obsidian finds). Obsidian looks through the
// whole vault: the folder with `.obsidian` in it. The document may be open by
// itself, or only a part of its vault be in the workspace.
import fs from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse, relative, sep } from 'node:path'
import { IGNORED_DIRS } from './filesystem.js'
import { isOtherFile, resolveWikiPath } from '../renderer/src/lib/wiki-links.js'

const LIST_LIMIT = 20_000
const LIST_MS = 15_000
const FIND_MS = 6_000
const AT_ONCE = 16

const exists = (path) => fs.stat(path).then((stat) => stat.isDirectory(), () => false)
export const isInside = (path, folder) => {
  const rel = relative(folder, path)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

// Folders that hold everything of a person or a computer: no one's notes.
const tooWide = (dir, home) => dir === parse(dir).root || isInside(home, dir) || /^\/(Volumes|media|mnt)(\/[^/]+)?$/.test(dir) || /^\\\\[^\\]+\\[^\\]+\\?$/.test(dir)

// The document's folder and those above it, nearest first.
const foldersAbove = (docPath) => {
  const out = []
  for (let dir = dirname(docPath); ; dir = dirname(dir)) {
    out.push(dir)
    if (dirname(dir) === dir) return out
  }
}

// The nearest folder above that is an Obsidian vault, else a cloud-synced one.
export async function vaultOf(docPath) {
  const above = foldersAbove(docPath)
  for (const mark of ['.obsidian', '.horsemd']) {
    const found = await Promise.all(above.map((dir) => exists(join(dir, mark))))
    if (found.includes(true)) return above[found.indexOf(true)]
  }
  return null
}

// Every file below `root` that `take` wants. → true when all of it was read.
async function walk(root, { skip, showHidden, until, take }) {
  let level = [root]
  let whole = true
  while (level.length) {
    const next = []
    for (let i = 0; i < level.length; i += AT_ONCE) {
      if (Date.now() > until) return false
      const lists = await Promise.all(level.slice(i, i + AT_ONCE).map((dir) => fs.readdir(dir, { withFileTypes: true }).then((entries) => [dir, entries], () => { whole = false; return [dir, []] })))
      for (const [dir, entries] of lists) {
        for (const entry of entries) {
          if (entry.name.startsWith('.') && !showHidden) continue
          const path = join(dir, entry.name)
          if (entry.isDirectory()) { if (!IGNORED_DIRS.has(entry.name) && path !== skip) next.push(path) }
          else if (take(path, entry.name) === false) return false
        }
      }
    }
    level = next
  }
  return whole
}

// The Markdown files of the vault a document is in, unless the workspace has
// all of it already (`covered`). null: it is in none, or on a share, where
// reading all of it takes minutes (a click looks for the one file then).
export async function listVault(docPath, { roots = [], markdownPattern, showHidden = false, isNetworkPath = async () => false, limit = LIST_LIMIT, ms = LIST_MS } = {}) {
  if (typeof docPath !== 'string' || !isAbsolute(docPath)) return null
  const root = await vaultOf(docPath)
  if (!root) return null
  if (roots.some((folder) => isAbsolute(String(folder)) && isInside(root, folder))) return { root, covered: true, files: [], complete: true }
  if (await isNetworkPath(root)) return { root, covered: false, files: [], complete: false }
  const files = []
  const complete = await walk(root, {
    showHidden,
    until: Date.now() + ms,
    take: (path, name) => { if (markdownPattern.test(name)) files.push({ name, path }); return files.length < limit }
  })
  return { root, covered: false, files, complete }
}

const keyOf = (name) => name.normalize('NFC').toLowerCase()

// The file `target` (a link's words without `#…`) means: in the document's
// vault; without one in the workspace folder it is in; without that in the
// folders above it, nearest first; then in the other workspace folders.
// Several of the name: resolveWikiPath's rules.
export async function findNote(docPath, target, { roots = [], markdownPattern, showHidden = false, home = homedir(), ms = FIND_MS } = {}) {
  const doc = typeof docPath === 'string' && isAbsolute(docPath) ? docPath : null
  const words = String(target || '').slice(0, 1000)
  const name = keyOf(words.split(/[\\/]/).pop().replace(/\.(md|markdown|mdx)$/i, ''))
  if (!name) return null
  const folders = roots.filter((folder) => typeof folder === 'string' && isAbsolute(folder))
  const until = Date.now() + ms
  const other = isOtherFile(words)
  const look = async (root, skip) => {
    const files = []
    await walk(root, {
      skip,
      showHidden,
      until,
      take: (path, file) => {
        const markdown = markdownPattern.test(file)
        if (keyOf(markdown ? file.replace(/\.[^.]+$/, '') : file) === name && (markdown || other)) files.push({ path })
        return true
      }
    })
    return resolveWikiPath(words, doc, files)
  }
  const vault = doc && await vaultOf(doc)
  const own = doc && folders.filter((folder) => isInside(doc, folder)).sort((a, b) => a.length - b.length)[0]
  if (vault || own) {
    const found = await look(vault || own)
    if (found) return found
  } else if (doc) {
    let seen
    for (const dir of foldersAbove(doc)) {
      if (tooWide(dir, home) || Date.now() > until) break
      const found = await look(dir, seen)
      if (found) return found
      seen = dir
    }
  }
  for (const folder of folders) {
    if (folder === (vault || own) || Date.now() > until) continue
    const found = await look(folder)
    if (found) return found
  }
  return null
}
