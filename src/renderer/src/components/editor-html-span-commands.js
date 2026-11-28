// Removing inline HTML tags in rich mode, and the underline shortcut (user
// report 2026-11-27: `<u>…</u>` and `<kbd>…</kbd>` could only be undone in
// source mode).
//   - right-click inside a span (u, kbd, font, …) → 去掉下划线 / 去掉 <kbd>:
//     the tag goes from the whole run, the text stays;
//   - Mod+U (Typora): a selection gets / loses <u>; the caret inside underlined
//     text removes the underline from that run.
// The html_span mark carries the authored open / close tag bytes; removing it
// lets the source reprint write the bare text.

// The run of `predicate` html_span mark around `pos` in its textblock:
// { from, to, mark } or null. At a run's edge the node after wins, then the
// node before (a caret right after `<kbd>X</kbd>` still finds the key).
export function htmlSpanRunAt(state, pos, predicate = () => true) {
  const type = state.schema.marks.html_span
  if (!type || pos < 0 || pos > state.doc.content.size) return null
  const $pos = state.doc.resolve(pos)
  const parent = $pos.parent
  if (!parent.inlineContent) return null
  const markOf = (node) => node?.marks.find((m) => m.type === type && predicate(m)) || null
  let index = $pos.index()
  let mark = markOf(parent.maybeChild(index))
  if (!mark && index > 0) {
    index -= 1
    mark = markOf(parent.child(index))
  }
  if (!mark) return null
  let first = index
  let last = index
  while (first > 0 && mark.isInSet(parent.child(first - 1).marks)) first -= 1
  while (last < parent.childCount - 1 && mark.isInSet(parent.child(last + 1).marks)) last += 1
  let from = $pos.start()
  for (let i = 0; i < first; i++) from += parent.child(i).nodeSize
  let to = from
  for (let i = first; i <= last; i++) to += parent.child(i).nodeSize
  return { from, to, mark }
}

const tagOf = (mark) => String(mark?.attrs?.tag || '').toLowerCase()

// What the right-click menu offers for the selection: { tag } or null.
export function htmlSpanMenuContext(state) {
  const { from, empty } = state.selection
  const run = htmlSpanRunAt(state, empty ? state.selection.head : from)
  return run ? { tag: tagOf(run.mark) } : null
}

export function removeHtmlSpanAtSelection(state, dispatch) {
  const { from, empty } = state.selection
  const run = htmlSpanRunAt(state, empty ? state.selection.head : from)
  if (!run) return false
  if (dispatch) dispatch(state.tr.removeMark(run.from, run.to, run.mark).setStoredMarks(null))
  return true
}

const isUnderline = (mark) => tagOf(mark) === 'u'

// Mod+U.
export function toggleUnderline(state, dispatch) {
  const type = state.schema.marks.html_span
  if (!type) return false
  const { from, to, empty } = state.selection
  if (empty) {
    const run = htmlSpanRunAt(state, state.selection.head, isUnderline)
    if (!run) return false
    if (dispatch) dispatch(state.tr.removeMark(run.from, run.to, run.mark).setStoredMarks(null))
    return true
  }
  // Every text node in the selection underlined → remove, else add.
  let all = true
  let any = false
  let otherTag = false
  state.doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return true
    any = true
    if (!node.marks.some((m) => m.type === type && isUnderline(m))) all = false
    // One inline HTML tag per text: adding <u> would replace a <kbd> / <font>.
    if (node.marks.some((m) => m.type === type && !isUnderline(m))) otherTag = true
    return false
  })
  if (!any || (!all && otherTag)) return false
  if (!dispatch) return true
  const tr = state.tr
  if (all) {
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isText) return true
      for (const m of node.marks) if (m.type === type && isUnderline(m)) tr.removeMark(Math.max(from, pos), Math.min(to, pos + node.nodeSize), m)
      return false
    })
  } else {
    tr.addMark(from, to, type.create({ tag: 'u', open: '<u>', close: '</u>', part: 0 }))
  }
  dispatch(tr)
  return true
}
