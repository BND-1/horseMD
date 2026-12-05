import { parentPort, workerData } from 'node:worker_threads'
import { startFolderWatch } from './workspace-watch-core.js'

// One folder on this thread's event loop (plain Node: the watcher tests).
// The app runs folders in the watcher process (workspace-watcher-host.js).
startFolderWatch(workerData, (message) => parentPort.postMessage(message))
