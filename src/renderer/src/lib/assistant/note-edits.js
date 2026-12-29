// 填入批注 in AI 对话 (user 2026-12-29: "why only in the terminal?"): the notes
// written into the document go along with a question, and the answer gives
// each passage anew, one by one, to be put in its place by the user
// (components/editor-note-edits.js, note-source.js). No Agent, no terminal.
//
// A set of notes, kept with the question it went with:
//   { id, doc: { id, path, title }, items: [{ n, kind, quote, comment, raw }],
//     applied: { [n]: text } }
import { listReviewItems } from '../review-items.js'

// Notes with a passage, and bare ones standing in the text. Proposed changes
// ({++ ++}, {-- --}, {~~ ~~}) say themselves what the new text is.
// `n`: the number on the note's dot beside the document; the bare ones, which
// have no dot, come after those.
export function listNotes(markdown) {
  const items = listReviewItems(markdown).filter((item) => item.category === 'comment')
  const marked = items.filter((item) => item.kind === 'highlight').length
  let [n, bare] = [0, marked]
  return items.map((item) => ({ ...item, n: item.kind === 'highlight' ? (n += 1) : (bare += 1) }))
}
export const byNumber = (items) => [...items].sort((a, b) => a.n - b.n)
const lf = (text) => text.replace(/\r\n?/g, '\n')
export const noteOf = ({ n, kind, quote, comment, raw }) => ({ n, kind, quote, comment, raw: lf(raw) })

// The passage as written in the file: its bold text and links stay with it.
const passageOf = ({ raw, quote }) => /^\{==([^]*?)==\}\{>>/.exec(raw)?.[1].replace(/[ \t]*\r?\n[ \t>]*/g, '\n') ?? quote
const inTag = (text) => String(text).replace(/<(?=\/?(?:notes?|passage|comment|edit)\b)/gi, '‹')

export function notesBlock(items) {
  const notes = items.map((item) => [
    `<note n="${item.n}">`,
    item.kind === 'highlight' && `<passage>${inTag(passageOf(item))}</passage>`,
    item.comment.trim() && `<comment>${inTag(item.comment.trim())}</comment>`,
    '</note>'
  ].filter(Boolean).join('\n'))
  return `<notes>\n${notes.join('\n')}\n</notes>`
}

// Fixed: the cards are made from this form. What is wished for is the user's
// (Settings › 提示词).
export const NOTE_RULES = [
  '用户的问题里带着 <notes>：用户写在文档里的批注，每条有编号 n，<passage> 是被批注的原文，<comment> 是批注。',
  '按批注和用户的要求改写时，每一条写成：<edit n="编号">改好后的文字</edit>',
  '<edit> 里的文字会直接替换那条的 <passage>，其余原文不动。所以只写替换用的文字：和前后文接得上，不重复前后已有的句子，不加引号，不写批注标记，保留原有的 Markdown 格式，原来是一句就不要分段。原文该整句删掉时，<edit> 里留空。',
  '没有 <passage> 的批注是写在正文某处的：<edit> 里的文字会放在那个位置。',
  '编号照抄，一条批注最多一个 <edit>，不放进代码块。缺少事实、没法照办的那条不要编，不写 <edit>，用一句话说明缺什么；不用改的那条也不写。<edit> 之外的话尽量少，只写用户需要知道的。',
  '用户接着要求再改某几条时，只重新写那几条的 <edit>；用户只是提问时，直接回答，不写 <edit>。'
].join('\n')

const OPEN = /<edit\s+n\s*=\s*["'“”]?(\d{1,4})["'“”]?\s*>/i
const CLOSE = /<\/edit\s*>/i
// The start of a tag at the end of an answer still being written.
const HALF = /<(?:\/?(?:e(?:d(?:i(?:t(?:\s[^<>]*)?)?)?)?)?)?$/i

// An answer → [{ type: 'text', text } | { type: 'edit', n, text, open }].
// `open`: its end has not come (yet).
export function parseNoteEdits(answer) {
  const parts = []
  let rest = String(answer || '')
  const say = (text) => {
    // A fence the model put around the tags is nothing to show.
    const clean = text.replace(/^\s*`{3,}[a-z]*[ \t]*$/gim, '').trim()
    if (clean) parts.push({ type: 'text', text: clean })
  }
  if (!OPEN.test(rest)) {
    const text = rest.replace(HALF, '')
    return text.trim() ? [{ type: 'text', text }] : []
  }
  for (;;) {
    const open = OPEN.exec(rest)
    if (!open) { say(rest.replace(HALF, '')); return parts }
    say(rest.slice(0, open.index))
    rest = rest.slice(open.index + open[0].length)
    const close = CLOSE.exec(rest)
    const next = OPEN.exec(rest)
    // An end tag forgotten: the next one begins.
    const ends = close && (!next || close.index < next.index) ? close : null
    const until = ends?.index ?? next?.index ?? rest.length
    if (!ends && !next) {
      parts.push({ type: 'edit', n: Number(open[1]), text: rest.replace(HALF, '').trim(), open: true })
      return parts
    }
    parts.push({ type: 'edit', n: Number(open[1]), text: rest.slice(0, until).trim(), open: false })
    rest = rest.slice(until + (ends ? ends[0].length : 0))
  }
}

export const hasNoteEdits = (answer) => OPEN.test(answer || '')

// The answer as plain Markdown (copy).
export const plainAnswer = (answer) => (hasNoteEdits(answer)
  ? parseNoteEdits(answer).map((part) => (part.type === 'edit' ? `${part.n}. ${part.text}` : part.text)).join('\n\n')
  : answer)

// Which of the document's notes now is which one of the set: n → its index in
// `items` (the document's order). Those already replaced are gone from the document, unless the user
// has undone it there; the same note on the same words twice: in their order.
export function matchNotes(items, set) {
  const found = new Map()
  const same = new Map() // raw → [n]
  for (const { raw, n } of set.items) same.set(raw, [...(same.get(raw) || []), n])
  for (const [raw, numbers] of same) {
    const at = items.flatMap((item, index) => (lf(item.raw) === raw ? [index] : []))
    const waiting = numbers.filter((n) => !(n in (set.applied || {})))
    const those = [...waiting, ...numbers.filter((n) => !waiting.includes(n))].slice(0, at.length).sort((a, b) => a - b)
    those.forEach((n, index) => found.set(n, at[index]))
  }
  return found
}

export const noteIn = (set, n) => set.items.find((item) => item.n === n)
export const noteKey = (set, n) => `${set.id}:${n}`
