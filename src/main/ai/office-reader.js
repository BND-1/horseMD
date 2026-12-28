// Reads one Office document in a thread of its own: 100 000 rows take 1.6 s,
// and every window would stand still for as long.
import fs from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'
import { officeText } from './office-text.js'

const read = async () => officeText(fs.readFileSync(workerData.path), workerData.path)
read().catch((error) => ({ error: error?.code || 'unreadable' })).then((result) => parentPort.postMessage(result))
