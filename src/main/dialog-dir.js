// The folder an open / save dialog starts in. Since Electron 43 a dialog
// without `defaultPath` opens in Downloads every time, and the system no
// longer brings back the folder last used (breaking change 43.0, "Dialog
// methods default to Downloads directory"). 打开文件 / 打开文件夹 / 插入附件 /
// 另存为 (an untitled document) had relied on the system: they start where
// the user last was again, kept across restarts (VS Code: the last folder of
// a file dialog). userData/dialog-dir.json.
import { app } from 'electron'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const FILE = 'dialog-dir.json'
let cached

const filePath = () => join(app.getPath('userData'), FILE)
const isDir = (path) => {
  try { return statSync(path).isDirectory() } catch { return false }
}

// The last folder, when it still exists; else undefined (Electron's default).
export function lastDialogDir() {
  if (cached === undefined) {
    try { cached = JSON.parse(readFileSync(filePath(), 'utf8')).dir || null } catch { cached = null }
  }
  return cached && isDir(cached) ? cached : undefined
}

// `paths`: what the dialog returned; `folder`: true when they are folders.
export function rememberDialogDir(paths, { folder = false } = {}) {
  const first = Array.isArray(paths) ? paths[0] : paths
  if (!first) return
  const dir = folder ? first : dirname(first)
  if (!dir || dir === cached) return
  cached = dir
  try { writeFileSync(filePath(), JSON.stringify({ dir })) } catch {}
}

// defaultPath for a save dialog that suggests a bare file name.
export function savePathIn(name) {
  const dir = lastDialogDir()
  if (!name) return dir
  if (/[\\/]/.test(name) || !dir) return name
  return join(dir, name)
}

