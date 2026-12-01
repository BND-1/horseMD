// Where an inserted image (or attached file) is copied — Typora's
// Preferences › Image › "When Insert…": ./assets (our default), the
// document's own folder, ./${filename}.assets, or a custom folder; and its
// per-document front matter `typora-copy-images-to`. The renderer sends the
// folder as the user wrote it (lib/image-folder.js); here it is expanded and
// resolved against the document. Pure: node:path / node:url / node:os only.
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

export const DEFAULT_IMAGE_FOLDER = './assets'

// The folder as written: `${filename}` is the document's name without its
// extension (Typora: `note.md` → `./note.assets`), a leading `~` the home
// folder. Anything that is not a non-empty string is the default.
export function expandImageFolder(folder, docPath, home = homedir()) {
  let spec = typeof folder === 'string' ? folder.trim() : ''
  if (!spec) spec = DEFAULT_IMAGE_FOLDER
  const name = basename(docPath, extname(docPath))
  spec = spec.replace(/\$\{filename\}/g, name)
  if (spec === '~' || /^~[\\/]/.test(spec)) spec = home + spec.slice(1)
  return spec
}

// The absolute folder for a saved document: a relative folder is read
// against the document's folder (Typora).
export function imageDirFor(docPath, folder, home) {
  const spec = expandImageFolder(folder, docPath, home)
  return isAbsolute(spec) ? resolve(spec) : resolve(dirname(docPath), spec)
}

// What the Markdown names `file` by: relative to the document with `/`
// (Typora: "use relative path if possible"); a file:// URL when there is no
// relative path (another drive on Windows) — a bare `D:/x.png` reads as a
// URL with scheme `d:`.
export function linkForFile(docPath, file) {
  const rel = relative(dirname(docPath), file)
  if (!rel) return basename(file)
  if (isAbsolute(rel)) return pathToFileURL(file).href
  return rel.split(sep).join('/')
}

// A destination written as raw Markdown text: `<…>` when it holds a blank or
// a bracket (CommonMark; what the serializer writes for such paths).
export function markdownDestination(path) {
  const text = String(path)
  if (!/[\s()<>]/.test(text)) return text
  return `<${text.replace(/[<>]/g, (c) => (c === '<' ? '%3C' : '%3E'))}>`
}

// True when `file` lies inside `dir` (both absolute, already real paths).
export function isInside(dir, file) {
  const prefix = dir.endsWith(sep) ? dir : dir + sep
  return file.startsWith(prefix)
}
