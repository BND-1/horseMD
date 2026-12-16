// Right-click › 插入 (user feedback 2026-12-15: "will it get quick actions on
// the right-click menu to insert a table, a formula, code… like Typora?").
// Typora's Insert menu, read from its main.js (`insertBlock`):
//   - the caret in a paragraph / heading: the text block is split at the
//     caret and the new block goes between the halves; an empty line is
//     replaced; at the start / end of the line nothing is split;
//   - text selected inside one line is taken out: a code block / math block
//     gets it as its content;
//   - where a block cannot stand (a table cell, a code block, a picture) it
//     goes after the block around the caret.
// The footnote follows Obsidian's "Insert footnote": the next number at the
// caret and its definition at the end of the document, the caret in it.
// Typora's 链接引用 / 内容目录 are left out: the editor has no link
// definitions (they are read as inline links) and no [TOC].
// Every insert is one undo step.
import { closeHistory } from '@milkdown/prose/history'
import { NodeSelection, Selection, TextSelection } from '@milkdown/prose/state'

export const INSERT_BLOCK_KINDS = ['image', 'table', 'code', 'math', 'divider']

function emptyTable(schema, rows = 3, cols = 3) {
  const { table, table_header_row: headerRow, table_row: row, table_header: header, table_cell: cell, paragraph } = schema.nodes
  const cellOf = (type) => type.create({ alignment: null }, paragraph.create())
  const line = (rowType, cellType) => rowType.create(null, Array.from({ length: cols }, () => cellOf(cellType)))
  return table.create(null, [line(headerRow, header), ...Array.from({ length: rows - 1 }, () => line(row, cell))])
}

function blockNode(schema, kind, text) {
  const { nodes } = schema
  const code = (language) => nodes.code_block?.create({ language }, text ? schema.text(text) : null)
  if (kind === 'code') return code('')
  if (kind === 'math') return code('LaTeX')
  if (kind === 'divider') return nodes.hr?.create() ?? null
  if (kind === 'table') return nodes.table && nodes.table_header ? emptyTable(schema) : null
  if (kind === 'image') return (nodes['image-block'] || null)?.createAndFill() ?? null
  return null
}

const SPLITTABLE = new Set(['paragraph', 'heading'])

// Where a block of `type` goes for this selection: { tr, from, to } — the
// range it replaces (from === to: inserted there) in `tr`, which already has
// the selected text removed / the line split. `text`: the text taken out.
function placeBlock(state, type, takeText) {
  const { selection } = state
  const tr = state.tr
  let text = ''
  const { $from, $to } = selection
  if (selection instanceof TextSelection && !selection.empty && $from.sameParent($to) &&
    $from.parent.isTextblock && !$from.parent.type.spec.code) {
    // A line break inside the line stays one (its leafText).
    if (takeText) text = state.doc.textBetween(selection.from, selection.to, '\n')
    tr.delete(selection.from, selection.to)
  }
  const pos = tr.mapping.map(selection.to)
  const $p = tr.doc.resolve(pos)
  const block = $p.parent
  if (!block.isTextblock) {
    // A selected picture / divider, a cell selection, Select All.
    if ($p.parent.canReplaceWith($p.index(), $p.index(), type)) return { tr, from: pos, to: pos, text }
  } else if (SPLITTABLE.has(block.type.name) && $p.depth >= 1) {
    const container = $p.node($p.depth - 1)
    const index = $p.index($p.depth - 1)
    if (block.content.size === 0 && container.canReplaceWith(index, index + 1, type)) {
      return { tr, from: $p.before(), to: $p.after(), text }
    }
    if ($p.parentOffset === 0 && block.content.size > 0 && container.canReplaceWith(index, index, type)) {
      return { tr, from: $p.before(), to: $p.before(), text }
    }
    if (container.canReplaceWith(index + 1, index + 1, type)) {
      if ($p.parentOffset >= block.content.size) return { tr, from: $p.after(), to: $p.after(), text }
      tr.split(pos)
      return { tr, from: pos + 1, to: pos + 1, text }
    }
  }
  // In a table cell, a code block, a list item's first line…: after the
  // innermost block whose parent takes it.
  for (let depth = $p.depth; depth >= 1; depth -= 1) {
    const parent = $p.node(depth - 1)
    const at = $p.indexAfter(depth - 1)
    if (parent.canReplaceWith(at, at, type)) return { tr, from: $p.after(depth), to: $p.after(depth), text }
  }
  return null
}

