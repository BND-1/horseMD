import { TextSelection, NodeSelection } from '@milkdown/prose/state'
import { commandsCtx, remarkCtx, serializerCtx } from '@milkdown/kit/core'
import { toggleMark } from '@milkdown/prose/commands'
import { replaceAll } from '@milkdown/utils'
import { applyReviewMarkupInView, openReviewNoteAt } from './editor-review.js'
import { scrollEditorToPos } from './editor-review-card.js'
import { chooseCodeBlockMountMode } from './editor-codeblock-eager.js'
import { markdownOffsetToPmPos, pmPosToMarkdownOffset, scrollAnchorPairs } from './editor-source-map.js'
import { createPdfSourceFromEditor } from './editor-pdf-content.js'
import { suspendHeadingFolds } from './editor-heading-fold.js'
import { settleHtmlBlocks } from './editor-html-block.js'
import { settleInlinePairs } from './editor-inline-pairs.js'
import { applyHighlightInView, toggleHighlightCommand } from './editor-highlight.js'
import { applyTextColorInView } from './editor-text-color.js'
import { codeMirrorSelectionInfo } from './editor-codemirror-selection.js'
import {
  emphasisSchema,
  inlineCodeSchema,
  strongSchema
} from '@milkdown/kit/preset/commonmark'
import { strikethroughSchema } from '@milkdown/kit/preset/gfm'
import { toggleLinkCommand } from '@milkdown/kit/component/link-tooltip'
import { settleEditorMarkdown } from '../lib/editor-flush-settle.js'
import { generatedScratchMarkdown } from '../markdown-source-preservation.js'
import { docCounts, selectionCounts } from '../lib/text-stats.js'

// The ways a review marker's source can read in the editor's text: as
// written; a substitution whose tildes remark escaped (`{\~\~a\~>b\~\~}`,
// read back as `{~~a~>b~~}`); a highlight comment Milkdown parsed into a
// highlight mark (`{` + highlighted text + `}{>>note<<}`). Last, the opener
// alone (formatting inside the marker changes the rest of its text).
function reviewMarkerSpellings(source) {
  // Over a line break: without what the next line starts with (`> `, an indent).
  const raw = source.replace(/[ \t]*(?:\r\n|\r|\n)[ \t>]*/g, '\n')
  const spellings = [raw]
  const unescaped = raw.replace(/\\~/g, '~')
  if (unescaped !== raw) spellings.push(unescaped)
  const parsedHighlight = raw.replace(/^\{==([\s\S]*?)==\}/, '{$1}')
  if (parsedHighlight !== raw) spellings.push(parsedHighlight)
  const opener = unescaped.slice(0, 3)
  if (/^\{(?:\+\+|--|~~|==|>>)$/.test(opener)) spellings.push(opener)
  if (opener === '{==') spellings.push('{')
  return spellings
}

// Text of a textblock with one U+FFFC per inline atom, '\n' for a line break:
// index i = position start + i.
function textblockText(node) {
  let text = ''
  node.forEach((child) => {
    text += child.isText ? child.text : child.type.name === 'hardbreak' ? '\n' : '\uFFFC'.repeat(child.nodeSize)
  })
  return text
}

// Where the marker starts: the spelling found nearest `near` in the
// textblock at `near`, else in any textblock (nearest first). -1: nowhere.
function findReviewMarkerPos(doc, near, raw) {
  const spellings = reviewMarkerSpellings(raw)
  const nearest = (text, start, candidates) => {
    let best = -1
    for (const spelling of candidates) {
      let at = text.indexOf(spelling)
      while (at >= 0) {
        const pos = start + at
        if (best < 0 || Math.abs(pos - near) < Math.abs(best - near)) best = pos
        at = text.indexOf(spelling, at + 1)
      }
      if (best >= 0) return best
    }
    return -1
  }
  try {
    const $near = TextSelection.near(doc.resolve(Math.max(0, Math.min(near, doc.content.size)))).$from
    if ($near.parent.isTextblock) {
      const found = nearest(textblockText($near.parent), $near.start(), spellings)
      if (found >= 0) return found
    }
  } catch {
    // Fall back to the whole document.
  }
  // Mapped into the wrong block: the nearest whole spelling anywhere (not
  // the bare opener — any `{++` of the document would do).
  const whole = spellings.filter((spelling) => spelling.length > 3)
  let best = -1
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    const found = nearest(textblockText(node), pos + 1, whole)
    if (found >= 0 && (best < 0 || Math.abs(found - near) < Math.abs(best - near))) best = found
    return false
  })
  return best
}

