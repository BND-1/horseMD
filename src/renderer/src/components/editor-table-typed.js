// Enter at the end of a typed table line makes the table (Typora; see
// lib/typed-table-row.js for the rule and the user report).
//
//   - `| 序号 | 功能 |` + Enter: a table with that header, one empty row, no
//     alignment; the caret in the row's first cell.
//   - `| --- | :-: |` + Enter right under such a line (two paragraphs: how
//     the editor held it before, a blank line apart in the file): both become
//     the table, aligned as the delimiter row says.
//
// One undo step of its own: undo gives the typed line back. Only a plain
// paragraph (no line break in it) where its container can hold a table; not
// while an input method composes (ProseMirror runs no keymap then).
import { Fragment } from '@milkdown/prose/model'
import { closeHistory } from '@milkdown/prose/history'
import { TextSelection } from '@milkdown/prose/state'
import { delimiterRowAlignments, headerLineCells } from '../lib/typed-table-row.js'

const OTHER = '￼'

// One character per position of the paragraph's content; null when it holds
// a line break (a line of a table is one line).
function lineText(paragraph) {
  let text = ''
  let broken = false
  paragraph.forEach((node) => {
    if (node.type.name === 'hardbreak') broken = true
    else if (!node.isText) text += OTHER.repeat(node.nodeSize)
    else if (node.marks.some((mark) => mark.type.spec.code)) text += OTHER.repeat(node.nodeSize)
    else text += node.text
  })
  return broken ? null : text
}

function tableNode(schema, paragraph, cells, alignments) {
  const { table, table_header_row: headerRow, table_row: row, table_header: header, table_cell: cell, paragraph: para } = schema.nodes
  const cellOf = (type, content, alignment) => type.create({ alignment }, para.create(null, content))
  return table.create(null, [
    headerRow.create(null, cells.map(({ from, to }, i) => cellOf(header, paragraph.content.cut(from, to), alignments[i] ?? null))),
    row.create(null, cells.map((_, i) => cellOf(cell, Fragment.empty, alignments[i] ?? null)))
  ])
}

export function tableFromTypedLine(state, dispatch) {
  const { selection, schema } = state
  const { $from } = selection
  const types = schema.nodes
  if (!selection.empty || !(selection instanceof TextSelection) || $from.depth < 1) return false
  if (!types.table || !types.table_header_row || !types.table_row || !types.table_header || !types.table_cell) return false
  const paragraph = $from.parent
  if (paragraph.type !== types.paragraph || $from.parentOffset !== paragraph.content.size) return false
  const text = lineText(paragraph)
  if (text == null) return false
  const depth = $from.depth - 1
  const container = $from.node(depth)
  const index = $from.index(depth)

  let from = $from.before()
  let header = paragraph
  let cells = null
  let alignments = null
  const delimiter = delimiterRowAlignments(text)
  if (delimiter && index > 0) {
    const above = container.child(index - 1)
    const aboveText = above.type === types.paragraph ? lineText(above) : null
    const aboveCells = aboveText == null ? null : headerLineCells(aboveText)
    if (aboveCells?.length === delimiter.length && container.canReplaceWith(index - 1, index + 1, types.table)) {
      from -= above.nodeSize
      header = above
      cells = aboveCells
      alignments = delimiter
    }
  }
  if (!cells) {
    cells = headerLineCells(text)
    if (!cells || !container.canReplaceWith(index, index + 1, types.table)) return false
    alignments = cells.map(() => null)
  }
  if (dispatch) {
    const table = tableNode(schema, header, cells, alignments)
    const tr = closeHistory(state.tr.replaceWith(from, $from.after(), table))
    // table > header row > … ; body row > first cell > paragraph.
    const firstBodyText = from + 1 + table.firstChild.nodeSize + 3
    tr.setSelection(TextSelection.create(tr.doc, firstBodyText))
    dispatch(tr.scrollIntoView())
  }
  return true
}
