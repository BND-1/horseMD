// The highlighting of a code block's language is a file read the first time
// it is needed. The blocks were drawn plain and drawn again, coloured, when
// it had arrived: a document showed its code grey first, and Chromium laid the
// page out once more (Windows, 80 000 characters: 0.5 s after the text). So a
// document's languages are asked for before its editor is built.
import { languages } from '@codemirror/language-data'

// Alias → language, as Milkdown's LanguageLoader reads the list (the last
// entry with an alias wins). ```svg is highlighted as XML (#166).
let known = null
const languageFor = (name) => {
  if (!known) {
    known = new Map()
    for (const language of languages) for (const alias of language.alias) known.set(alias, language)
  }
  return known.get(name === 'svg' ? 'xml' : name)
}

const FENCE = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(?:`{3,}|~{3,})[ \t]*([^\s`]+)/gm
// A formula block is a code block in LaTeX.
const MATH_BLOCK = /\$\$|^[ \t>]*\\\[/m

export function documentCodeLanguages(markdown) {
  const text = String(markdown || '')
  const names = new Set()
  for (const [, name] of text.matchAll(FENCE)) names.add(name.toLowerCase())
  if (MATH_BLOCK.test(text)) names.add('latex')
  return names
}

// null: nothing to wait for. Otherwise a promise that is kept when they are
// there, or after `timeoutMs` (a language that is late or fails is coloured
// afterwards, as before).
export function loadCodeLanguages(markdown, { timeoutMs = 150 } = {}) {
  const missing = [...documentCodeLanguages(markdown)].map(languageFor).filter((language) => language && !language.support)
  if (!missing.length) return null
  return Promise.race([
    Promise.allSettled(missing.map((language) => language.load())),
    new Promise((resolve) => setTimeout(resolve, timeoutMs))
  ])
}
