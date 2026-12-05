// An image pasted or dropped on an empty line becomes an image block: the
// node the file reopens as (`![…](…)` alone on its line is an image block),
// so the alignment buttons, the resize handle and the caption button are
// there at once (user report 2026-12-05, Air: a pasted screenshot was an
// inline image, nothing to align it with until the document was reopened).
// Notion / Feishu: the caret goes on to an empty line below the picture.
// Next to text, or where a block cannot stand (a list item's first line, a
// table cell), it stays an inline image, as before.
import { NodeSelection, Selection, TextSelection } from '@milkdown/prose/state'

// { tr, block } — `block` is the image block's position when one was made.
export function imageInsertion(state, { src, alt = '' }) {
  const { schema, selection } = state
  const blockType = schema.nodes['image-block']
  const { $from, empty } = selection
  const line = $from.parent
  if (blockType && empty && $from.depth >= 1 && line.type.name === 'paragraph' && line.childCount === 0) {
    const container = $from.node($from.depth - 1)
    const index = $from.index($from.depth - 1)
    if (container.canReplaceWith(index, index + 1, blockType)) {
      // No caption: the file name is the alt text (Typora writes it there
      // too), not something to show under the picture. The Markdown is the
      // same `![name](src)` either way.
      const image = blockType.create({ src, alt, caption: '', ratio: 1 })
      const start = $from.before()
      const tr = state.tr.replaceWith(start, start + line.nodeSize, image)
      tr.setSelection(NodeSelection.create(tr.doc, start))
      return { tr, block: start }
    }
  }
  const inline = schema.nodes.image
  return inline ? { tr: state.tr.replaceSelectionWith(inline.create({ src, alt }), false), block: null } : null
}

// The caret on an empty line below the image block at `pos` (an empty line
// already there, else a new one). A separate step, after the source has the
// picture: an empty paragraph beside a block the source printed is spelled as
// a blank line (Typora's kept line, source-reprint), and typing into it later
// left that extra blank line in the file.
export function caretBelowImage(state, pos) {
  const image = state.doc.nodeAt(pos)
  if (image?.type.name !== 'image-block') return null
  const after = pos + image.nodeSize
  const $after = state.doc.resolve(after)
  const next = $after.nodeAfter
  const tr = state.tr
  if (next?.type.name === 'paragraph' && next.childCount === 0) {
    tr.setSelection(TextSelection.create(tr.doc, after + 1))
  } else if ($after.parent.canReplaceWith($after.index(), $after.index(), state.schema.nodes.paragraph)) {
    tr.insert(after, state.schema.nodes.paragraph.create())
    tr.setSelection(TextSelection.create(tr.doc, after + 1))
  } else {
    tr.setSelection(Selection.near($after))
  }
  return tr
}
