// What the user attached to a question — files and whole folders — as text
// (docs/ai-and-agent-prd.md §5.6). Only the paths handed in are read, at the
// moment the question is sent. Bounded in files, characters, size and time: a
// folder may be a whole disk, or a share that answers slowly.
import fs from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { IGNORED_DIRS } from '../filesystem.js'
import { isWord, wordText } from './office-text.js'

const MAX_FILE_BYTES = 4 * 1024 * 1024
const MAX_WORD_BYTES = 100 * 1024 * 1024 // mostly its pictures
const MAX_LISTED = 2000
const MAX_READ = 300
const MAX_MS = 15_000
const TEXT = /^\.(md|markdown|mdx|txt|csv|tsv|json|ya?ml|toml|xml|html?|css|jsx?|mjs|cjs|tsx?|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|cs|php|sh|sql|tex|rst|org|log|ini|conf|srt|vtt)$/i

async function readText(path) {
  const stat = await fs.stat(path)
  if (!stat.isFile()) return null
  const word = isWord(path)
  if (stat.size > (word ? MAX_WORD_BYTES : MAX_FILE_BYTES)) return { error: 'too-big' }
  const bytes = await fs.readFile(path)
  if (word) return wordText(bytes)
  if (bytes.subarray(0, 8192).includes(0)) return { error: 'not-text' }
  return { text: bytes.toString('utf8').replace(/^\uFEFF/, '') }
}

// The Markdown files under a folder, nearest first: a folder's own files come
// before those of its subfolders, each in the order the tree shows.
async function listFolder(root, { markdownPattern, until }) {
  const found = []
  let level = [{ dir: root, rel: basename(root), depth: 0 }]
  let complete = true
  while (level.length) {
    const next = []
    for (const { dir, rel, depth } of level) {
      if (found.length >= MAX_LISTED || Date.now() > until) return { found, complete: false }
      let entries
      try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch (error) {
        if (dir === root) throw error
        complete = false
        continue
      }
      entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue
        if (entry.isDirectory()) {
          if (depth < 12 && !IGNORED_DIRS.has(entry.name)) next.push({ dir: join(dir, entry.name), rel: `${rel}/${entry.name}`, depth: depth + 1 })
        } else if (entry.isFile() && markdownPattern.test(entry.name) && found.length < MAX_LISTED) {
          found.push({ path: join(dir, entry.name), rel: `${rel}/${entry.name}` })
        }
      }
    }
    level = next
  }
  return { found, complete }
}

// → one result per item: { path, kind, name, files: [{ path, rel, text }],
//   total, names, chars, complete, error, pictures (in a Word file: only
//   marked in its text) }. `live`: path → text of documents
// open in the editor, which count as they are on screen. `exclude`: sent
// already (the document being worked in).
export async function collectAttachments(items, { markdownPattern, budget = 300_000, live = {}, exclude = [], texts = true, maxMs = MAX_MS } = {}) {
  const until = Date.now() + maxMs
  const seen = new Set(exclude)
  let left = Math.max(0, Number(budget) || 0)
  const out = []
  for (const item of (Array.isArray(items) ? items : []).slice(0, 50)) {
    const path = String(item?.path || '')
    const result = { path, kind: 'file', name: basename(path), files: [], total: 1, chars: 0, complete: true }
    out.push(result)
    try {
      let list
      if ((await fs.stat(path)).isDirectory()) {
        result.kind = 'folder'
        const { found, complete } = await listFolder(path, { markdownPattern, until })
        Object.assign(result, { total: found.length, complete, names: found.slice(0, 500).map((file) => file.rel) })
        if (!texts) continue // only counted: the chip under the field
        list = found
      } else {
        if (!TEXT.test(extname(path)) && !markdownPattern.test(path) && !isWord(path)) { result.error = 'not-text'; continue }
        list = [{ path, rel: basename(path) }]
      }
      for (const [at, file] of list.entries()) {
        if (seen.has(file.path)) continue
        if (left <= 0 || at >= MAX_READ || Date.now() > until) { result.complete = false; break }
        const read = Object.hasOwn(live, file.path) ? { text: String(live[file.path]) } : await readText(file.path).catch((error) => ({ error: error.code || 'failed' }))
        if (!read || read.error) {
          if (result.kind === 'file') result.error = read?.error || 'not-text'
          else result.complete = false
          continue
        }
        seen.add(file.path)
        const text = read.text.slice(0, left)
        if (text.length < read.text.length) result.complete = false
        left -= text.length
        if (read.pictures) result.pictures = (result.pictures || 0) + read.pictures
        result.chars += text.length
        result.files.push(texts ? { ...file, text } : { path: file.path, rel: file.rel })
      }
    } catch (error) {
      result.error = error?.code === 'ENOENT' ? 'missing' : 'unreadable'
    }
  }
  return out
}
