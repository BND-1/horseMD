// Backspace at the very start of a quote takes its first block out of the
// quote, as a normal paragraph (Typora, Notion, Feishu); the next one joins it
// with what is above, as at the start of any paragraph.
//
// User decision 2026-12-14. Milkdown joins two blocks of text at once there,
// so what a press did depended on the block above: the quote's first line went
// into a code block or a formula (`const a = 1quoted`) or onto the paragraph,
// and under a table or a picture that block was selected — a second press
// deleted it.
//
// The first item of a list right under a quote is the same kind of place:
// everywhere else that press makes the item a paragraph, there the whole list
// was pulled into the quote above.
import { Plugin, PluginKey, TextSelection } from '@milkdown/prose/state'
import { liftTarget } from '@milkdown/prose/transform'

const isQuote = (node) => node?.type.name === 'blockquote'

// The block right above the one that starts at the caret, in whatever holds
// them both.
const blockAbove = ($from) => {
  for (let depth = $from.depth - 1; depth >= 0; depth -= 1) {
    if ($from.node(depth).type.spec.isolating) return null
    if ($from.index(depth) > 0) return $from.node(depth).child($from.index(depth) - 1)
  }
  return null
}

/** The transaction of that press, or null where it is none of ours. */
export function quoteBackspaceTransaction(state) {
  const { selection } = state
  if (!(selection instanceof TextSelection) || !selection.empty) return null
  const { $from } = selection
  // A heading becomes a paragraph first, code has its own keys.
  if ($from.parentOffset || $from.depth < 2 || $from.parent.type.name !== 'paragraph' || $from.index(-1) !== 0) return null
  const holder = $from.node(-1)
  const starts = isQuote(holder) ||
    (holder.type.name === 'list_item' && $from.index(-2) === 0 && isQuote(blockAbove($from)))
  if (!starts) return null
  const range = $from.blockRange()
  const target = range && liftTarget(range)
  return target == null ? null : state.tr.lift(range, target).scrollIntoView()
}

export function quoteBackspacePlugin() {
  const onKey = (view, event) => {
    if (event.key !== 'Backspace' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false
    if (event.isComposing || event.keyCode === 229 || view.composing || !view.editable) return false
    const tr = quoteBackspaceTransaction(view.state)
    if (!tr) return false
    view.dispatch(tr)
    event.preventDefault?.()
    return true
  }
  return new Plugin({
    key: new PluginKey('hm-quote-backspace'),
    props: {
      // Before Milkdown's keymaps; handleKeyDown for Android's synthetic keys.
      handleDOMEvents: { keydown: onKey },
      handleKeyDown: onKey
    }
  })
}
