// Document file operations extracted from App.jsx. Renderer-side multi-root
// workspace state and directory watchers live in useWorkspace.js; this hook
// keeps open-document operations and their per-file external-change watchers.
//
// Split-view ops (openRight/toggleSplit/startSplitDrag/openFileRight) and split
// state stay in App — they're consumed heavily by the editor-area JSX and are
// kept cohesive there. closeOthers resets the split, so setSplitId is passed in.
//
// Options:
//   tabs/setTabs/tabsRef  — the tab store (open/close/save mutate it)
//   setActiveId/setHome/setSplitId/setRecents — tab/split/recents setters
//   commitAllLive/liveContentRef/liveTimersRef — uncontrolled-textarea contract
//   getPdfSourceForTab/waitForPdfSourceForTab — resolves structured PDF source
//   getMarkdownForTab/getSettledMarkdownForTab — sync exports + settled saves
//   isMobile/t/tRef — i18n + mobile save-dialog branch
//   setRenameState/setSaveNameState — rename / mobile-save modal triggers
//   setSidebarOpen/initialFolderRoots — forwarded to useWorkspace
//   captureClosedTab/recordClosedTab — 重新打开关闭的标签页 (#197): the
//     view of a tab about to close (App.jsx, plain data) and the window's
//     closed-tab stack (hooks/useClosedTabs.js)
import { useCallback, useEffect, useRef } from 'react'
import { isTabDirty, isTabMissing } from '../lib/tab-state.js'
import { externalEdits } from '../lib/external-edits.js'
import { treeOrder } from '../lib/tree-order.js'
import { textDirection } from '../lib/text-direction.js'
import {
  baseName,
  dirName,
  joinPath,
  genId,
  isHeavyDoc
} from '../paths.js'
import { fireToast } from '../ui.js'
import { HM_OPEN_DOCUMENT_EVENT, findHeadingByAnchor, scrollHeadingIntoView } from '../lib/link-anchor.js'
import { syncReportAction } from '../lib/sync-diagnostics.js'
import { getSavedDocPosition, moveDocPositions } from '../lib/doc-positions.js'
import { movedPath, oncePerPath } from '../lib/moved-path.js'
import { mapOffsetThroughChange } from '../lib/offset-through-change.js'
import { mergeText } from '../lib/three-way-merge.js'
import { saveSourceSyncRecovery } from '../lib/source-sync-recovery.js'
import { imageFolderFor } from '../lib/image-folder.js'
import { useWorkspace } from './useWorkspace.js'
import { untitledDocumentName } from '../lib/document-title.js'

// Every successful save → automatic sync of its folder (hooks/useAutoSync.js).
const notifySaved = (path) => window.dispatchEvent(new CustomEvent('hm:file-saved', { detail: { path } }))

// 最近打开 (Home): `fp` first, at most 8 — every open, and a reopened tab.
export function rememberRecentPath(setRecents, fp) {
  const n = fp.replace(/\\/g, '/')
  setRecents((prev) =>
    [
      { path: fp, name: baseName(fp), dir: dirName(fp), openedAt: Date.now() },
      ...prev.filter((r) => (r.path || '').replace(/\\/g, '/') !== n)
    ].slice(0, 8)
  )
}

// A file that is gone leaves 最近打开.
export function forgetRecentPath(setRecents, fp) {
  const n = fp.replace(/\\/g, '/')
  setRecents((prev) => prev.filter((r) => (r.path || '').replace(/\\/g, '/') !== n))
}

// Cmd/Ctrl+S under auto-save: say twice that it is not needed, then stay quiet.
const AUTO_SAVE_HINT_KEY = 'horsemd.autosaveHint.v1'
const AUTO_SAVE_HINT_TIMES = 2
// Files read at the same time when several are opened.
const READ_AHEAD = 16
function takeAutoSaveHint() {
  try {
    const shown = Number(localStorage.getItem(AUTO_SAVE_HINT_KEY)) || 0
    if (shown >= AUTO_SAVE_HINT_TIMES) return false
    localStorage.setItem(AUTO_SAVE_HINT_KEY, String(shown + 1))
    return true
  } catch {
    return false
  }
}

// The name the save dialog suggests. A new document: the name its text gives
// it (lib/document-title.js; the tab shows the same), which the user can
// change in the dialog; a file keeps its name (Save As).
function suggestedSaveName(tab) {
  const title = tab.title || 'Untitled'
  if (tab.path) return /\.(md|markdown|mdx)$/i.test(title) ? title : `${title}.md`
  const untouched = tab.savedContent && tab.content === tab.savedContent
  const base = (!untouched && untitledDocumentName(tab.content)) || title.replace(/\.(md|markdown|mdx)$/i, '') || 'Untitled'
  return `${base}.md`
}

