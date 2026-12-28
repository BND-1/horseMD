import { normalizePathKey } from '../paths.js'

// `path` after what was at `from` (itself, or a folder around it) went to
// `to`; any other path as it is.
export function movedPath(path, from, to) {
  if (!path || !from || !to) return path
  const key = normalizePathKey(path)
  const old = normalizePathKey(from)
  if (key === old) return to
  return key.startsWith(old.endsWith('/') ? old : `${old}/`) ? to + key.slice(old.length) : path
}

// Entries that name the same file once: the first stays.
export function oncePerPath(list, pathOf = (entry) => entry.path) {
  const seen = new Set()
  return list.filter((entry) => {
    const key = normalizePathKey(pathOf(entry))
    if (!key) return true
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
