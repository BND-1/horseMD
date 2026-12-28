// A file or folder dropped into a terminal whose program runs on another
// computer: a copy is put there and its path goes into the input. Packed with
// tar, so a folder is the same as a file and names arrive as they are.
import fs from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { quotePosix } from './terminal-commands.js'
import { PUT } from './terminal-images.js'

export const MAX_SEND_BYTES = 300 * 1024 * 1024
const MAX_SEND_FILES = 20_000
const KEEP_DAYS = 7

let counter = 0
export const dropName = (now = new Date()) => `drop-${now.toISOString().replace(/\D/g, '').slice(0, 17)}-${(counter += 1)}`

// Bytes in a file or folder, or null when it is more than may be sent.
export async function sendSize(path, { maxBytes = MAX_SEND_BYTES, maxFiles = MAX_SEND_FILES } = {}) {
  let bytes = 0
  let files = 0
  const waiting = [path]
  while (waiting.length) {
    const next = waiting.pop()
    const stat = await fs.lstat(next)
    files += 1
    if (stat.isDirectory()) for (const name of await fs.readdir(next)) waiting.push(join(next, name))
    else bytes += stat.size
    if (bytes > maxBytes || files + waiting.length > maxFiles) return null
  }
  return bytes
}

// Unpacks stdin into a folder of its own and says what is in it: the name may
// be spelled differently there (macOS and Linux write é in two ways).
export function putFilesCommand(name) {
  const script = [
    'umask 077',
    'd="$HOME/.cache/horsemd/files"',
    'mkdir -p "$d" || exit 1',
    `find "$d" -mindepth 1 -maxdepth 1 -type d -name "drop-*" -mtime +${KEEP_DAYS} -exec rm -rf {} + 2>/dev/null`,
    `p="$d/${name}"`,
    'mkdir "$p" || exit 1',
    'tar -xf - -C "$p" || { rm -rf "$p"; exit 1; }',
    `for f in "$p"/* "$p"/.[!.]*; do [ -e "$f" ] && printf "\\n${PUT}%s\\n" "$f"; done`,
    'exit 0'
  ].join('\n')
  return `/bin/sh -c ${quotePosix(script)}`
}

// → { out: the packed bytes, ok: whether all of it was read, stop }
export function packFiles(path, { platform = process.platform, env = process.env } = {}) {
  const file = platform === 'win32' ? join(env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : platform === 'darwin' ? '/usr/bin/tar' : 'tar'
  // COPYFILE_DISABLE: no ._ files beside each file of a Mac.
  const child = spawn(file, ['-cf', '-', '-C', dirname(path), `./${basename(path)}`], { env: { ...env, COPYFILE_DISABLE: '1' }, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
  const ok = new Promise((resolve) => { child.on('error', () => resolve(false)); child.on('close', (code) => resolve(code === 0)) })
  return { out: child.stdout, ok, stop: () => child.kill() }
}
