import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isHeavyDoc } from '../paths.js'
import {
  captureRichCaret,
  captureRichViewport,
  captureSourceCaret,
  captureSourceViewport,
  isRichCaretVisible,
  restoreRichCaret,
  restoreRichViewport,
  restoreSourceCaret,
  restoreSourceViewport
} from '../scrollAnchor.js'
import { getTextareaSourceValue } from '../source-text-fidelity.js'
import { fireToast } from '../ui.js'
import { syncReportAction } from '../lib/sync-diagnostics.js'
import { saveSourceSyncRecovery } from '../lib/source-sync-recovery.js'
import { traceEditorEvent } from '../components/editor-input-trace.js'

// Owns rich/source view state and the caret-vs-reading-position transition.
// Textarea editing remains uncontrolled in EditorArea; this hook only consumes
// its stable refs and synchronizes into the mounted rich editor when necessary.
export function useSourceModeSwitch({
  tabs,
  activeId,
  setTabs,
  tabsRef,
  activeIdRef,
  editorApis,
  liveContentRef,
  editorHostRef,
  focusedTabRef,
  commitAllLive,
  findStateRef,
  findSwitchOwnerRef,
  richLoadingRef,
  tRef
}) {
  const [sourceModeIds, setSourceModeIds] = useState(() => new Set())
  const sourceMode = !!activeId && sourceModeIds.has(activeId)
  const sourceModeRef = useRef(sourceMode)
  sourceModeRef.current = sourceMode

  const sourceEditedIds = useRef(new Set())
  const sourceRef = useRef(null)
  const sourceTextareas = useRef({})
  const caretAnchorRef = useRef(null)
  const findOwnsSwitchRef = useRef(false)
  const viewportAnchorRef = useRef(null)
  const caretFollowRef = useRef(false)
  const preserveRichCaretFollowRef = useRef(false)
  const sourceEnteredWithCaretFollowRef = useRef(false)
  const sourceCaretRoundTripRef = useRef(null)
  const richRestoreInteractionRef = useRef(null)

  useEffect(() => {
    const live = new Set(tabs.map((tab) => tab.id))
    for (const id of Object.keys(sourceTextareas.current)) {
      if (!live.has(id)) delete sourceTextareas.current[id]
    }
    for (const id of [...sourceEditedIds.current]) {
      if (!live.has(id)) sourceEditedIds.current.delete(id)
    }
    setSourceModeIds((prev) => {
      if (!prev.size) return prev
      let changed = false
      const next = new Set()
      for (const id of prev) {
        if (live.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [tabs])

  const syncSourceToRich = useCallback((id) => {
    const sourceEl = sourceTextareas.current[id]
    if (!sourceEl) return false
    const next = getTextareaSourceValue(sourceEl)
    const baseline = sourceEl.__horsemdSourceBaseline ?? ''
    const sourceEdited = sourceEditedIds.current.has(id)
    if ((sourceEl.value || '') === baseline && !sourceEdited) return false

    const api = editorApis.current[id]
    if (api?.replaceMarkdown?.(next)) {
      sourceEl.__horsemdSourceBaseline = sourceEl.value || ''
      sourceEditedIds.current.delete(id)
      return true
    }

    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === id
          ? { ...tab, reloadNonce: tab.reloadNonce + 1, heavy: isHeavyDoc(next) }
          : tab
      )
    )
    sourceEl.__horsemdSourceBaseline = sourceEl.value || ''
    sourceEditedIds.current.delete(id)
    return true
  }, [editorApis, setTabs])

  const flushRichSource = useCallback(async (id) => {
    const api = editorApis.current[id]
    const markdown = typeof api?.flushMarkdownSettled === 'function'
      ? await api.flushMarkdownSettled({ settle: true })
      : api?.flushMarkdown?.({ settle: true })
    if (typeof markdown !== 'string') return false
    const current = tabsRef.current.find((tab) => tab.id === id)
    if (!current) return false
    if (current.content === markdown && !current.pendingRichEdit) return true
    // The source textarea is uncontrolled. Update the synchronous mirror before
    // mounting it, then queue the matching React state update in the same event;
    // waiting for markdownUpdated would leave defaultValue stuck on stale text.
    // EditorArea prefers the uncontrolled textarea's live mirror over
    // tab.content when mounting source mode. Rich edits do not normally write
    // that mirror, so leaving an older value there can mount source mode with
    // the first intermediate structural snapshot even though flushMarkdown
    // has already settled to a newer candidate. Replace the mirror atomically
    // at this same durability boundary.
    liveContentRef?.current?.set(id, markdown)
    tabsRef.current = tabsRef.current.map((tab) =>
      tab.id === id ? { ...tab, content: markdown, pendingRichEdit: false } : tab
    )
    setTabs((previous) => previous.map((tab) =>
      tab.id === id && (tab.content !== markdown || tab.pendingRichEdit)
        ? { ...tab, content: markdown, pendingRichEdit: false }
        : tab
    ))
    return true
  }, [editorApis, liveContentRef, setTabs, tabsRef])

  const toggleSource = useCallback(async () => {
    const id = activeIdRef.current
    const tab = tabsRef.current.find((item) => item.id === id)
    if (!id || tab?.kind === 'settings') return false
    if (sourceModeRef.current) commitAllLive()
    else if (!await flushRichSource(id)) {
      // The visible edit cannot be mapped byte-safely. Do not trap it in
      // renderer memory: offer the same recovery copy the save path uses.
      const tab = tabsRef.current.find((item) => item.id === id)
      const recoveryMarkdown = editorApis.current[id]?.getRecoveryMarkdown?.()
      const action = syncReportAction(editorApis.current[id]?.getSyncReport?.('source-switch'), tRef.current('syncReport.button'), tRef.current('syncReport.hint'))
      if (tab && typeof recoveryMarkdown === 'string') {
        try {
          const recovery = await saveSourceSyncRecovery({
            api: window.api,
            title: tab.title,
            markdown: recoveryMarkdown
          })
          if (recovery.ok) {
            fireToast(tRef.current('save.sourceSyncRecoverySaved', { path: recovery.path }), { sticky: true, action })
            return false
          }
        } catch {
          // Fall through to the paused-source message.
        }
      }
      fireToast(tRef.current('save.sourceSyncFailed'), { sticky: true, action })
      return false
    }
    const view = editorApis.current[id]?.getView?.()

    // An open find bar keeps its current result across the switch only when
    // find was the user's last navigation. Once they click or type in the
    // document, the caret owns the switch — otherwise the rebuilt search lands
    // on its first match (often the top of the document) and the edit point is
    // lost.
    const findState = findStateRef.current
    const editorInteractionAt = sourceModeRef.current
      ? Number(sourceRef.current?.__horsemdSourceUserInputAt || 0)
      : Number(view?.dom?.__horsemdUserInteractionAt || 0)
    const findOwns = !!(findState.open && findState.query && findState.matches > 0 &&
      Number(findState.navAtRef?.current || 0) >= editorInteractionAt)
    if (findSwitchOwnerRef) findSwitchOwnerRef.current = { id, findOwns }
    findOwnsSwitchRef.current = findOwns
    traceEditorEvent('mode-switch', {
      to: sourceModeRef.current ? 'rich' : 'source',
      findOpen: !!findState.open,
      findMatches: findState.matches ?? null,
      findOwns
    })

    if (sourceModeRef.current) {
      const sourceEl = sourceRef.current
      const sourceTextChanged = !!sourceEl &&
        (sourceEl.value || '') !== (sourceEl.__horsemdSourceBaseline ?? '')
      const sourceSelection = sourceEl ? `${sourceEl.selectionStart}:${sourceEl.selectionEnd}` : ''
      const sourceSelectionChanged = !!sourceEl &&
        !!sourceEl.__horsemdSourceSelectionBaseline &&
        sourceSelection !== sourceEl.__horsemdSourceSelectionBaseline
      const sourceSelectionUser = !!sourceEl && sourceEl.__horsemdSourceSelectionUser === true
      const sourceViewportMoved = !!sourceEl && sourceEl.__horsemdSourceViewportMoved === true
      const preserveRichCaret =
        !sourceTextChanged && !sourceSelectionChanged && !sourceSelectionUser && !sourceViewportMoved
      const hasSourceCaretIntent = sourceTextChanged || sourceSelectionChanged || sourceSelectionUser
      // A caret move is an editing intent whenever the live selection differs
      // from the last restore baseline and the viewport has not been scrolled
      // away for reading. The synthetic selection-user flag is a fast signal
      // but can be missed by keyboard caret moves, IME, or assistive input;
      // the baseline comparison covers those paths so the rich editor still
      // receives focus and follows the caret on the return trip.
      const followSourceCaret = hasSourceCaretIntent && !sourceViewportMoved

      caretFollowRef.current = preserveRichCaret
        ? sourceEnteredWithCaretFollowRef.current
        : followSourceCaret
      preserveRichCaretFollowRef.current = preserveRichCaret
      if (preserveRichCaret) {
        caretAnchorRef.current = null
        viewportAnchorRef.current = null
      } else if (!hasSourceCaretIntent && sourceViewportMoved) {
        caretAnchorRef.current = null
        viewportAnchorRef.current = captureSourceViewport(sourceEl)
      } else {
        caretAnchorRef.current = captureSourceCaret(sourceEl)
        viewportAnchorRef.current = followSourceCaret ? null : captureSourceViewport(sourceEl)
      }
      syncSourceToRich(id)
      richRestoreInteractionRef.current = {
        id,
        at: Number(view?.dom?.__horsemdUserInteractionAt || 0)
      }
    } else {
      richRestoreInteractionRef.current = null
      preserveRichCaretFollowRef.current = false
      caretFollowRef.current = isRichCaretVisible(view, editorHostRef.current)
      sourceEnteredWithCaretFollowRef.current = caretFollowRef.current
      // When the existing caret is off-screen, the user is reading rather than
      // editing. The mounted rich editor already retains that selection for the
      // return trip, so computing a full raw caret map only burns time on a
      // large document and can let an inline atom choose a wrong source block.
      // The independent viewport anchor is the only state that owns this path.
      const richCaret = caretFollowRef.current ? captureRichCaret(view) : null
      const carried = sourceCaretRoundTripRef.current
      const canReuseSourceOffset = !!carried &&
        carried.id === id &&
        carried.doc === view?.state.doc &&
        carried.pmPos === view?.state.selection.head
      if (richCaret) {
        const rawOffset = canReuseSourceOffset
          ? carried.rawOffset
          : editorApis.current[id]?.markdownOffsetFromSelection?.()
        if (Number.isFinite(rawOffset)) richCaret.rawOffset = rawOffset
      }
      caretAnchorRef.current = richCaret

      const viewport = captureRichViewport(editorHostRef.current, view)
      if (viewport) viewport.origin = 'rich'
      viewportAnchorRef.current = viewport
    }

    setSourceModeIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    return true
  }, [activeIdRef, commitAllLive, editorApis, editorHostRef, flushRichSource, syncSourceToRich, tabsRef, tRef])

  useLayoutEffect(() => {
    const caret = caretAnchorRef.current
    const viewport = viewportAnchorRef.current
    const follow = caretFollowRef.current
    const preserveRichCaretFollow = preserveRichCaretFollowRef.current
    if (caret == null && viewport == null && !preserveRichCaretFollow) return
    const restoreId = activeIdRef.current
    const findOwnsSwitch = findOwnsSwitchRef.current
    findOwnsSwitchRef.current = false

    caretAnchorRef.current = null
    viewportAnchorRef.current = null
    caretFollowRef.current = false
    preserveRichCaretFollowRef.current = false

    let supersededByUserFocus = false
    let firstRestoreDone = false
    const apply = () => {
      // Mode switching retries caret/viewport restoration while rich content
      // settles. Once the user focuses the other split pane, those retries must
      // never steal focus back to the pane that initiated the switch (#66).
      if (supersededByUserFocus) return false
      const focusedId = focusedTabRef.current
      if (activeIdRef.current !== restoreId || (focusedId && focusedId !== restoreId)) {
        supersededByUserFocus = true
        return false
      }
      // Find owns this switch (see toggleSource): its rebuilt active result
      // places selection + scroll; caret/viewport passes would overwrite it.
      if (findOwnsSwitch && findStateRef.current.open && findStateRef.current.query) return
      const view = editorApis.current[restoreId]?.getView?.()
      if (!sourceMode) {
        const baseline = richRestoreInteractionRef.current
        const interactionAt = Number(view?.dom?.__horsemdUserInteractionAt || 0)
        if (baseline?.id === restoreId && interactionAt > baseline.at) {
          sourceCaretRoundTripRef.current = null
          richRestoreInteractionRef.current = null
          supersededByUserFocus = true
          return false
        }
      }
      if (sourceMode) {
        const sourceEl = sourceRef.current
        // The scheduled settle retries must not overwrite a caret that the user
        // has already moved in source mode. This also protects immediate typing
        // after a mode switch from landing at the previous rich-text anchor.
        if (sourceEl?.__horsemdSourceSelectionUser === true) {
          supersededByUserFocus = true
          return false
        }
        // The synthetic-event flag above can be missed (keyboard caret moves,
        // IME composition, assistive technology). After the first restore wrote
        // its baseline, any live selection drift means the user owns the caret
        // now — the settle retries must yield instead of fighting it.
        if (
          firstRestoreDone &&
          sourceEl &&
          sourceEl.__horsemdSourceSelectionBaseline != null
        ) {
          const liveSelection = `${sourceEl.selectionStart}:${sourceEl.selectionEnd}`
          if (liveSelection !== sourceEl.__horsemdSourceSelectionBaseline) {
            supersededByUserFocus = true
            return false
          }
        }
        if (caret) {
          restoreSourceCaret(sourceEl, caret, follow)
          if (sourceEl) {
            sourceEl.__horsemdSourceSelectionBaseline = `${sourceEl.selectionStart}:${sourceEl.selectionEnd}`
            sourceEl.__horsemdSourceSelectionUser = false
            sourceEl.__horsemdSourceViewportMoved = false
          }
        }
        if (!follow && viewport) {
          restoreSourceViewport(sourceEl, viewport)
          if (sourceEl) sourceEl.__horsemdSourceViewportMoved = false
        }
        firstRestoreDone = true
      } else {
        if (caret) {
          const api = editorApis.current[restoreId]
          const rawRestored = caret.origin === 'source' && Number.isFinite(caret.rawOffset)
            ? api?.restoreMarkdownOffset?.(caret.rawOffset, follow)
            : false
          const restored = rawRestored || restoreRichCaret(view, caret, follow)
          if (restored && caret.origin === 'source' && Number.isFinite(caret.rawOffset)) {
            sourceCaretRoundTripRef.current = {
              id: restoreId,
              rawOffset: caret.rawOffset,
              pmPos: view.state.selection.head,
              doc: view.state.doc
            }
          } else if (caret.origin === 'source') {
            sourceCaretRoundTripRef.current = null
          }
        } else if (preserveRichCaretFollow && follow) {
          view?.focus()
        }
        if (!follow && viewport) restoreRichViewport(editorHostRef.current, view, viewport)
      }
      return true
    }

    // The user's first input ends the retries: a wheel right after the switch
    // was scrolled back, and a retry between a press and its release moved the
    // text under the pointer (2026-12-12). Anywhere in the window, not only in
    // the shown pane: a click on an outline heading or a search result goes
    // somewhere else too, and in a large document the retries go on for up to
    // three seconds (2026-12-20: the page went back to the caret). Capture
    // phase, so it counts before anything the input does.
    const inputEvents = ['wheel', 'pointerdown', 'touchmove', 'keydown']
    const onUserInput = (event) => {
      if (event.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
      supersededByUserFocus = true
    }
    inputEvents.forEach((name) => window.addEventListener(name, onUserInput, { capture: true, passive: true }))

    // The first restore must happen in the layout phase, before the newly
    // visible pane can receive input. Deferring every restore to RAF leaves a
    // real window where fast typing lands in the stale hidden-pane selection.
    // Later retries are only for asynchronous layout settling and yield as soon
    // as the user interacts.
    apply()
    const raf = requestAnimationFrame(apply)
    const t1 = setTimeout(apply, 90)
    const t2 = setTimeout(apply, 220)
    const t3 = setTimeout(apply, 450)
    let cancelled = false
    const tailCleans = []
    let lastScrollHeight = -1
    let stableTicks = 0
    const tail = (delay) => {
      if (cancelled) return
      const handle = setTimeout(() => {
        if (cancelled) return
        if (!apply()) return
        const scroller = editorHostRef.current
        const currentHeight = scroller ? scroller.scrollHeight : 0
        const heightChanged = currentHeight > 0 && currentHeight !== lastScrollHeight
        if (heightChanged) stableTicks = 0
        else stableTicks += 1
        lastScrollHeight = currentHeight
        const stillSettling =
          !sourceMode && (richLoadingRef.current || heightChanged || stableTicks < 1)
        if (stillSettling && delay < 3000) tail(delay + 300)
      }, delay)
      tailCleans.push(handle)
    }
    tail(700)

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      clearTimeout(t1)
      clearTimeout(t2)
      clearTimeout(t3)
      tailCleans.forEach(clearTimeout)
      inputEvents.forEach((name) => window.removeEventListener(name, onUserInput, { capture: true }))
    }
  }, [activeIdRef, editorApis, editorHostRef, findStateRef, focusedTabRef, richLoadingRef, sourceMode])

  // A tab moved in from another window (tab tear-off) keeps its view: put it
  // straight into source mode without a caret/viewport transition (the tab's
  // restoreOffset / restoreScrollTop place it once it mounts).
  const setTabSourceMode = useCallback((id, on) => {
    if (!id) return
    setSourceModeIds((prev) => {
      if (prev.has(id) === !!on) return prev
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  return {
    sourceMode,
    sourceModeIds,
    sourceRef,
    sourceTextareas,
    sourceEditedIds,
    toggleSource,
    setTabSourceMode
  }
}
