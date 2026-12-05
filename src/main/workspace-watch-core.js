import fs from 'node:fs'
import { join, sep } from 'node:path'
import chokidar from 'chokidar'
import { isRestrictedWatchRoot, workspaceWatchOptions } from './workspace-watch-policy.js'

const EVENTS = ['add', 'unlink', 'addDir', 'unlinkDir']

// One recursive watch on the root by default on Windows and macOS.
// - Windows: chokidar opens one watch handle per folder, and Windows refuses
//   to rename a folder while anything inside it is open — with a workspace
//   open, no folder holding subfolders could be renamed, in HorseMD's own
//   tree or in Explorer (EPERM).
// - macOS (Air 2026-12-05): chokidar put an fs.watch on every Markdown file,
//   a kqueue watch each; libuv calls abort() when re-arming one fails
//   (uv__fs_event), and the whole app went down at 02:56 with nothing
//   touched. The recursive watch is one FSEvents stream (VS Code's watcher on
//   macOS is FSEvents too).
// Linux keeps chokidar (inotify).
export const nativeByDefault = (platform = process.platform) => platform === 'win32' || platform === 'darwin'

// Watch `dir` for the file tree's events; `post(message)` gets
// { event, path } / { event: 'ready', watched } / { event: 'error', message }.
// Returns { close, native }.
export function startFolderWatch({ dir, extensions, native }, post) {
  if (isRestrictedWatchRoot(dir)) throw new Error('Restricted workspace watch root')
  const useNative = native ?? nativeByDefault()
  if (useNative) {
    try {
      return { ...watchNative(dir, extensions, post), native: true }
    } catch {
      /* fall back to chokidar */
    }
  }
  return { ...watchWithChokidar(dir, extensions, post), native: false }
}

function watchWithChokidar(dir, extensions, post) {
  const watcher = chokidar.watch(dir, workspaceWatchOptions(extensions))
  for (const event of EVENTS) watcher.on(event, (path) => post({ event, path }))
  watcher.on('error', (error) => post({ event: 'error', message: error.message }))
  watcher.on('ready', () => {
    const directories = Object.values(watcher.getWatched())
    post({
      event: 'ready',
      watched: { directories: directories.length, entries: directories.reduce((sum, names) => sum + names.length, 0) }
    })
  })
  return { close: () => watcher.close() }
}

// Same events and filters as the chokidar path.
function watchNative(root, extensions, post) {
  const options = workspaceWatchOptions(extensions)
  const ignored = (path, stats) => options.ignored(path, stats)
  const tooDeep = (rel) => rel.split(/[\\/]/).length > options.depth + 1
  const dirs = new Set()
  let entries = 0
  const scan = (dir, depth) => {
    let list = []
    try { list = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of list) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (ignored(path, { isDirectory: () => true }) || depth >= options.depth) continue
        dirs.add(path); entries += 1
        scan(path, depth + 1)
      } else if (entry.isFile() && !ignored(path, { isDirectory: () => false })) entries += 1
    }
  }
  const forgetUnder = (path) => {
    for (const dir of [...dirs]) if (dir === path || dir.startsWith(path + sep)) dirs.delete(dir)
  }
  const watcher = fs.watch(root, { recursive: true }, (eventType, filename) => {
    if (eventType !== 'rename') return
    if (!filename) { post({ event: 'addDir', path: root }); return }
    const path = join(root, String(filename))
    if (tooDeep(String(filename)) || ignored(path)) return
    let stats = null
    try { stats = fs.lstatSync(path) } catch {}
    if (stats?.isDirectory()) {
      if (ignored(path, stats) || dirs.has(path)) return
      dirs.add(path)
      scan(path, String(filename).split(/[\\/]/).length)
      post({ event: 'addDir', path })
    } else if (stats) {
      if (!ignored(path, stats)) post({ event: 'add', path })
    } else if (dirs.has(path)) {
      forgetUnder(path)
      post({ event: 'unlinkDir', path })
    } else if (!ignored(path, { isDirectory: () => false })) {
      post({ event: 'unlink', path })
    }
  })
  watcher.on('error', (error) => post({ event: 'error', message: error.message }))
  scan(root, 0)
  post({ event: 'ready', watched: { directories: dirs.size + 1, entries } })
  return { close: () => watcher.close() }
}
