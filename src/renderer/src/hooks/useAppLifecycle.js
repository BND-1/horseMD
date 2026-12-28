// App lifecycle: session restore + debounced persistence + close-time flush,
// plus the startup update check, the global toast listener, and first-run
// onboarding. Extracted verbatim in behavior from App.jsx (phase-2, US-4).
//
// `flushSession` is returned because the window-close guard (still in App)
// calls it synchronously before quitting, so a keystroke inside the per-tab
// debounce window isn't lost. `update`/`toast`/`dismissUpdate`/`setToast` feed
// the UpdateToast and transient-toast JSX.
//
// Settings/theme apply-effects stay in App (co-located with the theme action
// callbacks passed to StatusBar); this hook is pure lifecycle.
//
// Options:
//   session        — the loaded session snapshot (loadSession(), stable)
//   tabs/activePath/workspace/theme/customTheme/lang/recents/sidebarOpen/
//   sidebarMode    — read by the persistence effect to build the snapshot
//   openPaths      — used by the restore effect to reopen saved files
//   isMobile       — onboarding sidebar affordance
//   tabsRef        — live tabs mirror (restore adds scratch tabs; flush reads it)
//   setActiveId/setTabs/setSidebarMode/setSidebarOpen/setHome/tRef — restore + onboarding
import { useCallback, useEffect, useRef, useState } from 'react'
import { isTabDirty } from '../lib/tab-state.js'
import { LS, genId, isHeavyDoc, isNewerVersion } from '../paths.js'
import { movedPath } from '../lib/moved-path.js'
import { diskDelay, pendingRestore, sameUntitled, withPendingRestore } from '../lib/session-snapshot.js'
import { HM_TOAST_EVENT } from '../ui.js'
import { welcomeDoc } from '../onboarding.js'
import { DEFAULT_LANG } from '../i18n.jsx'

const ONBOARDED_KEY = 'horsemd.onboarded.v1'
const UPDATE_DISMISS_KEY = 'horsemd.update.dismissed'
// The version that ran last time: a newer one now = an update was installed.
const LAST_VERSION_KEY = 'horsemd.lastVersion'
/* global __APP_VERSION__ */
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : ''

// A secondary window's tabs (tab tear-off) as main persists them in
// userData/windows.json: files by path (re-read at the next start), unsaved
// untitled documents with their text. Nothing else survives a restart.
function secondarySessionTabs(list) {
  const entries = []
  for (const tab of list) {
    if (tab.kind === 'settings') continue
    if (tab.path) entries.push({ path: tab.path, title: tab.title })
    else if (isTabDirty(tab) && (tab.content || '').trim()) {
      entries.push({ path: null, title: tab.title, untitledContent: tab.content })
    }
  }
  return entries
}

