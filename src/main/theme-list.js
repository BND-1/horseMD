// Which CSS files in the themes folder are themes (#195).
//
// Typora lists every top-level `*.css` of its theme folder except
// `*.user.css` (its additions on top of a theme: base.user.css,
// <theme>.user.css). HorseMD also scans subfolders, so a downloaded theme
// folder dropped in as a whole works — and a theme's support files would be
// listed as themes of their own (typora-vue-theme: `vue/fonts.css`, only
// @font-face rules, imported by vue.css). Left out:
//   - `*.user.css`;
//   - in a subfolder: a CSS file that another CSS file here @imports;
//   - in a subfolder: anything inside a theme's resource folder:
//     `<dir>/<name>/…` next to `<dir>/<name>.css` (Typora themes ship
//     `name.css` + `name/`).
// Top-level files stay listed as in Typora (a theme may @import another
// one it builds on).
import { promises as fs } from 'node:fs'
import { join, posix } from 'node:path'
import { localImportRefs } from './theme-css.js'

const MAX_DEPTH = 4
const MAX_FILES = 300
const MAX_READ = 512 * 1024

async function collect(dir, root, depth, acc) {
  if (depth > MAX_DEPTH || acc.length > MAX_FILES) return
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue
    const full = join(dir, e.name)
    if (e.isDirectory()) {
      await collect(full, root, depth + 1, acc)
    } else if (/\.css$/i.test(e.name)) {
      const rel = full.slice(root.length + 1).replace(/\\/g, '/')
      const relDir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''
      acc.push({ file: rel, name: e.name.replace(/\.css$/i, ''), dir: relDir })
    }
  }
}

const lower = (value) => value.toLowerCase()

// Pure: `files` as collected, `importsOf(file)` → the refs it @imports (as
// written, relative to it).
export function themeEntries(files, importsOf = () => []) {
  const present = new Set(files.map((f) => lower(f.file)))
  const imported = new Set()
  for (const f of files) {
    for (const ref of importsOf(f.file) || []) {
      const target = posix.normalize(posix.join(f.dir || '.', ref.split(/[?#]/)[0]))
      if (!target.startsWith('../')) imported.add(lower(target))
    }
  }
  const inResourceFolder = (file) => {
    const parts = file.split('/')
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join('/')
      if (present.has(lower(`${folder}.css`))) return true
    }
    return false
  }
  // Top-level files are Typora's themes (all of them but *.user.css); the
  // other two rules are for what sits in subfolders.
  return files.filter((f) =>
    !/\.user\.css$/i.test(f.file) &&
    (!f.dir || (!imported.has(lower(f.file)) && !inResourceFolder(f.file)))
  )
}

export async function listThemeFiles(root, { readFile = (path) => fs.readFile(path, 'utf8') } = {}) {
  const files = []
  await collect(root, root, 0, files)
  const imports = new Map()
  for (const f of files) {
    try {
      const text = String(await readFile(join(root, f.file))).slice(0, MAX_READ)
      imports.set(f.file, localImportRefs(text))
    } catch {
      imports.set(f.file, [])
    }
  }
  return themeEntries(files, (file) => imports.get(file))
    .sort((a, b) => a.name.localeCompare(b.name) || a.file.localeCompare(b.file))
}
