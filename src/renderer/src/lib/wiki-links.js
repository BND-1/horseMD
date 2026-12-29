// Obsidian's internal links: `[[笔记]]`, `[[文件夹/笔记#小标题|显示的字]]`
// (user request 2026-12-29). The document keeps them as the text they are, so
// a save writes them byte for byte; editor-wiki-link.js only draws them.
// Here: finding them in a text, and which file one means. Pure.

// `!` before it is an embed (`![[图.png]]`): not a link, shown as written.
const WIKI_LINK_RE = /(!?)\[\[([^[\]\n\uFFFC]+)\]\]/g

// → [{ from, to, target, textFrom, textTo }]: offsets in `text`, the shown
// part (after the first `|`, else the target) between textFrom and textTo.
// `[[ x ]]` with blanks inside is a shell test, not a link.
export function scanWikiLinks(text) {
  const found = []
  if (!text || !text.includes('[[')) return found
  WIKI_LINK_RE.lastIndex = 0
  let match
  while ((match = WIKI_LINK_RE.exec(text))) {
    const inner = match[2]
    if (match[1] || inner !== inner.trim()) continue
    const bar = inner.indexOf('|')
    const target = (bar < 0 ? inner : inner.slice(0, bar)).trim()
    if (!target || target === '#') continue
    const from = match.index
    const start = from + 2
    const shown = bar >= 0 && inner.slice(bar + 1).trim()
    found.push({
      from,
      to: from + inner.length + 4,
      target,
      textFrom: shown ? start + bar + 1 : start,
      textTo: bar >= 0 && !shown ? start + bar : start + inner.length
    })
  }
  return found
}

// A text without the brackets (a heading in the outline).
export function withoutWikiLinks(text) {
  const value = String(text || '')
  const links = scanWikiLinks(value)
  return links.reduceRight((out, link) => out.slice(0, link.from) + value.slice(link.textFrom, link.textTo) + out.slice(link.to), value)
}

// The Markdown Pandoc gets: it does not read `[[…]]`. Only in text (not in
// code or formulas); in a table the bar is written `\|`.
export function plainWikiLinks(markdown, parse) {
  const source = String(markdown || '')
  if (!source.includes('[[')) return source
  const edits = []
  const walk = (node) => {
    if (node.type === 'text') {
      const start = node.position?.start?.offset
      const end = node.position?.end?.offset
      if (!Number.isInteger(start) || !Number.isInteger(end)) return
      for (const link of scanWikiLinks(source.slice(start, end))) {
        let shown = source.slice(start + link.textFrom, start + link.textTo)
        if (shown.endsWith('\\')) shown = shown.slice(0, -1)
        edits.push({ start: start + link.from, end: start + link.to, text: shown })
      }
      return
    }
    for (const child of node.children || []) walk(child)
  }
  walk(parse(source))
  return edits.reduceRight((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), source)
}

// `文件夹/笔记#一#二` → { path: '文件夹/笔记', anchor: '二' }. `#^id` names a
// block, which only Obsidian knows: the file opens.
export function splitWikiTarget(target) {
  const text = String(target || '')
  const hash = text.indexOf('#')
  const path = (hash < 0 ? text : text.slice(0, hash)).trim()
  const last = hash < 0 ? '' : text.slice(text.lastIndexOf('#') + 1).trim()
  return { path, anchor: last.startsWith('^') ? '' : last }
}

const MD_EXT_RE = /\.(md|markdown|mdx)$/i
// A file that is not Markdown (`[[合同.pdf]]`), not a name with a dot in it
// (`[[v1.2]]`, `[[2026.06.04]]`).
export const isOtherFile = (path) => !MD_EXT_RE.test(path) && /\.[a-z][a-z0-9]{1,5}$/i.test(path)

// macOS lists names decomposed; Obsidian does not tell capitals apart.
const keyOf = (text) => String(text || '').normalize('NFC').toLowerCase()
const partsOf = (path) => keyOf(path).replace(/\\/g, '/').split('/').filter((part) => part && part !== '.')

const indexes = new WeakMap()
function indexOf(files) {
  let index = indexes.get(files)
  if (!index) {
    index = new Map()
    for (const file of files) {
      const parts = partsOf(file.path)
      const name = (parts.pop() || '').replace(MD_EXT_RE, '')
      if (!name) continue
      const entry = { path: file.path, folder: parts }
      if (index.has(name)) index.get(name).push(entry)
      else index.set(name, [entry])
    }
    indexes.set(files, index)
  }
  return index
}

const sharedStart = (a, b) => {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1
  return n
}

// The Markdown file `path` (without its `#…`) means, for a document at
// `docPath`: the files of that name (below the folders written before it), and
// of several the one nearest to the document (the same one on every device). null when there is none.
export function resolveWikiPath(path, docPath, files) {
  if (!files?.length) return null
  const docFolder = docPath ? partsOf(docPath).slice(0, -1) : null
  let wanted = partsOf(String(path).replace(MD_EXT_RE, ''))
  let exact = false
  if (wanted.includes('..')) {
    if (!docFolder) return null
    const full = [...docFolder]
    for (const part of wanted) {
      if (part === '..') full.pop()
      else full.push(part)
    }
    wanted = full
    exact = true
  }
  const name = wanted.pop()
  const same = (indexOf(files).get(name) || []).filter(({ folder }) => {
    if (exact && folder.length !== wanted.length) return false
    const offset = folder.length - wanted.length
    return offset >= 0 && wanted.every((part, i) => folder[offset + i] === part)
  })
  if (same.length < 2) return same[0]?.path ?? null
  const away = ({ folder }) => {
    if (!docFolder) return folder.length
    const shared = sharedStart(folder, docFolder)
    return folder.length + docFolder.length - 2 * shared
  }
  return [...same].sort((a, b) => away(a) - away(b) || a.folder.length - b.folder.length || (a.path < b.path ? -1 : 1))[0].path
}
