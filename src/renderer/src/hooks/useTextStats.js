// The status bar's numbers (#186): the visible text of the document in the
// focused pane and, while text is selected in it, of the selection (Typora,
// Word). Lives inside StatusBar, so a selection being dragged renders the
// status bar only.
//
// Document: counted when the main thread is idle, 400 ms after the last edit
// (at once after a tab switch). The rich editor counts its own document, the
// source textarea its Markdown — the same rules (lib/text-stats.js).
//
// Selection: what is highlighted right now in this document. It ends with
// the selection, a tab switch, or the focus moving to a text field (find
// bar…); using the status bar itself keeps it (its popover shows it).
import { useEffect, useRef, useState } from 'react'
import { isPlainTextDoc } from '../paths.js'
import { countText, summarizeCounts } from '../lib/text-stats.js'

const loadMarkdownStats = () => import('../lib/markdown-text-stats.js')
const TYPING_PAUSE = 400
// A longer selection in the source is parsed once the drag rests.
const LIVE_SOURCE_SELECTION = 4000

const sameStats = (a, b) => a === b || (!!a && !!b && a.words === b.words && a.chars === b.chars &&
  a.charsNoSpace === b.charsNoSpace && a.readMin === b.readMin && a.sourceChars === b.sourceChars)

export function useTextStats({ tab, access, sourceMode, syntax, docVersion }) {
  const id = tab?.id ?? null
  const content = tab?.content
  const plain = isPlainTextDoc(tab)
  const [total, setTotal] = useState({ id: null, stats: null })
  const [selection, setSelection] = useState(null)
  const lastRef = useRef({ id: null })
  const knownRef = useRef(new Map()) // id → stats shown last (an instant answer on a tab switch)

  useEffect(() => {
    if (id == null) return undefined
    const switched = lastRef.current.id !== id
    lastRef.current = { id }
    let stopped = false
    let timer = 0
    let idle = 0
    const show = (counts) => {
      if (stopped || !counts) return
      const stats = { ...summarizeCounts(counts), sourceChars: (content || '').length }
      knownRef.current.set(id, stats)
      setTotal((prev) => (prev.id === id && sameStats(prev.stats, stats) ? prev : { id, stats }))
    }
    const run = async () => {
      if (stopped) return
      if (plain) {
        show(countText(content))
        return
      }
      if (access.sourceTextareas.current[id]) {
        const { markdownCounts } = await loadMarkdownStats()
        show(await markdownCounts(content, { syntax, isStale: () => stopped }))
        return
      }
      const counts = access.editorApis.current[id]?.getTextCounts?.()
      if (counts) show(counts)
      // Still opening (or being rebuilt after a change on disk).
      else timer = setTimeout(run, 250)
    }
    const start = () => {
      if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(run, { timeout: 1000 })
      else run()
    }
    timer = setTimeout(start, switched ? 0 : TYPING_PAUSE)
    return () => {
      stopped = true
      clearTimeout(timer)
      if (idle) window.cancelIdleCallback(idle)
    }
  }, [access, id, content, plain, sourceMode, syntax, docVersion, tab?.reloadNonce])

  useEffect(() => {
    setSelection(null)
    if (id == null) return undefined
    let stopped = false
    let pending = 0
    let frame = 0
    let timer = 0
    let late = 0
    let turn = 0
    const show = (counts) => {
      if (stopped) return
      const next = counts?.chars ? summarizeCounts(counts) : null
      setSelection((prev) => (sameStats(prev, next) ? prev : next))
    }
    const fromSource = (textarea) => {
      const { selectionStart: from, selectionEnd: to } = textarea
      const current = ++turn
      clearTimeout(late)
      if (from === to) {
        show(null)
        return
      }
      if (plain) {
        show(countText(textarea.value.slice(from, to)))
        return
      }
      const isStale = () => stopped || current !== turn
      late = setTimeout(async () => {
        const { insideFence, markdownCounts } = await loadMarkdownStats()
        if (isStale()) return
        const text = textarea.value.slice(from, to)
        const counts = insideFence(textarea.value, from) && insideFence(textarea.value, to)
          ? countText(text)
          : await markdownCounts(text, { syntax, isStale })
        if (counts && !isStale()) show(counts)
      }, to - from > LIVE_SOURCE_SELECTION ? 150 : 0)
    }
    const read = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      pending = 0
      if (stopped) return
      const active = document.activeElement
      const textarea = access.sourceTextareas.current[id]
      if (textarea && active === textarea) {
        fromSource(textarea)
        return
      }
      if (active?.closest?.('.statusbar')) return
      turn += 1
      clearTimeout(late)
      const host = access.editorHosts.current[id]
      const highlighted = window.getSelection()
      const inHost = host?.offsetParent && highlighted?.rangeCount && !highlighted.isCollapsed &&
        host.contains(highlighted.anchorNode) && !/^(?:INPUT|TEXTAREA)$/.test(active?.tagName || '')
      show(inHost ? access.editorApis.current[id]?.getSelectionCounts?.() : null)
    }
    // After the editor's own selectionchange handler, once a frame; a hidden
    // or occluded window gets few frames, so a timer stands by.
    const schedule = () => {
      if (pending || stopped) return
      pending = 1
      frame = requestAnimationFrame(read)
      timer = setTimeout(read, 60)
    }
    document.addEventListener('selectionchange', schedule)
    document.addEventListener('select', schedule, true)
    document.addEventListener('focusin', schedule)
    document.addEventListener('focusout', schedule)
    schedule()
    return () => {
      stopped = true
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      clearTimeout(late)
      document.removeEventListener('selectionchange', schedule)
      document.removeEventListener('select', schedule, true)
      document.removeEventListener('focusin', schedule)
      document.removeEventListener('focusout', schedule)
    }
  }, [access, id, plain, sourceMode, syntax])

  // Closed tabs leave the memory of shown numbers.
  useEffect(() => {
    const live = new Set((access.tabsRef.current || []).map((t) => t.id))
    for (const key of knownRef.current.keys()) if (!live.has(key)) knownRef.current.delete(key)
  }, [access, id])

  return { total: total.id === id ? total.stats : knownRef.current.get(id) || null, selection }
}
