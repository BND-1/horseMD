// 批注 sidebar (#65): the review items of the document the outline follows
// (outlineId: the focused split pane) and the jump to one of them.
//
// The list is read from the Markdown, never from the editor DOM
// (lib/review-items.js): rich mode reads the tab's content (kept in sync by
// the editor; recomputed 300 ms after it changes), source / plain-text / heavy
// tabs read their textarea (uncontrolled — `tab.content` lags until a commit),
// refreshed 300 ms after its `input`. Computed only while the panel shows.
//
// Jump: source → the marker's raw range selected in the textarea and centred
// (find.js); rich → the editor API's revealReviewItem (caret at the marker,
// card opened, folds opened), after the tab's editor exists and its chunked
// load finished (template: useGlobalSearch jumpToMatch). Reading mode lists
// and jumps too (selection only, nothing changes). Phones close the drawer and
// do not focus the editor (no keyboard popping up).
import { useCallback, useEffect, useRef, useState } from 'react'
import { listReviewItems } from '../lib/review-items.js'
import { scrollTextareaOffsetIntoView } from '../find.js'

const REFRESH_MS = 300
const EMPTY = Object.freeze([])
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const sameItems = (a, b) =>
  a.length === b.length &&
  a.every((item, index) => {
    const other = b[index]
    return item.start === other.start && item.raw === other.raw &&
      item.heading === other.heading && item.headingStart === other.headingStart
  })

// Where `raw` is in `text`: at `start` when it still is, else the nearest
// occurrence (the text changed since the list was read). -1: gone.
function locate(text, start, raw) {
  if (text.slice(start, start + raw.length) === raw) return start
  const before = text.lastIndexOf(raw, start)
  const after = text.indexOf(raw, start)
  if (before < 0) return after
  if (after < 0) return before
  return start - before <= after - start ? before : after
}

export function useReviewItems({
  enabled,
  docId,
  tab,
  sourceMode,
  richLoading = false,
  getSourceTextarea,
  editorApis,
  waitForEditorApi,
  isMobile = false,
  setSidebarOpen,
  setHome
}) {
  const [items, setItems] = useState(EMPTY)
  // Bumped (debounced) by the source textarea's input.
  const [sourceVersion, setSourceVersion] = useState(0)
  const richLoadingRef = useRef(richLoading)
  richLoadingRef.current = richLoading
  const lastRunRef = useRef({ key: null, sourceVersion: -1 })

  const isDoc = !!docId && !!tab && tab.kind !== 'settings'
  const content = isDoc && typeof tab.content === 'string' ? tab.content : ''

  // Source mode: listen to the textarea (it may mount a few frames after the
  // mode switch).
  useEffect(() => {
    if (!enabled || !sourceMode || !isDoc) return undefined
    let textarea = null
    let timer = 0
    let frame = 0
    let tries = 0
    const onInput = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setSourceVersion((version) => version + 1), REFRESH_MS)
    }
    const attach = () => {
      textarea = getSourceTextarea?.() || null
      if (!textarea) {
        tries += 1
        if (tries < 60) frame = requestAnimationFrame(attach)
        return
      }
      textarea.addEventListener('input', onInput)
      setSourceVersion((version) => version + 1)
    }
    attach()
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      textarea?.removeEventListener('input', onInput)
    }
  }, [enabled, sourceMode, isDoc, docId, getSourceTextarea])

  useEffect(() => {
    if (!enabled) {
      lastRunRef.current = { key: null, sourceVersion: -1 }
      return undefined
    }
    if (!isDoc) {
      lastRunRef.current = { key: null, sourceVersion: -1 }
      setItems((current) => (current.length ? EMPTY : current))
      return undefined
    }
    const read = () => {
      if (sourceMode) {
        const textarea = getSourceTextarea?.()
        if (textarea) return textarea.value
      }
      return content
    }
    const run = () => {
      const next = listReviewItems(read())
      setItems((current) => (sameItems(current, next) ? current : next))
    }
    // A new document, mode or the panel just shown: now. The textarea's own
    // refresh is already debounced. A content change: 300 ms after the last.
    const key = `${docId}\n${sourceMode ? 'source' : 'rich'}`
    const last = lastRunRef.current
    const immediate = last.key !== key || (sourceMode && last.sourceVersion !== sourceVersion)
    lastRunRef.current = { key, sourceVersion }
    if (immediate) {
      run()
      return undefined
    }
    const timer = setTimeout(run, REFRESH_MS)
    return () => clearTimeout(timer)
  }, [enabled, isDoc, docId, sourceMode, content, sourceVersion, getSourceTextarea])

  const jumpToItem = useCallback(async (item) => {
    if (!item || !docId) return false
    const id = docId
    if (isMobile) setSidebarOpen?.(false)
    setHome?.(false)

    if (sourceMode) {
      const textarea = getSourceTextarea?.()
      if (!textarea) return false
      const start = locate(textarea.value, item.start, item.raw)
      if (start < 0) return false
      const end = start + item.raw.length
      // A jump the user asked for: a later mode switch follows this caret
      // (the flags EditorArea sets for a click / key in the textarea).
      textarea.__horsemdSourceSelectionUser = true
      textarea.__horsemdSourceViewportMoved = false
      textarea.__horsemdSourceSelectionAt = performance.now()
      if (!isMobile) {
        try { textarea.focus({ preventScroll: true }) } catch { /* detached */ }
      }
      textarea.setSelectionRange(start, end)
      scrollTextareaOffsetIntoView(textarea, start)
      return true
    }

    // Rich: the tab's editor may still be mounting or streaming in its chunks.
    if (!editorApis.current[id]?.revealReviewItem) {
      await Promise.race([Promise.resolve(waitForEditorApi?.(id)).catch(() => {}), sleep(2000)])
    }
    const deadline = Date.now() + 4000
    while (richLoadingRef.current && Date.now() < deadline) await sleep(80)
    const api = editorApis.current[id]
    if (!api?.revealReviewItem) return false
    return api.revealReviewItem({ start: item.start, raw: item.raw, kind: item.kind, focus: !isMobile })
  }, [docId, sourceMode, isMobile, getSourceTextarea, editorApis, waitForEditorApi, setSidebarOpen, setHome])

  return { items: enabled && isDoc ? items : EMPTY, hasDocument: isDoc, jumpToItem }
}
