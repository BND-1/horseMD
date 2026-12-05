import { EventEmitter } from 'node:events'

// Main's side of the folder watcher process (workspace-watcher-host.js):
// one process for every watched folder, started with the first watch and
// stopped with the last. When it dies (a native abort in a watch, a kill),
// HorseMD keeps running: the process starts again after a pause that grows
// with repeated deaths (1 s … 30 s), every folder is watched again, and each
// folder's tree is refreshed once (`addDir` on the root), since changes made
// while nobody watched were missed. VS Code restarts its watcher process the
// same way.
//
// fork(modulePath) is Electron's utilityProcess.fork; `watch()` returns what
// createWorkspaceWatcher returns (an emitter with close()).
export function createWatchHost({ fork, modulePath, trace = () => {}, now = Date.now, schedule = setTimeout, cancel = clearTimeout }) {
  const watches = new Map()
  let nextId = 1
  let child = null
  let restartTimer = null
  let deaths = []

  const post = (message) => {
    try { child?.postMessage(message) } catch { /* exiting */ }
  }
  const watchMessage = (id, { spec }) => ({ cmd: 'watch', id, ...spec })

  const start = () => {
    const current = fork(modulePath)
    child = current
    current.on('message', (message) => {
      if (child !== current || !message || typeof message !== 'object') return
      if (message.event === 'started') { trace('watch-host-started', { pid: message.pid, folders: watches.size }); return }
      if (message.event === 'host-error') { trace('watch-host-error', { message: message.message }); return }
      const entry = watches.get(message.id)
      if (!entry) return
      if (message.event === 'mode') trace('watch-folder', { native: message.native })
      else if (message.event === 'error') entry.emitter.emit('error', new Error(message.message))
      else if (message.event === 'ready') entry.emitter.emit('ready', message.watched)
      else entry.emitter.emit(message.event, message.path)
    })
    current.on('exit', (code) => {
      if (child !== current) return
      child = null
      trace('watch-host-exited', { code, folders: watches.size })
      if (!watches.size) return
      const at = now()
      deaths = [...deaths.filter((time) => at - time < 10 * 60 * 1000), at]
      const delay = Math.min(30000, 1000 * 2 ** (deaths.length - 1))
      restartTimer = schedule(() => {
        restartTimer = null
        if (child || !watches.size) return
        start()
        // Missed while nobody watched: every tree is read again.
        for (const entry of watches.values()) entry.emitter.emit('addDir', entry.spec.dir)
      }, delay)
    })
    for (const [id, entry] of watches) current.postMessage(watchMessage(id, entry))
  }

  const stop = () => {
    if (restartTimer) cancel(restartTimer)
    restartTimer = null
    const current = child
    child = null
    try { current?.kill() } catch { /* already gone */ }
  }

  return {
    watch(dir, extensions, { native } = {}) {
      const emitter = new EventEmitter()
      const id = nextId++
      const entry = { emitter, spec: { dir, extensions, native } }
      watches.set(id, entry)
      if (child) post(watchMessage(id, entry))
      else if (!restartTimer) start()
      emitter.close = () => {
        if (watches.delete(id)) {
          if (!watches.size) stop()
          else post({ cmd: 'unwatch', id })
        }
        return Promise.resolve()
      }
      return emitter
    },
    get pid() { return child?.pid ?? null },
    stop
  }
}
