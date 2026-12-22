// Text with line breaks that arrives as ONE input (a voice input tool, macOS
// dictation, a text expander, a correction that spans lines) is inserted by
// us, a line at a time, each break as an Enter press (Air 2026-12-22: voice
// input into a list item, four lines; only the first reached the document).
//
// ProseMirror leaves `insertText` to the browser and reads the DOM back. With
// line breaks in it, Chromium runs its own paragraph split, and inside a list
// item that is a new `<li>` next to the item, outside the item's contentDOM.
// Milkdown's list item view ignores mutations outside its contentDOM
// (`ignoreMutation`), so the lines after the first were shown and never in
// the document: a save, the source view, a reopen lost them without a word,
// together with what stood after the caret. Same for `insertParagraph` /
// `insertLineBreak` that no keydown handled (a dictation command "new line").
//
// A break is what Enter (Shift+Enter for insertLineBreak) does at that place:
// a new item in a list, a `<br>` in a table cell, a new paragraph after a
// heading — the editor's own key handlers, reached through a keydown
// dispatched on view.dom (ProseMirror's handleDOMEvents and keymaps run, as
// for a real press). Lines go through handleTextInput like typed text.
// Not while an IME composes (ProseMirror owns that DOM) and not inside a
// CodeMirror code block (CodeMirror handles its own input).
import { Plugin, PluginKey, TextSelection } from '@milkdown/prose/state'
import { splitBlock } from '@milkdown/prose/commands'
import { traceEditorEvent } from './editor-input-trace.js'

const key = new PluginKey('hm-multiline-input')
const BREAK = /\r\n|[\r\n\u2028\u2029]/

function insideCodeEditor(view, target) {
  const element = target?.nodeType === 1 ? target : target?.parentElement
  return !!element?.closest?.('.cm-editor') && view.dom.contains(element)
}

function pressEnter(view, shiftKey) {
  const event = new KeyboardEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    shiftKey,
    bubbles: false,
    cancelable: true
  })
  view.dom.dispatchEvent(event)
  if (!event.defaultPrevented) splitBlock(view.state, view.dispatch)
}

function insertLine(view, text) {
  if (!text) return
  const { from, to } = view.state.selection
  const deflt = () => view.state.tr.insertText(text, from, to).scrollIntoView()
  if (!view.someProp('handleTextInput', (f) => f(view, from, to, text, deflt))) {
    view.dispatch(deflt())
  }
}

function replacementRange(view, event) {
  const range = event.getTargetRanges?.()[0]
  if (!range) return null
  try {
    const from = view.posAtDOM(range.startContainer, range.startOffset)
    const to = view.posAtDOM(range.endContainer, range.endOffset)
    return from <= to ? { from, to } : { from: to, to: from }
  } catch {
    return null
  }
}

export function insertTextWithBreaks(view, text, { range = null } = {}) {
  if (range) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, range.from, range.to)))
  }
  const lines = text.split(BREAK)
  lines.forEach((line, index) => {
    if (index > 0) pressEnter(view, false)
    insertLine(view, line)
  })
}

export function multilineInputPlugin() {
  return new Plugin({
    key,
    props: {
      handleDOMEvents: {
        beforeinput(view, event) {
          if (!view.editable || view.composing || event.isComposing) return false
          if (insideCodeEditor(view, event.target)) return false
          const type = event.inputType
          if (type === 'insertParagraph' || type === 'insertLineBreak') {
            if (!event.cancelable) return false
            event.preventDefault()
            traceEditorEvent('multiline-input', { inputType: type })
            pressEnter(view, type === 'insertLineBreak')
            return true
          }
          if (type !== 'insertText' && type !== 'insertReplacementText') return false
          const text = event.data ?? event.dataTransfer?.getData('text/plain') ?? ''
          if (!BREAK.test(text) || !event.cancelable) return false
          event.preventDefault()
          const range = type === 'insertReplacementText' ? replacementRange(view, event) : null
          traceEditorEvent('multiline-input', { inputType: type, lines: text.split(BREAK).length })
          insertTextWithBreaks(view, text, { range })
          return true
        }
      }
    }
  })
}
