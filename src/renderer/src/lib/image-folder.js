// Where inserted images and attached files are copied (Typora: Preferences ›
// Image › "When Insert…"; Settings › 文件与图片 › 插入图片时). The folder is
// sent to main as written; main/image-folder.js expands `${filename}` / `~`
// and resolves it against the document.
//
// Read live: useSharedPrefs sets the preference here during render (like the
// LaTeX delimiter flag), so every paste / drop / save reads the current one
// without threading it through props.

export const IMAGE_SAVE_MODES = ['assets', 'filename-assets', 'same', 'custom']
export const DEFAULT_IMAGE_SAVE_MODE = 'assets'

const FOLDER_OF_MODE = {
  assets: './assets',
  'filename-assets': './${filename}.assets',
  same: './'
}

let prefs = { mode: DEFAULT_IMAGE_SAVE_MODE, folder: '' }

export function setImageSavePrefs(mode, folder) {
  prefs = {
    mode: IMAGE_SAVE_MODES.includes(mode) ? mode : DEFAULT_IMAGE_SAVE_MODE,
    folder: typeof folder === 'string' ? folder : ''
  }
}

// The folder from the settings. 指定文件夹 with nothing filled in is ./assets.
export function settingsImageFolder({ mode, folder } = prefs) {
  if (mode === 'custom') return String(folder || '').trim() || FOLDER_OF_MODE.assets
  return FOLDER_OF_MODE[mode] || FOLDER_OF_MODE.assets
}

// The YAML of a document's front matter (`---` … `---` / `...` at the very
// start), or ''.
export function frontmatterYaml(markdown) {
  const m = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(String(markdown || '').slice(0, 65536))
  return m ? m[1] : ''
}

// Typora's per-document `typora-copy-images-to: <folder>`; it wins over the
// settings (Typora). `upload` / `ipic` mean "upload" in Typora, which here is
// the image-host command's job: not a folder.
export function frontmatterImageFolder(yaml) {
  const m = /^typora-copy-images-to[ \t]*:[ \t]*(.*?)[ \t]*$/m.exec(String(yaml || ''))
  if (!m) return null
  let value = m[1].replace(/[ \t]+#.*$/, '').trim()
  const quoted = /^(['"])(.*)\1$/.exec(value)
  if (quoted) value = quoted[2]
  if (!value || /^(upload|ipic)$/i.test(value)) return null
  return value
}

// The folder for a document: its front matter, else the settings. `yaml` is
// the front matter's YAML (rich editor) — pass `markdown` for raw text.
export function imageFolderFor({ yaml, markdown } = {}) {
  const fromDocument = frontmatterImageFolder(yaml ?? frontmatterYaml(markdown))
  return fromDocument || settingsImageFolder()
}

// Image folders in the file tree (#194): the tree lists Markdown only, so a
// folder of pasted images (`assets`, Typora's `<name>.assets`, the folder
// set under 插入图片时) showed up and opened empty. Such a folder is left out
// of the tree unless it holds Markdown (lib/tree-image-folders.js) or hidden
// files are shown. `assets` / `*.assets` count whatever the setting is:
// documents keep the folders an earlier setting (or Typora) made. A name
// with `${filename}` counts only next to a Markdown file of that name
// (`./${filename}` alone would otherwise match every folder); an absolute
// folder is matched by path, `${filename}` there as any name.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const FILENAME = escapeRe('${filename}')
const templateRe = (s, flags, capture) => new RegExp(`^${escapeRe(s).split(FILENAME).join(capture ? '(.+?)' : '.+')}$`, flags)
const isAbsoluteFolder = (s) => /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(s)
const MD_STEM_RE = /\.(?:md|markdown|mdx)$/i

export function imageFolderMatcher({ mode, folder } = prefs) {
  const names = [/^assets$/i, /^.+\.assets$/i]
  let perDocument = null
  let fullPath = null
  if (mode === 'custom' || mode === 'filename-assets') {
    const written = String(mode === 'custom' ? folder || '' : FOLDER_OF_MODE[mode]).trim().replace(/\\/g, '/')
    if (isAbsoluteFolder(written)) {
      const key = written.replace(/\/+$/, '')
      if (key) fullPath = templateRe(key, /^[A-Za-z]:/.test(key) ? 'i' : '', false)
    } else {
      const first = written.replace(/^(\.\/)+/, '').split('/')[0]
      if (first && first !== '.' && first !== '..' && !first.startsWith('~')) {
        if (first.includes('${filename}')) perDocument = templateRe(first, '', true)
        else names.push(templateRe(first, '', false))
      }
    }
  }
  // `siblings`: the other entries of the folder the node is in.
  return (node, siblings = []) => {
    if (!node || node.type !== 'dir') return false
    const name = node.name || ''
    if (names.some((re) => re.test(name))) return true
    if (perDocument) {
      const m = perDocument.exec(name)
      if (m) {
        const stems = m.slice(1)
        const docs = new Set(siblings.filter((n) => n.type !== 'dir' && MD_STEM_RE.test(n.name || '')).map((n) => n.name.replace(MD_STEM_RE, '')))
        if (stems.length && stems.every((stem) => docs.has(stem))) return true
      }
    }
    return Boolean(fullPath && fullPath.test(String(node.path || '').replace(/\\/g, '/').replace(/\/+$/, '')))
  }
}