export function createEditorApi({
  viewRef,
  crepe,
  crepeRef,
  lastMarkdownRef,
  canonicalMarkdownRef,
  programmaticReplaceRef,
  serializerStyleHolder,
  hasPendingRichFlush,
  clearPendingRichFlush,
  isLiveDocCommitted = null,
  recordSourceSnapshot = null,
  publishReprint = null,
  canonicalForSource,
  setBlock,
  markUserEdit,
  onStructureChange,
  isDestroyed,
  getT,
  notify,
  reportSourceSyncFailure
}) {
  const getPdfSource = async () => {
    const v = viewRef.current
    if (!v) return null
    const codeBlocks = []
    v.state.doc.descendants((node) => {
      if (node.type.name === 'code_block') codeBlocks.push({ text: node.textContent, language: String(node.attrs.language || '') })
    })
    // Folded sections are hidden DOM: show them while the snapshot measures.
    const resumeFolds = suspendHeadingFolds(v)
    try {
      return await createPdfSourceFromEditor(v.dom, { codeBlocks })
    } finally {
      resumeFolds()
    }
  }

  const serializeCurrentDocument = () => {
    try {
      const view = viewRef.current
      if (view) return crepe.editor.ctx.get(serializerCtx)(view.state.doc)
    } catch {
      // Fall through to Crepe's cached serializer snapshot during teardown.
    }
    try {
      return crepe.getMarkdown()
    } catch {
      return ''
    }
  }

  const getMarkdown = () => serializeCurrentDocument()

  const toggleHighlight = () => {
    try {
      crepe.editor.ctx.get(commandsCtx).call(toggleHighlightCommand.key)
    } catch {
      /* editor tearing down */
    }
  }

  const restoreTextSelection = (selectionRange = null) => {
    const view = viewRef.current
    if (!view) return false
    try {
      const { selection } = view.state
      // Still the one the menu was opened on: leave it. Selected table cells
      // would become a text selection in the first of them.
      const same = !selection.empty && selection.anchor === selectionRange?.anchor && selection.head === selectionRange?.head
      if (!same && Number.isFinite(selectionRange?.anchor) && Number.isFinite(selectionRange?.head)) {
        const { content } = view.state.doc
        const anchor = Math.max(0, Math.min(selectionRange.anchor, content.size))
        const head = Math.max(0, Math.min(selectionRange.head, content.size))
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor, head)))
      }
      return !view.state.selection.empty
    } catch {
      return false
    }
  }

  // This is the shared command path for the selection toolbar and the
  // right-click fallback. The latter is enabled only when the user hides the
  // floating toolbar, so no parallel formatting implementation can drift.
  const applyTextFormat = (format, selectionRange = null) => {
    const view = viewRef.current
    if (!view || !restoreTextSelection(selectionRange)) return false
    try {
      // The fallback is opened from a native-like contextmenu event, which does
      // not reliably retain ProseMirror focus on every platform. Restore it
      // before dispatching a Milkdown command so the command sees the selected
      // range instead of a stale DOM selection.
      view.focus()
      markUserEdit?.()
      if (format === 'highlight') {
        applyHighlightInView(view, 'yellow')
        return true
      }
      const mark = {
        bold: strongSchema,
        italic: emphasisSchema,
        strike: strikethroughSchema,
        code: inlineCodeSchema
      }[format]
      if (mark) {
        // Execute mark changes against the active ProseMirror view directly.
        // The same commands back Crepe's toolbar, but its command registry can
        // see a stale focus owner immediately after a context-menu event.
        return toggleMark(mark.type(crepe.editor.ctx))(view.state, (tr) => view.dispatch(tr), view)
      }
      if (format !== 'link') return false
      crepe.editor.ctx.get(commandsCtx).call(toggleLinkCommand.key)
      return true
    } catch {
      return false
    }
  }

  // `color`: #rrggbb, or null for the document's own (a caret: the whole
  // coloured run around it).
  const applyTextColor = (color, selectionRange = null) => {
    const view = viewRef.current
    if (isDestroyed?.() || !view || !view.editable) return false
    if (selectionRange && !restoreTextSelection(selectionRange)) return false
    markUserEdit?.()
    return applyTextColorInView(view, color)
  }

  const applyReviewMarkup = (kind, selectionRange = null) => {
    const view = viewRef.current
    if (!view || !restoreTextSelection(selectionRange)) return false
    view.focus()
    const result = applyReviewMarkupInView(view, kind)
    if (!result.ok && result.reason === 'multiline') {
      notify?.(getT('review.inlineOnly'))
    }
    if (result.ok) markUserEdit?.()
    return result.ok
  }

  const replaceMarkdown = (md) => {
    if (isDestroyed?.() || !crepeRef.current) return false
    const programmaticReplace = {}
    try {
      const source = md || ''
      // Both sides of a source-mode replacement are proven (doc, source)
      // pairs; rich undo/redo across this replacement restores them exactly
      // (history-source-restore.js). The pre-replacement pair is only valid
      // when no rich edit is still waiting to be serialized.
      if (!hasPendingRichFlush?.()) {
        recordSourceSnapshot?.({ doc: viewRef.current?.state.doc, source: lastMarkdownRef.current })
      }
      // Parsed as written (see Editor.jsx defaultValue): a rewrite here gave
      // the editor a document the source did not parse to.
      const next = source
      // Re-choose the code-block mount mode for the incoming document: pasting
      // a block-heavy document into a small one must not eager-mount hundreds
      // of CodeMirror instances (issue #126).
      chooseCodeBlockMountMode(next)
      lastMarkdownRef.current = source
      // Source mode just handed us freshly authored bytes: the serializer's
      // list style must follow THIS spelling, or the next rich edit would
      // diverge from it again (P7).
      serializerStyleHolder?.setFrom?.(source)
      clearPendingRichFlush?.()
      if (programmaticReplaceRef) programmaticReplaceRef.current = programmaticReplace
      crepe.editor.action(replaceAll(next))
      // Diagnostics (input trace only): what source mode handed over and the
      // document it became.
      if (Array.isArray(globalThis.__hmSourceReprintTrace)) {
        globalThis.__hmReplaceTrace = [...(globalThis.__hmReplaceTrace || []).slice(-4), { at: Date.now(), source, next: next === source ? null : next, doc: viewRef.current?.state.doc?.toJSON?.() }]
      }
      recordSourceSnapshot?.({ doc: viewRef.current?.state.doc, source })
      const canonical = canonicalForSource(serializeCurrentDocument())
      canonicalMarkdownRef.current = canonical
      onStructureChange?.()
      return true
    } catch (err) {
      if (programmaticReplaceRef?.current === programmaticReplace) {
        programmaticReplaceRef.current = null
      }
      console.error('Replace markdown failed', err)
      return false
    }
  }

  // reportSourceSyncFailure may still publish (its rescue reprint) and then
  // returns true.
  const failOrRescue = (reason) => {
    if (reportSourceSyncFailure?.(reason) === true) {
      clearPendingRichFlush?.()
      return lastMarkdownRef.current
    }
    return null
  }

  // `force`: a save or an export. `settle`: the user leaves rich mode. Either
  // way the document is done with: a pair the caret is still in is converted.
  const flushMarkdown = ({ force = false, settle = false } = {}) => {
    if (isDestroyed?.() || !crepeRef.current) return null
    try {
      const settled = (force || settle) && settleInlinePairs(viewRef?.current)
      // A reading-only source toggle must not serialize an entire large
      // ProseMirror document. The flag is raised synchronously for every user
      // edit and cleared only after markdownUpdated (or this flush) commits the
      // matching source snapshot, so immediate save/switch correctness remains
      // intact without making ordinary reading toggles needlessly slow.
      // Reading-only mode switches may reuse the committed snapshot for speed.
      // Saves and exports pass `force` because data durability outranks that
      // optimization: a node view can have a visible transaction even if an
      // edit-intent event was missed or an asynchronous callback is delayed.
      if (!force && !settled && !hasPendingRichFlush?.()) return lastMarkdownRef.current
      // An unforced flush during IME composition would sync uncommitted
      // candidate text; keep the pending flag and let compositionend publish.
      // Composition in the editor's own text (not a stale flag left by one
      // that ended inside a CodeMirror block): an unforced flush waits.
      if (!force && viewRef?.current?.composing && !document.activeElement?.closest?.('.cm-editor')) return lastMarkdownRef.current
      // A press or edit intent raises the pending flag before anything has
      // changed (pointerdown fires before the selection even moves). When the
      // live document is still the exact one the committed source was proven
      // against, there is nothing to sync: skip the full reprint/verify, which
      // costs seconds per click on a large file.
      if (!force && isLiveDocCommitted?.() === true) {
        clearPendingRichFlush?.()
        return lastMarkdownRef.current
      }
      settleHtmlBlocks(viewRef?.current, { force })
      // Saves and source-mode switches can occur before Milkdown publishes its
      // delayed markdownUpdated callback. Serialize the current ProseMirror
      // document instead of reading Crepe's potentially stale cached snapshot.
      const canonical = canonicalForSource(serializeCurrentDocument())
      // The source reprint is the only writer; when it cannot publish, the
      // edit pauses (no stale bytes are presented as synced).
      const reprinted = publishReprint?.({ canonical })
      if (typeof reprinted === 'string') {
        clearPendingRichFlush?.()
        return reprinted
      }
      return failOrRescue('source-reprint-failed')
    } catch (error) {
      if (Array.isArray(globalThis.__hmFlushTrace)) {
        globalThis.__hmFlushTrace.push({
          phase: 'flush-error',
          force,
          error: error?.message || error?.name || 'unknown'
        })
      }
      return null
    }
  }

  const flushMarkdownSettled = (options = {}) => settleEditorMarkdown(flushMarkdown, options)

  const getRecoveryMarkdown = () => {
    if (isDestroyed?.() || !crepeRef.current) return null
    try {
      // This is deliberately NOT written over the authored file. It is a
      // normalized emergency copy of the live ProseMirror document, used only
      // after bounded retries still cannot prove a byte-preserving mapping.
      // Keeping it separate preserves both sides of the conflict: the original
      // source remains untouched and the user's visible edits are not trapped
      // solely in renderer memory.
      return generatedScratchMarkdown(canonicalForSource(serializeCurrentDocument()))
    } catch {
      return null
    }
  }

  const restoreMarkdownOffset = (rawOffset, follow = false) => {
    const v = viewRef.current
    if (!v || !crepeRef.current) return false
    try {
      const remark = crepe.editor.ctx.get(remarkCtx)
      const target = markdownOffsetToPmPos(lastMarkdownRef.current || '', rawOffset, v.state.doc, remark)
      const pos = typeof target === 'number' ? target : target?.pos
      if (!Number.isFinite(pos)) return false
      const size = v.state.doc.content.size
      const safePos = Math.max(1, Math.min(pos, size))
      const $pos = v.state.doc.resolve(safePos)
      const inCodeBlock = /code/i.test($pos.parent.type.name)
      let selection
      if (target?.atom) {
        try {
          selection = NodeSelection.create(v.state.doc, Math.max(0, Math.min(pos, size - 1)))
        } catch {
          selection = TextSelection.near($pos, 1)
        }
      } else {
        selection = TextSelection.near($pos)
      }
      const tr = v.state.tr.setSelection(selection)
      if (follow) tr.scrollIntoView()
      // A CodeMirror node view only forwards ProseMirror's selection while the
      // outer editor owns focus. Focusing after dispatch would steal focus back
      // and leave the inner caret outside the visible scroller.
      if (follow && inCodeBlock) v.focus()
      v.dispatch(tr)
      if (follow && inCodeBlock) {
        try {
          const scroller = v.dom.closest('.editor-scroll')
          const sr = scroller?.getBoundingClientRect()
          const domSelection = v.dom.ownerDocument.getSelection()
          const domRange = domSelection?.rangeCount ? domSelection.getRangeAt(0) : null
          const coords = domRange?.getBoundingClientRect()
          if (scroller && sr && coords && (coords.top < sr.top + 12 || coords.bottom > sr.bottom - 12)) {
            scroller.scrollTop += (coords.top + coords.bottom) / 2 - (sr.top + sr.bottom) / 2
          }
        } catch {
          // The repeated layout restore in App retries after CodeMirror paints.
        }
      } else if (follow) {
        v.focus()
      }
      return true
    } catch {
      return false
    }
  }

  // 批注 sidebar (#65): a collapsed caret at the START of the review marker
  // (a caret strictly inside reveals its syntax; at its start the editor
  // still draws it), the line centred in the editor, and a highlight
  // comment's card opened. A folded section around it opens (the heading
  // fold plugin opens what the selection lands in). `start` is the raw offset
  // of `raw` in the Markdown the panel read; when the editor's Markdown
  // differs (an edit not synced yet) the nearest occurrence of `raw` counts.
  const revealReviewItem = ({ start, raw, kind, focus = true } = {}) => {
    const v = viewRef.current
    if (isDestroyed?.() || !v || !crepeRef.current || typeof raw !== 'string' || !raw) return false
    try {
      const markdown = lastMarkdownRef.current || ''
      let offset = Number.isFinite(start) ? start : 0
      if (markdown.slice(offset, offset + raw.length) !== raw) {
        const before = markdown.lastIndexOf(raw, offset)
        const after = markdown.indexOf(raw, offset)
        if (before >= 0 && (after < 0 || offset - before <= after - offset)) offset = before
        else if (after >= 0) offset = after
      }
      const remark = crepe.editor.ctx.get(remarkCtx)
      const target = markdownOffsetToPmPos(markdown, offset, v.state.doc, remark)
      const mapped = typeof target === 'number' ? target : target?.pos
      if (!Number.isFinite(mapped)) return false
      const doc = v.state.doc
      const found = findReviewMarkerPos(doc, mapped, raw)
      const pos = Math.max(0, Math.min(found >= 0 ? found : mapped, doc.content.size))
      const selection = found >= 0 ? TextSelection.create(doc, pos) : TextSelection.near(doc.resolve(pos))
      v.dispatch(v.state.tr.setSelection(selection))
      if (focus && v.editable) v.focus()
      const caret = v.state.selection.head
      if (kind === 'highlight') openReviewNoteAt(v, caret)
      // Centre the line; again while late layout (images, Mermaid, folds
      // opening, content-visibility) moves it, until the user scrolls, presses
      // or types, or the caret moves.
      scrollEditorToPos(v, caret)
      const scroller = v.dom.closest?.('.editor-scroll')
      let stopped = false
      const stop = () => {
        stopped = true
      }
      const events = ['wheel', 'pointerdown', 'keydown', 'touchstart']
      for (const type of events) scroller?.addEventListener(type, stop, { passive: true, capture: true })
      const settle = (delay, last) => {
        setTimeout(() => {
          const still = !stopped && !isDestroyed?.() && viewRef.current === v &&
            v.state.selection.empty && v.state.selection.head === caret
          if (still) scrollEditorToPos(v, caret)
          if (last || !still) {
            for (const type of events) scroller?.removeEventListener(type, stop, { capture: true })
          }
        }, delay)
      }
      settle(60, false)
      settle(250, false)
      settle(600, true)
      return true
    } catch {
      return false
    }
  }

  const markdownOffsetFromSelection = () => {
    const v = viewRef.current
    if (!v || !crepeRef.current) return null
    try {
      let head = v.state.selection.head
      const sel = v.dom.ownerDocument.getSelection()
      if (sel && sel.rangeCount && sel.isCollapsed && v.dom.contains(sel.anchorNode)) {
        head = codeMirrorSelectionInfo(v, sel)?.pmPos ?? v.posAtDOM(sel.anchorNode, sel.anchorOffset)
      }
      const remark = crepe.editor.ctx.get(remarkCtx)
      return pmPosToMarkdownOffset(lastMarkdownRef.current || '', head, v.state.doc, remark)
    } catch {
      return null
    }
  }

  const markdownOffsetFromViewportTop = () => {
    const v = viewRef.current
    if (!v || !crepeRef.current) return null
    try {
      const scroller = v.dom.closest('.editor-scroll')
      if (!scroller) return null
      const rect = scroller.getBoundingClientRect()
      const doc = v.dom.ownerDocument
      const point = doc.caretPositionFromPoint?.(rect.left + rect.width / 2, rect.top + 8)
      if (!point || !v.dom.contains(point.offsetNode)) return null
      const pos = v.posAtDOM(point.offsetNode, point.offset)
      const remark = crepe.editor.ctx.get(remarkCtx)
      return pmPosToMarkdownOffset(lastMarkdownRef.current || '', pos, v.state.doc, remark)
    } catch {
      return null
    }
  }

  // Source + preview scroll link: block pairs of the Markdown the document
  // was built from (raw offsets) and the live document (positions).
  const getScrollAnchors = () => {
    const v = viewRef.current
    if (!v || !crepeRef.current) return null
    try {
      const markdown = lastMarkdownRef.current || ''
      const pairs = scrollAnchorPairs(markdown, v.state.doc, crepe.editor.ctx.get(remarkCtx))
      return pairs ? { markdown, doc: v.state.doc, pairs } : null
    } catch {
      return null
    }
  }

  return {
    setBlock,
    getExportSource: getPdfSource,
    getPdfSource,
    getMarkdown,
    toggleHighlight,
    applyTextFormat,
    applyTextColor,
    applyReviewMarkup,
    replaceMarkdown,
    flushMarkdown,
    flushMarkdownSettled,
    getRecoveryMarkdown,
    restoreMarkdownOffset,
    revealReviewItem,
    markdownOffsetFromSelection,
    markdownOffsetFromViewportTop,
    getScrollAnchors,
    // Status bar (hooks/useTextStats.js): the visible text of the document /
    // of the selection; null once the editor is gone.
    getTextCounts: () => (isDestroyed?.() || !viewRef.current ? null : docCounts(viewRef.current.state.doc)),
    getSelectionCounts: () => {
      const v = viewRef.current
      return isDestroyed?.() || !v ? null : selectionCounts(v.state.doc, v.state.selection)
    },
    // Which place is selected (the side panel: something else than before?).
    getSelectionPlace: () => {
      const v = viewRef.current
      return isDestroyed?.() || !v ? '' : `${v.state.selection.from}-${v.state.selection.to}`
    }
  }
}
