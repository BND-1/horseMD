// The side a column was given (`:-:`, `--:`), read from its cell in the editor
// or in raw HTML. '' = nothing to say: the column has none, and a cell starts
// where its text does. Milkdown draws a column without one as "left" too, so
// left is only told apart in a table that goes from right to left, where
// `hm-cell-start` marks the columns that say nothing (editor-text-direction.js).
export function cellAlign(cell, rtl = false) {
  if (!/^T[DH]$/.test(cell.tagName) || cell.classList.contains('hm-cell-start')) return ''
  const side = (cell.style.textAlign || cell.getAttribute('align') || '').toLowerCase()
  if (side === 'center' || side === 'right') return side
  return side === 'left' && rtl ? 'left' : ''
}
