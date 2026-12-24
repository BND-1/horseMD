// A GFM table has as many columns as its header (GFM spec, Tables: "The
// remainder of the table's rows may vary in the number of cells. If a number
// of cells fewer than the number of cells in the header row, empty cells are
// inserted. If greater, the excess is ignored"). GitHub and Typora read it so;
// micromark's HTML output does too, but mdast-util-gfm-table keeps every cell
// a row has.
//
// The editor then held a ragged table (user report 2026-12-23: rows joined by
// a literal `\n`, one row of 19 cells under a 3-column header): drawn as 19
// squeezed columns, and the first keystroke anywhere let prosemirror-tables
// (fixTables) pad every row and the header to 19, which the save wrote out
// — 27 lines of the file rewritten for one typed character, with no warning
// (the source matched the padded editor table).
//
// Each row is cut or padded to the header's width here, in the parse, so the
// editor table is what the Markdown means. A row's authored bytes stay as
// they are (its position covers the whole line, the ignored cells included):
// an edit in a cell patches that cell. An added cell has no bytes: it is
// placed, empty, at the row's end; typing into it prints the row again.
export function normalizeTableColumns(table) {
  const rows = table.children || []
  const width = rows[0]?.children?.length || 0
  if (!width) return false
  let changed = false
  for (const row of rows) {
    const cells = row.children || (row.children = [])
    if (cells.length > width) {
      cells.length = width
      changed = true
    } else if (cells.length < width) {
      const at = row.position?.end
      while (cells.length < width) {
        const cell = { type: 'tableCell', children: [] }
        if (at) cell.position = { start: { ...at }, end: { ...at } }
        cells.push(cell)
      }
      changed = true
    }
  }
  if (Array.isArray(table.align) && table.align.length !== width) {
    table.align = table.align.slice(0, width)
    while (table.align.length < width) table.align.push(null)
    changed = true
  }
  return changed
}

export function remarkTableColumns() {
  const visit = (node) => {
    if (node.type === 'table') normalizeTableColumns(node)
    if (Array.isArray(node.children)) for (const child of node.children) visit(child)
  }
  return (tree) => visit(tree)
}
