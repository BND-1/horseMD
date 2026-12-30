// In-document find & replace (issue #19). Extracted verbatim in behavior from
// App.jsx (phase-2 refactor, US-2).
//
// Two backends, selected by what's mounted for the active tab:
//   - source <textarea> (plain-text / heavy-as-source / global source mode):
//     matches are character offsets into el.value; replace rewrites the string
//     bottom-up and writes it back through the uncontrolled-textarea contract
//     (el.value + liveContentRef + commitLive — see applyReplace).
//   - rich Crepe editor: matches are positions in the ProseMirror document
//     (lib/document-find.js), painted and shown by components/editor-find.js;
//     replace is one transaction. Searched again when the text changes.
//
// `replaceRef` is returned so the findbar's replace-input onChange can write it
// (applyReplace reads it); `find.replace` (state) mirrors it for the input value.
//
// Options:
//   editorHostRef — ref to the active rich editor's scroll container (richRoot)
//   sourceRef     — ref to the active source <textarea> (null in rich mode)
//   editorApis    — ref map of tab id → rich editor API (richView uses activeId)
//   activeId      — current active tab id (richView + source-replace target)
//   commitLive    — flush one tab's pending textarea edit (uncontrolled contract)
//   liveContentRef— ref map of tab id → latest uncommitted textarea value
import { useCallback, useEffect, useRef, useState } from 'react'
import { applyTextareaSourceEdit } from '../source-text-fidelity.js'
import {
  clearSourceFindHighlight,
  paintSourceFindHighlight,
  revealSourceFindMatch,
  matchIndices
} from '../find.js'
import { FIND_DOC_CHANGED, createFindPainter, currentFindPos } from '../components/editor-find.js'
import { replaceMatches } from '../lib/document-find.js'

