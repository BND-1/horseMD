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
//
// Markdown that arrives this way is a paste (user report 2027-01-02, Android:
// `## 标题`, lists and bold all stayed characters and were saved escaped): a
// phone keyboard's own clipboard types the text in, no paste event comes. It
// goes the way of a paste, by the paste handler's own test for Markdown; one
// line with a block marker too, on an empty line.
import { Plugin, PluginKey, TextSelection } from '@milkdown/prose/state'
import { splitBlock } from '@milkdown/prose/commands'
import { traceEditorEvent } from './editor-input-trace.js'
import { looksLikeMarkdown } from './editor-md-paste.js'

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

// `## 标题` as a whole; a marker alone (`- `) is typing, the input rules' job.
const MARKED_LINE = /^(?:#{1,6}|[-*+]|\d{1,9}[.)]|>)[ \t]+\S/

function isMarkdownInput(view, text, range) {
  if (BREAK.test(text)) return looksLikeMarkdown(text.replace(/\r\n?/g, '\n'))
  const { $from, empty } = view.state.selection
  return !range && empty && !$from.parent.content.size && $from.parent.type.name === 'paragraph' && MARKED_LINE.test(text)
}

function pasteText(view, text) {
  const data = new DataTransfer()
  data.setData('text/plain', text)
  view.dom.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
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
          if (!event.cancelable) return false
          const range = type === 'insertReplacementText' ? replacementRange(view, event) : null
          const markdown = isMarkdownInput(view, text, range)
          if (!markdown && !BREAK.test(text)) return false
          event.preventDefault()
          if (markdown) {
            traceEditorEvent('markdown-input', { inputType: type, lines: text.split(BREAK).length })
            if (range) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, range.from, range.to)))
            pasteText(view, text)
            return true
          }
          traceEditorEvent('multiline-input', { inputType: type, lines: text.split(BREAK).length })
          insertTextWithBreaks(view, text, { range })
          return true
        }
      }
    }
  })
}
