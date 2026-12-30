// One question within the model's context length (chosen, or as the service
// says): the question first, then the selection, the document and the files,
// with room for the earlier messages, the newest of them first. What had to
// stay out is told under the answer.
import { cutToTokens, tokensOf } from '../../../../shared/ai/tokens.js'
import { PICTURE_TOKENS as PICTURE } from './compact.js'

const INSTRUCTIONS = 700 // of ours, around the material
const weigh = (message) => tokensOf(message.content) + (message.pictures?.length || 0) * PICTURE

// What goes out, in parts: for the usage list and for when it is nearly full.
export const weighFit = (fit, { rules = '', earlier = '' } = {}) => ({
  other: INSTRUCTIONS + tokensOf(rules),
  document: tokensOf(fit.markdown || '') + tokensOf(fit.selection || ''),
  files: fit.files.reduce((sum, file) => sum + tokensOf(file.text), 0) + fit.pages.length * PICTURE,
  talk: tokensOf(earlier) + fit.messages.reduce((sum, message) => sum + weigh(message), 0)
})

// Characters that can be of use at all, before anything is read.
export const materialMax = (limit, most) => (limit ? Math.min(most, Math.round(limit / 0.35)) : most)

// `messages`: [{ role, content, pictures }], the question last. `limit` 0: not known.
export function fitQuestion({ limit = 0, rules = '', markdown = '', selection = '', files = [], pages = [], messages }) {
  if (!limit) return { markdown, selection, files, pages, messages, left: { document: null, files: [], pages: 0, messages: 0 } }
  const history = messages.slice(0, -1)
  const answer = Math.min(limit / 4, 32_000)
  let room = limit - answer - INSTRUCTIONS - tokensOf(rules) - weigh(messages.at(-1))
  // Earlier messages keep up to a third, and what the material leaves.
  const talk = Math.min(history.reduce((sum, message) => sum + weigh(message), 0), Math.max(0, room / 3))
  let material = Math.max(0, room - talk)
  const take = (text) => {
    const part = material > 50 ? cutToTokens(text, material) : ''
    const used = tokensOf(part)
    material -= used
    room -= used
    return part
  }
  const left = { document: null, files: [], pages: 0, messages: 0 }
  const chosen = selection && take(selection)
  const doc = markdown && take(markdown)
  if (doc.length < markdown.length) left.document = doc.length
  const kept = []
  for (const file of files) {
    const text = take(file.text)
    if (text.length < file.text.length) left.files.push(file.rel)
    if (text) kept.push({ ...file, text })
  }
  const shown = pages.slice(0, Math.max(0, Math.floor(material / PICTURE)))
  left.pages = pages.length - shown.length
  room -= shown.length * PICTURE
  let from = history.length
  while (from > 0 && weigh(history[from - 1]) <= room) { from -= 1; room -= weigh(history[from]) }
  // An answer without its question says nothing.
  while (from < history.length && history[from].role === 'assistant') from += 1
  left.messages = from
  return { markdown: doc, selection: chosen, files: kept, pages: shown, messages: [...history.slice(from), messages.at(-1)], left }
}
