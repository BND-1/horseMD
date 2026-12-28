// An Office document as text, read in a thread (office-reader.js). It is read
// when it is attached and again when the question goes: the last ones are kept.
import { Worker } from 'node:worker_threads'

const MAX_MS = 60_000
const MAX_CHARS = 1_000_000
const KEPT = 6
const kept = new Map() // path → { state, read }
// Source tests load .js; the build has it beside index.cjs, unpacked.
const built = import.meta.url.endsWith('.cjs')
const readerUrl = () => {
  const { href } = new URL(built ? (/\/chunks\/[^/]+$/.test(import.meta.url) ? '../office-reader.cjs' : './office-reader.cjs') : './office-reader.js', import.meta.url)
  return new URL(href.replace('/app.asar/', '/app.asar.unpacked/'))
}

const inThread = (path) => new Promise((resolve) => {
  const worker = new Worker(readerUrl(), { workerData: { path }, stdout: true, stderr: true, resourceLimits: { maxOldGenerationSizeMb: 2048 } })
  const end = (read) => { clearTimeout(timer); resolve(read); worker.terminate() }
  const timer = setTimeout(end, MAX_MS, { error: 'too-big' })
  worker.once('message', end)
  worker.once('error', (error) => end({ error: error?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'too-big' : 'unreadable' }))
  worker.once('exit', () => end({ error: 'unreadable' }))
})

// → { text, pages, sheets, cut } or { error }
export async function readOffice(path, stat) {
  const state = `${stat.size}-${stat.mtimeMs}`
  if (kept.get(path)?.state === state) return kept.get(path).read
  const read = await inThread(path)
  if (read.text?.length > MAX_CHARS) Object.assign(read, { text: read.text.slice(0, MAX_CHARS), cut: true })
  if (!read.error) {
    kept.delete(path)
    kept.set(path, { state, read })
    if (kept.size > KEPT) kept.delete(kept.keys().next().value)
  }
  return read
}
