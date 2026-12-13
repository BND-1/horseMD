import { TextSelection } from '@milkdown/prose/state'
import { EditorView as CodeMirrorView } from '@codemirror/view'

// Capture ownership before a menu takes focus. Never serialize the entire
// document or read virtualized .cm-line DOM as the selected code's contents.
// The normal copy event retains HorseMD's text/plain + text/html +
// text/markdown contract (and CodeMirror's own partial-copy handling).
// 剪切 (#200) is the same with the browser's cut: ProseMirror / CodeMirror
// write the clipboard as for Cmd/Ctrl+X and delete the selection.
// `keepSelection`: the click was on a selection of whole blocks
// (editor-block-range.js); it is copied, not the code under the pointer.
export function captureEditorContextCopy(view, target, {
  keepSelection = false,
  findCodeMirror = element => CodeMirrorView.findFromDOM(element),
  executeCopy = document => document.execCommand('copy'),
  executeCut = document => document.execCommand('cut')
} = {}) {
  if (!view?.dom?.isConnected || view.isDestroyed) return null
  const document = view.dom.ownerDocument
  const snapshot = view.state.doc
  const owned = () => !view.isDestroyed && view.dom.isConnected && view.state.doc === snapshot
  const perform = (cut = false) => {
    try { return (cut ? executeCut : executeCopy)(document) === true } catch { return false }
  }
  const codeRoot = keepSelection ? null : target?.closest?.('.cm-editor')
  if (codeRoot && view.dom.contains(codeRoot)) {
    let codeView
    try { codeView = findCodeMirror(codeRoot) } catch { return null }
    const codeSelection = codeView?.state.selection
    if (!codeSelection?.ranges.some(range => !range.empty)) return null
    const codeDocument = codeView.state.doc
    const run = (cut) => {
      if (!owned() || !codeRoot.isConnected || codeView.state.doc !== codeDocument) return false
      try {
        codeView.dispatch({ selection: codeSelection })
        codeView.focus()
        return perform(cut)
      } catch { return false }
    }
    return Object.freeze({
      kind: 'code',
      copy: () => run(false),
      cut: () => run(true)
    })
  }

  const browserSelection = document.getSelection()
  let selection = view.state.selection
  // A cell selection keeps the DOM selection on one cell only; rebuilding a
  // TextSelection from it would copy that single cell.
  const cellSelection = typeof selection.forEachCell === 'function'
  if (!keepSelection && !cellSelection && browserSelection && !browserSelection.isCollapsed) {
    // A selection in a different mounted tab must never be copied by this menu.
    if (!view.dom.contains(browserSelection.anchorNode) ||
        !view.dom.contains(browserSelection.focusNode)) return null
    try {
      selection = TextSelection.create(snapshot,
        view.posAtDOM(browserSelection.anchorNode, browserSelection.anchorOffset),
        view.posAtDOM(browserSelection.focusNode, browserSelection.focusOffset))
    } catch { return null }
  }
  if (selection.empty) return null
  return Object.freeze({
    kind: 'rich',
    // `plainOnly` (复制纯文本): the copy handler writes only text/plain —
    // the text as shown, no formatting, no Markdown (Typora: Copy as Plain
    // Text). Code blocks copy plain text anyway.
    copy({ plainOnly = false } = {}) {
      if (!owned()) return false
      try {
        view.dispatch(view.state.tr.setSelection(selection))
        view.focus()
        if (plainOnly) view.dom.__hmPlainCopy = true
        try { return perform() } finally { delete view.dom.__hmPlainCopy }
      } catch { return false }
    },
    cut() {
      if (!owned()) return false
      try {
        view.dispatch(view.state.tr.setSelection(selection))
        view.focus()
        return perform(true)
      } catch { return false }
    }
  })
}
