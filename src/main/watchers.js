import fs from 'node:fs/promises'
import chokidar from 'chokidar'
import { createWorkspaceWatcher } from './workspace-watcher.js'
import { DEFAULT_WATCH_EXTENSIONS, isRestrictedWatchRoot, workspaceWatchOptions } from './workspace-watch-policy.js'
import { volumeAway } from './moved-file.js'
import { lookUpAgain, networkVolumes, watchNetworkFile } from './network-volume.js'

export { isAbsoluteWatchPath, isRestrictedWatchRoot } from './workspace-watch-policy.js'

export function registerWatcherIpc(ipcMain, {
  sendToRenderer,
  watcherFactory,
  markdownExtensions = DEFAULT_WATCH_EXTENSIONS,
  // The app: the watcher process (workspace-watch-host.js). Tests without
  // Electron: a worker thread per folder.
  folderWatcher = createWorkspaceWatcher,
  // An open file on a network share is polled by watchNetworkFile (a fresh
  // look-up before every stat, see network-volume.js); any other by chokidar.
  isNetworkPath = networkVolumes.isNetworkPath,
  networkFileWatcher = watchNetworkFile,
  lookUp = lookUpAgain,
  // A file is reported missing once it stayed away this long: a program that
  // saves by delete + write, or moves it aside first, is not a missing file.
  missingMs = 1500,
  isVolumeAway = volumeAway
}) {
  const folderWatchers = new Map()
  const fileWatchers = new Map()
  const fileWatcherFactory = watcherFactory || chokidar

  // A folder can be watched for several owners — the workspace and 云空间
  // (same folder in both trees). It closes when the last owner stops, so
  // taking a folder out of the workspace never leaves a gap in which a new
  // file goes unnoticed. Owners are names, not counts: a reloaded renderer
  // starting again for the same owner is a no-op, as before.
  ipcMain.handle('watch:start', async (_event, dir, owner = 'workspace') => {
    const existing = folderWatchers.get(dir)
    if (existing) {
      existing.owners.add(String(owner))
      return true
    }
    if (isRestrictedWatchRoot(dir)) return false

    const watcher = watcherFactory
      ? watcherFactory.watch(dir, workspaceWatchOptions(markdownExtensions))
      : folderWatcher(dir, markdownExtensions)
    const entry = { watcher, timer: null, owners: new Set([String(owner)]) }
    watcher.on('error', (error) => console.error('watch:start error (ignored):', error?.message || error))
    const ping = () => {
      clearTimeout(entry.timer)
      entry.timer = setTimeout(() => sendToRenderer('watch:changed', dir), 120)
    }
    watcher.on('add', ping).on('unlink', ping).on('addDir', ping).on('unlinkDir', ping)
    folderWatchers.set(dir, entry)
    return true
  })

  ipcMain.handle('watch:stop', async (_event, dir, owner = 'workspace') => {
    const entry = folderWatchers.get(dir)
    if (entry) {
      entry.owners.delete(String(owner))
      if (entry.owners.size) return true
      folderWatchers.delete(dir)
      clearTimeout(entry.timer)
      await entry.watcher.close()
    }
    return true
  })

  // One polling watcher per file, shared by every window that has it open
  // (multi-window: the same file can be watched by the main window and a
  // secondary window for a moment while a tab moves). Owners are webContents
  // ids — watching twice from one window is a no-op and one unwatch stops it,
  // as before. `file:changed` goes to each owner; a window that goes away
  // drops its watches. A call without a sender (tests) is owner 0 and is
  // answered through sendToRenderer.
  const trackedSenders = new WeakSet()
  const ownerOf = (event) => {
    const sender = event?.sender
    return sender && typeof sender.id === 'number' ? { key: sender.id, sender } : { key: 0, sender: null }
  }
  const closeFileWatcher = (path, entry) => {
    entry.closed = true
    clearTimeout(entry.timer)
    clearTimeout(entry.missingTimer)
    if (fileWatchers.get(path) === entry) fileWatchers.delete(path)
    // Its watcher may not exist yet (still asking whether it is on a share).
    return Promise.resolve(entry.watcher?.close()).catch(() => {})
  }
  const dropOwner = (key) => {
    for (const [path, entry] of [...fileWatchers]) {
      if (!entry.owners.delete(key)) continue
      if (!entry.owners.size) void closeFileWatcher(path, entry)
    }
  }
  const trackSender = (sender) => {
    if (!sender || typeof sender.once !== 'function' || trackedSenders.has(sender)) return
    trackedSenders.add(sender)
    const key = sender.id
    sender.once('destroyed', () => dropOwner(key))
  }
  const deliver = (sender, channel, payload) => {
    if (!sender) {
      sendToRenderer(channel, payload)
      return
    }
    try {
      if (!sender.isDestroyed()) sender.send(channel, payload)
    } catch {
      /* window closing */
    }
  }

  ipcMain.handle('watch:file', async (event, path) => {
    const { key, sender } = ownerOf(event)
    trackSender(sender)
    const existing = fileWatchers.get(path)
    if (existing) {
      existing.owners.set(key, sender)
      if (existing.missing) deliver(sender, 'file:missing', { path })
      return true
    }
    // In the map before the first await, so a second call shares it.
    const entry = { watcher: null, timer: null, missingTimer: null, missing: false, restart: false, closed: false, network: false, owners: new Map([[key, sender]]) }
    fileWatchers.set(path, entry)
    try {
      entry.network = await isNetworkPath(path)
    } catch {
      entry.network = false
    }
    if (entry.closed) return true
    const notify = () => {
      clearTimeout(entry.timer)
      entry.timer = setTimeout(async () => {
        let mtimeMs = 0
        try {
          if (entry.network) await lookUp(path)
          mtimeMs = (await fs.stat(path)).mtimeMs
        } catch {
          /* file may have been removed */
        }
        // Windows are told it is there: gone again is said again.
        if (mtimeMs) entry.missing = false
        for (const owner of entry.owners.values()) deliver(owner, 'file:changed', { path, mtimeMs })
      }, 80)
    }
    // The file is gone (deleted, renamed or moved by another program): said
    // once it stayed away `missingMs`, then looked for until it is back.
    const there = async () => {
      try {
        if (entry.network) await lookUp(path)
        await fs.stat(path)
        return true
      } catch (error) {
        return error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? false : null
      }
    }
    // `tell`: a file that is there is reported as changed (it was away). A
    // polling watcher that just started has not looked yet and misses a file
    // that goes in that moment, so each start is followed by one look.
    const lookForIt = (tell = true) => {
      clearTimeout(entry.missingTimer)
      entry.missingTimer = setTimeout(async () => {
        const found = await there()
        if (entry.closed) return
        if (found) {
          if (tell) notify()
          entry.missing = false
          if (entry.restart) {
            entry.restart = false
            // A polling watcher does not always pick a returned file up.
            if (!entry.network) {
              const old = entry.watcher
              start()
              lookForIt()
              void Promise.resolve(old?.close()).catch(() => {})
            }
          }
          return
        }
        if (found === false && !entry.missing && !(await isVolumeAway(path))) {
          if (entry.closed) return
          entry.missing = true
          entry.restart = true
          for (const owner of entry.owners.values()) deliver(owner, 'file:missing', { path })
        }
        lookForIt()
      }, missingMs)
      entry.missingTimer.unref?.()
    }
    const start = () => {
      const watcher = entry.network
        ? networkFileWatcher(path)
        : fileWatcherFactory.watch(path, {
          ignoreInitial: true,
          usePolling: true,
          interval: 1000,
          binaryInterval: 1200,
          awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 }
        })
      entry.watcher = watcher
      watcher.on('change', notify).on('add', notify).on('unlink', () => lookForIt())
      watcher.on('error', (error) => console.error('watch:file error (ignored):', error?.message || error))
    }
    start()
    lookForIt(false)
    return true
  })

  ipcMain.handle('watch:unfile', async (event, path) => {
    const entry = fileWatchers.get(path)
    if (entry) {
      entry.owners.delete(ownerOf(event).key)
      if (!entry.owners.size) await closeFileWatcher(path, entry)
    }
    return true
  })
}
