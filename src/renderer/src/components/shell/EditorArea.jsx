// Editor area — the flex row holding the active (left) and split (right) editor
// panes, plus the heavy-doc banner and the split divider/close. Extracted
// verbatim in behavior from App.jsx (phase-2 refactor, US-7).
//
// INVARIANTS preserved exactly (see docs/refactor-plan.md §2):
//   - Lazy mount: a Crepe editor is created only for tabs in view OR already in
//     mountedIds; the rest stay display:none-but-mounted.
//   - Uncontrolled textarea: defaultValue + liveContentRef/liveTimersRef/commitLive
//     (no per-keystroke value re-set).
//   - Split: panes are flex siblings; visibility is display/order, NO re-parenting.
// P8b shell-first startup: the editor stack (Milkdown/ProseMirror/CodeMirror,
// several MB) is a lazy chunk, so the app shell paints as soon as the small
// main bundle evaluates. The editor mounts inside Suspense — until the chunk
// arrives a static pane skeleton shows, then the existing loading skeleton and
// chunked-load flow take over exactly as before.
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { isPlainTextDoc, shouldUseRichContentVisibility } from '../../paths.js'
import { attachSourceCaret } from '../editor-source-caret.js'
import { attachTextareaDirection } from '../../lib/text-direction.js'
import FileNotice from '../FileNotice.jsx'
import TextContextMenu from '../TextContextMenu.jsx'
import { copySourceSelection, pasteSourceWithImages } from '../editor-pasted-images.js'
import { updateTextareaSourceFromDom } from '../../source-text-fidelity.js'

const Editor = lazy(() => import('../Editor.jsx'))

const editorChunkFallback = (
  <div className="editor-skeleton" aria-hidden="true">
    <div className="skel-line skel-title" />
    <div className="skel-line" style={{ width: '84%' }} />
    <div className="skel-line" style={{ width: '71%' }} />
    <div className="skel-line skel-gap" style={{ width: '58%' }} />
  </div>
)

