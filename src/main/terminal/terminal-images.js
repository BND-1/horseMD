// A picture pasted or dropped into the terminal. A terminal carries text only,
// and Claude Code looks for a picture in the clipboard of the computer it runs
// on: over ssh that is the wrong one. So the picture is put into a file on the
// terminal's computer and its path goes into the input — Claude Code turns a
// pasted path into [Image #1]. Pure but for the files.
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { quotePosix } from './terminal-commands.js'

export const MAX_IMAGE_BYTES = 30 * 1024 * 1024
const KEEP_DAYS = 7
const EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'avif', 'tiff'])

let counter = 0
// A name of our own: what the file was called never reaches a shell.
export function imageFileName(extension, now = new Date()) {
  const ext = String(extension || '').toLowerCase()
  const stamp = now.toISOString().replace(/\D/g, '').slice(0, 17)
  return `image-${stamp}-${(counter += 1)}.${EXTENSIONS.has(ext) ? ext : 'png'}`
}

export const PUT = '--hm-image--'
// Reads the picture from stdin. A line cut off half-way ends the input too:
// only a file of the right size gets its name.
export function putImageCommand(name, size) {
  const script = [
    'umask 077',
    'd="$HOME/.cache/horsemd/images"',
    'mkdir -p "$d" || exit 1',
    `find "$d" -type f -name "image-*" -mtime +${KEEP_DAYS} -delete 2>/dev/null`,
    `f="$d/${name}"`,
    'cat > "$f.part" || { rm -f "$f.part"; exit 1; }',
    `[ "$(wc -c < "$f.part")" -eq ${Number(size)} ] || { rm -f "$f.part"; exit 1; }`,
    'mv "$f.part" "$f" || exit 1',
    `printf "\\n${PUT}%s\\n" "$f"`
  ].join('\n')
  return `/bin/sh -c ${quotePosix(script)}`
}
// The login shell there may print things of its own.
export const putImagePath = (out) => new RegExp(`^${PUT}(/.+)$`, 'm').exec(String(out || ''))?.[1] || ''

export async function saveImageHere(folder, name, bytes, now = Date.now()) {
  await fs.mkdir(folder, { recursive: true, mode: 0o700 })
  for (const old of await fs.readdir(folder)) {
    if (!old.startsWith('image-')) continue
    const path = join(folder, old)
    try { if (now - (await fs.stat(path)).mtimeMs > KEEP_DAYS * 86_400_000) await fs.rm(path) } catch { /* gone */ }
  }
  const path = join(folder, name)
  await fs.writeFile(path, bytes, { mode: 0o600 })
  return path
}
