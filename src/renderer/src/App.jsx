import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import SidebarPanes from './components/SidebarPanes.jsx'
import { syncSummary } from './lib/sync-status.js'
import Outline from './components/Outline.jsx'
import GlobalSearchPanel from './components/GlobalSearchPanel.jsx'
import ReviewPanel from './components/ReviewPanel.jsx'
import FloatingOutline from './components/FloatingOutline.jsx'
import StatusBar from './components/StatusBar.jsx'
import SaveFab from './components/SaveFab.jsx'
import CommandPalette from './components/CommandPalette.jsx'
import { Icon } from './components/icons.jsx'
import { I18nProvider, translate } from './i18n.jsx'
import Welcome from './components/Welcome.jsx'
import SettingsView from './components/SettingsView.jsx'
import ActivityBar from './components/shell/ActivityBar.jsx'
import Topbar from './components/shell/Topbar.jsx'
import FindBar from './components/shell/FindBar.jsx'
import EditorArea from './components/shell/EditorArea.jsx'
import DropOpenOverlay from './components/shell/DropOpenOverlay.jsx'
import UpdateToast from './components/UpdateToast.jsx'
import { useUpdateDownload } from './hooks/useUpdateDownload.js'
import RenameModal from './components/RenameModal.jsx'
import SyncReportDialog from './components/SyncReportDialog.jsx'
import HistoryDialog from './components/HistoryDialog.jsx'
import DeletedFilesDialog from './components/DeletedFilesDialog.jsx'
import { historySupported, openDeletedFiles, openFileHistory } from './lib/history-ui.js'
import { customThemeName } from './customThemes.js'
import {
  fontStack,
  writeFontStack,
  DEFAULT_FONT_MONO,
  SYNC_AUTO_SAVE_DELAY
} from './settings.js'
import {
  getTextareaSourceValue,
  setTextareaSourceValue
} from './source-text-fidelity.js'
import { isTabDirty } from './lib/tab-state.js'
import { fireToast } from './ui.js'
import { useFindReplace } from './hooks/useFindReplace.js'
import { useGlobalSearch } from './hooks/useGlobalSearch.js'
import { useOutline } from './hooks/useOutline.js'
import { useOutlineFolds } from './hooks/useOutlineFolds.js'
import { movedPath } from './lib/moved-path.js'
import { PLACES_MOVED_EVENT, useSharePlaces } from './hooks/useSharePlaces.js'
import { useAppLifecycle } from './hooks/useAppLifecycle.js'
import { useColDrag } from './hooks/useColDrag.js'
import { forgetRecentPath, rememberRecentPath, useFileOps } from './hooks/useFileOps.js'
import { useClosedTabs } from './hooks/useClosedTabs.js'
import { closedTabEntry } from './lib/closed-tabs.js'
import { mapOffsetThroughChange } from './lib/offset-through-change.js'
import { useAutoSave } from './hooks/useAutoSave.js'
import { useDrawerSwipe } from './hooks/useDrawerSwipe.js'
import { useMobileBarsAutoHide } from './hooks/useMobileBarsAutoHide.js'
import { useImmersiveMode } from './hooks/useImmersiveMode.js'
import { useReadingMode } from './hooks/useReadingMode.js'
import { useAlwaysOnTop } from './hooks/useAlwaysOnTop.js'
import { useSourceModeSwitch } from './hooks/useSourceModeSwitch.js'
import { useDocPositions } from './hooks/useDocPositions.js'
import { useSplitSourceRichSync } from './hooks/useSplitSourceRichSync.js'
import { useSplitScrollSync } from './hooks/useSplitScrollSync.js'
import { useAttachments } from './hooks/useAttachments.js'
import { useSyncWorkspaces } from './hooks/useSyncWorkspaces.js'
import { useAutoSync } from './hooks/useAutoSync.js'
import { usePdfExport } from './hooks/usePdfExport.js'
import { useHtmlExport } from './hooks/useHtmlExport.js'
import { usePandocExport } from './hooks/usePandocExport.js'
import { useKeybindings } from './hooks/useKeybindings.js'
import { useSharedPrefs } from './hooks/useSharedPrefs.js'
import { useFollowSettingsWindow, usePublishAutoSync, usePublishGlobalShortcutStatus } from './lib/settings-window-channel.js'
import { useDropOpen } from './hooks/useDropOpen.js'
import { buildElectronAcceleratorPayload, buildGlobalAcceleratorPayload } from './lib/commands/electron-accelerators.js'
import { createMenuHandlers, useGlobalKeys, useCommands } from './lib/menuHandlers.js'
import { useAssistant } from './hooks/useAssistant.js'
import { useAiServices } from './hooks/useAiServices.js'
import { baseName, genId, isAbsolutePath, isHeavyDoc, isPlainTextDoc, loadSession, loadFolderRootsFromSession } from './paths.js'
import { useTabDragGuard, windowRole } from './lib/tab-transfer.js'
import { createReviewActions } from './lib/reviewActions.js'
import { createEditorApiRegistry } from './lib/editor-api-registry.js'
import { moveHeadingSection } from './outline-reorder.js'
import { withUntitledTitles } from './lib/document-title.js'
import { useWheelFontSize } from './hooks/useWheelFontSize.js'
import { startChangedPictures } from './lib/changed-pictures.js'

// Outline / file-tree pane drag bounds (px) — single source for the state init,
// the drag clamp, and the double-click reset. CSS max-width on .pane-left must
// stay >= PANE_MAX.
const PANE_MIN = 160
const PANE_MAX = 560
const PANE_DEFAULT = 260


// Phones too (platform/mobile-export.js); Pandoc stays desktop-only.
const AssistantPanel = lazy(() => import('./components/assistant/AssistantPanel.jsx'))
const RewriteCard = lazy(() => import('./components/assistant/RewriteCard.jsx'))
const PdfExportStudio = lazy(() => import('./components/pdf-export/PdfExportStudio.jsx'))
const HtmlExportStudio = lazy(() => import('./components/html-export/HtmlExportStudio.jsx'))
const PandocExportStatus = __MOBILE_BUILD__
  ? null
  : lazy(() => import('./components/pandoc-export/PandocExportStatus.jsx'))
// 导出图片 (#134) is desktop-only too.
const ImageExportStatus = __MOBILE_BUILD__
  ? null
  : lazy(() => import('./components/image-export/ImageExportStatus.jsx'))