function insertBlock(state, kind) {
  const takeText = kind === 'code' || kind === 'math'
  const probe = blockNode(state.schema, kind, '')
  if (!probe) return null
  const place = placeBlock(state, probe.type, takeText)
  if (!place) return null
  const { tr, from, to, text } = place
  const node = text ? blockNode(state.schema, kind, text) : probe
  tr.replaceWith(from, to, node)
  if (kind === 'code' || kind === 'math') {
    tr.setSelection(TextSelection.create(tr.doc, from + 1 + node.content.size))
  } else if (kind === 'table') {
    // The first header cell's paragraph.
    tr.setSelection(TextSelection.create(tr.doc, from + 4))
  } else if (kind === 'image') {
    tr.setSelection(NodeSelection.create(tr.doc, from))
  } else {
    // A divider on the document's last line: a line below it for the caret
    // (Typora). Not inside a quote / item / footnote: an empty paragraph there
    // has no Markdown, the file would not hold it.
    const after = from + node.nodeSize
    const $after = tr.doc.resolve(after)
    const { paragraph } = state.schema.nodes
    if (!$after.nodeAfter && $after.depth === 0) {
      tr.insert(after, paragraph.create())
      tr.setSelection(TextSelection.create(tr.doc, after + 1))
    } else {
      tr.setSelection(Selection.near($after, 1))
    }
  }
  return tr
}

// Footnote labels in use; the next one is the highest number + 1.
function nextFootnoteLabel(doc) {
  const used = new Set()
  doc.descendants((node) => {
    if (node.type.name === 'footnote_reference' || node.type.name === 'footnote_definition') used.add(String(node.attrs.label))
  })
  let n = 0
  for (const label of used) if (/^\d+$/.test(label)) n = Math.max(n, Number(label))
  n += 1
  while (used.has(String(n))) n += 1
  return String(n)
}

function footnoteSpot(state) {
  const { footnote_reference: ref, footnote_definition: def, paragraph } = state.schema.nodes
  if (!ref || !def || !paragraph) return null
  const { $to } = state.selection
  if (!(state.selection instanceof TextSelection) || !$to.parent.inlineContent || $to.parent.type.spec.code) return null
  if (!$to.parent.canReplaceWith($to.index(), $to.index(), ref)) return null
  // An aligned paragraph is HTML: a footnote there has no spelling
  // (editor-block-align.js would take the alignment away).
  if ($to.parent.attrs.align) return null
  return { ref, def, paragraph, pos: $to.pos }
}

function insertFootnote(state) {
  const spot = footnoteSpot(state)
  if (!spot) return null
  const label = nextFootnoteLabel(state.doc)
  const tr = state.tr.insert(spot.pos, spot.ref.create({ label }))
  // At the end, before the empty lines there (the editor keeps one after a
  // closing footnote; a definition after it was written a blank line apart).
  let end = tr.doc.content.size
  for (let i = tr.doc.childCount - 1; i >= 0; i -= 1) {
    const child = tr.doc.child(i)
    if (child.type !== spot.paragraph || child.content.size) break
    end -= child.nodeSize
  }
  tr.insert(end, spot.def.create({ label }, spot.paragraph.create()))
  // Inside the definition's paragraph.
  return tr.setSelection(TextSelection.create(tr.doc, end + 2))
}

function insertFrontmatter(state) {
  const type = state.schema.nodes.frontmatter
  if (!type || state.doc.firstChild?.type === type) return null
  const tr = state.tr.insert(0, type.create({ value: '' }))
  return tr.setSelection(NodeSelection.create(tr.doc, 0))
}

function transactionFor(state, kind) {
  if (kind === 'footnote') return insertFootnote(state)
  if (kind === 'frontmatter') return insertFrontmatter(state)
  return insertBlock(state, kind)
}

// What 插入 can offer for this state (the menu disables the rest).
export function insertTargets(state) {
  const targets = {}
  for (const kind of [...INSERT_BLOCK_KINDS, 'footnote', 'frontmatter']) {
    targets[kind] = transactionFor(state, kind) != null
  }
  return targets
}

// Runs one insert; true when something was inserted.
export function insertAtSelection(view, kind) {
  if (!view?.editable) return false
  const tr = transactionFor(view.state, kind)
  if (!tr) return false
  view.dispatch(closeHistory(tr).scrollIntoView())
  view.focus()
  if (kind === 'frontmatter') {
    // Straight into the card's text box (Typora puts the caret in it).
    view.nodeDOM(0)?.querySelector?.('.hm-frontmatter-action')?.click()
  } else if (kind === 'image') {
    // Into the picture's link box (Typora: the caret in `![]()`): a pasted
    // link + Enter sets it. Its Vue view may mount a moment later.
    const pos = view.state.selection.from
    let tries = 0
    const focusLink = () => {
      const input = view.isDestroyed ? null : view.nodeDOM(pos)?.querySelector?.('input.link-input-area')
      if (input) input.focus()
      else if ((tries += 1) < 10) setTimeout(focusLink, 30)
    }
    focusLink()
  }
  return true
}
