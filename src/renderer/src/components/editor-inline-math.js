import { NodeSelection, Plugin, PluginKey } from '@milkdown/prose/state'

const INLINE_MATH_KEY = new PluginKey('hm-inline-math-editing')

const isEscaped = (text, index) => {
  let slashes = 0
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) slashes++
  return slashes % 2 === 1
}

export function findInlineMathSpans(text) {
  const spans = []
  for (let open = 0; open < text.length; open++) {
    if (text[open] !== '$' || isEscaped(text, open)) continue
    if (text[open - 1] === '$' || text[open + 1] === '$') continue
    for (let close = open + 1; close < text.length; close++) {
      if (text[close] === '\n') break
      if (text[close] !== '$' || isEscaped(text, close)) continue
      if (text[close - 1] === '$' || text[close + 1] === '$') continue
      if (close > open + 1) {
        spans.push({ from: open, to: close + 1, value: text.slice(open + 1, close) })
      }
      open = close
      break
    }
  }
  return spans
}

export function inlineMathAtCaret(text, offset) {
  return findInlineMathSpans(text).find((span) => offset > span.from && offset < span.to) || null
}

const mathNodeAtDeleteBoundary = (state, key) => {
  const { selection } = state
  if (!selection.empty) return null
  const { $from } = selection
  const before = key === 'Backspace'
  const node = before ? $from.nodeBefore : $from.nodeAfter
  if (node?.type?.name !== 'math_inline') return null
  const pos = before ? $from.pos - node.nodeSize : $from.pos
  if (pos < 0) return null
  return { node, pos }
}

// Backspace / Delete beside a formula selects it first. Text becomes a formula
// in editor-inline-pairs.js, when an edit completes its `$…$`. (This plugin
// did that as well, for whatever stood between two `$` around the caret: a
// letter typed in `\$5 和 \$6` made a formula of the two prices.)
export function createInlineMathEditingPlugin({ getDeleteMode = () => 'protect' } = {}) {
  return new Plugin({
    key: INLINE_MATH_KEY,
    props: {
      handleKeyDown(view, event) {
        if (event.isComposing || (event.key !== 'Backspace' && event.key !== 'Delete')) return false
        if (getDeleteMode?.() === 'fast') return false

        const { state } = view
        const { selection } = state
        if (selection instanceof NodeSelection && selection.node?.type?.name === 'math_inline') {
          return false
        }

        const target = mathNodeAtDeleteBoundary(state, event.key)
        if (!target) return false

        event.preventDefault()
        view.dispatch(
          state.tr
            .setSelection(NodeSelection.create(state.doc, target.pos))
            .scrollIntoView()
        )
        return true
      }
    }
  })
}
