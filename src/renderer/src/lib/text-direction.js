import { normalizePathKey } from '../paths.js'
import { frontmatterDocumentLanguage } from '../../../shared/export/frontmatter.js'

// Which way a text is written (#218): Persian, Arabic, Hebrew… from right to
// left. By itself each block takes the direction of its own words, as in
// Obsidian; a file can also be set as a whole (its front matter `dir:`, as
// Pandoc reads it, or the person's own choice, kept on this device: nothing
// is written into the file).

// (without the `u` flag: it runs over whole files)
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]|[\ud802\ud803\ud83a\ud83b][\udc00-\udfff]/
// Only letters say a direction (not the digits and marks of these blocks).
const RTL_LETTER = /(?=\p{L})[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const FIRST_LETTER = /\p{L}/u

export const hasRtl = (text) => RTL.test(text || '')

// How many words go each way. A word goes the way of its first letter; Chinese
// and Japanese have no spaces, so there every character is one.
export function directionWeight(text) {
  const weight = { rtl: 0, ltr: 0 }
  if (!text) return weight
  for (const word of text.split(/\s+/)) {
    const cjk = word.match(CJK)?.length || 0
    if (cjk) weight.ltr += cjk
    else if (!/^(?:https?:\/\/|www\.)/i.test(word)) {
      const letter = FIRST_LETTER.exec(word)?.[0]
      if (letter) weight[RTL_LETTER.test(letter) ? 'rtl' : 'ltr'] += 1
    }
  }
  return weight
}

// '' without a word. 40 %, not half: names and terms in Latin letters are
// common in Persian and Arabic, the other way round is rare (the rule and the
// number are Google's, goog.i18n.bidi.estimateDirection).
export const directionOf = ({ rtl, ltr }, share = 0.4) => (rtl + ltr === 0 ? '' : rtl / (rtl + ltr) > share ? 'rtl' : 'ltr')
// A whole file: what most of it is.
export const fileDirectionOf = (weight) => directionOf(weight, 0.5) || 'ltr'

const asDirection = (value) => (/^(?:rtl|ltr)$/i.test(value || '') ? value.toLowerCase() : '')
export const frontmatterDirection = (yaml) => asDirection(frontmatterDocumentLanguage(yaml).dir)

// The direction of a whole Markdown text by itself.
export function markdownDirection(markdown) {
  const text = String(markdown || '')
  const yaml = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1]
  const written = yaml ? frontmatterDirection(yaml) : ''
  if (written) return written
  if (!hasRtl(text)) return 'ltr'
  const prose = text.slice(0, 200000).replace(/^(`{3,}|~{3,})[\s\S]*?^\1/gm, '').replace(/`[^`\n]*`/g, '')
  return fileDirectionOf(directionWeight(prose))
}

// ---- the person's choice for a file ---------------------------------------
const KEY = 'horsemd.textDirection.v1'
const MAX_FILES = 2000
const listeners = new Set()
const untitled = new Map() // documents without a file, by tab
let choices = null

const load = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}')
    return Object.fromEntries(Object.entries(saved || {}).filter(([, dir]) => asDirection(dir)))
  } catch {
    return {}
  }
}
const current = () => (choices ||= load())
const changed = () => listeners.forEach((listener) => listener())
const commit = (next) => {
  const files = Object.keys(next)
  choices = files.length > MAX_FILES ? Object.fromEntries(files.slice(-MAX_FILES).map((file) => [file, next[file]])) : next
  try { localStorage.setItem(KEY, JSON.stringify(choices)) } catch { /* private mode */ }
  // Chromium may keep it in memory for minutes.
  try { globalThis.window?.api?.flushStorage?.() } catch { /* best effort */ }
  changed()
}
// Another window set one.
globalThis.window?.addEventListener?.('storage', (event) => {
  if (event.key !== KEY) return
  choices = null
  changed()
})

// `doc`: { path, tabId }. A choice is 'rtl', 'ltr' or '' (by the text).
export const textDirection = {
  subscribe: (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  of: ({ path, tabId } = {}) => (path ? current()[normalizePathKey(path)] : untitled.get(tabId)) || '',
  set: ({ path, tabId } = {}, dir) => {
    const value = asDirection(dir)
    if (path) {
      const { [normalizePathKey(path)]: _old, ...rest } = current()
      commit(value ? { ...rest, [normalizePathKey(path)]: value } : rest)
      return
    }
    if (value) untitled.set(tabId, value)
    else untitled.delete(tabId)
    changed()
  },
  // Saved under a (new) name.
  saved: (doc, path) => {
    const dir = textDirection.of(doc)
    untitled.delete(doc.tabId)
    if (dir && path && !textDirection.of({ path })) textDirection.set({ path }, dir)
  },
  // A file or folder renamed or moved by HorseMD.
  moved: (oldPath, newPath) => {
    const from = normalizePathKey(oldPath)
    const to = normalizePathKey(newPath)
    if (!from || !to || from === to) return
    const under = (file) => file === from || file.startsWith(from + '/')
    if (!Object.keys(current()).some(under)) return
    commit(Object.fromEntries(Object.entries(current()).map(([file, dir]) => [under(file) ? to + file.slice(from.length) : file, dir])))
  }
}

// Source mode and plain text: every line by itself (`dir="auto"`, one
// paragraph a line in a textarea), or the whole as chosen. Without a letter
// written from right to left nothing is set.
export function attachTextareaDirection(textarea, getDoc) {
  const update = () => {
    const dir = textDirection.of(getDoc()) || (hasRtl(textarea.value) ? 'auto' : '')
    if ((textarea.getAttribute('dir') || '') === dir) return
    if (dir) textarea.setAttribute('dir', dir)
    else textarea.removeAttribute('dir')
    textarea.dispatchEvent(new Event('hm-direction'))
  }
  textarea.addEventListener('input', update)
  const off = textDirection.subscribe(update)
  update()
  return () => {
    textarea.removeEventListener('input', update)
    off()
  }
}
