import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { announceSyncChanged, onSyncChangedElsewhere } from '../lib/settings-window-channel.js'

// Local sync-workspace registration is deliberately separate from useWorkspace:
// the latter owns visible multi-root file trees and watchers, while this hook
// owns only the folders a user explicitly opted into for future cloud sync.
// getDirtyPaths(): absolute paths of files open with unsaved edits; every run
// passes them so the sync never downloads over / deletes them (the save that
// follows would overwrite the other device's version — docs/cloud-sync-review.md R1).
// `libraryRoot` (phones): the app's own folder, the only one that syncs in
// phase 1 — 添加要同步的文件夹 enables it instead of opening a folder picker,
// and it is always in the workspace already (useWorkspace withLibrary).
export function useSyncWorkspaces({ folderRoots, addFolder, getDirtyPaths = null, libraryRoot = null }) {
  const supported = window.api.capabilities?.cloudSync !== false
  const [registered, setRegistered] = useState([])
  const [connections, setConnections] = useState([])
  // HorseMD 同步 is offered only where the service says so (test builds, tests,
  // a device already logged in): public releases hide it.
  const [officialEnabled, setOfficialEnabled] = useState(false)
  const [loading, setLoading] = useState(supported)
  const [busyRoot, setBusyRootState] = useState(null)
  // The folder of a running automatic sync. Until it has something to do it is
  // a check (every few minutes, whenever the window comes back) and nothing is
  // shown for it: `activeRoot` below is what the UI calls syncing.
  const [checkingRoot, setCheckingRoot] = useState(null)
  // Mirrors busyRoot synchronously (isBusy): automatic sync checks it right
  // after awaiting a run, before React has re-rendered.
  const busyRootRef = useRef(null)
  const setBusyRoot = useCallback((value) => {
    busyRootRef.current = typeof value === 'function' ? value(busyRootRef.current) : value
    setBusyRootState(busyRootRef.current)
  }, [])
  const isBusy = useCallback(() => Boolean(busyRootRef.current) || runningRef.current.size > 0, [])
  // Live progress of the running sync: { rootPath, completed, total, waiting }.
  // `waiting` is set while the cloud service throttles uploads.
  const [progress, setProgress] = useState(null)
  // Folders whose sync this window started and is still awaiting (#161):
  // a second start is refused here, and only the call that started a sync
  // clears its busy state — a refused call used to clear it while the first
  // sync kept running, so the page showed "done" and invited another click.
  // key → { automatic, finished }
  const runningRef = useRef(new Map())
  const keyOf = (rootPath) => String(rootPath || '').replace(/[\\/]+$/, '').toLowerCase()

  // A window opened while a sync runs (macOS keeps the app alive with no
  // window) shows it as running; its progress still arrives here.
  useEffect(() => {
    let cancelled = false
    window.api.syncStatus?.().then((status) => {
      const rootPath = status?.running?.[0]
      if (cancelled || !rootPath || runningRef.current.size) return
      setCheckingRoot(status.checking?.includes(rootPath) ? rootPath : null)
      setBusyRoot(rootPath)
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  useEffect(() => window.api.onSyncProgress?.((event) => {
    if (!event?.rootPath) return
    // Progress goes to every window (main/sync-service.js): a run another
    // window started (the settings window, the main window's automatic sync)
    // is busy here too, so this window does not start the same folder.
    if (event.started) {
      if (!runningRef.current.has(keyOf(event.rootPath))) {
        setCheckingRoot(event.automatic ? event.rootPath : null)
        setBusyRoot(event.rootPath)
      }
      return
    }
    if (event.done) {
      setProgress(null)
      // A sync started by an earlier window has no awaiting call here.
      if (!runningRef.current.has(keyOf(event.rootPath))) {
        setBusyRoot((current) => (keyOf(current) === keyOf(event.rootPath) ? null : current))
      }
      return
    }
    setProgress((current) => {
      const base = current?.rootPath === event.rootPath ? current : { rootPath: event.rootPath, completed: 0, total: 0, waiting: null, paused: false, stopping: false }
      if (event.control) {
        const paused = event.control.paused ?? (event.control.stopping ? false : base.paused)
        return {
          ...base,
          paused,
          // Requested → holding once the file in flight has finished.
          holding: paused ? (event.control.holding ?? base.holding ?? false) : false,
          stopping: event.control.stopping === true || base.stopping
        }
      }
      if (event.throttle) {
        const { locked, resumed, resumeAt, waitedMs } = event.throttle
        if (resumed) return { ...base, waiting: null }
        return locked ? { ...base, waiting: { resumeAt, waitedMs, receivedAt: Date.now() } } : base
      }
      return { ...base, completed: event.completed ?? base.completed, total: event.total ?? base.total, waiting: null }
    })
  }), [])

  const refresh = useCallback(async () => {
    if (!supported || !window.api.syncListWorkspaces) {
      setRegistered([])
      setLoading(false)
      return []
    }
    try {
      const [entries, connectionItems, official] = await Promise.all([
        window.api.syncListWorkspaces(),
        window.api.syncListConnections?.() || [],
        Promise.resolve(window.api.syncOfficialEnabled?.()).catch(() => false)
      ])
      setRegistered(Array.isArray(entries) ? entries : [])
      setConnections(Array.isArray(connectionItems) ? connectionItems : [])
      setOfficialEnabled(official === true)
      return entries
    } finally {
      setLoading(false)
    }
  }, [supported])

  useEffect(() => {
    refresh().catch(() => setLoading(false))
  }, [refresh])
  // Another window (the settings window, the main window) added / removed a
  // folder or a connection: list them again. Changes made here are announced.
  useEffect(() => onSyncChangedElsewhere(() => { refresh().catch(() => {}) }), [refresh])
  const refreshShared = useCallback(async () => {
    const entries = await refresh()
    announceSyncChanged()
    return entries
  }, [refresh])

  const enableFolder = useCallback(async (rootPath) => {
    if (!supported || !window.api.syncAdoptWorkspace) throw new Error('当前平台暂不支持云同步。')
    const entry = await window.api.syncAdoptWorkspace(rootPath)
    if (!libraryRoot || rootPath !== libraryRoot) addFolder(rootPath)
    await refreshShared()
    return entry
  }, [addFolder, refreshShared, supported, libraryRoot])

  const addSyncFolder = useCallback(async () => {
    if (libraryRoot) return enableFolder(libraryRoot)
    const rootPath = await window.api.openFolder()
    if (!rootPath) return null
    return enableFolder(rootPath)
  }, [enableFolder, libraryRoot])

  const removeFolder = useCallback(async (rootPath) => {
    if (!supported || !window.api.syncRemoveWorkspace) return false
    await window.api.syncRemoveWorkspace(rootPath)
    await refreshShared()
    return true
  }, [refreshShared, supported])

  const addWebDavConnection = useCallback(async (config) => {
    const connection = await window.api.syncAddWebDavConnection(config)
    await refreshShared()
    return connection
  }, [refreshShared])

  const addS3Connection = useCallback(async (config) => {
    const connection = await window.api.syncAddS3Connection(config)
    await refreshShared()
    return connection
  }, [refreshShared])

  // HorseMD 同步: a code by mail, then the code → a connection.
  const startOfficialLogin = useMemo(() => (officialEnabled && window.api?.syncStartOfficialLogin
    ? (config) => window.api.syncStartOfficialLogin(config)
    : null), [officialEnabled])
  const addOfficialConnection = useMemo(() => (officialEnabled && window.api?.syncAddOfficialConnection
    ? async (config) => {
      const connection = await window.api.syncAddOfficialConnection(config)
      await refreshShared()
      return connection
    }
    : null), [refreshShared, officialEnabled])
  const officialAccount = useMemo(() => (window.api?.syncOfficialAccount
    ? (connectionId) => window.api.syncOfficialAccount(connectionId)
    : null), [])

  const updateConnection = useCallback(async (connectionId, config) => {
    if (!window.api.syncUpdateConnection) throw new Error('当前平台暂不支持云同步。')
    const connection = await window.api.syncUpdateConnection(connectionId, config)
    await refreshShared()
    return connection
  }, [refreshShared])

  const removeConnection = useCallback(async (connectionId) => {
    const removed = await window.api.syncRemoveConnection(connectionId)
    await refreshShared()
    return removed
  }, [refreshShared])

  const testConnection = useCallback(async (connectionId) => {
    if (!window.api.syncTestConnection) throw new Error('当前平台暂不支持云同步。')
    return window.api.syncTestConnection(connectionId)
  }, [])

  // options.encryption: { password } (end-to-end encrypted).
  const bindConnection = useCallback(async (rootPath, connectionId, options = undefined) => {
    setBusyRoot(rootPath)
    try {
      const entry = await window.api.syncBindWorkspaceConnection(rootPath, connectionId, options)
      await refreshShared()
      return entry
    } finally {
      setBusyRoot(null)
    }
  }, [refreshShared])

  const preview = useCallback(async (rootPath, strategy = 'merge') => window.api.syncPreview(rootPath, strategy), [])
  const listRemoteWorkspaces = useCallback(
    async (connectionId) => window.api.syncListRemoteWorkspaces(connectionId),
    []
  )
  const joinWorkspace = useCallback(async (rootPath, connectionId, workspaceId, options = undefined) => {
    setBusyRoot(rootPath)
    try {
      const entry = await window.api.syncJoinWorkspace(rootPath, connectionId, workspaceId, options)
      await refreshShared()
      return entry
    } finally {
      setBusyRoot(null)
    }
  }, [refreshShared])
  // A locked encrypted folder (preview status / run reason 'e2ee-…').
  const unlockEncryption = useCallback(async (rootPath, password) => {
    if (!window.api.syncUnlockWorkspace) throw new Error('当前平台暂不支持加密同步。')
    const entry = await window.api.syncUnlockWorkspace(rootPath, password)
    await refreshShared()
    return entry
  }, [refreshShared])
  const changeEncryptionPassword = useCallback(async (rootPath, oldPassword, newPassword) => {
    if (!window.api.syncChangeEncryptionPassword) throw new Error('当前平台暂不支持加密同步。')
    return window.api.syncChangeEncryptionPassword(rootPath, oldPassword, newPassword)
  }, [])
  // options.automatic: automatic sync (hooks/useAutoSync.js) — main re-plans
  // right before running; nothing to do → { idle }; an emptied cloud or a
  // mass deletion → { needsConfirmation, reason } with nothing run.
  const run = useCallback(async (rootPath, strategy = 'merge', options = undefined) => {
    const key = keyOf(rootPath)
    const automatic = options?.automatic === true
    // The user's own sync during an automatic check: shown as running now,
    // started as soon as the check is over (main does the same across windows).
    while (!automatic && runningRef.current.get(key)?.automatic) {
      setCheckingRoot(null)
      await runningRef.current.get(key).finished
    }
    if (runningRef.current.has(key)) throw new Error('这个文件夹正在同步，请等它完成，或先点「停止」。')
    let finish
    runningRef.current.set(key, { automatic, finished: new Promise((resolve) => { finish = resolve }) })
    setCheckingRoot(automatic ? rootPath : null)
    setBusyRoot(rootPath)
    try {
      const dirtyPaths = getDirtyPaths?.() || []
      return await window.api.syncRun(rootPath, strategy, dirtyPaths.length ? { ...(options || {}), dirtyPaths } : options)
    } finally {
      runningRef.current.delete(key)
      setBusyRoot((current) => (keyOf(current) === key ? null : current))
      setProgress((current) => (keyOf(current?.rootPath) === key ? null : current))
      finish()
    }
  }, [getDirtyPaths])

  // The folder whose sync is worth showing: one the user started, or an
  // automatic one that transfers, deletes or waits for the cloud.
  const doing = progress?.total > 0 || progress?.waiting || progress?.paused || progress?.stopping
  const activeRoot = busyRoot && (doing || keyOf(checkingRoot) !== keyOf(busyRoot)) ? busyRoot : null

  // 'pause' | 'resume' | 'stop' for the running sync of `rootPath`.
  const controlSync = useCallback(async (rootPath, action) => window.api.syncControl?.(rootPath, action), [])

  const registeredByPath = useMemo(
    () => new Map(registered.map((entry) => [entry.rootPath.replace(/[\\/]+$/, '').toLowerCase(), entry])),
    [registered]
  )

  return {
    supported,
    loading,
    registered,
    connections,
    busyRoot,
    activeRoot,
    isBusy,
    progress,
    controlSync,
    registeredByPath,
    refresh,
    enableFolder,
    addSyncFolder,
    removeFolder,
    addWebDavConnection,
    addS3Connection,
    startOfficialLogin,
    addOfficialConnection,
    officialAccount,
    updateConnection,
    removeConnection,
    testConnection,
    bindConnection,
    preview,
    listRemoteWorkspaces,
    joinWorkspace,
    unlockEncryption,
    changeEncryptionPassword,
    run
  }
}