export default function EditorArea({
  tabs,
  activeId,
  splitId,
  split,
  splitRatio,
  focusedPane,
  home,
  sourceMode,
  sourceRichSplitMode,
  sourceRichSplitRatio,
  richPreviewState,
  richForced,
  mountedIds,
  activeTab,
  imageUploadCommand,
  spellcheck,
  inlineMathDeleteMode,
  markdownSyntax,
  selectionToolbar,
  readOnly,
  effectiveKeybindings,
  editorAreaRef,
  editorHostRef,
  editorHosts,
  sourceRef,
  sourceTextareas,
  sourceEditedIds,
  liveContentRef,
  liveTimersRef,
  commitLive,
  editorApis,
  registerEditorApi,
  activeIdRef,
  focusedTabRef,
  setRichForced,
  setSplitId,
  setFocusedPane,
  setActiveBlock,
  setRichDocVersion,
  setTabRichLoading,
  startSplitDrag,
  startSourceRichSplitDrag,
  onSourceInput,
  onSourceCompositionStart,
  onSourceCompositionEnd,
  onSourcePaneFocus,
  onRichPaneFocus,
  onCloseSourceRichSplit,
  onToggleSourceRichSplit,
  updateContent,
  markRichEditPending,
  onOpenMoved,
  onSaveTabAs,
  onCloseTab,
  t
}) {
  // One-shot restore of the persisted caret/viewport per tab (issue #111). The
  // Set survives reloads (keyed by tab.id) so an external-edit reload that
  // remounts the editor does not re-apply a stale offset onto new content.
  const restoredDocPosRef = useRef(new Set())
  // content-visibility or not (paths.js) reads a document's whole text: asked
  // again only when the text changed, not for every open tab on every render.
  const contentVisibilityRef = useRef(new Map())
  const usesContentVisibility = (tab) => {
    const content = tab.content || ''
    const known = contentVisibilityRef.current.get(tab.id)
    if (known && known.content === content) return known.value
    const value = shouldUseRichContentVisibility(content)
    contentVisibilityRef.current.set(tab.id, { content, value })
    return value
  }
  useEffect(() => {
    const open = new Set(tabs.map((tab) => tab.id))
    for (const id of contentVisibilityRef.current.keys()) if (!open.has(id)) contentVisibilityRef.current.delete(id)
  }, [tabs])
  // The source / plain-text editor's right-click menu (#200).
  const [textMenu, setTextMenu] = useState(null)
  const closeTextMenu = useCallback(() => setTextMenu(null), [])
  return (
    <div
      ref={editorAreaRef}
      className={`editor-area${split || sourceRichSplitMode ? ' is-split' : ''}${sourceRichSplitMode ? ' is-source-rich-split' : ''}`}
      style={{ display: home || !activeTab || activeTab?.kind === 'settings' ? 'none' : undefined }}
    >
      {tabs.map((tab) => {
        // Settings tabs aren't documents — never mount an editor for them.
        // SettingsView (a sibling in App.jsx) renders instead.
        if (tab.kind === 'settings') return null
        // Which pane (if any) this tab occupies. `split` already excludes
        // home and the case where the two ids are equal.
        const isLeft = !home && tab.id === activeId
        const isRight = split && tab.id === splitId
        const inView = isLeft || isRight
        // Flex order: left pane (1) · divider (2) · right pane (3).
        // Irrelevant for hidden tabs (display:none removes them from layout).
        const order = isRight ? 3 : 1
        // Mark the focused pane (only meaningful while split) so the user
        // can see which pane a tab click will load into.
        const isFocusedPane = split && ((isRight && focusedPane === 'right') || (isLeft && focusedPane === 'left'))
        const paneClass =
          (isRight ? ' hm-pane-right' : isLeft ? ' hm-pane-left' : '') + (isFocusedPane ? ' hm-focused' : '')
        // The source/rich split is ONE tab represented by two surfaces. It is
        // intentionally distinct from `split`, which shows TWO documents.
        const heavyAsSource = tab.heavy && !richForced.has(tab.id)
        const plainText = isPlainTextDoc(tab)
        const isSourceRichSplit = sourceRichSplitMode && isLeft && !plainText && !heavyAsSource
        const onPaneFocus = (pane = null) => {
          focusedTabRef.current = tab.id
          if (split) setFocusedPane(isRight ? 'right' : 'left')
          if (isSourceRichSplit) {
            if (pane === 'source') onSourcePaneFocus?.()
            if (pane === 'rich') onRichPaneFocus?.()
          }
        }
        // In normal document split the left pane holds a fixed fraction. In a
        // source/rich split the source pane is the left fixed column and the
        // existing rich editor fills the right column.
        const paneFlex = split && isLeft ? `0 0 calc(${(splitRatio * 100).toFixed(2)}% - 3px)` : undefined
        const sourceRichFlex = isSourceRichSplit
          ? `0 0 calc(${(sourceRichSplitRatio * 100).toFixed(2)}% - 3px)`
          : undefined

        // Plain-text docs always use the textarea; "heavy" Markdown docs do
        // too until the user opts into rich (avoids a multi-second freeze).
        // In global source mode the active Markdown pane shows a textarea too,
        // but its already-mounted Crepe editor stays mounted underneath. That
        // avoids a full re-parse/image reload when switching back to rich.
        const sourceForActiveRich = (sourceMode || isSourceRichSplit) && isLeft && !plainText && !heavyAsSource
        const usesTextarea = plainText || heavyAsSource || sourceForActiveRich
        // content-visibility virtualization (see .hm-cv in app.css) is reserved
        // for genuinely huge RICH documents. Medium CJK-heavy docs have enough
        // text to be expensive on Windows, but too few blocks for CV to pay for
        // its estimate-to-real height churn; they use layout containment instead.
        const richEligible = !plainText && !heavyAsSource
        const largeRich = richEligible && usesContentVisibility(tab)
        const nodes = []

        if (usesTextarea && inView) {
          const initialSource = liveContentRef.current.get(tab.id) ?? tab.content
          const setSourceTextareaRef = (el) => {
            if (el) {
              sourceTextareas.current[tab.id] = el
              if (isLeft) sourceRef.current = el
              if (!readOnly && !el.__horsemdSourceCaretCleanup) {
                el.__horsemdSourceCaretCleanup = attachSourceCaret(el)
              }
              if (!el.__horsemdDirectionCleanup) {
                el.__horsemdDirectionCleanup = attachTextareaDirection(el, () => ({ path: tab.path, tabId: tab.id }))
              }
              if (el.__horsemdSourceRawValue == null) el.__horsemdSourceRawValue = initialSource || ''
              if (el.__horsemdSourceBaseline == null) el.__horsemdSourceBaseline = el.value || ''
              if (el.__horsemdSourceSelectionBaseline == null) {
                el.__horsemdSourceSelectionBaseline = `${el.selectionStart || 0}:${el.selectionEnd || 0}`
              }
              if (el.__horsemdSourceViewportMoved == null) el.__horsemdSourceViewportMoved = false
              if (tab.restoreOffset != null && (tab.restoreNonce ?? 0) === tab.reloadNonce && !el.__horsemdDocPosRestored) {
                el.__horsemdDocPosRestored = true
                try {
                  const off = Math.max(0, Math.min(tab.restoreOffset, el.value.length))
                  el.setSelectionRange(off, off)
                  if (tab.restoreScrollTop) el.scrollTop = tab.restoreScrollTop
                } catch {
                  // Selection/scroll restore must never break the editor.
                }
              }
              // A reopened tab (#197) takes the focus, without scrolling.
              if (tab.restoreFocus && !el.__horsemdRestoreFocused && tab.id === activeIdRef.current) {
                el.__horsemdRestoreFocused = true
                try { el.focus({ preventScroll: true }) } catch { /* detached */ }
              }
              return
            }
            const existing = sourceTextareas.current[tab.id]
            existing?.__horsemdSourceCaretCleanup?.()
            if (existing) delete existing.__horsemdSourceCaretCleanup
            existing?.__horsemdDirectionCleanup?.()
            if (existing) delete existing.__horsemdDirectionCleanup
            delete sourceTextareas.current[tab.id]
            if (isLeft && (!existing || sourceRef.current === existing)) sourceRef.current = null
          }
          nodes.push(
            <textarea
              key={`source:${tab.id}:${tab.reloadNonce}`}
              ref={setSourceTextareaRef}
              className={`source-editor${paneClass}${isSourceRichSplit ? ' hm-source-rich-left' : ''}`}
              defaultValue={initialSource}
              readOnly={readOnly}
              spellCheck={false}
              style={{ order: isSourceRichSplit ? 1 : order, flex: isSourceRichSplit ? sourceRichFlex : paneFlex }}
              onFocus={() => onPaneFocus('source')}
              onMouseDown={(e) => {
                onPaneFocus('source')
              }}
              onMouseUp={(e) => {
                // A real click/keystroke (never a programmatic find selection).
                e.currentTarget.__horsemdSourceUserInputAt = performance.now()
                e.currentTarget.__horsemdSourceSelectionUser = true
                e.currentTarget.__horsemdSourceViewportMoved = false
                e.currentTarget.__horsemdSourceSelectionAt = performance.now()
              }}
              onKeyDown={(e) => {
                e.currentTarget.__horsemdSourceUserInputAt = performance.now()
                if (e.key !== 'Enter' || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
                const textarea = e.currentTarget
                const beforeScrollTop = textarea.scrollTop
                let attempts = 0
                // Only the jump of this Enter (the next frames): a window that
                // gets frames late (Windows, occluded) ran these seconds later
                // and pulled a source the user had scrolled since — and the
                // split preview with it — back to where the Enter was.
                const deadline = performance.now() + 250
                let cancelled = false
                const cancel = () => { cancelled = true }
                const inputs = ['wheel', 'pointerdown', 'touchstart']
                for (const type of inputs) textarea.addEventListener(type, cancel, { passive: true })
                setTimeout(() => { for (const type of inputs) textarea.removeEventListener(type, cancel) }, 300)
                const restoreUnexpectedEnterScroll = () => {
                  if (!textarea.isConnected || cancelled || performance.now() > deadline) return
                  if (Math.abs(textarea.scrollTop - beforeScrollTop) > 50) {
                    textarea.scrollTop = beforeScrollTop
                  }
                  attempts += 1
                  if (attempts < 3) requestAnimationFrame(restoreUnexpectedEnterScroll)
                }
                requestAnimationFrame(restoreUnexpectedEnterScroll)
              }}
              onKeyUp={(e) => {
                if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
                  e.currentTarget.__horsemdSourceSelectionUser = true
                  e.currentTarget.__horsemdSourceViewportMoved = false
                  e.currentTarget.__horsemdSourceSelectionAt = performance.now()
                }
              }}
              onSelect={(e) => {
                e.currentTarget.__horsemdSourceSelectionUser = true
                e.currentTarget.__horsemdSourceViewportMoved = false
                e.currentTarget.__horsemdSourceSelectionAt = performance.now()
              }}
              onScroll={(e) => {
                const selectedAt = e.currentTarget.__horsemdSourceSelectionAt || 0
                if (performance.now() - selectedAt > 250) e.currentTarget.__horsemdSourceViewportMoved = true
              }}
              onContextMenu={(e) => {
                // Phones keep the system's own selection menu.
                const platform = window.api?.platform
                if (platform === 'ios' || platform === 'android') return
                e.preventDefault()
                const textarea = e.currentTarget
                setTextMenu({
                  x: e.clientX,
                  y: e.clientY,
                  textarea,
                  hasSelection: textarea.selectionStart !== textarea.selectionEnd,
                  editable: !textarea.readOnly,
                  // Opened from a right-click menu, so closable from one.
                  closeSource: isSourceRichSplit ? onCloseSourceRichSplit : null
                })
              }}
              onCopy={(e) => { if (!plainText) copySourceSelection(e, tab.path) }}
              onCut={(e) => { if (!readOnly && !plainText) copySourceSelection(e, tab.path, true) }}
              onPaste={(e) => { if (!readOnly && !plainText) pasteSourceWithImages(e, tab.path) }}
              onCompositionStart={() => onSourceCompositionStart?.(tab.id)}
              onCompositionEnd={() => onSourceCompositionEnd?.(tab.id)}
              onChange={(e) => {
                // Uncontrolled: stash the edit and debounce-commit it, so
                // typing never re-renders App or re-sets a multi-MB value per
                // keystroke. commitAllLive() flushes before save/close/etc.
                e.target.__horsemdSourceSelectionUser = true
                e.target.__horsemdSourceViewportMoved = false
                e.target.__horsemdSourceSelectionAt = performance.now()
                sourceEditedIds.current.add(tab.id)
                const v = updateTextareaSourceFromDom(e.target)
                liveContentRef.current.set(tab.id, v)
                onSourceInput?.(tab.id, v)
                const prev = liveTimersRef.current.get(tab.id)
                if (prev) clearTimeout(prev)
                liveTimersRef.current.set(tab.id, setTimeout(() => commitLive(tab.id), 400))
              }}
            />
          )
        }
        // Lazy mount: don't create a Crepe editor for a tab the user hasn't
        // opened yet (keeps session-restore of many tabs fast). Panes in
        // view always mount; visited tabs stay mounted.
        if (richEligible && (inView || mountedIds.has(tab.id))) {
          const setEditorHost = (el) => {
            if (el) {
              editorHosts.current[tab.id] = el
              if (isLeft) editorHostRef.current = el
              return
            }
            const existing = editorHosts.current[tab.id]
            delete editorHosts.current[tab.id]
            if (isLeft && (!existing || editorHostRef.current === existing)) editorHostRef.current = null
          }
          nodes.push(
            <div
              // Include reloadNonce so an external-edit reload remounts the
              // Crepe editor with the new content (the create effect only
              // runs on mount). tab switches keep the same key → stay mounted.
              key={`rich:${tab.id}:${tab.reloadNonce}`}
              className={`editor-scroll${paneClass}${largeRich ? ' hm-cv' : ''}${isSourceRichSplit ? ' hm-source-rich-right' : ''}`}
              ref={setEditorHost}
              // Source mode replaces only the LEFT (active) pane with its
              // textarea; the right document of a two-document split stays
              // rich (#138 — hiding it on `sourceMode` alone blanked the
              // right pane whenever the left switched to source).
              style={{ display: inView && !(sourceMode && isLeft) ? undefined : 'none', order: isSourceRichSplit ? 3 : order, flex: isSourceRichSplit ? undefined : paneFlex }}
              onFocusCapture={() => onPaneFocus(isSourceRichSplit ? null : 'rich')}
              onMouseDownCapture={() => onPaneFocus(isSourceRichSplit ? null : 'rich')}
            >
              <Suspense fallback={editorChunkFallback}>
              <Editor
                tabId={`${tab.id}:${tab.reloadNonce}`}
                initialContent={tab.content}
                docPath={tab.path}
                imageUploadCommand={imageUploadCommand}
                spellcheck={spellcheck}
                inlineMathDeleteMode={inlineMathDeleteMode}
                markdownSyntax={markdownSyntax}
                selectionToolbar={selectionToolbar}
                readOnly={readOnly || isSourceRichSplit}
                effectiveKeybindings={effectiveKeybindings}
                onChange={(md, isInitial) => updateContent(tab.id, md, isInitial)}
                onToggleSourceRichSplit={isSourceRichSplit ? undefined : onToggleSourceRichSplit}
                onCloseSourceRichSplit={isSourceRichSplit ? onCloseSourceRichSplit : undefined}
                onRichEditPending={() => markRichEditPending(tab.id)}
                onReady={(api) => {
                  registerEditorApi(tab.id, api)
                  // One restore per mount generation: the open-time position
                  // (restoreNonce 0) or an external-change reload (#158).
                  const restoreKey = `${tab.id}:${tab.reloadNonce}`
                  if (tab.restoreOffset != null && (tab.restoreNonce ?? 0) === tab.reloadNonce && !restoredDocPosRef.current.has(restoreKey)) {
                    restoredDocPosRef.current.add(restoreKey)
                    // Set the caret without scrolling/focusing (a reading open
                    // must not steal focus), then restore the saved viewport.
                    try {
                      api.restoreMarkdownOffset?.(tab.restoreOffset, false)
                    } catch {
                      // A stale offset just leaves the caret at the default spot.
                    }
                    const restoreScroller = editorHosts.current[tab.id]
                    if (tab.restoreScrollTop) {
                      // Synchronous set: requestAnimationFrame is throttled in
                      // background windows, and the editor host is already laid
                      // out by the time onReady fires.
                      if (restoreScroller) restoreScroller.scrollTop = tab.restoreScrollTop
                    }
                  }
                  // A reopened tab (#197) takes the focus once placed, without
                  // scrolling: ProseMirror puts its own selection (the
                  // restored caret) into the DOM on focus. onReady comes before
                  // the editor turns editable (data-horsemd-ready), when focus()
                  // does nothing; nor is focus taken from something the user
                  // focused meanwhile.
                  const focusKey = `focus:${restoreKey}`
                  if (tab.restoreFocus && !usesTextarea && !restoredDocPosRef.current.has(focusKey)) {
                    restoredDocPosRef.current.add(focusKey)
                    const started = Date.now()
                    const tryFocus = () => {
                      if (tab.id !== activeIdRef.current) return
                      const pm = editorHosts.current[tab.id]?.querySelector('.ProseMirror')
                      if (!pm?.isConnected) return
                      if (pm.dataset.horsemdReady !== 'true') {
                        if (Date.now() - started < 5000) setTimeout(tryFocus, 40)
                        return
                      }
                      const owner = document.activeElement
                      if (owner && owner !== document.body && !pm.contains(owner)) return
                      try { pm.focus({ preventScroll: true }) } catch { /* focus is a convenience */ }
                    }
                    tryFocus()
                  }
                }}
                onActiveBlock={(id) => {
                  if (tab.id === activeIdRef.current) setActiveBlock(id)
                }}
                onStructureChange={() => setRichDocVersion((v) => v + 1)}
                onLoadingChange={(loading) => setTabRichLoading(tab.id, loading)}
              />
              </Suspense>
            </div>
          )
        }

        return nodes.length ? nodes : null
      })}

      {/* Another program is changing the file / the file is gone: one notice per
          pane in view, over the top of the text. */}
      {!home && tabs.filter((tab) => tab.path && tab.kind !== 'settings' && (tab.id === activeId || (split && tab.id === splitId))).map((tab) => {
        const right = split && tab.id === splitId
        const share = split ? splitRatio * 100 : 100
        return (
          <FileNotice
            key={tab.id}
            tab={tab}
            left={right ? share : 0}
            width={right ? 100 - share : share}
            below={right || sourceRichSplitMode || (tab.id === activeId && tab.heavy && !richForced.has(tab.id))}
            onOpenMoved={onOpenMoved}
            onSaveAs={onSaveTabAs}
            onClose={onCloseTab}
            t={t}
          />
        )
      })}

      {/* Heavy-doc notice: this Markdown file is shown as plain source to
          stay responsive; offer a one-click switch to the rich editor. */}
      {!home && activeTab && activeTab.heavy && !richForced.has(activeTab.id) && (
        <div className="hm-heavy-banner">
          <span>{t('heavy.notice')}</span>
          <button onClick={() => setRichForced((s) => new Set(s).add(activeTab.id))}>
            {t('heavy.loadRich')}
          </button>
        </div>
      )}

      {(split || sourceRichSplitMode) && (
        <div
          className="hm-split-divider"
          style={{ order: 2 }}
          onMouseDown={sourceRichSplitMode ? startSourceRichSplitDrag : startSplitDrag}
          title={t('split.drag')}
        />
      )}

      {sourceRichSplitMode && richPreviewState !== 'idle' && (
        <div className={`hm-rich-preview-state ${richPreviewState === 'error' ? 'is-error' : ''}`} role="status">
          {richPreviewState === 'error' ? t('sourceRich.previewError') : t('sourceRich.previewUpdating')}
        </div>
      )}

      {sourceRichSplitMode && (
        <button
          className="hm-source-rich-close"
          type="button"
          title={t('sourceRich.close')}
          aria-label={t('sourceRich.close')}
          onClick={onCloseSourceRichSplit}
        >
          <Icon name="close" size={13} />
          <span>{t('sourceRich.close')}</span>
        </button>
      )}

      {split && (
        <button className="hm-split-close" title={t('split.close')} onClick={() => setSplitId(null)}>
          <Icon name="close" size={14} />
        </button>
      )}

      <TextContextMenu menu={textMenu} onClose={closeTextMenu} t={t} />
    </div>
  )
}
