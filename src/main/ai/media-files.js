// A PDF or a picture the user attached, as bytes for the window, which reads
// and draws them (pdf.js, canvas). Formats Chromium does not know are turned
// into a PNG by the system first.
import fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const MAX_BYTES = 100 * 1024 * 1024
const KNOWN = /^\.(pdf|png|jpe?g|gif|webp|bmp|svg|avif)$/i
const FOREIGN = /^\.(heic|heif|tiff?)$/i

export function createMediaFiles({ platform = process.platform, thumbnail }) {
  const convert = async (path) => {
    if (platform !== 'darwin') return thumbnail(path)
    const folder = await fs.mkdtemp(join(tmpdir(), 'horsemd-picture-'))
    try {
      const out = join(folder, 'picture.png')
      await run('/usr/bin/sips', ['-s', 'format', 'png', path, '--out', out], { timeout: 30_000 })
      return await fs.readFile(out)
    } finally { await fs.rm(folder, { recursive: true, force: true }) }
  }
  // `known`: the state of the file the window read before; the same → no bytes.
  return async (path, known = '') => {
    const extension = extname(String(path || ''))
    if (!KNOWN.test(extension) && !FOREIGN.test(extension)) return { ok: false, code: 'not-text' }
    try {
      const stat = await fs.stat(path)
      if (!stat.isFile()) return { ok: false, code: 'unreadable' }
      const state = `${stat.size}-${stat.mtimeMs}`
      if (state === known) return { ok: true, state }
      if (stat.size > MAX_BYTES) return { ok: false, code: 'too-big' }
      return { ok: true, state, bytes: FOREIGN.test(extension) ? await convert(path) : await fs.readFile(path) }
    } catch (error) {
      return { ok: false, code: error?.code === 'ENOENT' ? 'missing' : 'unreadable' }
    }
  }
}