export function useFileOps({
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
  requestHtmlExport,
  requestImageExport,
  requestPrint,
  requestPandocExport,
  setSidebarOpen,
  initialFolderRoots,
  editorApis,
  sourceTextareas,
  editorHosts,
  captureClosedTab,
  recordClosedTab,
  watchFolders = true
}) {
  const workspace = useWorkspace({ initialFolderRoots, setSidebarOpen, watchFolders })
  const { bumpRefresh } = workspace

  // --------------------------- open files --------------------------
  const openPaths = useCallback(async (paths, silent = false) => {
    if (!paths || !paths.length) return
    // Multi-window: a file already open in another window is shown there
    // (main focuses it) instead of being opened a second time here.
    if (window.api?.claimPaths && paths.some((p) => !tabsRef.current.some((t) => t.path === p))) {
      try {
        const own = await window.api.claimPaths(paths)
        if (Array.isArray(own)) paths = paths.filter((p) => own.includes(p) || tabsRef.current.some((t) => t.path === p))
      } catch { /* main unavailable: open here */ }
      if (!paths.length) return
    }
    let lastId = null
    const seen = new Set()
    const remember = (fp) => rememberRecentPath(setRecents, fp)
    // Several files (a restored session): the next ones are read while this
    // one is added. One after another, each file waited for a round trip to
    // the main process and a render of the window. The order stays.
    const reads = new Map()
    const readAhead = (from) => {
      for (const next of paths.slice(from, from + READ_AHEAD)) {
        if (reads.has(next) || tabsRef.current.some((t) => t.path === next)) continue
        const read = window.api.readFile(next)
        read.catch(() => { /* reported where it is awaited */ })
        reads.set(next, read)
      }
    }
    for (const [index, path] of paths.entries()) {
      const norm = path.replace(/\\/g, '/')
      if (seen.has(norm)) continue // dedupe within this call
      seen.add(norm)
      // Synchronous check against the live tab list (no setState race).
      const existing = tabsRef.current.find((t) => (t.path || '').replace(/\\/g, '/') === norm)
      if (existing) {
        lastId = existing.id
        remember(path)
        continue
      }
      try {
        if (paths.length > 1) readAhead(index)
        const { content, mtimeMs } = await (reads.get(path) || window.api.readFile(path))
        // Re-check after the await in case a concurrent open added this path.
        const concurrent = tabsRef.current.find((t) => (t.path || '').replace(/\\/g, '/') === norm)
        if (concurrent) {
          lastId = concurrent.id
          remember(path)
          continue
        }
        const id = genId()
        lastId = id
        // Restore the last caret/viewport (issue #111) only when the file's
        // length still matches the saved snapshot — an externally changed file
        // must never map a stale offset onto new text.
        const savedPosition = getSavedDocPosition(norm)
        const positionMatches = savedPosition && savedPosition.len === content.length
        const newTab = {
          id,
          kind: 'doc',
          path,
          title: baseName(path),
          content,
          savedContent: content,
          mtimeMs,
          reloadNonce: 0,
          heavy: isHeavyDoc(content),
          restoreOffset: positionMatches ? savedPosition.offset : null,
          restoreScrollTop: positionMatches ? savedPosition.scrollTop || null : null
        }
        tabsRef.current = [...tabsRef.current, newTab] // keep snapshot current for the next iteration
        setTabs((prev) => [...prev, newTab])
        remember(path)
      } catch (e) {
        // File was moved/deleted (e.g. a stale "recent" entry). Drop it from the
        // recents list so the dead link disappears, and show a friendly message
        // instead of the raw IPC error.
        const missing = e?.message?.includes('ENOENT')
        // On a share or disk that is not connected: nothing is known about
        // the file, so it stays in the list.
        const places = await window.api.checkPlaces?.({ files: [path] }).catch(() => null)
        if (places?.away.length) {
          if (!silent) window.alert(tRef.current('error.fileAway', { name: baseName(path) }))
          continue
        }
        forgetRecentPath(setRecents, path)
        // Startup restore skips missing files quietly; an explicit open (clicking
        // a Recent, File > Open) still tells the user what happened.
        if (!silent) {
          window.alert(
            tRef.current(missing ? 'error.fileMissing' : 'error.openFailed', { name: baseName(path) })
          )
        }
      }
    }
    if (lastId) {
      setActiveId(lastId)
      setHome(false)
    }
  }, [tabsRef, setTabs, setActiveId, setHome, setRecents, tRef])

  // A link to a Markdown file (editor-dom-content.js): open it as a tab and
  // jump to the link's heading anchor once that tab's editor shows it.
  useEffect(() => {
    let cancelled = false
    const onOpenDocument = async (event) => {
      const { path, anchor } = event.detail || {}
      if (!path) return
      await openPaths([path])
      if (!anchor) return
      const norm = path.replace(/\\/g, '/')
      for (let i = 0; i < 80 && !cancelled; i++) {
        const tab = tabsRef.current.find((tb) => (tb.path || '').replace(/\\/g, '/') === norm)
        const host = tab && editorHosts?.current?.[tab.id]
        const heading = host && findHeadingByAnchor(host.querySelector('.ProseMirror') || host, anchor)
        if (heading?.getClientRects().length) {
          // Let the open-time position restore run first.
          await new Promise((resolve) => setTimeout(resolve, 150))
          if (!cancelled) scrollHeadingIntoView(heading)
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }
    window.addEventListener(HM_OPEN_DOCUMENT_EVENT, onOpenDocument)
    return () => {
      cancelled = true
      window.removeEventListener(HM_OPEN_DOCUMENT_EVENT, onOpenDocument)
    }
  }, [openPaths, tabsRef, editorHosts])

  const newTab = useCallback(() => {
    const id = genId()
    setTabs((prev) => [
      ...prev,
      { id, kind: 'doc', path: null, title: t('tab.untitled'), content: '', savedContent: '', mtimeMs: null, reloadNonce: 0 }
    ])
    setActiveId(id)
    setHome(false)
  }, [t, setTabs, setActiveId, setHome])

  // Open the Settings page as a real tab. Idempotent: if a Settings tab already
  // exists, just focus it (never open a second one). Settings tabs are transient
  // — useAppLifecycle filters `kind!=='doc'` out of session persistence, so they
  // don't survive a restart.
  const openSettingsTab = useCallback(() => {
    const existing = tabsRef.current.find((tb) => tb.kind === 'settings')
    if (existing) {
      setActiveId(existing.id)
      setHome(false)
      return
    }
    const id = genId()
    const tab = {
      id,
      kind: 'settings',
      path: null,
      title: t('nav.settings'),
      content: '',
      savedContent: '',
      mtimeMs: null,
      reloadNonce: 0
    }
    tabsRef.current = [...tabsRef.current, tab]
    setTabs((prev) => [...prev, tab])
    setActiveId(id)
    setHome(false)
  }, [t, setTabs, setActiveId, setHome, tabsRef])

  // Reorder tabs by dragging (issue #31). Moves a tab from `from` to `to` in the
  // array; session persistence (useAppLifecycle) already saves tabs in order.
  const reorderTabs = useCallback((from, to) => {
    if (from === to || from < 0 || to < 0 || from >= tabsRef.current.length) return
    setTabs((prev) => {
      const next = [...prev]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }, [setTabs, tabsRef])

  const updateContent = useCallback((id, md, isInitial) => {
    if (!isInitial) {
      // Keep the shared uncontrolled-source mirror current for rich edits too.
      // EditorArea intentionally prefers this mirror when mounting a textarea;
      // leaving it populated with an older source-mode value lets a rich
      // callback update tabsRef while source mode still mounts stale bytes.
      liveContentRef.current.set(id, md)
      // `markdownUpdated` is also the source-mode handoff boundary. Mirror the
      // committed source synchronously before React renders the textarea;
      // otherwise a rapid structural input-rule callback can leave `tabsRef`
      // one snapshot behind and source mode mounts that older Markdown even
      // though Editor's byte-preserving mapper already produced the right
      // result.
      tabsRef.current = tabsRef.current.map((tab) =>
        tab.id === id && (tab.content !== md || tab.pendingRichEdit)
          ? { ...tab, content: md, pendingRichEdit: false }
          : tab
      )
    }
    setTabs((prev) =>
      prev.map((t) => {
        if (t.id !== id) return t
        if (isInitial) {
          // Parsing is a view concern. Never adopt Crepe's serializer output as
          // the source baseline during initialization: that would silently add
          // escapes/blank lines or normalize line endings before any user edit.
          return t
        }
        // A delayed Milkdown serializer result is now authoritative. Clear the
        // immediate UI hint whether the user changed content or changed it back
        // to the saved source before the debounce elapsed.
        if (t.content === md && !t.pendingRichEdit) return t
        return { ...t, content: md, pendingRichEdit: false }
      })
    )
  }, [liveContentRef, setTabs, tabsRef])

  // Milkdown batches `markdownUpdated` for 200ms. Rich text must nevertheless
  // show its unsaved indicator immediately after a real DOM input event. This
  // hint never writes to disk and is cleared by the next serializer result.
  const markRichEditPending = useCallback((id) => {
    const current = tabsRef.current.find((tab) => tab.id === id)
    if (!current || current.kind === 'settings' || current.pendingRichEdit) return
    const next = { ...current, pendingRichEdit: true }
    tabsRef.current = tabsRef.current.map((tab) => tab.id === id ? next : tab)
    setTabs((prev) => prev.map((tab) =>
      tab.id === id && !tab.pendingRichEdit ? { ...tab, pendingRichEdit: true } : tab
    ))
  }, [setTabs, tabsRef])

  const closeTab = useCallback(
    (id) => {
      commitAllLive() // flush textarea edits so the unsaved-check below is accurate
      // 重新打开关闭的标签页 (#197): its view while the editor is still
      // mounted; recorded only once the close goes through.
      const closing = captureClosedTab?.(id) || null
      setTabs((prev) => {
        const tab = prev.find((x) => x.id === id)
        if (isTabDirty(tab)) {
          if (!window.confirm(tRef.current('confirm.closeUnsaved', { name: tab.title }))) return prev
        }
        // Drop the closing tab's live-edit bookkeeping.
        const timer = liveTimersRef.current.get(id)
        if (timer) clearTimeout(timer)
        liveTimersRef.current.delete(id)
        liveContentRef.current.delete(id)
        const idx = prev.findIndex((x) => x.id === id)
        if (tab && closing) recordClosedTab?.(closing, idx)
        const next = prev.filter((x) => x.id !== id)
        setActiveId((cur) => {
          if (cur !== id) return cur
          if (next.length === 0) return null
          return next[Math.min(idx, next.length - 1)].id
        })
        return next
      })
    },
    [commitAllLive, setTabs, setActiveId, liveTimersRef, liveContentRef, tRef, captureClosedTab, recordClosedTab]
  )

  // A tab that moved to another window (tab tear-off): drop it here WITHOUT
  // the unsaved-changes confirm — its content, dirty state included, lives on
  // in the other window. The per-file watcher is released by the effect below.
  const removeTabs = useCallback((ids) => {
    const drop = new Set((ids || []).filter(Boolean))
    if (!drop.size) return
    for (const id of drop) {
      const timer = liveTimersRef.current.get(id)
      if (timer) clearTimeout(timer)
      liveTimersRef.current.delete(id)
      liveContentRef.current.delete(id)
    }
    const prevList = tabsRef.current
    const next = prevList.filter((x) => !drop.has(x.id))
    if (next.length === prevList.length) return
    tabsRef.current = next
    setTabs((prev) => prev.filter((x) => !drop.has(x.id)))
    setActiveId((cur) => {
      if (!drop.has(cur)) return cur
      if (!next.length) return null
      const idx = prevList.findIndex((x) => x.id === cur)
      // The tab that took the removed one's place (or the one before it).
      const remaining = prevList.slice(0, idx).filter((x) => !drop.has(x.id))
      const after = prevList.slice(idx + 1).find((x) => !drop.has(x.id))
      return (after || remaining[remaining.length - 1] || next[0]).id
    })
    setSplitId((cur) => (drop.has(cur) ? null : cur))
  }, [tabsRef, setTabs, setActiveId, setSplitId, liveTimersRef, liveContentRef])

  // --- File operations shared by the tab menu and the sidebar menu, so both
  //     right-click menus offer the same actions on a file. ---
  // Open the rename dialog for a tab's file (Electron has no window.prompt).
  const renameTabFile = useCallback((id) => {
    const tab = tabsRef.current.find((t) => t.id === id)
    if (!tab?.path) return
    setRenameState({ id, value: baseName(tab.path) })
  }, [tabsRef, setRenameState])

  // Commit a tab-file rename from the dialog.
  const commitTabRename = useCallback(async (id, rawName) => {
    setRenameState(null)
    const tab = tabsRef.current.find((t) => t.id === id)
    const name = (rawName || '').trim()
    if (!tab?.path || !name) return
    if (name === baseName(tab.path)) return
    if (/[\\/:*?"<>|]/.test(name) || name === '.' || name === '..') {
      window.alert(tRef.current('err.invalidName') + name)
      return
    }
    const newPath = joinPath(dirName(tab.path), name)
    try {
      await window.api.rename(tab.path, newPath)
      treeOrder.moved(tab.path, newPath)
      textDirection.moved(tab.path, newPath)
      setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, path: newPath, title: name } : t)))
      bumpRefresh()
    } catch (e) {
      window.alert(
        /eexist|already exists/i.test(e.message)
          ? tRef.current('err.nameExists')
          : tRef.current('err.rename') + e.message
      )
    }
  }, [tabsRef, setRenameState, setTabs, bumpRefresh, tRef])

  // A file or folder renamed / moved in the file tree: open tabs at (or
  // under) the old path now point at the new one. Before, the tab kept the
  // old path, so a later save recreated the file under its old name.
  const retargetTabs = useCallback((oldPath, newPath) => {
    if (!oldPath || !newPath) return
    treeOrder.moved(oldPath, newPath)
    textDirection.moved(oldPath, newPath)
    const from = oldPath.replace(/\\/g, '/').replace(/\/+$/, '')
    const apply = (list) => {
      let changed = false
      const next = list.map((t) => {
        if (!t.path) return t
        const norm = t.path.replace(/\\/g, '/')
        if (norm !== from && !norm.startsWith(from + '/')) return t
        changed = true
        const path = norm === from ? newPath : newPath + t.path.slice(from.length)
        return { ...t, path, title: baseName(path) }
      })
      return changed ? next : list
    }
    tabsRef.current = apply(tabsRef.current)
    setTabs(apply)
    setRecents((prev) => prev.map((r) => {
      const norm = (r.path || '').replace(/\\/g, '/')
      if (norm !== from && !norm.startsWith(from + '/')) return r
      const path = norm === from ? newPath : newPath + r.path.slice(from.length)
      return { ...r, path, name: baseName(path), dir: dirName(path) }
    }))
  }, [tabsRef, setTabs, setRecents])

  // The share these documents are on is mounted at another address now
  // (useSharePlaces.js). One that is open at the new address already, and has
  // nothing unsaved at the old one, is not kept twice.
  const followShare = useCallback((from, to) => {
    const open = new Set(tabsRef.current.map((tab) => tab.path).filter(Boolean))
    const twice = new Map()
    for (const tab of tabsRef.current) {
      const path = movedPath(tab.path, from, to)
      if (tab.path && path !== tab.path && open.has(path) && !isTabDirty(tab)) {
        twice.set(tab.id, tabsRef.current.find((other) => other.path === path).id)
      }
    }
    if (twice.size) {
      tabsRef.current = tabsRef.current.filter((tab) => !twice.has(tab.id))
      setTabs((prev) => prev.filter((tab) => !twice.has(tab.id)))
      setActiveId((id) => twice.get(id) || id)
    }
    moveDocPositions(from, to)
    retargetTabs(from, to)
    setRecents((prev) => oncePerPath(prev))
    workspace.moveFolders(from, to)
  }, [tabsRef, setTabs, setActiveId, setRecents, retargetTabs, workspace.moveFolders])

  const duplicateTabFile = useCallback(async (id) => {
    const tab = tabsRef.current.find((t) => t.id === id)
    if (!tab?.path) return
    try {
      await window.api.duplicate(tab.path)
      bumpRefresh()
    } catch (e) {
      window.alert(
        /eexist|already exists/i.test(e.message)
          ? tRef.current('err.nameExists')
          : tRef.current('err.duplicate') + e.message
      )
    }
  }, [tabsRef, bumpRefresh, tRef])

  const deleteTabFile = useCallback(async (id) => {
    const tab = tabsRef.current.find((t) => t.id === id)
    if (!tab?.path) return
    if (!window.confirm(tRef.current(isMobile ? 'confirm.deleteForever' : 'confirm.trash', { name: tab.title }))) return
    try {
      await window.api.deleteItem(tab.path)
      // Remove the tab outright (the file is gone; don't re-prompt about unsaved edits).
      setTabs((prev) => {
        const idx = prev.findIndex((x) => x.id === id)
        const next = prev.filter((x) => x.id !== id)
        setActiveId((cur) => (cur !== id ? cur : next.length ? next[Math.min(idx, next.length - 1)].id : null))
        return next
      })
      bumpRefresh()
    } catch (e) {
      window.alert(tRef.current('err.delete') + e.message)
    }
  }, [tabsRef, setTabs, setActiveId, bumpRefresh, tRef, isMobile])

  // Close every tab except `keepId` (from the tab right-click menu).
  const closeOthers = useCallback((keepId) => {
    commitAllLive()
    const closing = new Map()
    if (captureClosedTab) {
      for (const t of tabsRef.current) {
        if (t.id === keepId) continue
        const entry = captureClosedTab(t.id)
        if (entry) closing.set(t.id, entry)
      }
    }
    setTabs((prev) => {
      const others = prev.filter((t) => t.id !== keepId)
      const firstDirty = others.find(isTabDirty)
      if (firstDirty && !window.confirm(tRef.current('confirm.closeUnsaved', { name: firstDirty.title }))) {
        return prev
      }
      for (const t of others) {
        const timer = liveTimersRef.current.get(t.id)
        if (timer) clearTimeout(timer)
        liveTimersRef.current.delete(t.id)
        liveContentRef.current.delete(t.id)
      }
      // Recorded right to left, each at its own index (= the index it has
      // when the tabs right of it are gone): reopening them one by one, the
      // leftmost first, puts every tab back where it was.
      for (let i = prev.length - 1; i >= 0; i -= 1) {
        const entry = closing.get(prev[i].id)
        if (entry && prev[i].id !== keepId) recordClosedTab?.(entry, i)
      }
      setActiveId(keepId)
      setSplitId(null)
      return prev.filter((t) => t.id === keepId)
    })
  }, [commitAllLive, setTabs, setActiveId, setSplitId, liveTimersRef, liveContentRef, tRef, tabsRef, captureClosedTab, recordClosedTab])

  const writingRef = useRef(new Map()) // path → saves of ours under way
  const absorbRef = useRef(null)

  // Put `content` (what is on disk now, at `mtimeMs`) into tab `id`, whose
  // state was `current`: a mounted rich editor takes it in place (the
  // replaceMarkdown path a source-mode edit uses — unchanged blocks keep their
  // DOM, the caret is mapped through the change, the viewport stays); a
  // textarea or an unmounted tab is remounted with the caret mapped. `force`
  // also replaces a dirty tab: the merge has already folded its edits into
  // `content`. `saved`: what the file holds, when that is not `content` (a
  // merge that is not saved yet).
  const adoptDiskContent = useCallback((id, current, content, mtimeMs, { force = false, saved = content } = {}) => {
    const adopt = (patch) => {
      const apply = (list) => list.map((t) => {
        if (t.id !== id || (!force && isTabDirty(t))) return t
        const next = { ...t, content, savedContent: saved, mtimeMs, ...(force ? { pendingRichEdit: false } : {}) }
        if (t.content === content) return next
        liveContentRef.current.delete(id)
        return { ...next, ...patch(t) }
      })
      tabsRef.current = apply(tabsRef.current)
      setTabs(apply)
    }
    if (current.content === content) {
      adopt(() => ({}))
      return
    }

    const api = editorApis?.current?.[id]
    const textarea = sourceTextareas?.current?.[id]
    const scroller = editorHosts?.current?.[id]
    if (api?.replaceMarkdown && !textarea && scroller) {
      const scrollTop = scroller.scrollTop
      let caret = null
      try { caret = api.markdownOffsetFromSelection?.() ?? null } catch { caret = null }
      if (api.replaceMarkdown(content)) {
        const mapped = mapOffsetThroughChange(current.content, content, caret)
        if (mapped != null) {
          try { api.restoreMarkdownOffset?.(mapped, false) } catch { /* caret stays where PM mapped it */ }
        }
        // A hidden tab (display:none) reads 0; leave its kept offset alone.
        if (scroller.offsetParent && scroller.scrollTop !== scrollTop) scroller.scrollTop = scrollTop
        // `heavy` is left alone: flipping it would swap the rich editor for a
        // textarea under the reader. It is re-evaluated on the next open.
        adopt(() => ({}))
        return
      }
    }

    // Remount. EditorArea applies restoreOffset/restoreScrollTop once for
    // the mount whose reloadNonce equals restoreNonce.
    let offset = null
    let restoreScrollTop = null
    if (textarea) {
      offset = textarea.selectionStart ?? null
      restoreScrollTop = textarea.scrollTop || null
    } else if (api) {
      try { offset = api.markdownOffsetFromSelection?.() ?? null } catch { offset = null }
      restoreScrollTop = scroller?.scrollTop || null
    } else if ((current.restoreNonce ?? 0) === current.reloadNonce) {
      // Never mounted yet: carry the pending open-time restore forward.
      offset = current.restoreOffset ?? null
      restoreScrollTop = current.restoreScrollTop ?? null
    }
    const restoreOffset = mapOffsetThroughChange(current.content, content, offset)
    // Typing goes on in the new textarea.
    const restoreFocus = !!textarea && document.activeElement === textarea
    adopt((t) => ({
      reloadNonce: t.reloadNonce + 1,
      heavy: isHeavyDoc(content),
      restoreOffset,
      restoreScrollTop,
      restoreFocus,
      restoreNonce: t.reloadNonce + 1
    }))
  }, [setTabs, tabsRef, liveContentRef, editorApis, sourceTextareas, editorHosts])

  // `auto` (auto-save) writes the document bytes only: it never relocates
  // pasted images (that rewrite remounts the editor under the caret), never
  // overwrites a file changed/removed on disk since `expectedMtimeMs`, and
  // reports failures to the caller instead of toasting.
  // `keepVersion` (Cmd/Ctrl+S while auto-save is on): main also keeps the
  // written content as a history version, and the first two times the toast
  // says saving by hand is no longer needed.
  const writeTab = useCallback(async (tab, targetPath, { auto = false, expectedMtimeMs, keepVersion = false } = {}) => {
    const writing = writingRef.current
    const writingKey = targetPath.replace(/\\/g, '/')
    writing.set(writingKey, (writing.get(writingKey) || 0) + 1)
    try {
      // Move pasted images (base64 blobs / global paste-folder files) into the
      // doc's image folder (./assets by default, lib/image-folder.js) and rewrite links to relative paths, so the saved file is
      // clean and portable (Typora-style). No-op when there are none / on mobile.
      const { content: written, changed } = !auto && window.api.inlineForSave
        ? await window.api.inlineForSave(tab.content, targetPath, imageFolderFor({ markdown: tab.content }))
        : { content: tab.content, changed: false }
      const result = await window.api.writeFile(
        targetPath,
        written,
        auto && typeof expectedMtimeMs === 'number' ? { expectedMtimeMs } : keepVersion ? { keepVersion: true } : undefined
      )
      if (result?.conflict) return { conflict: result.conflict }
      const { mtimeMs } = result
      if (targetPath !== tab.path) textDirection.saved({ path: tab.path, tabId: tab.id }, targetPath)
      // Mark exactly the bytes that were written as saved. Typing that landed
      // while the write was in flight must keep the tab dirty, so never adopt
      // the newer `t.content` as savedContent. Mirror into tabsRef first so a
      // watcher echo or close check in the same tick sees the new mtime.
      tabsRef.current = tabsRef.current.map((t) =>
        t.id === tab.id && !changed
          ? { ...t, path: targetPath, title: baseName(targetPath), savedContent: written, mtimeMs, missingPath: null }
          : t
      )
      setTabs((prev) =>
        prev.map((t) =>
          t.id === tab.id
            ? changed
              ? // Images were moved to assets/: adopt the rewritten content and
                // remount the editor so it shows the relative-path images.
                {
                  ...t,
                  path: targetPath,
                  title: baseName(targetPath),
                  content: written,
                  savedContent: written,
                  mtimeMs,
                  pendingRichEdit: false,
                  reloadNonce: t.reloadNonce + 1
                }
              : { ...t, path: targetPath, title: baseName(targetPath), savedContent: written, mtimeMs, missingPath: null }
            : t
        )
      )
      bumpRefresh()
      notifySaved(targetPath)
      if (auto) return { ok: true }
      // On mobile, where files land in a system folder, confirm what + where —
      // for 4 s, not a card the user must close (Notes / Files just save).
      // Saving a file that already had a place (one opened in place from
      // iCloud / phone storage included) just says 已保存; only a new
      // document's first save shows where it went.
      if (isMobile && tab.path !== targetPath) {
        const loc =
          window.api.platform === 'ios' ? tRef.current('save.locIos') : tRef.current('save.locAndroid')
        fireToast(tRef.current('save.savedTo', { name: baseName(targetPath), loc }), { duration: 4000 })
      } else if (isMobile) {
        fireToast(tRef.current('save.saved'), { duration: 1500 })
      } else {
        // Desktop: a brief "Saved ✓" so Ctrl+S / the save button give feedback
        // (Typora-style). Short-lived so it doesn't linger over writing.
        if (keepVersion && takeAutoSaveHint()) fireToast(tRef.current('save.savedAutoHint'), { duration: 3500 })
        else fireToast(tRef.current('save.saved'), { duration: 1500 })
      }
      return { ok: true }
    } catch (e) {
      // Auto-save reports to its scheduler, which de-duplicates the toast.
      if (auto) return { error: e?.message || String(e) }
      // Never fail silently — surface the real error so saving is debuggable.
      fireToast(tRef.current('save.failed', { msg: e?.message || String(e) }), { sticky: true })
      return { error: e?.message || String(e) }
    } finally {
      const left = writing.get(writingKey) - 1
      if (left > 0) writing.set(writingKey, left)
      else writing.delete(writingKey)
    }
  }, [isMobile, setTabs, bumpRefresh, tRef, tabsRef])

  // An explicit save of a file that changed on disk since the tab read it —
  // usually the sync writing another device's version, or another app. It
  // used to overwrite that version after one alert (docs/cloud-sync-review.md
  // R1: the other device's edit was then lost everywhere). Now the editor's
  // text, the disk text and the text the tab loaded (`savedContent`, the
  // common base) are merged: edits in different places → the merged text is
  // saved and shown in place; edits in the same place → the disk version
  // stays in the file and the editor's text goes to a conflict copy
  // ("笔记 (冲突副本 <设备> <时间>).md"), which the tab moves to. Returns the
  // save result when it handled the save, null when there is no change on disk.
  const saveOverExternalChange = useCallback(async (tab) => {
    if (!tab.path || typeof tab.mtimeMs !== 'number') return null
    let disk
    try {
      disk = await window.api.readFile(tab.path)
    } catch {
      return null // removed meanwhile: the save just writes it back
    }
    if (!(disk?.mtimeMs > tab.mtimeMs) || disk.content === tab.savedContent) return null
    const name = baseName(tab.path)
    const merged = mergeText(tab.savedContent ?? '', tab.content, disk.content)
    if (merged.ok) {
      const result = await window.api.writeFile(tab.path, merged.text, { expectedMtimeMs: disk.mtimeMs })
      if (!result?.conflict) {
        const current = tabsRef.current.find((t) => t.id === tab.id) || tab
        adoptDiskContent(tab.id, current, merged.text, result.mtimeMs, { force: true })
        externalWarningRef.current.delete(tab.path.replace(/\\/g, '/'))
        bumpRefresh()
        notifySaved(tab.path)
        fireToast(tRef.current('save.mergedExternal', { name }), { duration: 6000 })
        return { ok: true, merged: true }
      }
      // Changed yet again while merging: keep both, as below.
    }
    let copyPath
    try {
      copyPath = await window.api.conflictCopyPath(tab.path)
    } catch (error) {
      fireToast(tRef.current('save.failed', { msg: error?.message || String(error) }), { sticky: true })
      return { error: error?.message || String(error) }
    }
    const written = await writeTab(tab, copyPath)
    if (written?.ok) {
      externalWarningRef.current.delete(tab.path.replace(/\\/g, '/'))
      fireToast(tRef.current('save.conflictCopy', { name, copy: baseName(copyPath) }), { sticky: true })
    }
    return { ...written, conflictCopy: copyPath }
  }, [tabsRef, adoptDiskContent, writeTab, bumpRefresh, tRef])

  // `options.auto` is the auto-save path: it only ever writes an existing,
  // saved-to-disk document in place, silently, and returns a result object
  // ({ ok } | { skipped } | { conflict } | { error }) for useAutoSave.
  const saveTab = useCallback(
    async (id, forceDialog = false, { auto = false } = {}) => {
      if (auto) {
        const candidate = tabsRef.current.find((t) => t.id === id)
        if (!candidate?.path || candidate.kind === 'settings' || isMobile) return { skipped: 'ineligible' }
      }
      commitAllLive() // flush any textarea edits in the debounce window before reading
      let tab = tabsRef.current.find((t) => t.id === id)
      if (!tab) return auto ? { skipped: 'missing' } : undefined
      // A rich ProseMirror transaction can already be visible while Milkdown's
      // markdownUpdated callback and React state are still one task behind.
      // Resolve the editor's current document before writing so an immediate
      // save cannot persist the previous tab.content snapshot.
      let currentMarkdown = getSettledMarkdownForTab
        ? await getSettledMarkdownForTab(id)
        : getMarkdownForTab(id)
      if (currentMarkdown == null) {
        // The rich document cannot be mapped to source safely right now. The
        // integrity warning is already visible; auto-save just waits and never
        // writes a recovery copy on the user's behalf.
        if (auto) return { skipped: 'source-sync' }
        const recoveryMarkdown = getRecoveryMarkdownForTab?.(id)
        // 查看详情 on every toast of this path (lib/sync-diagnostics.js).
        const action = syncReportAction(getSyncReportForTab?.(id, 'save'), tRef.current('syncReport.button'), tRef.current('syncReport.hint'))
        if (typeof recoveryMarkdown !== 'string') {
          fireToast(tRef.current('save.sourceSyncFailed'), { sticky: true, action })
          return
        }
        fireToast(tRef.current('save.sourceSyncRecoveryPrompt'), { sticky: true, action })
        try {
          const recovery = await saveSourceSyncRecovery({
            api: window.api,
            title: tab.title,
            markdown: recoveryMarkdown
          })
          if (!recovery.ok) return
          fireToast(tRef.current('save.sourceSyncRecoverySaved', { path: recovery.path }), { sticky: true, action })
        } catch (error) {
          fireToast(tRef.current('save.failed', { msg: error?.message || String(error) }), { sticky: true })
        }
        return
      }
      if (typeof currentMarkdown === 'string' && (currentMarkdown !== tab.content || tab.pendingRichEdit)) {
        // The live document is now in `content`, so the pending-rich marker is
        // resolved. Clearing it HERE (not after the write) lets an edit typed
        // while the write is in flight re-mark the tab dirty.
        tab = { ...tab, content: currentMarkdown, pendingRichEdit: false }
        tabsRef.current = tabsRef.current.map((item) => item.id === id ? tab : item)
        setTabs((prev) => prev.map((item) => item.id === id ? { ...item, content: currentMarkdown, pendingRichEdit: false } : item))
      }
      // Settings tabs aren't documents — ⌘S / the save button must never try to
      // write one to disk (it has no path and no real content).
      if (tab.kind === 'settings') return auto ? { skipped: 'ineligible' } : undefined
      if (auto) {
        if (!tab.path) return { skipped: 'ineligible' }
        if (tab.content === tab.savedContent) return { skipped: 'clean' }
        // Pasted images still parked as data: URLs or in the global paste
        // folder are relocated by an explicit save, which remounts the editor.
        // Never do that under the user's caret; leave it to Cmd/Ctrl+S.
        // (Mirrors image:inlineForSave: data: URLs and file:// links into the
        // app's paste-images folder; other local file:// images stay put.)
        if (/(?:!\[[^\]]*\]\(|<p align="\w+"><img src=")(?:data:image\/|file:\/\/[^)\s"]*\/paste-images\/)/i.test(tab.content)) {
          return { skipped: 'pending-images' }
        }
        const result = await writeTab(tab, tab.path, { auto: true, expectedMtimeMs: tab.mtimeMs ?? undefined })
        // Changed by another program meanwhile: taken in when both changed
        // different places; the next round then saves the two together.
        if (result?.conflict === 'modified' && await absorbRef.current?.(id, tab.path) === 'merged') return { skipped: 'merged' }
        return result
      }
      let target = tab.path
      // The file AND its folder are gone: there is no place to write it back to.
      if (target && !forceDialog && isTabMissing(tab)) {
        try {
          await window.api.readDir(dirName(target), { strict: true })
        } catch {
          forceDialog = true
        }
      }
      if (!target || forceDialog) {
        // Mobile has no native save dialog: ask for a filename, then write into
        // the local library (see commitMobileSave). Desktop keeps the dialog.
        if (isMobile) {
          setSaveNameState({ id, value: suggestedSaveName(tab) })
          return
        }
        target = await window.api.saveAs(suggestedSaveName(tab))
        if (!target) return
      } else if (!isMobile || window.api.conflictCopyPath) {
        // Phones too: iCloud / another app can change a file opened in place.
        const handled = await saveOverExternalChange(tab)
        if (handled) return handled
      }
      return writeTab(tab, target, { keepVersion: !!tab.path && target === tab.path && !!autoSaveActiveRef?.current })
    },
    [
      commitAllLive,
      getMarkdownForTab,
      getRecoveryMarkdownForTab,
      getSyncReportForTab,
      getSettledMarkdownForTab,
      writeTab,
      saveOverExternalChange,
      isMobile,
      setTabs,
      tabsRef,
      setSaveNameState,
      tRef
    ]
  )

  // Commit a mobile "save as": let the platform layer place the named file in
  // the local library (it returns a de-duplicated path), then write it.
  const commitMobileSave = useCallback(
    async (id, rawName) => {
      setSaveNameState(null)
      commitAllLive()
      const tab = tabsRef.current.find((t) => t.id === id)
      let name = (rawName || '').trim()
      if (!tab || !name) return
      if (/[\\/:*?"<>|]/.test(name) || name === '.' || name === '..') {
        window.alert(tRef.current('err.invalidName') + name)
        return
      }
      if (!/\.(md|markdown|mdx)$/i.test(name)) name += '.md'
      const target = await window.api.saveAs(name)
      if (!target) return
      if (tab.pendingRichEdit) {
        setTabs((prev) => prev.map((item) => item.id === id ? { ...item, pendingRichEdit: false } : item))
      }
      await writeTab(tab, target)
    },
    [commitAllLive, writeTab, tabsRef, setTabs, setSaveNameState, tRef]
  )

  // A file-tree or tab-menu export may target a document that has never mounted
  // an editor. Focus it and wait for the shared rendered snapshot before opening
  // a PDF/HTML studio. Pandoc consumes the current Markdown instead.
  const resolveExportTab = useCallback(async (path) => {
    await openPaths([path])
    const norm = (path || '').replace(/\\/g, '/')
    return tabsRef.current.find((tab) => (tab.path || '').replace(/\\/g, '/') === norm) || null
  }, [openPaths, tabsRef])

  const exportPathAsRendered = useCallback(async (path, kind) => {
    const tab = await resolveExportTab(path)
    if (!tab) return
    const source = await getPdfSourceForTab(tab.id) || await waitForPdfSourceForTab(tab.id)
    if (!source?.html) {
      window.alert(tRef.current(kind === 'html' ? 'error.exportHtmlUnavailable' : kind === 'image' ? 'error.exportImageUnavailable' : kind === 'print' ? 'error.exportPrintUnavailable' : 'error.exportPdfUnavailable'))
      return
    }
    const base = (tab.title || 'Untitled').replace(/\.(md|markdown|mdx|txt)$/i, '')
    const payload = { ...source, title: base }
    if (kind === 'html') requestHtmlExport(payload, base + '.html', tab.path || null)
    else if (kind === 'image') requestImageExport?.(payload, base + '.png', tab.path || null)
    else if (kind === 'print') requestPrint?.(payload, base + '.pdf', tab.path || null)
    else requestPdfExport(payload, base + '.pdf', tab.path || null)
  }, [resolveExportTab, getPdfSourceForTab, waitForPdfSourceForTab, tRef, requestHtmlExport, requestImageExport, requestPdfExport, requestPrint])

  const exportPathToPdf = useCallback(
    (path) => exportPathAsRendered(path, 'pdf'),
    [exportPathAsRendered]
  )

  const exportPathToHtml = useCallback(
    (path) => exportPathAsRendered(path, 'html'),
    [exportPathAsRendered]
  )

  // 导出图片 (#134): the HTML Studio in image mode.
  const exportPathToImage = useCallback(
    (path) => exportPathAsRendered(path, 'image'),
    [exportPathAsRendered]
  )

  // 打印 (#209): the PDF Studio in print mode.
  const printPath = useCallback(
    (path) => exportPathAsRendered(path, 'print'),
    [exportPathAsRendered]
  )

  const exportPathWithPandoc = useCallback(async (path, format) => {
    const tab = await resolveExportTab(path)
    if (!tab) return
    requestPandocExport({
      markdown: getMarkdownForTab(tab.id),
      format,
      defaultName: tab.title || 'Untitled',
      sourcePath: tab.path || null,
      choice: textDirection.of({ path: tab.path, tabId: tab.id })
    })
  }, [resolveExportTab, getMarkdownForTab, requestPandocExport])

  // --------- auto-reload open files edited by external programs ----------
  const watchedRef = useRef(new Set())
  // A watcher can report one external save more than once (notably on Windows
  // atomic-save editors). Remember the disk version already disclosed so a
  // dirty document gets one actionable warning instead of an alert loop.
  const externalWarningRef = useRef(new Map())

  // Keep a per-file watcher in sync with the set of open file paths.
  useEffect(() => {
    const want = new Set(tabs.map((t) => t.path).filter(Boolean))
    for (const p of want) if (!watchedRef.current.has(p)) window.api.watchFile(p)
    for (const p of watchedRef.current) {
      if (want.has(p)) continue
      window.api.unwatchFile(p)
      externalWarningRef.current.delete(p.replace(/\\/g, '/'))
    }
    watchedRef.current = want
  }, [tabs])

  // Adopt a file another program changed (issue #158: the reader must stay
  // where they were, not jump to the top). A mounted rich editor takes the new
  // Markdown in place — the same replaceMarkdown path a source-mode edit uses,
  // so unchanged blocks keep their DOM and the viewport does not move. A
  // textarea (source mode, plain text, heavy docs) or an unmounted tab is
  // remounted with its caret mapped through the change and its scrollTop.
  const reloadTabFromDisk = useCallback(async (id, path) => {
    commitAllLive() // so the "don't clobber unsaved" check below sees live edits
    let content
    let mtimeMs
    try {
      ({ content, mtimeMs } = await window.api.readFile(path))
    } catch {
      return // file vanished mid-reload; leave the tab as-is
    }
    commitAllLive()
    const current = tabsRef.current.find((t) => t.id === id)
    // Never clobber unsaved work (the user may have typed since it fired).
    if (!current) return
    if (isTabDirty(current)) {
      absorbRef.current?.(id, path)
      return
    }
    const shown = current.content !== content
    adoptDiskContent(id, current, content, mtimeMs)
    if (shown) externalEdits.changed(id)
  }, [commitAllLive, tabsRef, adoptDiskContent])

  // When something was typed last, and whether an input method is composing:
  // a document is not replaced under either.
  const typingRef = useRef({ at: 0, composing: false })
  useEffect(() => {
    const typed = () => { typingRef.current.at = Date.now() }
    const compose = (event) => {
      typingRef.current.at = Date.now()
      typingRef.current.composing = event.type !== 'compositionend'
    }
    const events = [['keydown', typed], ['input', typed], ['compositionstart', compose], ['compositionupdate', compose], ['compositionend', compose]]
    for (const [name, listener] of events) window.addEventListener(name, listener, true)
    return () => { for (const [name, listener] of events) window.removeEventListener(name, listener, true) }
  }, [])

  // The file of a tab with unsaved edits was changed by another program (an
  // agent, the sync). It used to be only announced: the tab kept the old text
  // until it was saved, and auto-save paused (user report 2026-12-26). Edits
  // in different places are now merged in place — the tab stays unsaved, with
  // the disk's text as its new base; the same place is a conflict, as before.
  // → 'merged' | 'conflict' | 'gone'
  const absorbingRef = useRef(new Map())
  const absorbExternalChange = useCallback((id, path) => {
    const running = absorbingRef.current.get(id)
    if (running) return running
    const norm = path.replace(/\\/g, '/')
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    const find = () => tabsRef.current.find((t) => t.id === id && t.path === path)
    const run = async () => {
      for (;;) {
        while (typingRef.current.composing || Date.now() - typingRef.current.at < 800 || writingRef.current.has(norm)) await sleep(150)
        if (!find()) return 'gone'
        const startedAt = Date.now()
        let disk
        try {
          disk = await window.api.readFile(path)
        } catch {
          return 'gone'
        }
        commitAllLive()
        const mine = await (getSettledMarkdownForTab ? getSettledMarkdownForTab(id) : getMarkdownForTab(id))
        if (typingRef.current.composing || typingRef.current.at > startedAt || writingRef.current.has(norm)) continue
        commitAllLive()
        const current = find()
        if (!current) return 'gone'
        // The rich text has no safe source right now (its own warning shows).
        if (typeof mine !== 'string') return 'conflict'
        // Our own save, or the same text again: nothing to take in.
        const merged = disk.content === current.savedContent
          ? { ok: true, text: mine }
          : mergeText(current.savedContent ?? '', mine, disk.content)
        if (!merged.ok) return 'conflict'
        const shown = merged.text !== mine
        adoptDiskContent(id, { ...current, content: mine }, merged.text, disk.mtimeMs, { force: true, saved: disk.content })
        externalWarningRef.current.delete(norm)
        if (shown) externalEdits.changed(id)
        return 'merged'
      }
    }
    const promise = run().finally(() => absorbingRef.current.delete(id))
    absorbingRef.current.set(id, promise)
    return promise
  }, [commitAllLive, tabsRef, adoptDiskContent, getSettledMarkdownForTab, getMarkdownForTab])
  absorbRef.current = absorbExternalChange

  const patchTab = useCallback((id, patch) => {
    const apply = (list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t))
    tabsRef.current = apply(tabsRef.current)
    setTabs(apply)
  }, [setTabs, tabsRef])

  useEffect(() => {
    const byPath = (path) => {
      const norm = (path || '').replace(/\\/g, '/')
      return tabsRef.current.find((t) => (t.path || '').replace(/\\/g, '/') === norm)
    }
    const off = window.api.onFileChanged(async ({ path, mtimeMs }) => {
      // A source textarea can still be inside its debounce window when an
      // external editor saves. Commit it before deciding whether this tab is
      // dirty; otherwise its local change could be mistaken for a clean tab.
      commitAllLive()
      const norm = (path || '').replace(/\\/g, '/')
      const tab = byPath(path)
      if (!tab) return
      // It is there (again).
      if (tab.missingPath && mtimeMs) patchTab(tab.id, { missingPath: null })
      // Ignore the echo from our own save. Only the very same time: a file
      // replaced by an OLDER one (`mv`, `cp -p`, a restored version) is a
      // change too, and was never shown.
      if (tab.mtimeMs && mtimeMs && mtimeMs === tab.mtimeMs) return
      if (isTabDirty(tab) || writingRef.current.has(norm)) {
        if (await absorbExternalChange(tab.id, tab.path) !== 'conflict') return
        const warnedVersion = externalWarningRef.current.get(norm)
        if (warnedVersion === mtimeMs) return
        externalWarningRef.current.set(norm, mtimeMs)
        window.alert(tRef.current('warning.externalChangedUnsaved', { name: tab.title }))
        return
      }
      reloadTabFromDisk(tab.id, tab.path)
    })
    const offMissing = window.api.onFileMissing?.(({ path }) => {
      const tab = byPath(path)
      if (!tab) return
      externalEdits.drop(tab.id)
      patchTab(tab.id, { missingPath: tab.path })
    })
    return () => {
      off?.()
      offMissing?.()
    }
  }, [commitAllLive, reloadTabFromDisk, absorbExternalChange, patchTab, tabsRef, tRef])

  // 打开 in the notice of a file that moved: the tab follows it to `newPath`
  // and shows what is there. Unsaved edits belong to the old text, so then
  // (or when the place is open already) the new file gets its own tab.
  const openMovedFile = useCallback(async (id, newPath) => {
    commitAllLive()
    const tab = tabsRef.current.find((t) => t.id === id)
    if (!tab || !newPath) return
    const norm = newPath.replace(/\\/g, '/')
    const isOpen = tabsRef.current.some((t) => (t.path || '').replace(/\\/g, '/') === norm)
    if (isOpen || isTabDirty(tab)) {
      await openPaths([newPath])
      if (!isTabDirty(tab)) closeTab(id)
      return
    }
    try {
      const own = await window.api.claimPaths?.([newPath])
      // Open in another window, which now shows it.
      if (Array.isArray(own) && !own.includes(newPath)) return
    } catch { /* main unavailable: open here */ }
    retargetTabs(tab.path, newPath)
    await reloadTabFromDisk(id, newPath)
  }, [commitAllLive, tabsRef, openPaths, closeTab, retargetTabs, reloadTabFromDisk])

  return {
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
    ...workspace,
    reloadTabFromDisk
  }
}