export default function App() {
  // Read once: `useRef(loadSession())` parsed the whole saved session (1 MB
  // with many unsaved documents) again on EVERY render, also while typing.
  const [session] = useState(loadSession)
  // Migrate + sanitize the session's workspace folder roots once (stable session).
  // Legacy single-folder and short-lived multi-workspace sessions are flattened.
  const [initialFolderRoots] = useState(() => loadFolderRootsFromSession(session))
  // Mobile (Capacitor) builds run the same renderer; a few affordances differ
  // (drawer sidebar, no split/image-host buttons). Desktop is unaffected.
  const isMobile = window.api.platform === 'ios' || window.api.platform === 'android'
  // Multi-window (tab tear-off): 'main' (the default, and always on phones) or
  // a 'secondary' window — tab bar + editor + status bar only. Every new
  // behaviour is gated on isSecondary or on an explicit user action.
  const isSecondary = !isMobile && windowRole() === 'secondary'
  const [tabs, setTabsState] = useState([])
  // An unsaved document is named after its text (lib/document-title.js): every
  // tabs update passes through here, so the name follows every way its text
  // changes (typing, paste, source mode, review accept, restore, another
  // window). The label for a document with no text follows the language.
  const untitledLabelRef = useRef('')
  const setTabs = useCallback((next) => {
    setTabsState((prev) => withUntitledTitles(typeof next === 'function' ? next(prev) : next, untitledLabelRef.current))
  }, [])
  const [activeId, setActiveId] = useState(null)
  // On phones the sidebar overlays the editor, so it starts closed to keep the
  // writing surface front-and-center (desktop keeps its previous default).
  const [sidebarOpen, setSidebarOpen] = useState(isSecondary ? false : (session.sidebarOpen ?? !isMobile))
  // Phones: a leftward swipe on the open drawer closes it.
  useDrawerSwipe({ enabled: isMobile && sidebarOpen, onClose: () => setSidebarOpen(false) })
  const [sidebarMode, setSidebarMode] = useState(session.sidebarMode || 'files') // 'files' or 'outline'
  // Left-pane (outline / file-tree) width — draggable on hover (#resizable-pane).
  // Persisted in session; .pane-left reads it via the --pane-left-w CSS var.
  const [paneWidth, setPaneWidth] = useState(
    Math.max(PANE_MIN, Math.min(PANE_MAX, session.paneWidth ?? PANE_DEFAULT))
  )
  const {
    settings, setSettings, updateSettings,
    theme, setTheme, customTheme, setCustomTheme, customThemes, refreshThemes, lang, setLang,
    followsSystemTheme, effectiveTheme, effectiveCustomTheme,
    pickBuiltinTheme, pickCustomTheme, cycleTheme, markdownSyntax
  } = useSharedPrefs({ session, isSecondary })
  // Ctrl (macOS: also ⌘) + mouse wheel over a document: font size (#155).
  useEffect(() => startChangedPictures(), [])

  useWheelFontSize({
    enabled: !isMobile,
    fontSize: settings.fontSize,
    onCommit: (size) => updateSettings({ fontSize: size }),
    isMac: window.api.platform === 'darwin'
  })
  const [recents, setRecents] = useState(session.recents || [])
  const [paletteOpen, setPaletteOpen] = useState(false)
  // "Home" shows the welcome/landing page while keeping open tabs mounted (so
  // returning to a document doesn't re-create its editor). Cleared whenever a
  // tab is activated or a file is opened.
  const [homeState, setHome] = useState(false)
  // A secondary window never shows Home (its last tab closing closes it).
  const home = isSecondary ? false : homeState
  // Split view: id of the tab shown in the right pane (null = no split). The left
  // pane always shows the active tab; the right pane shows this one. A second,
  // independent editor — both panes are fully editable. Driven by the tab
  // right-click menu ("Open in Split") and the top-bar toggle.
  const [splitId, setSplitId] = useState(null)
  // Fraction of the editor area given to the left pane (0..1), dragged via the
  // divider between the two panes.
  const [splitRatio, setSplitRatio] = useState(0.5)
  // One document shown as source (left) + rich preview (right). This remains
  // separate from splitId, which represents two different documents.
  const [sourceRichSplitId, setSourceRichSplitId] = useState(null)
  const [sourceRichSplitRatio, setSourceRichSplitRatio] = useState(0.45)
  const [sourceRichFocusedPane, setSourceRichFocusedPane] = useState('source')
  // Which split pane is focused ('left' = active tab, 'right' = split tab). A tab
  // click loads into the focused pane, so both panes are switchable from the one
  // tab strip. Always 'left' when not split.
  const [focusedPane, setFocusedPane] = useState('left')
  // Rename-from-tab-menu modal: { id, value } or null. (Electron has no
  // window.prompt, so renaming a tab's file uses this small inline dialog.)
  const [renameState, setRenameState] = useState(null)
  // Mobile "save as": prompt for a filename before writing an untitled doc into
  // the local library (desktop uses the native save dialog instead).
  const [saveNameState, setSaveNameState] = useState(null)
  // Settings tabs are intentionally transient, but the user's current place in
  // the settings workspace should survive switching to a document and back.
  // This is UI-only state, so it must not be written into preferences/session.
  const [settingsViewState, setSettingsViewState] = useState({
    activeSection: 'editor',
    activeCssSnippetId: null
  })
  // Read-only documents: the mobile lock (Capacitor builds only) or the
  // desktop reading mode (#163). Each platform reads only its own setting, so
  // shared preferences never carry one platform's lock to the other.
  const mobileReadOnly = isMobile && settings.mobileReadOnly
  const readingMode = !isMobile && settings.readingMode === true
  const readOnly = mobileReadOnly || readingMode

  const editorHostRef = useRef(null) // active rich editor's scroll container
  // Every mounted rich editor's scroll container, keyed by tab id. Split-view
  // outline navigation uses this without repointing editorHostRef, which remains
  // the source/find/mode-switch contract for the active left tab.
  const editorHosts = useRef({})
  // Whether auto-save is on (set by useAutoSave below; read by an explicit
  // save: Cmd/Ctrl+S then keeps a history version and hints once or twice).
  const autoSaveActiveRef = useRef(false)
  const editorAreaRef = useRef(null) // flex row holding the editor panes (for split-drag math)
  const richLoadingRef = useRef(false) // live mirror of richLoading (chunked large-doc load) for the mode-switch effect
  const findStateRef = useRef({ open: false, query: '' }) // live find bar state for the mode switch (who owns the caret)
  const findSwitchOwnerRef = useRef(null) // one-shot: toggleSource → useFindReplace, does find or the caret own this switch
  // Registry of each tab's editor API (by tab id). Several markdown editors can
  // be mounted at once (a tab stays mounted after its first activation), so a
  // single ref would get stuck on whichever editor mounted last; keying by tab
  // id lets commands act on the *currently active* document.
  const editorApiRegistryRef = useRef(null)
  if (!editorApiRegistryRef.current) editorApiRegistryRef.current = createEditorApiRegistry()
  const editorApiRegistry = editorApiRegistryRef.current
  const editorApis = editorApiRegistry.ref
  const registerEditorApi = editorApiRegistry.register
  const waitForEditorApi = editorApiRegistry.waitFor
  // The tab id of whichever editor pane last had focus — so Save / Export target
  // the pane you're actually editing in split view, not always the left one.
  const focusedTabRef = useRef(null)
  const [activeBlock, setActiveBlock] = useState('paragraph')
  // Lazy mounting: a rich (Crepe) editor is only created once its tab has been
  // activated, then kept mounted so later tab switches stay instant. This keeps
  // startup/session-restore fast — only the active tab spins up an editor
  // instead of every restored tab parsing its whole document at once.
  const [mountedIds, setMountedIds] = useState(() => new Set())
  // Chunked rich-document loading is tracked per tab. Hidden editors stay
  // mounted, so a single boolean lets one tab incorrectly mask another.
  const [richLoadingIds, setRichLoadingIds] = useState(() => new Set())
  const setTabRichLoading = useCallback((id, loading) => {
    setRichLoadingIds((prev) => {
      const has = prev.has(id)
      if (has === loading) return prev
      const next = new Set(prev)
      if (loading) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  // Tab ids the user explicitly chose to render richly despite being "heavy"
  // (would otherwise open in the fast plain-text editor to avoid a long freeze).
  const [richForced, setRichForced] = useState(() => new Set())

  const activeTab = useMemo(() => tabs.find((t) => t.id === activeId) || null, [tabs, activeId])
  // Phones: scrolling the document down hides the top bar and the floating
  // status bar (full screen without a button), scrolling up brings them back.
  const mobileBars = useMobileBarsAutoHide(isMobile, activeId)
  const onDocument = !!activeTab && activeTab.kind !== 'settings'
  const activePath = activeTab?.path || null
  // Opening the Settings tab auto-closes the sidebar (outline/files) so the
  // settings page gets full width — the settings page has its own section jump-bar.
  useEffect(() => {
    if (!home && activeTab?.kind === 'settings') setSidebarOpen(false)
  }, [home, activeTab, setSidebarOpen])
  // Split is "live" only when the right-pane tab exists and differs from the
  // active (left) one. Hidden on the welcome/home screen.
  const splitTab = useMemo(
    () => (splitId != null ? tabs.find((t) => t.id === splitId) || null : null),
    [tabs, splitId]
  )
  const split = !home && !!splitTab && splitId !== activeId
  const sourceRichSplitMode = !isMobile && !home && !split && sourceRichSplitId === activeId
  // Always-current activeId for callbacks that fire after a tab switch.
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId

  // Always-current snapshot of tabs for use inside async callbacks / event
  // handlers that must not capture a stale `tabs` closure.
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  // Uncontrolled-textarea live edits. The heavy/plain-doc <textarea> is rendered
  // with defaultValue (not value) so typing doesn't re-render App and re-set a
  // multi-MB value each keystroke — that was the ~218ms/keystroke lag on a 1.28MB
  // file. Edits land in liveContentRef and are committed to tab.content on a 400ms
  // debounce, OR synchronously via commitAllLive() before any critical read (save /
  // close / session / external-reload) — so edits inside the debounce window are
  // never lost. Only the textarea path uses this; rich editors still call
  // updateContent() directly (they have no per-keystroke value re-set cost).
  const liveContentRef = useRef(new Map()) // tab id → latest textarea value (uncommitted)
  const liveTimersRef = useRef(new Map()) // tab id → debounce timer
  // Commit one tab's pending textarea edit. Updates the synchronous tabsRef
  // mirror FIRST (confirmAppClose / saveTab read it), then queues setTabs so
  // render-time readers (StatusBar, SaveFab) catch up on the next paint.
  const commitLive = useCallback((id) => {
    if (!liveContentRef.current.has(id)) return
    const content = liveContentRef.current.get(id)
    const timer = liveTimersRef.current.get(id)
    if (timer) clearTimeout(timer)
    liveTimersRef.current.delete(id)
    liveContentRef.current.delete(id)
    const current = tabsRef.current.find((t) => t.id === id)
    if (current?.content === content) return
    tabsRef.current = tabsRef.current.map((t) => (t.id === id ? { ...t, content } : t))
    setTabs((prev) => prev.map((t) => (t.id === id && t.content !== content ? { ...t, content } : t)))
  }, [])
  const commitAllLive = useCallback(() => {
    for (const id of [...liveContentRef.current.keys()]) commitLive(id)
  }, [commitLive])

  const t = useCallback((key, vars) => translate(lang, key, vars), [lang])
  // Always-current translator for stable callbacks (for example source/save
  // boundaries and openPaths) that must not be recreated on language changes.
  const tRef = useRef(t)
  tRef.current = t
  untitledLabelRef.current = t('tab.untitled')
  // An empty unsaved document reads 未命名 / Untitled in the new language.
  useEffect(() => { setTabs((prev) => prev) }, [lang, setTabs])

  const {
    sourceMode,
    sourceModeIds,
    sourceRef,
    sourceTextareas,
    sourceEditedIds,
    toggleSource,
    setTabSourceMode
  } = useSourceModeSwitch({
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
  })

  // Persist per-document caret/viewport so reopening a file (session restore or
  // manual) returns to the last edit position instead of the top (issue #111).
  useDocPositions({
    tabsRef,
    activeId,
    editorApis,
    sourceTextareas,
    editorHosts
  })

  const {
    previewState: richPreviewState,
    onSourceInput,
    onSourceCompositionStart,
    onSourceCompositionEnd
  } = useSplitSourceRichSync({
    enabled: sourceRichSplitMode,
    activeId,
    tabs,
    tabsRef,
    setTabs,
    editorApis,
    sourceTextareas,
    sourceEditedIds,
    liveContentRef,
    liveTimersRef,
    commitLive
  })

  // The existing rich/source control remains an exclusive mode switch. From a
  // source+preview screen it first exits the dual-pane layout, then enters the
  // requested single source/rich mode; otherwise the rich pane would be hidden
  // while the “Source + preview” control still appeared active.
  const toggleSourceView = useCallback(() => {
    if (sourceRichSplitMode) setSourceRichSplitId(null)
    toggleSource()
  }, [sourceRichSplitMode, toggleSource])

  useSplitScrollSync({
    enabled: sourceRichSplitMode,
    activeId,
    sourceTextareas,
    editorHosts,
    editorApis
  })

  useEffect(() => {
    if (sourceRichSplitId && !tabs.some((tab) => tab.id === sourceRichSplitId)) {
      setSourceRichSplitId(null)
    }
  }, [sourceRichSplitId, tabs])

  // Drop editor APIs for tabs that have closed.
  useEffect(() => {
    const live = new Set(tabs.map((t) => t.id))
    editorApiRegistry.prune(live)
    // Forget mount records for closed tabs (so the Set doesn't grow unbounded).
    setMountedIds((prev) => {
      let changed = false
      const next = new Set()
      for (const id of prev) {
        if (live.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
    setRichForced((prev) => {
      if (!prev.size) return prev
      let changed = false
      const next = new Set()
      for (const id of prev) {
        if (live.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
    setRichLoadingIds((prev) => {
      if (!prev.size) return prev
      const next = new Set([...prev].filter((id) => live.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [tabs, editorApiRegistry])

  useEffect(() => () => editorApiRegistry.dispose(), [editorApiRegistry])

  // Mark the active tab as mounted (and keep it mounted thereafter).
  useEffect(() => {
    if (activeId == null) return
    setMountedIds((prev) => (prev.has(activeId) ? prev : new Set(prev).add(activeId)))
  }, [activeId])

  // The right-pane tab must be mounted too (it's a second visible editor).
  useEffect(() => {
    if (splitId == null) return
    setMountedIds((prev) => (prev.has(splitId) ? prev : new Set(prev).add(splitId)))
  }, [splitId])

  // Drop the split when its tab is gone, or it collapsed onto the active tab
  // (e.g. the user clicked the right-pane's tab in the strip).
  useEffect(() => {
    if (splitId != null && (splitId === activeId || !tabs.some((t) => t.id === splitId))) {
      setSplitId(null)
    }
  }, [tabs, splitId, activeId])

  // Once there's no right pane, tab clicks must target the left pane again.
  useEffect(() => {
    if (splitId == null && focusedPane !== 'left') setFocusedPane('left')
  }, [splitId, focusedPane])

  // Local version history: main prunes by the retention the user picked.
  useEffect(() => {
    if (isSecondary) return
    window.api.historyConfigure?.({ retentionDays: settings.historyRetentionDays })?.catch?.(() => {})
  }, [isSecondary, settings.historyRetentionDays])


  const {
    pdfExportState,
    requestPdfExport,
    requestPrint,
    cancelPdfExport,
    savePdfExport
  } = usePdfExport({ tRef })
  const {
    htmlExportState,
    requestHtmlExport,
    requestImageExport,
    cancelHtmlExport,
    saveHtmlExport,
    imageExportResult,
    dismissImageExportResult
  } = useHtmlExport({ tRef })
  const {
    pandocExportState,
    requestPandocExport,
    dismissPandocExport
  } = usePandocExport()

  const getExportSourceForTab = useCallback(async (id) => {
    const api = editorApis.current[id]
    if (!api) return null
    const sourceElement = sourceTextareas.current[id]
    const source = sourceElement ? getTextareaSourceValue(sourceElement) : null
    if (sourceElement && api.getMarkdown?.() !== source) {
      api.replaceMarkdown?.(source)
    }
    return await (api.getExportSource?.() || api.getPdfSource?.()) || null
  }, [editorApis, sourceTextareas])

  // Compatibility name for the existing file/PDF API. New rendered export
  // formats should use getExportSourceForTab so the shared snapshot is not
  // mistaken for a PDF-specific DOM clone.
  const getPdfSourceForTab = getExportSourceForTab

  const waitForPdfSourceForTab = useCallback(async (id) => {
    const api = await waitForEditorApi(id)
    if (!api) return null
    return await getPdfSourceForTab(id)
  }, [getPdfSourceForTab, waitForEditorApi])

  const getMarkdownForTab = useCallback((id) => {
    const sourceElement = sourceTextareas.current[id]
    if (sourceElement) return getTextareaSourceValue(sourceElement)
    // Save/export is a durability boundary. Unlike a reading-only source-mode
    // toggle, it must serialize the live ProseMirror doc even when a custom
    // node view has not yet delivered its edit-intent callback.
    const editorApi = editorApis.current[id]
    const flushed = editorApi?.flushMarkdown?.({ force: true })
    if (typeof flushed === 'string') return flushed
    // A mounted rich editor returning null means source preservation could not
    // safely map the visible transaction. Never fall back to stale tab.content
    // at a durability boundary; callers must abort rather than resurrect data.
    if (editorApi) return null
    return tabsRef.current.find((tab) => tab.id === id)?.content || ''
  }, [editorApis, sourceTextareas, tabsRef])

  const getSettledMarkdownForTab = useCallback(async (id) => {
    const sourceElement = sourceTextareas.current[id]
    if (sourceElement) return getTextareaSourceValue(sourceElement)
    const editorApi = editorApis.current[id]
    if (!editorApi) return tabsRef.current.find((tab) => tab.id === id)?.content || ''
    if (typeof editorApi.flushMarkdownSettled === 'function') {
      return await editorApi.flushMarkdownSettled({ force: true })
    }
    return editorApi.flushMarkdown?.({ force: true }) ?? null
  }, [editorApis, sourceTextareas, tabsRef])

  const getRecoveryMarkdownForTab = useCallback((id) => (
    editorApis.current[id]?.getRecoveryMarkdown?.() ?? null
  ), [editorApis])
  const getSyncReportForTab = useCallback((id, where) => (
    editorApis.current[id]?.getSyncReport?.(where) ?? null
  ), [editorApis])

  // Source/rich view state and anchor restoration live in useSourceModeSwitch.

  // A tab's view as another window (tab transfer) or a reopen (#197) needs
  // it: source mode, the rich-forced choice of a heavy document, the caret
  // (a raw Markdown offset) and the viewport.
  const readTabView = useCallback((id, tab) => {
    const textarea = sourceTextareas.current[id]
    const api = editorApis.current[id]
    let caretOffset = null
    let scrollTop = null
    if (textarea) {
      caretOffset = textarea.selectionStart ?? null
      scrollTop = textarea.scrollTop || null
    } else if (api) {
      try { caretOffset = api.markdownOffsetFromSelection?.() ?? null } catch { caretOffset = null }
      const scroller = editorHosts.current[id]
      // A hidden tab (display:none) reads 0: no viewport to carry.
      scrollTop = scroller?.offsetParent ? (scroller.scrollTop || null) : null
    } else if (tab && (tab.restoreNonce ?? 0) === tab.reloadNonce) {
      // Never mounted: carry its pending open-time restore.
      caretOffset = tab.restoreOffset ?? null
      scrollTop = tab.restoreScrollTop ?? null
    }
    return {
      sourceMode: sourceModeIds.has(id),
      sourceEdited: sourceEditedIds.current.has(id),
      richForced: richForced.has(id),
      caretOffset: Number.isFinite(caretOffset) ? caretOffset : null,
      scrollTop: Number.isFinite(scrollTop) ? scrollTop : null
    }
  }, [editorApis, editorHosts, richForced, sourceEditedIds, sourceModeIds, sourceTextareas])

  // 重新打开关闭的标签页 (#197): the tabs this window closed (memory only).
  // An entry is plain data (lib/closed-tabs.js): a closed tab must release
  // its editor.
  const { record: recordClosedTab, take: takeClosedTab, has: hasClosedTabs } = useClosedTabs()
  // The command handlers are built before reopenClosedTab (below receiveTabs).
  const reopenClosedTabRef = useRef(null)
  const captureClosedTab = useCallback((id) => {
    const tab = tabsRef.current.find((item) => item.id === id)
    if (!tab || (tab.kind && tab.kind !== 'doc')) return null
    const view = readTabView(id, tab)
    if (!tab.path) {
      // An untitled document keeps its last text (it has no other copy): the
      // textarea's, else the committed Markdown — serialized now only when a
      // rich edit is still within Milkdown's 200 ms (no forced reprint of an
      // editor that is about to go).
      let live = null
      if (sourceTextareas.current[id]) live = getMarkdownForTab(id)
      else if (tab.pendingRichEdit) {
        try { live = editorApis.current[id]?.flushMarkdown?.() ?? null } catch { live = null }
      }
      const text = typeof live === 'string' ? live : (tab.content ?? '')
      const clean = !tab.pendingRichEdit && text === (tab.savedContent ?? '')
      return closedTabEntry({ id, title: tab.title, ...view, length: text.length, text, clean })
    }
    // A file comes back from disk: a caret inside edits the close discards
    // is mapped onto the saved text it will show.
    const saved = tab.savedContent ?? ''
    const current = typeof tab.content === 'string' ? tab.content : saved
    const caretOffset = current !== saved && view.caretOffset != null
      ? mapOffsetThroughChange(current, saved, view.caretOffset)
      : view.caretOffset
    return closedTabEntry({ id, path: tab.path, title: tab.title, ...view, caretOffset, length: saved.length })
  }, [editorApis, getMarkdownForTab, readTabView, sourceTextareas])

  // File operations (open/new/update/close/save/rename/dup/delete/export) +
  // workspace + watcher live in hooks/useFileOps.js (phase-2 US-5). Split ops
  // (openRight/toggleSplit/startSplitDrag/openFileRight) + split state stay
  // here — they're consumed by the editor-area JSX below.
  const {
    openPaths,
    newTab,
    openSettingsTab,
    reorderTabs,
    updateContent,
    markRichEditPending,
    closeTab,
    closeOthers,
    removeTabs,
    renameTabFile,
    commitTabRename,
    retargetTabs,
    followShare,
    openMovedFile,
    duplicateTabFile,
    deleteTabFile,
    writeTab,
    saveTab,
    commitMobileSave,
    exportPathToPdf,
    exportPathToHtml,
    exportPathToImage,
    printPath,
    exportPathWithPandoc,
    openFolder,
    folderRoots,
    addFolder,
    removeFolder,
    reorderFolders,
    reviveFolders,
    files,
    refreshNonce,
    bumpRefresh,
    patchListedDir,
    reloadTabFromDisk
  } = useFileOps({
    tabs,
    setTabs,
    tabsRef,
    autoSaveActiveRef,
    setActiveId,
    setHome,
    setSplitId,
    setRecents,
    commitAllLive,
    liveContentRef,
    liveTimersRef,
    getPdfSourceForTab,
    getMarkdownForTab,
    getSettledMarkdownForTab,
    getRecoveryMarkdownForTab,
    getSyncReportForTab,
    waitForPdfSourceForTab,
    isMobile,
    t,
    tRef,
    setRenameState,
    setSaveNameState,
    requestPdfExport,
    requestPrint,
    requestHtmlExport,
    requestImageExport,
    requestPandocExport,
    setSidebarOpen,
    initialFolderRoots: initialFolderRoots,
    editorApis,
    sourceTextareas,
    editorHosts,
    captureClosedTab,
    recordClosedTab,
    watchFolders: !isSecondary
  })

  // Settings open in their own window on the desktop (Obsidian 1.13;
  // settings.settingsInNewWindow, default on), else as the Settings tab — in
  // the main window (a secondary window has no Settings page and asks it).
  // `section`: open at that section (云同步 from the status bar / 云空间).
  // HORSEMD_TEST_SETTINGS_TAB: UI tests written for the tab keep it.
  const settingsInWindow = !isMobile && window.api.capabilities?.multiWindow === true &&
    settings.settingsInNewWindow !== false && window.api.testSettingsInTab !== true
  const openSettingsAt = useCallback((section = null) => {
    if (settingsInWindow && window.api.openSettingsWindow) {
      window.api.openSettingsWindow(section).catch?.(() => {})
      return
    }
    if (isSecondary) {
      window.api.windowToMain?.('settings')
      return
    }
    if (section) setSettingsViewState((current) => ({ ...current, activeSection: section }))
    openSettingsTab()
  }, [settingsInWindow, isSecondary, openSettingsTab])
  const openSettingsHere = useCallback(() => openSettingsAt(), [openSettingsAt])
  // A toast's button (e.g. 图床 not set, #196) opens Settings at a section.
  useEffect(() => {
    const onOpen = (e) => openSettingsAt(e.detail?.section || null)
    window.addEventListener('hm:open-settings', onOpen)
    return () => window.removeEventListener('hm:open-settings', onOpen)
  }, [openSettingsAt])
  // Requests from the settings window (window:toMain): a folder enabled for
  // sync joins the workspace; the deleted-files dialog and the update
  // download prompt live in this window.
  useEffect(() => {
    if (isSecondary || isMobile) return undefined
    return window.api.onWindowRequest?.((request) => {
      if (request?.action === 'addFolder' && typeof request.path === 'string' && isAbsolutePath(request.path)) addFolder(request.path)
      else if (request?.action === 'openDeletedFiles') openDeletedFiles()
      else if (request?.action === 'updateDownload') window.dispatchEvent(new CustomEvent('hm:update-download', { detail: request.info || undefined }))
    })
  }, [isSecondary, isMobile, addFolder])
  const openFolderHere = useCallback(() => {
    if (isSecondary) window.api.windowToMain?.('openFolder')
    else return openFolder()
  }, [isSecondary, openFolder])

  const getDirtyPaths = useCallback(() => tabsRef.current.filter((t) => t.path && isTabDirty(t)).map((t) => t.path), [])
  // Every sync run (from any window) skips this window's unsaved files: main
  // asks each document window before it starts (main/windows.js).
  useEffect(() => window.api.onSyncDirtyRequest?.(() => getDirtyPaths()), [getDirtyPaths])
  // Phones sync the library folder only (phase 1, docs/mobile-cloud-sync-architecture.md).
  const syncLibraryRoot = isMobile ? window.api.libraryRoot || null : null
  const syncWorkspaces = useSyncWorkspaces({ folderRoots, addFolder, getDirtyPaths, libraryRoot: syncLibraryRoot })
  const autoSync = useAutoSync({ sync: syncWorkspaces, enabled: settings.syncAuto && !isSecondary, minutes: settings.syncAutoMinutes, tRef })
  // The settings window shows these results and hands back its own runs'.
  usePublishAutoSync(autoSync, !isSecondary && !isMobile && syncWorkspaces.supported)
  // Automatic sync of a cloud-bound folder pairs with auto-save (Obsidian-like):
  // edits are saved after SYNC_AUTO_SAVE_DELAY s when the user's own is off.
  const syncAutoSave = syncWorkspaces.supported && settings.syncAuto && syncWorkspaces.registered.some((entry) => entry.connectionId)
  const autoSave = useAutoSave({ tabs, delaySec: settings.autoSaveDelay || (syncAutoSave ? SYNC_AUTO_SAVE_DELAY : 0), saveTab, isMobile, tRef })
  autoSaveActiveRef.current = autoSave.active
  const openSyncSettings = useCallback(() => openSettingsAt('sync'), [openSettingsAt])
  const addDroppedFolder = useCallback((path) => {
    // The workspace belongs to the main window; a folder dropped on a
    // secondary window is ignored (its files still open here).
    if (isSecondary) return
    addFolder(path)
    // A dropped directory is a workspace action. Reveal the file tree even on
    // a first-run session that currently shows the welcome document outline.
    setSidebarMode('files')
  }, [isSecondary, addFolder])
  const dropOpenActive = useDropOpen({
    enabled: !isMobile && window.api.capabilities?.nativeDropOpen !== false,
    openPaths,
    addFolder: addDroppedFolder
  })
  const enableSyncFolder = useCallback(async (rootPath) => {
    try {
      const entry = await syncWorkspaces.enableFolder(rootPath)
      fireToast(tRef.current('sync.enabled', { name: entry.name }))
    } catch (error) {
      fireToast(tRef.current('sync.enableFailed', { msg: error?.message || String(error) }), { sticky: true })
    }
  }, [syncWorkspaces.enableFolder, tRef])
  const addSyncFolder = useCallback(async () => {
    try {
      const entry = await syncWorkspaces.addSyncFolder()
      if (entry) fireToast(tRef.current('sync.enabled', { name: entry.name }))
    } catch (error) {
      fireToast(tRef.current('sync.enableFailed', { msg: error?.message || String(error) }), { sticky: true })
    }
  }, [syncWorkspaces.addSyncFolder, tRef])
  const removeSyncFolder = useCallback(async (rootPath) => {
    try {
      await syncWorkspaces.removeFolder(rootPath)
      fireToast(tRef.current('sync.stopped'))
    } catch (error) {
      fireToast(tRef.current('sync.stopFailed', { msg: error?.message || String(error) }), { sticky: true })
    }
  }, [syncWorkspaces.removeFolder, tRef])
  // 云空间 (SidebarPanes): + adds a sync folder, then Settings › 云同步 to
  // connect it; stopping asks first (nothing is deleted).
  const addCloudFolder = useCallback(async () => {
    try {
      const entry = await syncWorkspaces.addSyncFolder()
      if (!entry) return
      fireToast(tRef.current('sync.enabled', { name: entry.name }))
      if (!entry.connectionId) openSyncSettings()
    } catch (error) {
      fireToast(tRef.current('sync.enableFailed', { msg: error?.message || String(error) }), { sticky: true })
    }
  }, [syncWorkspaces.addSyncFolder, tRef, openSyncSettings])
  const stopCloudFolder = useCallback((rootPath) => {
    const name = rootPath.split(/[\\/]/).filter(Boolean).pop() || rootPath
    if (!window.confirm(tRef.current('cloud.stopConfirm', { name }))) return
    removeSyncFolder(rootPath)
  }, [removeSyncFolder, tRef])
  // 云空间's folders are watched for 'cloud' too (main keeps one watcher per
  // folder until both owners stop): edits / downloads show up there even
  // when the folder is not in the workspace.
  const cloudWatchKey = (syncWorkspaces.supported ? syncWorkspaces.registered : []).map((entry) => entry.rootPath).join('\n')
  useEffect(() => {
    if (isSecondary) return undefined
    const roots = cloudWatchKey ? cloudWatchKey.split('\n') : []
    for (const root of roots) window.api.watchStart?.(root, 'cloud')
    return () => { for (const root of roots) window.api.watchStop?.(root, 'cloud') }
  }, [isSecondary, cloudWatchKey])

  // Sync the show-hidden-files setting to main (readTree filter) + refresh the
  // file tree when it changes (#29).
  // Image folders (#194, lib/tree-image-folders.js) follow the same switch
  // and the image folder setting: refresh on either.
  useEffect(() => {
    if (isSecondary) return
    window.api.setShowHidden?.(settings.showHiddenFiles)
    if (folderRoots.length) bumpRefresh()
  }, [isSecondary, settings.showHiddenFiles, settings.imageSaveMode, settings.imageSaveFolder, bumpRefresh, folderRoots])

  // Keep main's close-to-tray behavior in sync with the persisted preference
  // (opt-in: both sides default to off, so this only pushes explicit choices).
  useEffect(() => {
    if (isSecondary) return
    window.api.setCloseToTray?.(settings.closeToTray === true)
  }, [isSecondary, settings.closeToTray])

  // Show a tab in the right (split) pane. If it's currently the active tab, move
  // the left pane to a different tab so the two panes differ.
  const openRight = useCallback((id) => {
    // Settings tabs aren't documents — never place one in the split pane (it
    // would render an empty right pane, since EditorArea skips kind!=='doc').
    const target = tabsRef.current.find((t) => t.id === id)
    if (target?.kind !== 'doc') return
    setHome(false)
    setSourceRichSplitId(null)
    if (id === activeIdRef.current) {
      const others = tabsRef.current.filter((t) => t.id !== id)
      if (!others.length) return // only one tab — nothing to split against
      setActiveId(others[others.length - 1].id)
    }
    setSplitId(id)
  }, [])

  // Toggle split: off → on picks the next DOC tab as the right pane; on → off closes it.
  const toggleSplit = useCallback(() => {
    setSourceRichSplitId(null)
    setSplitId((cur) => {
      if (cur != null) return null
      const docs = tabsRef.current.filter((t) => t.kind !== 'settings')
      if (docs.length < 2) {
        fireToast(tRef.current('split.needTwo'))
        return null
      }
      const i = docs.findIndex((t) => t.id === activeIdRef.current)
      const pick = i >= 0 ? docs[(i + 1) % docs.length].id : docs[0].id
      return pick
    })
    setHome(false)
  }, [])

  const toggleSourceRichSplit = useCallback(async () => {
    const tab = tabsRef.current.find((item) => item.id === activeIdRef.current)
    if (isMobile || !tab || tab.kind === 'settings') return
    if (split) {
      fireToast(tRef.current('sourceRich.closeDocumentSplit'))
      return
    }
    if (isPlainTextDoc(tab) || (tab.heavy && !richForced.has(tab.id))) {
      fireToast(tRef.current('sourceRich.unavailable'))
      return
    }
    if (sourceRichSplitId === tab.id) {
      setSourceRichSplitId(null)
      return
    }
    // Existing source mode owns a sensitive caret/viewport restoration path.
    // Close it through its public toggle before exposing both panes; the rich
    // editor stays mounted throughout, so this is not a re-parse.
    if (sourceMode && !await toggleSource()) return
    setSourceRichFocusedPane('source')
    setSourceRichSplitId(tab.id)
  }, [isMobile, richForced, sourceMode, sourceRichSplitId, split, tRef, toggleSource])

  // The split has an in-panel exit in addition to the existing view-mode
  // control. Closing it returns directly to the normal rich editor instead of
  // routing through exclusive source mode.
  const closeSourceRichSplit = useCallback(() => {
    setSourceRichSplitId(null)
    setSourceRichFocusedPane('source')
  }, [])

  // Drag the divider between the two split panes to change their ratio.
  const startSplitDrag = useColDrag({
    bodyClass: 'hm-col-resizing',
    onStart: () => {
      const area = editorAreaRef.current
      return area ? area.getBoundingClientRect() : null
    },
    onMove: (ev, rect) => {
      if (!rect) return
      setSplitRatio(Math.min(0.8, Math.max(0.2, (ev.clientX - rect.left) / rect.width)))
    },
  })

  const startSourceRichSplitDrag = useColDrag({
    bodyClass: 'hm-col-resizing',
    onStart: () => {
      const area = editorAreaRef.current
      return area ? area.getBoundingClientRect() : null
    },
    onMove: (ev, rect) => {
      if (!rect) return
      setSourceRichSplitRatio(Math.min(0.72, Math.max(0.28, (ev.clientX - rect.left) / rect.width)))
    }
  })

  // Open a file (by path) directly into the right split pane — used by the
  // sidebar's "Open in Split" so it works even if the file isn't open yet.
  const openFileRight = useCallback(
    async (path) => {
      await openPaths([path])
      const norm = (path || '').replace(/\\/g, '/')
      const tab = tabsRef.current.find((t) => (t.path || '').replace(/\\/g, '/') === norm)
      if (tab) openRight(tab.id)
    },
    [openPaths, openRight]
  )

  // Outline panel (#20) — scrollspy + heading list + click-to-jump. State and
  // the reflow-free scrollspy live in hooks/useOutline.js (phase-2 US-3).
  // Returns the names the JSX already uses (Outline props + the Editor's
  // onStructureChange/onLoadingChange).
  const outlineId = split && focusedPane === 'right' ? splitId : activeId
  const outlineTab = tabs.find((tab) => tab.id === outlineId) || null
  const outlineSourceMode = !!outlineTab && (
    isPlainTextDoc(outlineTab) ||
    (outlineTab.heavy && !richForced.has(outlineId)) ||
    ((sourceMode || (sourceRichSplitMode && sourceRichFocusedPane === 'source')) && outlineId === activeId)
  )
  const richLoading = !!outlineId && richLoadingIds.has(outlineId)
  // Per-document outline fold memory + default expansion level (#122).
  const outlineFolds = useOutlineFolds(settings.outlineDefaultLevel)
  // The compact navigator is a separate reading affordance on the opposite
  // side of the editor. Keep it available when the full sidebar outline is
  // open as well; hiding it made the right-side navigation appear to vanish.
  const floatingOutlineEnabled = !isMobile && !home && outlineTab?.kind !== 'settings'
  const getOutlineEditorHost = useCallback(
    () => {
      const host = editorHosts.current[outlineId]
      if (host?.offsetParent) return host
      // Mounted background tabs keep their Crepe DOM alive. A stale ref must
      // never make the outline read a hidden tab instead of the visible pane.
      return [...document.querySelectorAll('.editor-scroll')].find((node) => node.offsetParent) || null
    },
    [outlineId, editorHosts]
  )
  const getOutlineSourceTextarea = useCallback(
    () => sourceTextareas.current[outlineId] || null,
    [outlineId, sourceTextareas]
  )
  // What the status bar's text counts read (hooks/useTextStats.js): refs only,
  // so a selection or an edit never renders App for them.
  const statsAccess = useMemo(
    () => ({ editorApis, editorHosts, sourceTextareas, tabsRef }),
    [editorApis, editorHosts, sourceTextareas, tabsRef]
  )
  const {
    activeHeading,
    outlineHeadings,
    richDocVersion,
    setRichDocVersion,
    refreshOutline,
    jumpToHeading
  } = useOutline({
    getEditorHost: getOutlineEditorHost,
    getSourceTextarea: getOutlineSourceTextarea,
    home,
    sidebarOpen,
    sidebarMode,
    sourceMode: outlineSourceMode,
    activeId: outlineId,
    activeTab: outlineTab,
    richLoading,
    floating: floatingOutlineEnabled,
    isMobile,
    setSidebarOpen,
    setHome
  })
  richLoadingRef.current = !!activeId && richLoadingIds.has(activeId)

  // Issue #82: move a sibling heading together with all of its descendants.
  // The move operates on raw Markdown ranges, so unsupported node views and
  // untouched source spelling travel intact instead of being serializer output.
  const moveOutlineHeading = useCallback((fromIndex, targetIndex, placement) => {
    if (!outlineId) return false
    commitLive(outlineId)
    const tab = tabsRef.current.find((item) => item.id === outlineId)
    const next = moveHeadingSection(tab?.content, fromIndex, targetIndex, placement)
    if (!next || !tab) return false

    if (outlineSourceMode) {
      const textarea = sourceTextareas.current[outlineId]
      if (!textarea) return false
      setTextareaSourceValue(textarea, next)
      sourceEditedIds.current.add(outlineId)
    } else if (!editorApis.current[outlineId]?.replaceMarkdown?.(next)) {
      return false
    }

    const apply = (items) => items.map((item) => item.id === outlineId ? { ...item, content: next } : item)
    tabsRef.current = apply(tabsRef.current)
    setTabs((items) => apply(items))
    refreshOutline()
    return true
  }, [outlineId, outlineSourceMode, commitLive, editorApis, refreshOutline, setTabs, sourceEditedIds, sourceTextareas, tabsRef])

  // ------------------------- menu / shortcuts ----------------------
  // Find & replace (issue #19) — hoisted above the handlers so createMenuHandlers
  // (US-6) can close over setFind/findInputRef/replaceInputRef. Returns the same
  // names the findbar JSX uses.
  const findSourceActive = sourceMode ||
    (sourceRichSplitMode && sourceRichFocusedPane === 'source') ||
    isPlainTextDoc(activeTab) || (activeTab?.heavy && !richForced.has(activeTab.id))
  const { find, setFind, findInputRef, replaceInputRef, replaceRef, runFind, stepFind, closeFind, applyReplace, openFind, findNavAtRef } =
    useFindReplace({
      editorHostRef,
      sourceRef,
      editorApis,
      activeId,
      viewModeKey: `${sourceMode ? 'source' : 'rich'}:${sourceRichSplitMode ? sourceRichFocusedPane : 'single'}`,
      sourceFindActive: findSourceActive,
      commitLive,
      liveContentRef,
      findSwitchOwnerRef
    })
  findStateRef.current = { open: find.open, query: find.query, matches: find.matches, navAtRef: findNavAtRef }

  // Workspace-wide search (issue #120) — the third sidebar mode. Jump lands
  // the in-document FindBar on the clicked match (see useGlobalSearch).
  const { query: searchQuery, setQuery: setSearchQuery, results: searchResults, jumpToMatch } = useGlobalSearch({
    roots: folderRoots,
    openPaths,
    tabsRef,
    editorApis,
    editorHostRef,
    waitForEditorApi,
    setFind,
    runFind,
    findInputRef
  })

  // In split view, target the pane you're actually editing (last focused), as
  // long as it's one of the two visible panes; otherwise the active (left) tab.
  const pickEditableId = () => {
    const f = focusedTabRef.current
    if (f && (f === activeId || f === splitId)) return f
    return activeId
  }

  // Rename command (F2, #156): the focused file-tree row (file or folder),
  // else the current document — inline in the tree when its row is showing,
  // otherwise the rename dialog.
  const sidebarApiRef = useRef(null)
  const renameFileCommand = () => {
    const row = document.activeElement?.closest?.('.tree-row[data-path]')
    if (row && sidebarApiRef.current?.startRename(row.dataset.path)) return
    if (home) return
    const id = pickEditableId()
    const tab = tabsRef.current.find((x) => x.id === id)
    if (!tab?.path || tab.kind === 'settings') return
    if (sidebarOpen && sidebarMode === 'files' && sidebarApiRef.current?.startRename(tab.path)) return
    renameTabFile(id)
  }

  // 历史版本… of the current document (untitled tabs have none yet).
  const fileHistoryCommand = () => {
    if (!historySupported()) return
    const tab = home ? null : tabsRef.current.find((x) => x.id === pickEditableId())
    if (!tab || tab.kind === 'settings') return
    if (!tab.path) {
      fireToast(t('history.needsSave'))
      return
    }
    openFileHistory(tab.path)
  }
  const deletedFilesCommand = () => {
    if (historySupported()) openDeletedFiles()
  }

  const { attachFiles } = useAttachments({
    pickEditableId,
    tabsRef,
    setTabs,
    sourceTextareas,
    sourceEditedIds,
    liveContentRef,
    commitLive,
    commitAllLive,
    editorApis,
    tRef
  })

  // Review actions (CriticMarkup) on the active/focused tab. pickEditableId is
  // shared with the save/export handlers, so it stays here; the rest lives in
  // lib/reviewActions.js (phase-2 US-1).
  const review = createReviewActions({
    pickEditableId,
    tabsRef,
    sourceTextareas,
    editorApis,
    setHome,
    updateContent,
    setTabs,
    tRef
  })

  // Command dispatch map (menu IPC + keyboard + palette) — built by
  // createMenuHandlers in lib/menuHandlers.js (phase-2 US-6). Stored in a ref so
  // the menu/keyboard listeners (useGlobalKeys) always read the latest actions.
  const handlers = useRef({})
  const {
    keybindingState,
    effectiveKeybindings,
    setKeybindings,
    resetCommand: resetCommandKeybindings,
    resetAll: resetAllKeybindings
  } = useKeybindings()
  // Reading mode (#163): read-only documents; the hint only while one shows.
  const { toggleReadingMode, notifyBlocked: notifyReadOnlyBlocked } = useReadingMode({
    readingMode,
    enabled: !home && Boolean(activeTab) && activeTab?.kind !== 'settings',
    effectiveKeybindings,
    platform: window.api.platform,
    updateSettings,
    t
  })
  const readOnlyRef = useRef(readOnly)
  readOnlyRef.current = readOnly

  // Full-screen reading/editing: only while a document is showing.
  const { immersive, reveal: immersiveReveal, hint: immersiveHint, toggleImmersive, exitImmersive } = useImmersiveMode({
    enabled: !home && Boolean(activeTab) && activeTab?.kind !== 'settings',
    effectiveKeybindings,
    platform: window.api.platform,
    // Touch screens have no hover edge.
    revealEdges: !isMobile
  })
  // 窗口置顶 of this window (main or secondary, each its own; desktop only).
  const { alwaysOnTop, toggleAlwaysOnTop, supported: alwaysOnTopSupported } = useAlwaysOnTop({
    enabled: !isMobile,
    effectiveKeybindings,
    platform: window.api.platform
  })
  useEffect(() => {
    if (isSecondary) return
    window.api.setMenuKeybindings?.(buildElectronAcceleratorPayload(effectiveKeybindings))
  }, [isSecondary, effectiveKeybindings])
  // OS-level commands (show/hide window) are registered by the main process with
  // globalShortcut, so the resolved binding has to be pushed there too. The reply
  // names any combination the OS/another app already owns — the keyboard settings
  // page surfaces that instead of failing silently.
  const [globalShortcutStatus, setGlobalShortcutStatus] = useState(null)
  useEffect(() => {
    if (isSecondary) return
    window.api
      .setGlobalShortcuts?.(buildGlobalAcceleratorPayload(effectiveKeybindings))
      .then((res) => {
        if (res?.ok) setGlobalShortcutStatus({ accelerators: res.accelerators, unregistered: res.unregistered })
      })
      .catch(() => {})
  }, [isSecondary, effectiveKeybindings])
  // The settings window shows the same warnings (it cannot register them).
  usePublishGlobalShortcutStatus(globalShortcutStatus, !isSecondary && !isMobile)
  // AI chat / rewrite and the terminal panel (docs/ai-and-agent-prd.md).
  const assistant = useAssistant({
    settings, isMobile, isSecondary, pickEditableId: () => (home ? null : pickEditableId()), tabsRef, getMarkdownForTab, editorApis, sourceTextareas, saveTab, isTabDirty, folderRoots, files, tRef
  })
  const aiServices = useAiServices(!isMobile && settings.aiEnabled)
  const assistantFeatures = `${settings.aiEnabled}|${settings.terminalEnabled}`
  const openAssistantSettings = useCallback((section) => openSettingsAt(section === 'prompts' ? section : 'assistant'), [openSettingsAt])
  handlers.current = createMenuHandlers({
    assistant,
    pickEditableId,
    activeId,
    setHome,
    isMobile,
    setSidebarOpen,
    setSidebarMode,
    setPaletteOpen,
    toggleImmersive,
    toggleReadingMode: isMobile ? undefined : toggleReadingMode,
    toggleAlwaysOnTop: isMobile ? undefined : toggleAlwaysOnTop,
    isReadOnly: () => readOnlyRef.current,
    onReadOnlyBlocked: () => {
      if (isMobile) fireToast(t('mobile.readOnlyBlocked'))
      else notifyReadOnlyBlocked()
    },
    outlineFolds,
    outlineDocId: outlineId,
    headingFold: (action) => {
      // The editor being worked in: the focused one (split view), else the
      // active pane's visible editor.
      const focused = document.activeElement?.closest?.('.ProseMirror')
      const dom = focused || [...(editorHostRef.current?.querySelectorAll('.ProseMirror') || [])]
        .find((el) => el.offsetParent)
      dom?.dispatchEvent(new CustomEvent('hm-heading-fold', { detail: { action } }))
    },
    renameFile: renameFileCommand,
    // 上传所有本地图片 (#196): the rich editor of the pane being worked in.
    uploadLocalImages: () => {
      if (home) return
      const id = pickEditableId()
      const api = id ? editorApis.current[id] : null
      if (!api?.uploadLocalImages || sourceModeIds.has(id)) {
        fireToast(t('imghost.richOnly'))
        return
      }
      void api.uploadLocalImages(null)
    },
    fileHistory: fileHistoryCommand,
    deletedFiles: deletedFilesCommand,
    newTab,
    openPaths,
    openFolder: openFolderHere,
    saveTab,
    attachFiles,
    closeTab,
    reopenClosedTab: () => reopenClosedTabRef.current?.(),
    toggleSource: toggleSourceView,
    cycleTheme,
    getPdfSourceForTab,
    getExportSourceForTab,
    getMarkdownForTab,
    tabs,
    tRef,
    setFind,
    findInputRef,
    replaceInputRef,
    openFind,
    review,
    requestPdfExport,
    requestPrint,
    requestHtmlExport,
    requestImageExport,
    requestPandocExport,
    openSettings: openSettingsHere,
    isSecondary
  })

  // App lifecycle (session restore/persist/flush + update check + toast +
  // first-run onboarding) lives in hooks/useAppLifecycle.js (phase-2 US-4).
  // flushSession is also used by the window-close guard; update/toast/
  // dismissUpdate/setToast feed the JSX. These are read only inside effect/event
  // closures, so defining them here is safe (resolved at commit/call time).
  // Folders and documents on a network share that comes and goes.
  const waitingFilesRef = useRef([])
  // The one of them that was in front.
  const waitingActiveRef = useRef(null)
  const moveShare = useCallback((from, to) => {
    window.dispatchEvent(new CustomEvent(PLACES_MOVED_EVENT, { detail: { from, to } }))
    waitingActiveRef.current = movedPath(waitingActiveRef.current, from, to)
    followShare(from, to)
  }, [followShare])
  const openReturnedFiles = async (paths) => {
    const active = tabsRef.current.some((tab) => tab.id === activeIdRef.current) ? activeIdRef.current : null
    await openPaths(paths, true)
    const shown = active || tabsRef.current.find((tab) => tab.path && tab.path === waitingActiveRef.current)?.id
    if (shown) setActiveId(shown)
    if (active) setHome(homeState)
  }
  const sharePlaces = useSharePlaces({
    enabled: !isSecondary && !isMobile,
    folderRoots,
    refreshNonce,
    tabsRef,
    waitingRef: waitingFilesRef,
    onMoved: moveShare,
    onFoldersBack: reviveFolders,
    onFilesBack: openReturnedFiles
  })
  const { update, quietUpdate, availableUpdate, dismissUpdate, hideUpdate, showUpdate, toast, setToast, flushSession, stopWindowSession } = useAppLifecycle({
    session,
    isSecondary,
    tabs,
    activeId,
    activePath,
    folderRoots,
    theme,
    customTheme,
    lang,
    recents,
    sidebarOpen,
    sidebarMode,
    paneWidth,
    restoreSession: settings.restoreSession,
    updateMode: settings.updateMode,
    openPaths,
    isMobile,
    tabsRef,
    setActiveId,
    setTabs,
    setSidebarMode,
    setSidebarOpen,
    setHome,
    tRef,
    waitingRef: waitingFilesRef,
    onSharesMoved: moveShare,
    waitingActiveRef,
    onFilesWaiting: sharePlaces.lookAgain
  })
  // In-app update download (#164). Closing the prompt while a download runs
  // only hides it (the version is not dismissed); it comes back when the
  // download is done. Settings › About starts it with 'hm:update-download'.
  const updateDl = useUpdateDownload()
  // Main installs a quietly downloaded update on quit only in 'auto' (#170).
  useEffect(() => {
    if (isSecondary) return
    window.api.updateSetMode?.(settings.updateMode)
  }, [isSecondary, settings.updateMode])
  const quietUpdateReady = settings.updateMode === 'auto' && quietUpdate && updateDl.state.status === 'ready' && updateDl.state.version === quietUpdate.latest ? quietUpdate : null
  const lastUpdateRef = useRef(null)
  if (update) lastUpdateRef.current = update
  const closeUpdate = useCallback(() => {
    if (updateDl.state.status === 'downloading' || updateDl.state.status === 'ready') hideUpdate()
    else dismissUpdate()
  }, [updateDl.state.status, hideUpdate, dismissUpdate])
  useEffect(() => {
    if (updateDl.state.status === 'ready' && !update && lastUpdateRef.current) showUpdate(lastUpdateRef.current)
  }, [updateDl.state.status]) // eslint-disable-line react-hooks/exhaustive-deps
  // The status bar's update icon: show the prompt and start the download
  // (the prompt shows its progress and can cancel it). A download running or
  // done for that version is only shown.
  const updateNow = useCallback(() => {
    if (!availableUpdate) return
    showUpdate(availableUpdate)
    const st = updateDl.state
    const busy = (st.status === 'downloading' || st.status === 'ready') && (!st.version || st.version === availableUpdate.latest)
    if (!busy && availableUpdate.download) updateDl.start()
  }, [availableUpdate, showUpdate, updateDl.state, updateDl.start]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onStart = (event) => {
      if (event.detail?.latest) showUpdate(event.detail)
      updateDl.start()
    }
    window.addEventListener('hm:update-download', onStart)
    return () => window.removeEventListener('hm:update-download', onStart)
  }, [showUpdate, updateDl.start]) // eslint-disable-line react-hooks/exhaustive-deps

  // A rich input can be visibly committed while Milkdown's 200ms Markdown
  // listener is still pending. Before writing an unsaved scratch session during
  // app close, settle only those pending editors so the final character is not
  // omitted from the restored draft.
  const flushPendingRichEdits = useCallback(() => {
    const updates = new Map()
    for (const tab of tabsRef.current) {
      if (!tab.pendingRichEdit || sourceTextareas.current[tab.id]) continue
      const markdown = editorApis.current[tab.id]?.flushMarkdown?.({ force: true })
      if (typeof markdown === 'string') updates.set(tab.id, markdown)
    }
    if (!updates.size) return
    const apply = (items) => items.map((tab) => {
      if (!updates.has(tab.id)) return tab
      return { ...tab, content: updates.get(tab.id), pendingRichEdit: false }
    })
    tabsRef.current = apply(tabsRef.current)
    setTabs(apply)
  }, [editorApis, setTabs, sourceTextareas, tabsRef])

  // Global menu IPC + keyboard shortcuts (US-6) — flushSession comes from
  // useAppLifecycle just above, so this call sits after it.
  useGlobalKeys({
    handlers,
    features: assistantFeatures,
    openPaths,
    openFolder: openFolderHere,
    isAbsolutePath,
    addFolderByPath: isSecondary ? null : addFolder,
    setSidebarMode,
    setSidebarOpen,
    commitAllLive,
    flushPendingRichEdits,
    flushSession,
    tabsRef,
    tRef,
    setTabs,
    activeId,
    activeTabKind: !home ? activeTab?.kind || null : null,
    setActiveId,
    setHome,
    effectiveKeybindings,
    onWindowCloseConfirmed: isSecondary ? stopWindowSession : undefined
  })
  // --------------------------- commands ----------------------------
  const commands = useCommands({ t, handlers, effectiveKeybindings, features: assistantFeatures })

  // ---------------- multi-window: moving tabs between windows ----------------
  // The tab as another window needs it (lib/tab-transfer.js, main's tab:*
  // IPC): the live Markdown (textarea edits committed, the rich editor
  // force-flushed), the saved baseline (so a dirty tab stays dirty), the view
  // (source mode, rich-forced heavy doc) and the caret / viewport.
  const buildTabPayload = useCallback((id) => {
    commitLive(id)
    const tab = tabsRef.current.find((item) => item.id === id)
    if (!tab || tab.kind === 'settings') return null
    const textarea = sourceTextareas.current[id]
    // A source-mode tab that is not showing keeps its source edits in
    // tab.content only: its hidden rich editor has not taken them yet.
    const content = !textarea && sourceEditedIds.current.has(id)
      ? tab.content ?? ''
      : getMarkdownForTab(id)
    if (typeof content !== 'string') {
      fireToast(tRef.current('tab.moveFailed'), { sticky: true })
      return null
    }
    return {
      path: tab.path || null,
      title: tab.title,
      kind: 'doc',
      content,
      savedContent: tab.savedContent ?? '',
      mtimeMs: tab.mtimeMs ?? null,
      heavy: !!tab.heavy,
      ...readTabView(id, tab)
    }
  }, [commitLive, getMarkdownForTab, readTabView, sourceEditedIds, sourceTextareas, tRef])

  // The tab now lives in another window: drop it here without the
  // unsaved-changes confirm, then persist the session right away (a crash
  // must not leave the document in both windows' sessions).
  const pendingSessionFlushRef = useRef(false)
  const removeTransferredTab = useCallback((id) => {
    pendingSessionFlushRef.current = true
    removeTabs([id])
  }, [removeTabs])
  // Declared after useAppLifecycle: its persistence effect has already taken
  // the new tab list when this runs.
  useEffect(() => {
    if (!pendingSessionFlushRef.current) return
    pendingSessionFlushRef.current = false
    flushSession()
  }, [tabs, flushSession])

  // Tab menu: 「移到新窗口」/「移回主窗口」.
  const moveTabToWindow = useCallback(async (id, target) => {
    const send = target === 'main' ? window.api.moveTabToMain : window.api.moveTabToNewWindow
    if (!send) return
    const payload = buildTabPayload(id)
    if (!payload) return
    try {
      const res = await send(payload)
      if (res?.ok) removeTransferredTab(id)
    } catch { /* the tab stays here */ }
  }, [buildTabPayload, removeTransferredTab])

  // Tabs arriving from another window (tab:receive) or, in a secondary window,
  // its first tabs (window:initialTabs). A full payload becomes a new tab with
  // a NEW id (ids are per window) at `index` (null = end), placed where it was
  // in the other window; a restored-session entry ({ path, title,
  // untitledContent }) is re-read from disk / reopened as an unsaved document.
  // A path already open here is activated instead (never open twice); it takes
  // the incoming unsaved edits only when it has none of its own.
  const receiveTabs = useCallback(async (payloads, index = null, { activeIndex = null } = {}) => {
    const list = Array.isArray(payloads) ? payloads : []
    let insertAt = Number.isInteger(index) && index >= 0 ? index : null
    const ids = []
    let lastId = null
    const norm = (path) => String(path || '').replace(/\\/g, '/')
    for (const p of list) {
      if (!p || typeof p !== 'object' || (p.kind && p.kind !== 'doc')) { ids.push(null); continue }
      const key = p.path ? norm(p.path) : null
      const existing = key
        ? tabsRef.current.find((tab) => tab.kind !== 'settings' && tab.path && norm(tab.path) === key)
        : null
      if (existing) {
        commitLive(existing.id)
        const current = tabsRef.current.find((tab) => tab.id === existing.id)
        const incomingDirty = typeof p.content === 'string' && p.content !== (p.savedContent ?? p.content)
        if (current && incomingDirty && !isTabDirty(current)) {
          liveContentRef.current.delete(existing.id)
          const adopt = (items) => items.map((tab) => tab.id !== existing.id ? tab : {
            ...tab,
            content: p.content,
            savedContent: p.savedContent ?? tab.savedContent,
            mtimeMs: p.mtimeMs ?? tab.mtimeMs,
            pendingRichEdit: false,
            heavy: isHeavyDoc(p.content),
            reloadNonce: tab.reloadNonce + 1,
            restoreOffset: p.caretOffset ?? null,
            restoreScrollTop: p.scrollTop ?? null,
            restoreNonce: tab.reloadNonce + 1
          })
          tabsRef.current = adopt(tabsRef.current)
          setTabs(adopt)
        }
        lastId = existing.id
        ids.push(existing.id)
        continue
      }
      if (typeof p.content !== 'string') {
        if (p.path) {
          await openPaths([p.path], true)
          const opened = tabsRef.current.find((tab) => tab.path && norm(tab.path) === key)
          if (opened) lastId = opened.id
          ids.push(opened?.id || null)
        } else if (typeof p.untitledContent === 'string' && p.untitledContent.trim()) {
          const tab = {
            id: genId(),
            kind: 'doc',
            path: null,
            title: p.title || tRef.current('tab.untitled'),
            content: p.untitledContent,
            // No prior save → it shows as unsaved, like a restored scratch tab.
            savedContent: '',
            mtimeMs: null,
            reloadNonce: 0,
            heavy: isHeavyDoc(p.untitledContent)
          }
          tabsRef.current = [...tabsRef.current, tab]
          setTabs((prev) => [...prev, tab])
          lastId = tab.id
          ids.push(tab.id)
        } else {
          ids.push(null)
        }
        continue
      }
      const id = genId()
      const tab = {
        id,
        kind: 'doc',
        path: p.path || null,
        title: p.title || tRef.current('tab.untitled'),
        content: p.content,
        savedContent: typeof p.savedContent === 'string' ? p.savedContent : p.content,
        mtimeMs: typeof p.mtimeMs === 'number' ? p.mtimeMs : null,
        reloadNonce: 0,
        heavy: typeof p.heavy === 'boolean' ? p.heavy : isHeavyDoc(p.content),
        // EditorArea applies these once, for the mount whose reloadNonce
        // equals restoreNonce: caret without scrolling, then the viewport.
        restoreOffset: Number.isFinite(p.caretOffset) ? p.caretOffset : null,
        restoreScrollTop: Number.isFinite(p.scrollTop) && p.scrollTop > 0 ? p.scrollTop : null,
        restoreNonce: 0,
        // Reopen Closed Tab (#197): the editor takes the focus once it is
        // placed, so typing goes on at the caret (VS Code).
        ...(p.focus === true ? { restoreFocus: true } : {})
      }
      const at = insertAt
      const put = (items) => {
        if (at == null || at >= items.length) return [...items, tab]
        const next = [...items]
        next.splice(at, 0, tab)
        return next
      }
      tabsRef.current = put(tabsRef.current)
      setTabs(put)
      if (insertAt != null) insertAt += 1
      if (p.sourceMode) setTabSourceMode(id, true)
      if (p.sourceEdited) sourceEditedIds.current.add(id)
      if (p.richForced) setRichForced((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
      lastId = id
      ids.push(id)
    }
    const pick = Number.isInteger(activeIndex) && ids[activeIndex] ? ids[activeIndex] : lastId
    if (pick) {
      setActiveId(pick)
      setHome(false)
    }
    return ids
  }, [commitLive, liveContentRef, openPaths, setTabSourceMode, sourceEditedIds, tRef])

  // 重新打开关闭的标签页 (#197, Mod+Shift+T; VS Code / Chrome / Obsidian):
  // the most recently closed tab of this window, back at its old index with
  // its view (receiveTabs). A file comes back from disk — edits discarded at
  // the close stay discarded (VS Code) — and its caret / scroll only onto
  // text of the length it had; a file open here is shown, one open in another
  // window is shown there (claimPaths), one that is gone is skipped with a
  // toast and the next entry is tried. An untitled document comes back with
  // its text, unsaved. Nothing to reopen: nothing happens.
  const reopenClosedTab = useCallback(async () => {
    const trace = (what, data = {}) => {
      if (window.api.inputTraceEnabled !== true) return
      window.api.writeInputTrace?.({ t: Date.now(), kind: 'tab', step: 'reopen-closed-tab', what, ...data })
    }
    const norm = (path) => String(path || '').replace(/\\/g, '/')
    for (;;) {
      const entry = takeClosedTab()
      if (!entry) return
      const view = { sourceMode: entry.sourceMode, richForced: entry.richForced }
      if (!entry.path) {
        await receiveTabs([{
          path: null,
          title: entry.title,
          kind: 'doc',
          content: entry.text,
          // Unsaved, like a restored scratch tab; a never-edited one (the
          // welcome document) stays clean.
          savedContent: entry.clean ? entry.text : '',
          mtimeMs: null,
          ...view,
          caretOffset: entry.caretOffset,
          scrollTop: entry.scrollTop,
          focus: true
        }], entry.index)
        trace('untitled')
        return
      }
      const key = norm(entry.path)
      const open = tabsRef.current.find((tab) => tab.kind !== 'settings' && tab.path && norm(tab.path) === key)
      if (open) {
        setActiveId(open.id)
        setHome(false)
        trace('already-open')
        return
      }
      if (window.api.claimPaths) {
        try {
          const own = await window.api.claimPaths([entry.path])
          if (Array.isArray(own) && !own.length) {
            trace('other-window')
            return
          }
        } catch { /* main unavailable: open here */ }
      }
      let file = null
      try {
        file = await window.api.readFile(entry.path)
      } catch (error) {
        const missing = /ENOENT/.test(String(error?.message || ''))
        if (missing) forgetRecentPath(setRecents, entry.path)
        fireToast(tRef.current(missing ? 'tab.reopenMissing' : 'error.openFailed', { name: baseName(entry.path) }))
        trace(missing ? 'missing' : 'unreadable')
        continue
      }
      const content = typeof file?.content === 'string' ? file.content : ''
      const sameText = entry.length === content.length
      await receiveTabs([{
        path: entry.path,
        title: baseName(entry.path),
        kind: 'doc',
        content,
        savedContent: content,
        mtimeMs: typeof file?.mtimeMs === 'number' ? file.mtimeMs : null,
        ...view,
        caretOffset: sameText ? entry.caretOffset : null,
        scrollTop: sameText ? entry.scrollTop : null,
        focus: true
      }], entry.index)
      rememberRecentPath(setRecents, entry.path)
      trace('file', { positioned: sameText })
      return
    }
  }, [receiveTabs, takeClosedTab, tRef])
  reopenClosedTabRef.current = reopenClosedTab

  useEffect(() => window.api.onTabReceive?.((message) => {
    void receiveTabs(message?.payloads || [], Number.isInteger(message?.index) ? message.index : null)
  }), [receiveTabs])

  // A secondary window's first tabs come from main (tear-off / 移到新窗口 /
  // the restored windows.json); then it tells main it is ready for routed
  // file opens. With no tabs left it closes (Notepad).
  const [secondaryReady, setSecondaryReady] = useState(false)
  useEffect(() => {
    if (!isSecondary) return undefined
    let alive = true
    ;(async () => {
      let initial = null
      try { initial = await window.api.takeInitialTabs?.() } catch { initial = null }
      if (!alive) return
      try {
        await receiveTabs(initial?.tabs || [], null, {
          activeIndex: Number.isInteger(initial?.activeIndex) ? initial.activeIndex : null
        })
      } catch { /* an unreadable file is skipped */ }
      if (!alive) return
      setSecondaryReady(true)
      window.api.appReady?.()
    })()
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!isSecondary || !secondaryReady || tabs.length) return undefined
    const timer = setTimeout(() => {
      if (!tabsRef.current.length) window.api.windowClose?.()
    }, 0)
    return () => clearTimeout(timer)
  }, [isSecondary, secondaryReady, tabs.length])

  // Quitting from the main window: each secondary window flushes its edits and
  // session, then tells main how many unsaved documents it holds (main's one
  // quit confirm counts them).
  useEffect(() => {
    if (!isSecondary) return undefined
    return window.api.onAppQuitPrepare?.(() => {
      commitAllLive()
      flushPendingRichEdits()
      flushSession()
      const dirty = tabsRef.current.filter((tab) => tab.kind !== 'settings' && isTabDirty(tab)).length
      window.api.quitPrepared?.({ dirty })
    })
  }, [isSecondary, commitAllLive, flushPendingRichEdits, flushSession])

  // A secondary window is named after its document (the main window keeps
  // its title).
  const activeTitle = activeTab?.title || ''
  useEffect(() => {
    if (!isSecondary) return
    document.title = activeTitle ? `${activeTitle} — HorseMD` : 'HorseMD'
  }, [isSecondary, activeTitle])

  // Tab drags of any HorseMD window never reach the editor / file tree.
  useTabDragGuard(!isMobile && !!(window.api.tabDragStart || window.api.onTabReceive))
  const tabTransferSupported = !isMobile && !!window.api.tabDragStart

  const platformClass =
    ({ win32: ' is-win', linux: ' is-linux', darwin: ' is-mac', ios: ' is-ios is-mobile', android: ' is-android is-mobile' }[
      window.api.platform
    ] || '')
  // Save targets the focused pane (pickEditableId), so the FAB must reflect
  // THAT pane's dirty state — not always the left/active tab. In split view this
  // is what makes the FAB follow whichever pane the user is editing.
  const fabId = pickEditableId()
  const fabTab = (fabId ? tabs.find((t) => t.id === fabId) : null) || activeTab

  // Drag the left-pane's right edge to resize it (outline / file-tree, #resizable-pane).
  // Reads the live width from the DOM at mousedown (via useColDrag's onStart) so a
  // stale closure can't fight the drag; clamps to PANE_MIN..PANE_MAX. The body class
  // disables the width transition (so it tracks the cursor) + text selection.
  const startResize = useColDrag({
    bodyClass: 'resizing-pane',
    onStart: (e) => {
      const aside = e.currentTarget.previousElementSibling
      return { x: e.clientX, w: aside ? aside.getBoundingClientRect().width : PANE_DEFAULT }
    },
    onMove: (ev, { x, w }) => setPaneWidth(Math.max(PANE_MIN, Math.min(PANE_MAX, w + (ev.clientX - x)))),
  })

  // User font overrides (issue #38). Applied as inline CSS vars on the .app root
  // so they win over body.light/dark AND — for the code font — the .app.is-win
  // Consolas rule. Empty font = no inline var, so the default stacks (and the
  // Windows Consolas fix) still apply. Cascades to the editor + the settings
  // preview, giving live feedback as the user types a name.
  // Hover-preview (#38): while the cursor is over a font option in the picker,
  // temporarily apply it so the preview + editor react live — no click needed.
  // Cleared on leave/close; pick writes to settings (the persistent value).
  const [hoverFont, setHoverFont] = useState({})
  // The settings window's live previews (font under the pointer, a slider
  // being dragged) show here too.
  useFollowSettingsWindow({ setHoverFont })
  const fwStack = writeFontStack(
    hoverFont.latin ?? settings.fontWriteLatin,
    hoverFont.write ?? settings.fontWrite
  )
  const fmStack = fontStack(hoverFont.mono ?? settings.fontMono, DEFAULT_FONT_MONO)
  const appFontStyle = {
    ...(fwStack ? { '--font-write': fwStack } : {}),
    ...(fmStack ? { '--font-mono': fmStack } : {})
  }

  return (
    <I18nProvider lang={lang} setLang={setLang}>
    <div className={`app${platformClass}${isMobile && sidebarOpen ? ' drawer-open' : ''}${settings.selectionToolbar === false ? ' hm-selection-toolbar-disabled' : ''} hm-toolbar-size-${settings.selectionToolbarSize || 'medium'}${immersive ? ' hm-immersive' : ''}${immersive && !isMobile ? ' hm-immersive-edges' : ''}${immersiveReveal ? ' hm-reveal' : ''}${isSecondary ? ' hm-secondary-window' : ''}${fwStack ? ' hm-user-font-write' : ''}${isMobile && mobileBars.scrollHidden && onDocument && !home && !sidebarOpen ? ' hm-bars-hidden' : ''}`} style={appFontStyle}>
      {dropOpenActive && <DropOpenOverlay t={t} />}
      {!isSecondary && <ActivityBar
        home={home}
        sidebarMode={sidebarMode}
        sidebarOpen={sidebarOpen}
        settingsActive={!home && activeTab?.kind === 'settings'}
        effectiveKeybindings={effectiveKeybindings}
        t={t}
        onHome={() => handlers.current.home()}
        onFiles={() => handlers.current.toggleFiles()}
        onOutline={() => handlers.current.toggleOutline()}
        onSearch={() => handlers.current.globalSearch()}
        onReview={() => handlers.current.showReview()}
        onSettings={openSettingsHere}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
      />}

      <Topbar
        isMobile={isMobile}
        readOnly={mobileReadOnly}
        t={t}
        tabs={tabs}
        activeId={home ? null : activeId}
        splitId={home ? null : splitId}
        focusedPane={focusedPane}
        split={split}
        effectiveKeybindings={effectiveKeybindings}
        onActivate={(id) => {
          setHome(false)
          // Load into whichever pane is focused, so both panes are switchable.
          if (split && focusedPane === 'right' && id !== activeId) setSplitId(id)
          else setActiveId(id)
        }}
        onClose={closeTab}
        onNew={newTab}
        onCloseOthers={closeOthers}
        onReopenClosed={reopenClosedTab}
        hasClosedTabs={hasClosedTabs}
        onOpenRight={isMobile ? undefined : openRight}
        onRename={renameTabFile}
        onDuplicate={duplicateTabFile}
        onDelete={deleteTabFile}
        onExportPdf={exportPathToPdf}
        onExportHtml={exportPathToHtml}
        onExportImage={isMobile ? undefined : exportPathToImage}
        onPrint={isMobile ? undefined : printPath}
        onExportPandoc={exportPathWithPandoc}
        onShowHistory={historySupported() ? openFileHistory : undefined}
        onReorder={reorderTabs}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onToggleReadOnly={() => updateSettings({ mobileReadOnly: !settings.mobileReadOnly })}
        onToggleSplit={toggleSplit}
        onOpenPalette={() => setPaletteOpen(true)}
        assistantTabs={assistant.available}
        assistantTab={assistant.open ? assistant.tab : null}
        onToggleAssistant={assistant.toggle}
        // Phones: no full-screen button — scrolling down is full screen.
        onToggleImmersive={isMobile || home || !activeTab || activeTab.kind === 'settings' ? undefined : toggleImmersive}
        docActive={!home && !!activeTab && activeTab.kind !== 'settings'}
        alwaysOnTop={alwaysOnTop}
        onToggleAlwaysOnTop={isMobile || !alwaysOnTopSupported ? undefined : toggleAlwaysOnTop}
        isSecondary={isSecondary}
        onBuildTransfer={tabTransferSupported ? buildTabPayload : undefined}
        onTransferred={tabTransferSupported ? removeTransferredTab : undefined}
        onMoveToNewWindow={tabTransferSupported ? (id) => moveTabToWindow(id, 'new') : undefined}
        onMoveToMain={tabTransferSupported && isSecondary ? (id) => moveTabToWindow(id, 'main') : undefined}
      />

      {isMobile && sidebarOpen && (
        <div className="hm-scrim" onClick={() => setSidebarOpen(false)} />
      )}

      <div className="body">
        {!isSecondary && <aside
          className={`pane-left${sidebarOpen ? '' : ' collapsed'}`}
          style={{ '--pane-left-w': paneWidth + 'px' }}
        >
          {sidebarOpen && (
            sidebarMode === 'files' ? (
              <SidebarPanes
                cloudEnabled={syncWorkspaces.supported}
                cloudEntries={syncWorkspaces.registered}
                syncStatus={syncSummary({ sync: syncWorkspaces, autoSync, syncAuto: settings.syncAuto, t })}
                onAddCloudFolder={addCloudFolder}
                onAddToWorkspace={addFolder}
                onOpenSyncSettings={isMobile ? () => { setSidebarOpen(false); openSyncSettings() } : openSyncSettings}
                onStopSync={stopCloudFolder}
                mobile={isMobile}
                canSyncRoot={syncLibraryRoot ? (rootPath) => rootPath === syncLibraryRoot : undefined}
                folderRoots={folderRoots}
                onAddFolder={openFolder}
                onRemoveFolder={removeFolder}
                onReorderRoots={reorderFolders}
                awayPaths={sharePlaces.away}
                connectablePaths={sharePlaces.canConnect}
                onConnectFolder={sharePlaces.connect}
                activePath={activePath}
                onOpenFile={(p) => { openPaths([p]); if (isMobile) setSidebarOpen(false) }}
                onOpenRight={isMobile ? undefined : openFileRight}
                onExportPdf={exportPathToPdf}
                onExportHtml={exportPathToHtml}
                onExportImage={isMobile ? undefined : exportPathToImage}
                onPrint={isMobile ? undefined : printPath}
                onExportPandoc={exportPathWithPandoc}
                onShowHistory={historySupported() ? openFileHistory : undefined}
                refreshNonce={refreshNonce}
                onDirRelisted={patchListedDir}
                syncSupported={syncWorkspaces.supported}
                syncFolderPaths={syncWorkspaces.registered.map((entry) => entry.rootPath)}
                onEnableSyncFolder={enableSyncFolder}
                onPathMoved={retargetTabs}
                apiRef={sidebarApiRef}
              />
            ) : sidebarMode === 'search' ? (
              <GlobalSearchPanel
                query={searchQuery}
                onQuery={setSearchQuery}
                results={searchResults}
                t={t}
                onJump={jumpToMatch}
                onAddFolder={openFolder}
                hasRoots={folderRoots.length > 0}
              />
            ) : sidebarMode === 'review' ? (
              // 批注 (#65): the review items of the document the outline
              // follows (focused split pane; source / plain / heavy textarea).
              <ReviewPanel
                t={t}
                enabled={!home}
                docId={home ? null : outlineId}
                tab={outlineTab}
                sourceMode={outlineSourceMode}
                richLoading={richLoading}
                getSourceTextarea={getOutlineSourceTextarea}
                editorApis={editorApis}
                waitForEditorApi={waitForEditorApi}
                isMobile={isMobile}
                setSidebarOpen={setSidebarOpen}
                setHome={setHome}
              />
            ) : (
              <Outline
                headings={outlineHeadings}
                activeIndex={activeHeading}
                loading={richLoading}
                onJump={jumpToHeading}
                onMoveHeading={isMobile || readOnly ? undefined : moveOutlineHeading}
                docKey={outlineId}
                defaultLevel={settings.outlineDefaultLevel}
                folds={outlineFolds}
              />
            )
          )}
        </aside>}
        {sidebarOpen && !isMobile && !isSecondary && (
          <div
            className="pane-left-resizer"
            role="separator"
            aria-orientation="vertical"
            onMouseDown={startResize}
            onDoubleClick={() => setPaneWidth(PANE_DEFAULT)}
            title={t('side.resize')}
          />
        )}

        <main className={`pane-center${assistant.open ? ' hm-beside-assistant' : ''}`}>
          {find.open && (
            <FindBar
              find={find}
              findInputRef={findInputRef}
              replaceInputRef={replaceInputRef}
              t={t}
              onQuery={(q) => { setFind((f) => ({ ...f, query: q })); runFind(q) }}
              onReplaceText={(text) => { replaceRef.current = text; setFind((f) => ({ ...f, replace: text })) }}
              onPrev={stepFind}
              onNext={stepFind}
              onClose={closeFind}
              readOnly={readOnly}
              onReplace={readOnly ? undefined : applyReplace}
              onReplaceAll={readOnly ? undefined : applyReplace}
            />
          )}

          {/* Editor area — extracted to components/shell/EditorArea.jsx (US-7).
              Preserves lazy mount + uncontrolled textarea + split flex/order. */}
          <EditorArea
            tabs={tabs}
            activeId={activeId}
            splitId={splitId}
            split={split}
            splitRatio={splitRatio}
            focusedPane={focusedPane}
            home={home}
            sourceMode={sourceMode}
            sourceRichSplitMode={sourceRichSplitMode}
            sourceRichSplitRatio={sourceRichSplitRatio}
            richPreviewState={richPreviewState}
            richForced={richForced}
            mountedIds={mountedIds}
            activeTab={activeTab}
            imageUploadCommand={settings.imageUploadCommand}
            spellcheck={settings.spellcheck}
            inlineMathDeleteMode={settings.inlineMathDeleteMode}
            markdownSyntax={markdownSyntax}
            selectionToolbar={settings.selectionToolbar}
            readOnly={readOnly}
            effectiveKeybindings={effectiveKeybindings}
            editorAreaRef={editorAreaRef}
            editorHostRef={editorHostRef}
            editorHosts={editorHosts}
            sourceRef={sourceRef}
            sourceTextareas={sourceTextareas}
            sourceEditedIds={sourceEditedIds}
            liveContentRef={liveContentRef}
            liveTimersRef={liveTimersRef}
            commitLive={commitLive}
            editorApis={editorApis}
            registerEditorApi={registerEditorApi}
            activeIdRef={activeIdRef}
            focusedTabRef={focusedTabRef}
            setRichForced={setRichForced}
            setSplitId={setSplitId}
            setFocusedPane={setFocusedPane}
            setActiveBlock={setActiveBlock}
            setRichDocVersion={setRichDocVersion}
            setTabRichLoading={setTabRichLoading}
            startSplitDrag={startSplitDrag}
            startSourceRichSplitDrag={startSourceRichSplitDrag}
            onSourceInput={onSourceInput}
            onSourceCompositionStart={onSourceCompositionStart}
            onSourceCompositionEnd={onSourceCompositionEnd}
            onSourcePaneFocus={() => setSourceRichFocusedPane('source')}
            onRichPaneFocus={() => setSourceRichFocusedPane('rich')}
            onCloseSourceRichSplit={closeSourceRichSplit}
            onToggleSourceRichSplit={toggleSourceRichSplit}
            updateContent={updateContent}
            markRichEditPending={markRichEditPending}
            onOpenMoved={openMovedFile}
            onSaveTabAs={(id) => saveTab(id, true)}
            onCloseTab={closeTab}
            t={t}
          />

          {floatingOutlineEnabled && outlineHeadings.length > 0 && !richLoading && (
            <FloatingOutline
              headings={outlineHeadings}
              activeIndex={activeHeading}
              onJump={jumpToHeading}
              style={split && focusedPane === 'left'
                ? { right: `calc(${Math.round((1 - splitRatio) * 10000) / 100}% + 12px)` }
                : undefined}
            />
          )}

          {/* Settings page — a full-tab view for kind:'settings' tabs (the
              ActivityBar gear button opens one). EditorArea skips settings
              tabs, so this sibling renders in their place. */}
          {!isSecondary && !home && activeTab?.kind === 'settings' && (
            <SettingsView
              settings={settings}
              onUpdateSettings={updateSettings}
              onHoverFont={setHoverFont}
              activeSection={settingsViewState.activeSection}
              onActiveSectionChange={(activeSection) => setSettingsViewState((current) => ({
                ...current,
                activeSection
              }))}
              activeCssSnippetId={settingsViewState.activeCssSnippetId}
              onActiveCssSnippetIdChange={(activeCssSnippetId) => setSettingsViewState((current) => ({
                ...current,
                activeCssSnippetId
              }))}
              theme={effectiveTheme}
              setTheme={pickBuiltinTheme}
              customThemes={customThemes}
              customTheme={effectiveCustomTheme}
              onPickCustom={pickCustomTheme}
              onOpenThemesFolder={() => window.api.themesReveal?.()}
              onGetMoreThemes={() => window.api.openExternal('https://theme.typora.io/')}
              followsSystemTheme={followsSystemTheme}
              lang={lang}
              setLang={setLang}
              effectiveKeybindings={effectiveKeybindings}
              keybindingState={keybindingState}
              onSetKeybindings={setKeybindings}
              onResetCommandKeybindings={resetCommandKeybindings}
              onResetAllKeybindings={resetAllKeybindings}
              globalShortcutStatus={globalShortcutStatus}
              cloudSync={syncWorkspaces.supported}
              syncAutoSave={syncAutoSave}
              syncWorkspaces={syncWorkspaces}
              autoSync={autoSync}
              folderRoots={folderRoots}
              onEnableSyncFolder={enableSyncFolder}
              onAddSyncFolder={addSyncFolder}
              onRemoveSyncFolder={removeSyncFolder}
              syncLibraryRoot={syncLibraryRoot}
            />
          )}

          {!isSecondary && (home || !activeTab) && (
            <Welcome
              t={t}
              lang={lang}
              recents={recents}
              onNew={newTab}
              onOpen={() => handlers.current.open()}
              onOpenFolder={openFolder}
              onOpenRecent={(p) => openPaths([p])}
              onRemoveRecent={(p) =>
                setRecents((prev) => prev.filter((r) => r.path !== p))
              }
              effectiveKeybindings={effectiveKeybindings}
            />
          )}
        </main>
        {assistant.mounted && (
          <Suspense fallback={null}>
            <AssistantPanel
              t={t}
              assistant={assistant}
              services={aiServices}
              settings={settings}
              tab={home ? null : split && focusedPane === 'right' ? splitTab : activeTab}
              onOpenSettings={openAssistantSettings}
            />
          </Suspense>
        )}
        {assistant.rewriteTarget && (
          <Suspense fallback={null}>
            <RewriteCard
              key={assistant.rewriteTarget.key}
              t={t}
              target={assistant.rewriteTarget}
              services={aiServices}
              protect={settings.aiProtectFacts}
              onClose={assistant.endRewrite}
              onOpenSettings={openAssistantSettings}
            />
          </Suspense>
        )}
      </div>

      <StatusBar
        barHidden={mobileBars.scrollHidden || mobileBars.keyboardUp}
        tab={home || activeTab?.kind === 'settings' ? null : activeTab}
        statsTab={home || activeTab?.kind === 'settings' ? null : split && focusedPane === 'right' ? splitTab : activeTab}
        statsAccess={statsAccess}
        statsVersion={richDocVersion}
        markdownSyntax={markdownSyntax}
        isMobile={isMobile}
        onSave={() => handlers.current.save()}
        onShare={() => {
          if (!activeTab) return
          if (!activeTab.path) {
            fireToast(tRef.current('save.shareNeedsSave'), { sticky: true })
            return
          }
          window.api.shareFile?.(activeTab.path)
        }}
        onExportPdf={activeTab?.path ? () => exportPathToPdf(activeTab.path) : undefined}
        onExportHtml={activeTab?.path ? () => exportPathToHtml(activeTab.path) : undefined}
        onSettings={openSettingsHere}
        sync={syncWorkspaces}
        autoSync={autoSync}
        syncAuto={settings.syncAuto}
        onOpenSync={openSyncSettings}
        showSync={!isSecondary}
        updateReady={isSecondary ? null : quietUpdateReady}
        onOpenUpdate={() => quietUpdateReady && showUpdate(quietUpdateReady)}
        updateAvailable={isSecondary || quietUpdateReady ? null : availableUpdate}
        onUpdateNow={updateNow}
        theme={effectiveTheme}
        setTheme={pickBuiltinTheme}
        cycleTheme={cycleTheme}
        customThemes={customThemes}
        customTheme={effectiveCustomTheme}
        onPickCustom={pickCustomTheme}
        onRefreshThemes={refreshThemes}
        onOpenThemesFolder={() => window.api.themesReveal?.()}
        onGetMoreThemes={() => window.api.openExternal('https://theme.typora.io/')}
        lang={lang}
        setLang={setLang}
        effectiveKeybindings={effectiveKeybindings}
        sourceMode={sourceMode}
        onToggleSource={toggleSourceView}
        activeBlock={activeBlock}
        onPickBlock={readOnly ? undefined : (id) => editorApis.current[activeId]?.setBlock(id)}
        readingMode={readingMode}
        onToggleReadingMode={home || activeTab?.kind === 'settings' ? undefined : toggleReadingMode}
        pageWidth={settings.pageWidth}
        onSetPageWidth={(w) => updateSettings({ pageWidth: w })}
        fontSize={settings.fontSize}
        onSetFontSize={(s) => updateSettings({ fontSize: s })}
        lineHeight={settings.lineHeight}
        onSetLineHeight={(v) => updateSettings({ lineHeight: v })}
        paragraphSpacing={settings.paragraphSpacing}
        onSetParagraphSpacing={(v) => updateSettings({ paragraphSpacing: v })}
        headingSpacing={settings.headingSpacing}
        onSetHeadingSpacing={(v) => updateSettings({ headingSpacing: v })}
      />

      {immersiveHint && !immersiveReveal && (
        <div className="hm-immersive-hint">
          <span className="hm-immersive-edge top" aria-hidden="true" />
          <span className="hm-immersive-edge bottom" aria-hidden="true" />
          <span className="hm-immersive-edge left" aria-hidden="true" />
          <div className="hm-immersive-hint-pill" role="status">
            <span>{t('immersive.hint')}</span>
            <span className="hm-immersive-hint-sep" />
            <span className="hm-immersive-hint-esc"><kbd>Esc</kbd>{t('immersive.hintEsc')}</span>
          </div>
        </div>
      )}

      {immersive && (
        <div className="hm-immersive-corner">
          {isTabDirty(fabTab) && (
            <span className="hm-immersive-dirty" title={t('immersive.unsaved')} aria-label={t('immersive.unsaved')} />
          )}
          <button
            type="button"
            className="hm-immersive-exit"
            title={t('immersive.exit')}
            aria-label={t('immersive.exit')}
            onClick={exitImmersive}
          >
            <Icon name="shrink" size={16} />
          </button>
        </div>
      )}

      <SaveFab
        visible={!immersive && !home && activeTab?.kind !== 'settings' && isTabDirty(fabTab) && !autoSave.isAutoSaved(fabTab)}
        effectiveKeybindings={effectiveKeybindings}
        beside={assistant.mounted && assistant.open ? assistant.width : 0}
        onSave={() => handlers.current.save()}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={commands}
        files={files}
        onOpenFile={(p) => { openPaths([p]); if (isMobile) setSidebarOpen(false) }}
      />

      {toast?.action ? (
        // An error toast with an action (查看详情): a light card like the
        // update prompt — icon, title, message, the ask, 关闭 / action.
        // `action.title` replaces 出了点问题; `closeOnRun` closes the card.
        <div className="hm-toast sticky has-action" role="alertdialog" key={toast.key}>
          <div className="hm-alert-head">
            <span className="hm-alert-icon"><Icon name="alert" size={18} /></span>
            <div className="hm-alert-text">
              <div className="hm-alert-title">{toast.action.title || t('syncReport.toastTitle')}</div>
              <div className="hm-toast-msg">{toast.msg}</div>
              {toast.action.hint && <div className="hm-toast-hint">{toast.action.hint}</div>}
            </div>
          </div>
          <div className="hm-alert-foot">
            <button className="hm-alert-secondary" onClick={() => setToast(null)}>{t('syncReport.close')}</button>
            <button className="hm-toast-action" onClick={() => { toast.action.run(); if (toast.action.closeOnRun) setToast(null) }}>{toast.action.label}</button>
          </div>
        </div>
      ) : toast && (
        <div className={`hm-toast${toast.sticky ? ' sticky' : ''}`} role="status" key={toast.key}>
          <span className="hm-toast-msg">{toast.msg}</span>
          {toast.sticky && (
            <button className="hm-toast-close" onClick={() => setToast(null)} aria-label="Close">
              <Icon name="close" size={15} />
            </button>
          )}
        </div>
      )}

      <SyncReportDialog t={t} />

      {historySupported() && (
        <>
          <HistoryDialog
            getOpenTab={(path) => {
              const tab = tabsRef.current.find((x) => x.path === path && x.kind !== 'settings')
              if (!tab) return null
              // read(): the live text (unsaved edits included), only when the diff needs it.
              return { dirty: isTabDirty(tab), read: () => getMarkdownForTab(tab.id) ?? tab.content }
            }}
          />
          {!isSecondary && <DeletedFilesDialog folderRoots={folderRoots} retentionDays={settings.historyRetentionDays} />}
        </>
      )}

      {renameState && (
        <RenameModal
          t={t}
          initial={renameState.value}
          onConfirm={(name) => commitTabRename(renameState.id, name)}
          onCancel={() => setRenameState(null)}
        />
      )}

      {saveNameState && (
        <RenameModal
          t={t}
          title={t('save.nameTitle')}
          initial={saveNameState.value}
          onConfirm={(name) => commitMobileSave(saveNameState.id, name)}
          onCancel={() => setSaveNameState(null)}
        />
      )}

      {pdfExportState && PdfExportStudio && (
        <Suspense fallback={<div role="status" style={{ position: 'fixed', inset: 0, zIndex: 1500, display: 'grid', placeItems: 'center', color: 'var(--text)', background: 'var(--bg-elevated)' }}>{t('pdf.previewWaiting')}</div>}>
          <PdfExportStudio
            t={t}
            request={pdfExportState}
            saving={pdfExportState.status === 'saving'}
            saveError={pdfExportState.error}
            onCancel={cancelPdfExport}
            onSave={savePdfExport}
          />
        </Suspense>
      )}

      {htmlExportState && HtmlExportStudio && (
        <Suspense fallback={<div role="status" style={{ position: 'fixed', inset: 0, zIndex: 1500, display: 'grid', placeItems: 'center', color: 'var(--text)', background: 'var(--bg-elevated)' }}>{t('html.previewWaiting')}</div>}>
          <HtmlExportStudio
            // One Studio per format: switching remounts it with that
            // format's remembered choices.
            key={htmlExportState.format || 'html'}
            t={t}
            request={htmlExportState}
            saving={htmlExportState.status === 'saving'}
            saveError={htmlExportState.error}
            onCancel={cancelHtmlExport}
            onSave={saveHtmlExport}
            customCss={settings.htmlExportCustomCss}
            onCustomCssChange={(css) => updateSettings({ htmlExportCustomCss: css })}
            // 样式 › 当前主题 (#198): desktop only, while a custom theme is
            // active; the choice of style is remembered (not the rest). The
            // image export (#134) keeps its own style, width and 清晰度.
            themeChoice={htmlExportState.format === 'png' ? settings.imageExportTheme : settings.htmlExportTheme}
            onThemeChoiceChange={(theme) => updateSettings(htmlExportState.format === 'png' ? { imageExportTheme: theme } : { htmlExportTheme: theme })}
            imageWidth={settings.imageExportWidth}
            onImageWidthChange={(width) => updateSettings({ imageExportWidth: width })}
            imageScale={settings.imageExportScale}
            onImageScaleChange={(scale) => updateSettings({ imageExportScale: scale })}
            tocPosition={settings.htmlExportTocPosition}
            onTocPositionChange={(position) => updateSettings({ htmlExportTocPosition: position })}
            currentThemeFile={!isMobile && window.api.capabilities?.customThemes !== false ? effectiveCustomTheme || '' : ''}
            currentThemeName={effectiveCustomTheme ? customThemeName(effectiveCustomTheme, customThemes) : ''}
          />
        </Suspense>
      )}

      {imageExportResult && ImageExportStatus && (
        <Suspense fallback={null}>
          <ImageExportStatus result={imageExportResult} onDismiss={dismissImageExportResult} t={t} />
        </Suspense>
      )}

      {pandocExportState && PandocExportStatus && (
        <Suspense fallback={null}>
          <PandocExportStatus
            state={pandocExportState}
            onDismiss={dismissPandocExport}
            onInstall={() => window.api.openExternal('https://pandoc.org/installing.html')}
            t={t}
          />
        </Suspense>
      )}

      {update && !isSecondary && (
        <UpdateToast
          t={t}
          latest={update.latest}
          current={update.current}
          notes={update.notes}
          download={update.download}
          dl={updateDl.state}
          onDirect={updateDl.start}
          onGitHub={() => {
            window.api.openExternal(update.url)
            if (updateDl.state.status !== 'downloading') dismissUpdate()
          }}
          onCancel={updateDl.cancel}
          onInstall={updateDl.install}
          onShowFile={updateDl.showFile}
          onHide={hideUpdate}
          onDismiss={closeUpdate}
        />
      )}
    </div>
    </I18nProvider>
  )
}
