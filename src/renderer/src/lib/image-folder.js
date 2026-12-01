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
