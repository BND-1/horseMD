// The folder watcher process (Electron utilityProcess; VS Code runs its file
// watcher the same way). Every workspace / 云空间 folder is watched here, so
// a native crash in a watch (libuv calls abort() on some kqueue / FSEvents
// failures — Air 2026-12-05) ends this process, not HorseMD: main starts it
// again (workspace-watch-host.js).
//   in:  { cmd: 'watch', id, dir, extensions, native } | { cmd: 'unwatch', id }
//   out: { id, event, path | watched | message } | { event: 'started', pid }
import { startFolderWatch } from './workspace-watch-core.js'

const port = process.parentPort
const watches = new Map()
const post = (message) => {
  try { port.postMessage(message) } catch { /* parent gone */ }
}

// A JavaScript error in one folder's watch must not stop the others.
process.on('uncaughtException', (error) => post({ event: 'host-error', message: error?.message || String(error) }))
process.on('unhandledRejection', (reason) => post({ event: 'host-error', message: reason?.message || String(reason) }))

port.on('message', ({ data }) => {
  if (!data || typeof data !== 'object') return
  if (data.cmd === 'watch' && !watches.has(data.id)) {
    try {
      const watch = startFolderWatch(data, (message) => post({ id: data.id, ...message }))
      watches.set(data.id, watch)
      post({ id: data.id, event: 'mode', native: watch.native })
    } catch (error) {
      post({ id: data.id, event: 'error', message: error?.message || String(error) })
    }
  } else if (data.cmd === 'unwatch') {
    const watch = watches.get(data.id)
    watches.delete(data.id)
    Promise.resolve(watch?.close()).catch(() => {})
  }
})

post({ event: 'started', pid: process.pid })
