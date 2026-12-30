// An empty line inside a paragraph (user report 2026-12-30: Shift+Enter twice
// for a gap between two lines, gone on the user's Hugo site). A soft break is
// a plain newline, and two of them would be a blank line, which ends the
// paragraph: the second was written `&#10;`, an empty line in HorseMD only (a
// character reference is never a line break in CommonMark). Hard breaks can
// say it everywhere: the line holds only `\`. So when an edit puts a soft
// break right behind another break, the breaks of that run become hard ones —
// Shift+Enter twice, the text between two breaks deleted, pasted or joined
// lines alike.
//
// Only a run the edit made: `&#10;` read from a file stays as written, also
// when text is typed beside it. Not with "preserve single line breaks" off (a
// soft break is a space there, no line), not while an IME composes.
import { Plugin, PluginKey } from '@milkdown/prose/state'

const key = new PluginKey('hm-empty-line-breaks')

// The places (final document) that the transactions changed.
function changedRanges(transactions) {
  const ranges = []
  transactions.forEach((tr, index) => {
    tr.mapping.maps.forEach((map, at) => {
      map.forEach((_from, _to, start, end) => {
        const rest = tr.mapping.slice(at + 1)
        let from = rest.map(start, -1)
        let to = rest.map(end, 1)
        for (const later of transactions.slice(index + 1)) {
          from = later.mapping.map(from, -1)
          to = later.mapping.map(to, 1)
        }
        ranges.push([from, to])
      })
    })
  })
  return ranges
}

const inCell = ($pos) => {
  for (let depth = $pos.depth; depth > 0; depth -= 1) if (/^table_(cell|header)$/.test($pos.node(depth).type.name)) return true
  return false
}

export function emptyLineBreaksPlugin({ isProgrammaticChange = () => false, softBreaksShown = () => true } = {}) {
  return new Plugin({
    key,
    appendTransaction(transactions, _oldState, state) {
      if (!transactions.some((tr) => tr.docChanged)) return null
      if (transactions.some((tr) => tr.getMeta('addToHistory') === false || tr.getMeta('hm-programmatic') || tr.getMeta('history$') || tr.getMeta('composition') != null)) return null
      if (isProgrammaticChange() || !softBreaksShown()) return null
      const soft = new Set()
      const size = state.doc.content.size
      for (const [from, to] of changedRanges(transactions)) {
        state.doc.nodesBetween(Math.max(0, from - 1), Math.min(size, to + 1), (node, pos) => {
          if (!node.isTextblock) return true
          if (node.type.name !== 'paragraph' || inCell(state.doc.resolve(pos + 1))) return false
          let run = []
          const close = () => {
            const start = run[0]?.at
            const end = start + run.length
            // Made by this edit: a break of it came in, or what stood between
            // two of them went.
            const made = from === to ? from > start && from < end : from < end && to > start
            if (run.length > 1 && run.slice(1).some((item) => item.soft) && made) run.forEach((item) => { if (item.soft) soft.add(item.at) })
            run = []
          }
          node.forEach((child, offset) => {
            if (child.type.name === 'hardbreak') run.push({ at: pos + 1 + offset, soft: child.attrs.isInline === true })
            else close()
          })
          close()
          return false
        })
      }
      if (!soft.size) return null
      const tr = state.tr
      for (const at of soft) {
        const node = tr.doc.nodeAt(at)
        tr.setNodeMarkup(at, null, { ...node.attrs, isInline: false }, node.marks)
      }
      return tr.setStoredMarks(state.storedMarks)
    }
  })
}
