// Plain-text drop interception (trace-61614 incident, `<br />` drop).
//
// prosemirror-view's native drop prefers the text/html flavor and parses it
// into BLOCK content; inserting that at an inline drop point splits the host
// textblock from its start (a list item became [empty paragraph, full-text
// paragraph]) and spawns stray empty blocks — a PM shape Markdown cannot
// round-trip, which then trips the source-sync integrity warning.
//
// Our paste pipeline intercepts 'paste' in the capture phase; this mirrors it
// for 'drop': text-first payloads (no files, no structured web HTML) are
// inserted as literal text at the drop point, replacing the pre-drag
// selection when the drop lands outside it. Structured HTML drops and file /
// image drops keep their existing handlers (image pipeline, ProseMirror).
import { Fragment } from '@milkdown/prose/model'
import { Selection, TextSelection } from '@milkdown/prose/state'
import { hasStructuredWebHtml } from './editor-web-paste.js'
import { frontmatterEnd } from '../lib/frontmatter-place.js'

const hasFilePayload = (dataTransfer) =>
  !!(dataTransfer && (dataTransfer.files?.length ||
    [...(dataTransfer.items || [])].some((item) => item.kind === 'file')))

// Inline insertion fragment for possibly multi-line plain text: lines joined
// by hardbreak nodes (a text node can't carry newlines outside code blocks).
const inlineTextFragment = (schema, text) => {
  const hardbreak = schema.nodes.hardbreak || schema.nodes.hard_break
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
  const nodes = []
  lines.forEach((line, index) => {
    if (index) {
      if (hardbreak) nodes.push(hardbreak.create())
      else nodes.push(schema.text('\n'))
    }
    if (line) nodes.push(schema.text(line))
  })
  return Fragment.fromArray(nodes)
}

export function attachPlainTextDropHandler(view, markUserEdit) {
  // Whether the drag began in this document: text out of a code block is
  // CodeMirror's drag, ProseMirror (view.dragging) knows nothing of it.
  const win = view.dom.ownerDocument.defaultView
  let own = false
  const onDragStart = (event) => { own = view.dom.contains(event.target) }
  const onDragEnd = () => { own = false }
  const onDrop = (event) => {
    const dataTransfer = event.dataTransfer
    // Something dragged inside this document: ProseMirror moves it as what it
    // is. Read as text, a divider or a front matter card (no "structured" web
    // HTML) became the literal characters `***` / `---` (user video 2026-12-19).
    if (view.dragging) return
    if (!dataTransfer || hasFilePayload(dataTransfer)) return

    const text = dataTransfer.getData('text/plain')
    const html = dataTransfer.getData('text/html')
    if (!text) return // html-only drops keep ProseMirror's handling
    // Rich web fragments (headings/lists/images in the html flavor) keep
    // ProseMirror's slice insertion; layout-junk html like `<br>` is NOT
    // structured, so text/plain wins and lands as literal text.
    // So does a block dragged here from another HorseMD document.
    if (hasStructuredWebHtml(html) || /\sdata-pm-slice=/.test(html)) return

    const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
    const dropPos = Number.isInteger(coords?.pos) ? Math.max(coords.pos, frontmatterEnd(view.state.doc)) : null
    // Code blocks keep CodeMirror/ProseMirror text-drop semantics (raw text,
    // newlines included) — don't take them over.
    if (dropPos != null && view.state.doc.resolve(dropPos).parent.type.name === 'code_block') return
    if (dropPos == null && view.state.selection.$from.parent.type.name === 'code_block') return

    const fragment = inlineTextFragment(view.state.schema, text)
    if (!fragment.size) return

    event.preventDefault()
    event.stopImmediatePropagation()
    markUserEdit?.()

    const tr = view.state.tr
    const { selection } = view.state
    const { from, to } = selection
    let insertFrom = dropPos ?? selection.head
    let insertTo = insertFrom
    if (selection instanceof TextSelection && !selection.empty) {
      if (insertFrom >= from && insertFrom <= to) {
        // Let go on selected text: it takes its place.
        insertFrom = from
        insertTo = to
      } else if (own) {
        // Moved: the dragged text goes. Text from another program is an
        // insertion, whatever happens to be selected here stays (2026-12-19).
        tr.delete(from, to)
        insertFrom = insertTo = tr.mapping.map(insertFrom)
      }
    }
    const steps = tr.steps.length
    tr.replaceWith(insertFrom, insertTo, fragment)
    // replaceWith maps the old selection onto the INSERTED fragment (a range
    // covering it). Left alone, a later drop would take that range for selected
    // text and replace it — a caret at the insertion's end, as insertText does.
    tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.slice(steps).map(insertTo)), -1))
    tr.scrollIntoView()
    tr.setMeta('addToHistory', true)
    view.dispatch(tr)
  }
  // Capture so we run BEFORE prosemirror-view's own drop handler.
  view.dom.addEventListener('drop', onDrop, true)
  win.addEventListener('dragstart', onDragStart, true)
  win.addEventListener('dragend', onDragEnd, true)
  return () => {
    view.dom.removeEventListener('drop', onDrop, true)
    win.removeEventListener('dragstart', onDragStart, true)
    win.removeEventListener('dragend', onDragEnd, true)
  }
}
