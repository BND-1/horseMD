// 代码块自动换行 (Settings; user report 2026-12-15: a long JSON line in a
// code block ran off to the right and could only be read by scrolling
// sideways). Typora: Preferences › Markdown › 代码块 › 代码块自动换行, on by
// default (its option is `noLineWrapping: false`); so here too.
//
// View only: the file is not touched. CodeMirror's own wrapping
// (`EditorView.lineWrapping` is this class through the same facet) as a
// function, read on every update of a code block — a block created later
// takes the current setting, and a change reaches the open ones through an
// empty update (Milkdown's code block forwards nothing for one: no change,
// same selection). CodeMirror measures again when the class changes.
import { EditorView } from '@codemirror/view'

let wrapping = true

export const codeWrapExtension = EditorView.contentAttributes.of(() => (wrapping ? { class: 'cm-lineWrapping' } : null))

export const isCodeWrapping = () => wrapping

export function setCodeBlockWrap(enabled) {
  const next = enabled !== false
  if (next === wrapping) return
  wrapping = next
  if (typeof document === 'undefined') return
  for (const dom of document.querySelectorAll('.milkdown .cm-editor')) {
    const cm = EditorView.findFromDOM(dom)
    try { cm?.dispatch({}) } catch { /* a block being destroyed */ }
  }
  // Folded code blocks hold a measured height (editor-codeblock-fold.js).
  window.dispatchEvent(new Event('hm-code-wrap-changed'))
}