export function useAppLifecycle({
  session,
  isSecondary = false,
  tabs,
  activeId = null,
  activePath,
  folderRoots,
  theme,
  customTheme,
  lang,
  recents,
  sidebarOpen,
  sidebarMode,
  paneWidth,
  restoreSession,
  updateMode = 'notify',
  openPaths,
  isMobile,
  tabsRef,
  setActiveId,
  setTabs,
  setSidebarMode,
  setSidebarOpen,
  setHome,
  tRef,
  // Files of the last session on a share that is not connected yet: they stay
  // in the session and open once it is (useSharePlaces.js).
  waitingRef,
  // The one of them that was in front.
  waitingActiveRef,
  onSharesMoved,
  onFilesWaiting
}) {
  const [update, setUpdate] = useState(null)
  // The first-run welcome tab: { id, lang, mobile } (see the language effect).
  const welcomeRef = useRef(null)
  // Update mode 'auto' (#170): the release downloaded quietly, waiting to be
  // installed when HorseMD quits (status-bar item; no prompt).
  const [quietUpdate, setQuietUpdate] = useState(null)
  // Any newer release the start-up check found, also one whose prompt was
  // dismissed: the status bar's update icon (it takes the GitHub icon's
  // place until the update is installed).
  const [availableUpdate, setAvailableUpdate] = useState(null)
  // Transient bottom-center toast (e.g. "Copied"), fired via a `hm:toast` event.
  const [toast, setToast] = useState(null)
  // Latest session snapshot, kept in a ref so the close/flush path can persist it
  // synchronously without waiting on the debounced write.
  const sessionRef = useRef(null)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  // A secondary window the user closed: main drops its saved session; a late
  // pagehide flush must not bring it back.
  const windowSessionStoppedRef = useRef(false)
  const stopWindowSession = useCallback(() => { windowSessionStoppedRef.current = true }, [])
  // What the last session holds that is not in a tab yet, while the restore
  // below runs; null once it is done (or when there is nothing to restore).
  const restoringRef = useRef(isSecondary || restoreSession === false ? null : pendingRestore(session))
  // An untitled document's text exists only in the session, and Chromium
  // holds a localStorage write back — 6 minutes for a 1 MB session that
  // changes often. Have it written to disk soon after the text changed.
  // The same for the workspace's folders: one added just before the computer
  // went down was not in the workspace afterwards.
  const diskRef = useRef({ untitled: [], folders: (folderRoots || []).join('\n'), timer: 0 })
  const keepOnDisk = useCallback((untitled, roots = []) => {
    const disk = diskRef.current
    const folders = roots.join('\n')
    if (sameUntitled(disk.untitled, untitled) && disk.folders === folders) return
    disk.untitled = untitled
    disk.folders = folders
    if (disk.timer || !window.api?.flushStorage) return
    disk.timer = setTimeout(() => {
      disk.timer = 0
      try { window.api.flushStorage() } catch { /* best effort */ }
    }, diskDelay(untitled))
  }, [])
  // Write the latest snapshot now (close / pagehide / debounce all funnel here,
  // so the persisted shape lives in exactly one place).
  const flushSession = useCallback(() => {
    if (isSecondary) {
      // Only the main window writes minimd.session.v1; a secondary window's
      // tabs (and bounds) are kept by main in userData/windows.json.
      if (windowSessionStoppedRef.current || !window.api?.saveWindowSession) return
      try {
        const docs = tabsRef.current.filter((t) => t.kind !== 'settings')
        const entries = secondarySessionTabs(docs)
        const active = docs.find((t) => t.id === activeIdRef.current) || null
        const activeEntry = active ? secondarySessionTabs([active])[0] : null
        const activeIndex = activeEntry
          ? entries.findIndex((e) => (activeEntry.path ? e.path === activeEntry.path : e.untitledContent === activeEntry.untitledContent && e.title === activeEntry.title))
          : -1
        window.api.saveWindowSession({
          tabs: entries,
          activePath: active?.path || null,
          activeIndex: activeIndex >= 0 ? activeIndex : 0,
          openPaths: docs.map((t) => t.path).filter(Boolean)
        })
      } catch {
        /* serialization failure — skip this snapshot */
      }
      return
    }
    if (!sessionRef.current) return
    try {
      // Patch unsaved-scratch content from the live mirror so a close-time write
      // captures edits still inside a tab's debounce window. (commitAllLive, run
      // before this on the close path, already synced tabsRef.current.)
      const untitled = tabsRef.current
        .filter((t) => t.kind !== 'settings' && !t.path && isTabDirty(t) && (t.content || '').trim())
        .map((t) => ({ title: t.title, content: t.content }))
      // The open files too: right after the restore the last render's list
      // can still miss some.
      const openPaths = tabsRef.current.map((t) => t.path).filter(Boolean)
      const snapshot = withPendingRestore({ ...sessionRef.current, openPaths, untitled }, restoringRef.current)
      const waiting = (waitingRef?.current || []).filter((path) => !snapshot.openPaths.includes(path))
      if (waiting.length) {
        snapshot.openPaths = [...snapshot.openPaths, ...waiting]
        snapshot.activePath ||= waitingActiveRef.current
      }
      localStorage.setItem(LS, JSON.stringify(snapshot))
      keepOnDisk(snapshot.untitled, snapshot.folderRoots)
    } catch {
      /* quota / serialization failure — skip this snapshot */
    }
  }, [tabsRef, isSecondary, keepOnDisk, waitingRef, waitingActiveRef])

  // Register the launch-file listener before the restore effect below calls
  // appReady(). Main delivers queued argv/open-file paths immediately on that
  // signal, so registering this in the later global menu hook races on empty
  // sessions and can leave a file launch stuck on the welcome document.
  useEffect(() => {
    return window.api.onOpenPaths((paths) => openPaths(paths))
  }, [openPaths])

  // Restore session tabs on first mount. A secondary window gets its tabs from
  // main instead (App: takeInitialTabs).
  useEffect(() => {
    if (isSecondary) return
    const paths = restoreSession === false ? [] : (session.openPaths || []).filter(Boolean)
    const untitled = restoreSession === false
      ? []
      : (session.untitled || []).filter((u) => u && (u.content || '').trim())
    // Recreate unsaved scratch tabs (no path) from the last session.
    const addUntitled = () => {
      if (!untitled.length) return null
      const created = untitled.map((u) => ({
        id: genId(),
        path: null,
        title: u.title || tRef.current('tab.untitled'),
        content: u.content,
        // No prior save, so the baseline is empty → the tab shows as unsaved.
        savedContent: '',
        mtimeMs: null,
        reloadNonce: 0,
        heavy: isHeavyDoc(u.content)
      }))
      tabsRef.current = [...tabsRef.current, ...created]
      setTabs((prev) => [...prev, ...created])
      return created
    }
    // Restore silently: skip files that were deleted/moved since last session
    // without popping an error for each one.
    if (paths.length) {
      let activePath = session.activePath
      // A share can be somewhere else than last time, or not connected yet.
      const reachable = async () => {
        const places = await window.api.checkPlaces?.({ roots: folderRoots, files: paths }).catch(() => null)
        if (!places) return paths
        waitingRef.current = paths.filter((path) => places.away.includes(path))
        for (const { from, to } of places.moved) onSharesMoved(from, to)
        const at = (path) => places.moved.reduce((now, { from, to }) => (now === path ? movedPath(path, from, to) : now), path)
        activePath = activePath && at(activePath)
        return paths.filter((path) => !places.away.includes(path)).map(at)
      }
      reachable().then((there) => openPaths(there, true)).catch(() => {}).then(() => {
        addUntitled()
        restoringRef.current = null
        if (waitingRef?.current.length) {
          waitingActiveRef.current = activePath
          onFilesWaiting()
        }
        if (activePath) {
          setTabs((prev) => {
            const t = prev.find((x) => x.path === activePath)
            if (t) setActiveId(t.id)
            return prev
          })
        }
        // Restore done — tell main to deliver any argv / open-file queued at
        // launch LAST, so the freshly opened file wins active tab over the
        // restored session (#36).
        window.api.appReady?.()
      })
    } else {
      const created = addUntitled()
      restoringRef.current = null
      if (created && created.length) setActiveId(created[0].id)
      window.api.appReady?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --------------------------- persistence -------------------------
  // Secondary window: report its tabs to main (debounced like the session).
  useEffect(() => {
    if (!isSecondary) return undefined
    const id = setTimeout(flushSession, 400)
    return () => clearTimeout(id)
  }, [isSecondary, tabs, activeId, flushSession])

  // Main window: tell main which files it holds, so a file opened again from
  // Finder / Explorer is routed to the window that already has it.
  const mainOpenPathsKey = isSecondary ? '' : tabs.map((t) => t.path).filter(Boolean).join('\n')
  useEffect(() => {
    if (isSecondary) return
    window.api.saveWindowSession?.({ openPaths: mainOpenPathsKey ? mainOpenPathsKey.split('\n') : [] })
  }, [isSecondary, mainOpenPathsKey])

  useEffect(() => {
    if (isSecondary) return undefined
    const data = {
      folderRoots,
      theme,
      customTheme,
      lang,
      recents,
      sidebarOpen,
      sidebarMode,
      paneWidth,
      openPaths: tabs.map((t) => t.path).filter(Boolean),
      // Persist unsaved scratch/new tabs (no path, with edited content) so they
      // survive a restart — closing the app no longer silently loses them. Only
      // dirty tabs are stored, so the untouched welcome doc / empty new tabs
      // don't keep coming back. Saved files are reopened from disk instead.
      untitled: tabs
        .filter((t) => t.kind !== 'settings' && !t.path && isTabDirty(t) && (t.content || '').trim())
        .map((t) => ({ title: t.title, content: t.content })),
      activePath
    }
    sessionRef.current = data
    // Debounce the write: this effect runs on every keystroke (tabs/content
    // change), and JSON.stringify-ing the whole session — including the full
    // text of large unsaved scratch docs — plus a synchronous localStorage write
    // on every keypress is enough to make typing in big documents stutter. Wait
    // for a brief pause, then write once. The close path flushes the last edit.
    const id = setTimeout(flushSession, 400)
    return () => clearTimeout(id)
  }, [isSecondary, folderRoots, theme, customTheme, lang, recents, sidebarOpen, sidebarMode, paneWidth, tabs, activePath, flushSession])

  // Flush the pending session snapshot immediately when the window is closing,
  // so the debounce above never drops the user's last few keystrokes.
  useEffect(() => {
    window.addEventListener('pagehide', flushSession)
    window.addEventListener('beforeunload', flushSession)
    return () => {
      window.removeEventListener('pagehide', flushSession)
      window.removeEventListener('beforeunload', flushSession)
    }
  }, [flushSession])

  // ------------------------- update check ---------------------------
  // At start-up, by Settings › 关于 › 更新方式 (#170): 'notify' prompts
  // (a version closed with ✕ stays quiet), 'auto' downloads an installable
  // release without a prompt — main installs it when HorseMD quits; a
  // release that cannot be installed that way (Linux, a read-only macOS
  // bundle) or a failed download falls back to the prompt — and 'manual'
  // checks nothing. Read once: a changed mode applies from the next start.
  useEffect(() => {
    // Update check, 已更新到 and the update prompt belong to the main window.
    if (isSecondary) return undefined
    let alive = true
    let timer = null
    // Installed since the last run (an update): say so briefly.
    try {
      const last = localStorage.getItem(LAST_VERSION_KEY)
      if (APP_VERSION) localStorage.setItem(LAST_VERSION_KEY, APP_VERSION)
      if (last && APP_VERSION && isNewerVersion(APP_VERSION, last)) {
        timer = setTimeout(() => {
          window.dispatchEvent(new CustomEvent(HM_TOAST_EVENT, { detail: { msg: tRef.current('update.updatedTo', { v: APP_VERSION }), duration: 5000 } }))
        }, 1200)
      }
    } catch { /* storage unavailable */ }
    if (updateMode === 'manual') return () => { alive = false; clearTimeout(timer) }
    window.api.checkUpdate?.().then(async (r) => {
      if (!alive || !r?.ok || !r.latest || !isNewerVersion(r.latest, r.current)) return
      const info = { latest: r.latest, current: r.current, url: r.url, notes: r.notes, name: r.name, download: r.download || null }
      setAvailableUpdate(info)
      if (updateMode === 'auto' && r.download?.mode === 'install' && window.api.updateDownload) {
        const state = await window.api.updateDownload().catch(() => null)
        if (!alive) return
        if (state?.status === 'ready' && state.version === r.latest) {
          setQuietUpdate(info)
          return
        }
      }
      if (r.latest !== localStorage.getItem(UPDATE_DISMISS_KEY)) setUpdate(info)
    }).catch(() => {})
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Lightweight transient toast (copy feedback, etc.). Any component can fire one
  // via `fireToast(msg)` from ui.js.
  useEffect(() => {
    let timer = null
    const onToast = (e) => {
      const d = e?.detail
      const msg = typeof d === 'string' ? d : d?.msg
      const sticky = typeof d === 'object' && !!d?.sticky
      const duration = typeof d === 'object' ? d?.duration : undefined
      if (!msg) return
      const action = sticky && typeof d?.action?.run === 'function' && d.action.label ? d.action : null
      setToast({ msg, key: Date.now() + Math.random(), sticky, action })
      clearTimeout(timer)
      // duration wins; otherwise sticky stays until ✕, plain toasts hide quickly.
      const ms = duration || (sticky ? 0 : 1600)
      if (ms) timer = setTimeout(() => setToast(null), ms)
    }
    window.addEventListener(HM_TOAST_EVENT, onToast)
    return () => {
      window.removeEventListener(HM_TOAST_EVENT, onToast)
      clearTimeout(timer)
    }
  }, [])

  const dismissUpdate = useCallback(() => {
    setUpdate((u) => {
      if (u) localStorage.setItem(UPDATE_DISMISS_KEY, u.latest)
      return null
    })
  }, [])

  // ------------------------- first-run onboarding ------------------
  useEffect(() => {
    if (isSecondary) return
    if (localStorage.getItem(ONBOARDED_KEY)) return
    localStorage.setItem(ONBOARDED_KEY, '1')
    // Only greet on a genuinely fresh start (no restored session — neither saved
    // files nor unsaved scratch tabs).
    if (
      restoreSession !== false &&
      ((session.openPaths || []).filter(Boolean).length || (session.untitled || []).length)
    ) return
    const docLang = session.lang || DEFAULT_LANG
    const doc = welcomeDoc(docLang, { mobile: isMobile })
    const id = genId()
    welcomeRef.current = { id, lang: docLang, mobile: !!isMobile }
    setTabs((prev) => [
      ...prev,
      { id, path: null, title: doc.title, content: doc.content, savedContent: doc.content, mtimeMs: null, reloadNonce: 0 }
    ])
    setActiveId(id)
    // Land on the Outline (导航条) so the welcome doc's heading hierarchy is
    // visible right away — the doc is written with a clear H1→H2→H3 structure
    // to demo the outline (click-to-jump + cursor-follow).
    setHome(false)
    setSidebarMode('outline')
    if (!isMobile) setSidebarOpen(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The welcome document follows the interface language while it is
  // untouched (App Store report 2026-12-05: a phone whose system language is
  // Chinese, switched to English, kept the Chinese welcome document). Edited
  // or saved, it is the user's text and stays as it is.
  useEffect(() => {
    const welcome = welcomeRef.current
    if (!welcome || welcome.lang === lang) return
    const before = welcomeDoc(welcome.lang, { mobile: welcome.mobile }).content
    const next = welcomeDoc(lang, { mobile: welcome.mobile })
    welcome.lang = lang
    setTabs((prev) => prev.map((tab) => (
      tab.id === welcome.id && !tab.path && !isTabDirty(tab) && tab.content === before
        ? { ...tab, title: next.title, content: next.content, savedContent: next.content, reloadNonce: (tab.reloadNonce || 0) + 1 }
        : tab
    )))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang])

  // Hide without remembering the version as dismissed (a download keeps
  // running) / show again (download finished, or started from Settings).
  const hideUpdate = useCallback(() => setUpdate(null), [])
  const showUpdate = useCallback((info) => { if (info?.latest) setUpdate(info) }, [])

  return { update, quietUpdate, availableUpdate, dismissUpdate, hideUpdate, showUpdate, toast, setToast, flushSession, stopWindowSession }
}
