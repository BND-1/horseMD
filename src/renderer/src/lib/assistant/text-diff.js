// Word-level difference of two texts for the "what changed" views.
// → [{ type: 'same' | 'del' | 'add', text }]; joining same + del gives the old
// text, same + add the new one. Chinese is cut into words (Intl.Segmenter), so
// a changed word shows as one piece, not letter by letter.
import { diffComm } from 'node-diff3'

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('zh', { granularity: 'word' }) : null
const MAX_WORDS = 6000

const words = (text) => (segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : text.split(/(\s+|[^\w\s])/).filter(Boolean))

// A few characters both texts happen to share inside a rewritten passage
// (「这」, `**`) only chop it up: they count as changed, like diff-match-patch's
// semantic clean-up. Paragraph breaks stay where they are.
function withoutIslands(parts) {
  const groups = [] // { same } | { del, add }
  for (const { type, text } of parts) {
    const last = groups[groups.length - 1]
    if (type === 'same') {
      groups.push({ same: text })
    } else if (last && last.same === undefined) last[type] += text
    else groups.push({ del: '', add: '', [type]: text })
  }
  const size = (group) => (group ? Math.max(group.del.length, group.add.length) : 0)
  for (let index = 1; index < groups.length - 1; index += 1) {
    const { same } = groups[index]
    if (same === undefined || same.includes('\n') || same.length > 4) continue
    const [before, after] = [groups[index - 1], groups[index + 1]]
    if (Math.min(size(before), size(after)) < same.length) continue
    groups.splice(index - 1, 3, { del: before.del + same + after.del, add: before.add + same + after.add })
    index -= 1
  }
  return groups.flatMap((group) => (group.same !== undefined
    ? [{ type: 'same', text: group.same }]
    : [{ type: 'del', text: group.del }, { type: 'add', text: group.add }].filter((part) => part.text)))
}

export function diffText(before, after) {
  const from = String(before ?? '')
  const to = String(after ?? '')
  const out = []
  const push = (type, text) => {
    if (!text) return
    const last = out[out.length - 1]
    if (last?.type === type) last.text += text
    else out.push({ type, text })
  }
  if (from === to) { push('same', from); return out }
  let a = words(from)
  let b = words(to)
  // The table grows with both lengths: long texts are compared by line.
  if (a.length > MAX_WORDS || b.length > MAX_WORDS) {
    a = from.split(/(?<=\n)/)
    b = to.split(/(?<=\n)/)
  }
  for (const part of diffComm(a, b)) {
    if (part.common) push('same', part.common.join(''))
    else {
      push('del', part.buffer1.join(''))
      push('add', part.buffer2.join(''))
    }
  }
  return withoutIslands(out)
}