export function useFindReplace({ editorHostRef, sourceRef, editorApis, activeId, viewModeKey, sourceFindActive = true, commitLive, liveContentRef, findSwitchOwnerRef }) {
  const [find, setFind] = useState({ open: false, query: '', matches: 0, active: 0, replace: '' })
  // Current match set: matches in the document (rich) or character offsets (source).
  const findRangesRef = useRef([])
  const painterRef = useRef(null) // the rich ones on the page
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const findQueryRef = useRef('')
  const replaceRef = useRef('')
  const activeIdxRef = useRef(-1)
  // performance.now() of the last find navigation (query typed, next/prev,
  // replace). A rich/source switch keeps the find result only when this is
  // newer than the user's last click/keystroke in the document.
  const findNavAtRef = useRef(0)
  const findInputRef = useRef(null)
  const replaceInputRef = useRef(null)
  const sourceFindTextareaRef = useRef(null)
  const findContextRef = useRef({ activeId, viewModeKey })
  // A source + rich split has two visible surfaces. The most recently focused
  // one is the find target; ordinary source/plain-text views keep this true.
  const sourceFindActiveRef = useRef(sourceFindActive)
  sourceFindActiveRef.current = sourceFindActive

  // Discriminate the active view: the source <textarea> sets sourceRef only when
  // it's mounted (source mode or a .txt doc); otherwise we're in the rich editor.
  const richRoot = () => editorHostRef.current?.querySelector('.ProseMirror') || null
  const activeSourceTextarea = () => {
    if (!sourceFindActiveRef.current) return null
    const isVisibleSource = (el) => {
      if (!el?.isConnected) return false
      const rect = el.getBoundingClientRect()
      const style = el.ownerDocument.defaultView.getComputedStyle(el)
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
    }
    const doc = typeof document !== 'undefined' ? document : editorHostRef.current?.ownerDocument || sourceRef.current?.ownerDocument || null
    const visible = doc ? [...doc.querySelectorAll('textarea.source-editor')].find(isVisibleSource) : null
    if (visible) {
      sourceRef.current = visible
      return visible
    }
    const current = sourceRef.current
    if (isVisibleSource(current)) return current
    return null
  }
  // The active rich editor's ProseMirror view (null in source/plain-text mode).
  const richView = () => {
    const view = editorApis.current[activeIdRef.current]?.getView?.()
    return view && !view.isDestroyed ? view : null
  }
  const clearPainter = () => { painterRef.current?.clear(); painterRef.current = null }
  const runSourceFind = (el, q, preferActive = 0, reveal = true) => {
    const hits = matchIndices(el.value, q)
    findRangesRef.current = hits
    let i = hits.length ? Math.min(preferActive, hits.length - 1) : -1
    if (!reveal && hits.length) {
      // The caret owns the view: make the match at/after it current, and only
      // paint it — never move the caret or scroll.
      const after = hits.findIndex((hit) => hit >= el.selectionStart)
      i = after >= 0 ? after : hits.length - 1
    }
    activeIdxRef.current = i
    if (i >= 0 && q) {
      if (reveal) revealSourceFindMatch(el, hits[i], hits[i] + q.length)
      else paintSourceFindHighlight(el, hits[i], hits[i] + q.length)
      sourceFindTextareaRef.current = el
    }
    setFind((f) => ({ ...f, matches: hits.length, active: i + 1 }))
  }

  // Run a fresh search for `query`, scoped to the editor content. `preferActive`
  // is the 0-based match index to land on (clamped) — used after a replace to
  // stay on the next match instead of jumping back to the first.
  // `reveal: false` (a mode switch the caret owns) counts and paints the
  // matches without moving the selection or the scroll position.
  // `keep`: the text changed under the search; the current match stays.
  const runFind = useCallback((query, preferActive = 0, { reveal = true, navigate = true, keep = false } = {}) => {
    const q = query ?? ''
    if (navigate) findNavAtRef.current = performance.now()
    findQueryRef.current = q
    const view = richView()
    const kept = keep && painterRef.current?.view === view ? currentFindPos(view) : -1
    clearPainter()
    const sourceEl = activeSourceTextarea()
    clearSourceFindHighlight(sourceFindTextareaRef.current || sourceEl)
    sourceFindTextareaRef.current = null
    findRangesRef.current = []
    if (sourceEl) {
      // Source textarea: live-count + SELECT/reveal the active match. Textarea
      // selections are not reliably visible while the FindBar keeps focus, so a
      // lightweight overlay paints the current match without stealing focus.
      runSourceFind(sourceEl, q, preferActive, reveal)
      requestAnimationFrame(() => {
        const latestSourceEl = activeSourceTextarea()
        if (latestSourceEl && findQueryRef.current === q) runSourceFind(latestSourceEl, q, preferActive, reveal)
      })
      return
    }
    requestAnimationFrame(() => {
      const lateSourceEl = activeSourceTextarea()
      if (lateSourceEl && findQueryRef.current === q) runSourceFind(lateSourceEl, q, preferActive, reveal)
    })
    const painter = q && view ? createFindPainter(view, q) : null
    const matches = painter?.matches || []
    findRangesRef.current = matches
    let i = matches.length ? Math.min(preferActive, matches.length - 1) : -1
    if (matches.length && (kept >= 0 || !reveal)) {
      const after = matches.findIndex(({ from }) => from >= (kept >= 0 ? kept : view.state.selection.from))
      if (after >= 0) i = after
      else if (kept >= 0) i = matches.length - 1
    }
    activeIdxRef.current = i
    if (matches.length) {
      painterRef.current = painter
      painter.paint(i)
      if (reveal) painter.reveal(i, richRoot()?.closest('.editor-scroll'))
    }
    setFind((f) => (f.matches === matches.length && f.active === i + 1 ? f : { ...f, matches: matches.length, active: i + 1 }))
  }, [])

  // The text was changed since the search (typing, a reload, a large file
  // still coming in): positions are only good for the text they are from.
  const refresh = useCallback(() => {
    const view = richView()
    if (!findQueryRef.current || !view || activeSourceTextarea()) return
    if (painterRef.current ? painterRef.current.doc !== view.state.doc : true) runFind(findQueryRef.current, 0, { reveal: false, navigate: false, keep: true })
  }, [runFind])
  useEffect(() => {
    if (!find.open) return undefined
    let timer = 0
    const later = () => {
      clearTimeout(timer)
      timer = setTimeout(() => { if (richView()?.composing) later(); else refresh() }, 300)
    }
    const onChange = (event) => { if (event.target === richView()?.dom) later() }
    document.addEventListener(FIND_DOC_CHANGED, onChange, true)
    return () => { clearTimeout(timer); document.removeEventListener(FIND_DOC_CHANGED, onChange, true) }
  }, [find.open, refresh])

  // Move to the next / previous match (wrapping around).
  const stepFind = useCallback((backwards = false) => {
    refresh()
    const items = findRangesRef.current
    if (!items.length) return
    findNavAtRef.current = performance.now()
    let i = activeIdxRef.current + (backwards ? -1 : 1)
    if (i < 0) i = items.length - 1
    if (i >= items.length) i = 0
    activeIdxRef.current = i
    const sourceEl = activeSourceTextarea()
    if (sourceEl) {
      const el = sourceEl
      revealSourceFindMatch(el, items[i], items[i] + findQueryRef.current.length)
      sourceFindTextareaRef.current = el
    } else {
      painterRef.current?.paint(i)
      painterRef.current?.reveal(i, richRoot()?.closest('.editor-scroll'))
    }
    setFind((f) => ({ ...f, active: i + 1 }))
  }, [])

  const closeFind = useCallback(() => {
    clearPainter()
    clearSourceFindHighlight(sourceFindTextareaRef.current || activeSourceTextarea())
    sourceFindTextareaRef.current = null
    findRangesRef.current = []
    activeIdxRef.current = -1
    findQueryRef.current = ''
    // Keep the replace text across open/close (mirrors editors like VSCode).
    setFind((f) => ({ open: false, query: '', matches: 0, active: 0, replace: f.replace }))
  }, [])

  // Replace the active match (then land on the next), or every match. Works in
  // both the rich editor (one transaction)
  // and the source textarea (offsets). Re-runs the search afterwards so counts
  // stay correct; for a single replace it keeps the cursor on the next match.
  const applyReplace = useCallback(
    (all = false) => {
      const q = findQueryRef.current
      const repl = replaceRef.current
      if (!q) return
      const i = Math.max(0, activeIdxRef.current)

      const sourceEl = activeSourceTextarea()
      if (sourceEl) {
        const el = sourceEl
        const val = el.value
        const offsets = findRangesRef.current // number[] of match starts
        if (!offsets.length) return
        let next
        if (all) {
          // Bottom-up so earlier offsets stay valid as the string shifts.
          next = val
          for (const start of [...offsets].sort((a, b) => b - a)) {
            next = next.slice(0, start) + repl + next.slice(start + q.length)
          }
        } else {
          const start = offsets[i]
          next = val.slice(0, start) + repl + val.slice(start + q.length)
        }
        // Uncontrolled textarea: write the DOM directly + stash the value so
        // the debounced commit (and commitAllLive before save/close) persists
        // it. updateContent() alone wouldn't touch the DOM here, so the
        // replace would vanish and runFind would re-read the old value.
        liveContentRef.current.set(activeId, applyTextareaSourceEdit(el, next))
        commitLive(activeId)
        runFind(q, all ? 0 : i)
        return
      }

      refresh()
      const view = richView()
      const matches = findRangesRef.current
      const at = Math.max(0, activeIdxRef.current)
      if (!view || !matches.length) return
      const tr = view.state.tr
      const count = replaceMatches(tr, all ? matches : [matches[at]], q, repl)
      if (count) {
        view.dispatch(tr)
        view.focus()
      }
      requestAnimationFrame(() => runFind(q, all ? 0 : count ? at : (at + 1) % matches.length))
    },
    [activeId, runFind, refresh, commitLive]
  )

  // Document positions (rich) and numeric offsets (source) are different backends. Any
  // tab or view-mode switch must rebuild the cache for the newly-visible view.
  // Preserve the active result while toggling rich/source in the same document;
  // a different tab starts from its first result.
  useEffect(() => {
    const previous = findContextRef.current
    findContextRef.current = { activeId, viewModeKey }
    // A rich/source toggle records whether find or the caret owns the view
    // (useSourceModeSwitch). Consume it once; other view changes keep the old
    // behavior of revealing the active result.
    const owner = findSwitchOwnerRef?.current
    if (findSwitchOwnerRef) findSwitchOwnerRef.current = null
    if (find.open) {
      const sameTab = previous.activeId === activeId
      const preferActive = sameTab ? Math.max(0, activeIdxRef.current) : 0
      const reveal = !sameTab || !owner || owner.id !== activeId || owner.findOwns
      runFind(findQueryRef.current, preferActive, { reveal, navigate: false })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, viewModeKey])

  // Open the find bar, pre-filled with the current selection (if any) — like VS
  // Code / Typora. No selection → keep the previous query.
  const openFind = useCallback((focusReplace = false) => {
    findNavAtRef.current = performance.now()
    let sel = ''
    const sourceEl = activeSourceTextarea()
    if (sourceEl) {
      const ta = sourceEl
      if (ta.selectionStart !== ta.selectionEnd) sel = ta.value.slice(ta.selectionStart, ta.selectionEnd)
    } else {
      const view = richView()
      const s = view?.state?.selection
      if (view && s && !s.empty) sel = view.state.doc.textBetween(s.from, s.to, '\n')
    }
    // Skip giant multi-line selections (would flood the input).
    if (sel.length > 200) sel = ''
    setFind((f) => ({ ...f, open: true, query: sel || f.query }))
    if (sel) runFind(sel)
    requestAnimationFrame(() => {
      const ref = focusReplace ? replaceInputRef : findInputRef
      ref.current?.focus()
      ref.current?.select()
    })
  }, [runFind, activeId])

  return { find, setFind, findInputRef, replaceInputRef, replaceRef, runFind, stepFind, closeFind, applyReplace, openFind, findNavAtRef }
}
