// A table typed line by line in the rich editor (user report 2026-12-15:
// `| 序号 | 功能 |`, Enter, `| --- | --- |` stayed two paragraphs — the Enter
// had made a new paragraph, a blank line in the file — and only deleting
// that line in source mode gave a table).
//
// Typora: "Input `| First Header | Second Header |` and press the return key.
// This will create a table with two columns." Its rule (TypeMark main.js) is
// a line that starts and ends with `|` and holds at least two cells,
// `^ *\|([^\|]+\|.+)\|\s*$`; the cells are the header, with one empty row
// under it and no alignment.
//
// `text` has one character per document position of the paragraph's
// content: inline code and inline atoms (formulas, images, HTML) are other
// characters, so a `|` inside them never splits a cell.

const HEADER_LINE = /^ *\|([^|]+\|.+)\|\s*$/
const BLANK = /[ \t]/

/** The cells of a header line as [{ from, to }] ranges of `text` (blanks at
 *  their edges left out), or null when the line is not one. */
export function headerLineCells(text) {
  if (typeof text !== 'string' || !HEADER_LINE.test(text)) return null
  const pipes = []
  for (let i = 0; i < text.length; i += 1) if (text[i] === '|') pipes.push(i)
  const cells = []
  for (let k = 0; k + 1 < pipes.length; k += 1) {
    let from = pipes[k] + 1
    let to = pipes[k + 1]
    while (from < to && BLANK.test(text[from])) from += 1
    while (to > from && BLANK.test(text[to - 1])) to -= 1
    cells.push({ from, to })
  }
  return cells.length > 1 ? cells : null
}

/** The alignments of a delimiter row (`| --- | :-: |`) — null, 'left',
 *  'center', 'right' per column — or null when the line is not one. Only a
 *  row with a `|` counts (`---` alone is a divider). */
export function delimiterRowAlignments(text) {
  if (typeof text !== 'string' || !text.includes('|')) return null
  let line = text.trim()
  if (line.startsWith('|')) line = line.slice(1)
  if (line.endsWith('|')) line = line.slice(0, -1)
  const parts = line.split('|').map((part) => part.trim())
  if (!parts.length || parts.some((part) => !/^:?-+:?$/.test(part))) return null
  return parts.map((part) => {
    const left = part.startsWith(':')
    const right = part.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    if (left) return 'left'
    return null
  })
}
