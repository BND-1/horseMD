import { baseName, dirName, normalizePathKey } from '../paths.js'

// The order a person gave the entries of a folder by dragging them in the
// file tree: { "<folder>": ["b.md", "a.md", …] }. Only folders that were
// arranged by hand are here; the others are listed by name. Kept on this
// device (localStorage) — nothing is written into the folder itself.
const KEY = 'horsemd.treeOrder.v1'
const MAX_FOLDERS = 1000

const load = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    return Object.fromEntries(Object.entries(saved)
      .filter(([, names]) => Array.isArray(names) && names.length)
      .map(([dir, names]) => [dir, names.filter((name) => typeof name === 'string')]))
  } catch {
    return {}
  }
}

let orders = null
const listeners = new Set()
const current = () => (orders ||= load())

const commit = (next) => {
  const dirs = Object.keys(next)
  orders = dirs.length > MAX_FOLDERS
    ? Object.fromEntries(dirs.slice(-MAX_FOLDERS).map((dir) => [dir, next[dir]]))
    : next
  try { localStorage.setItem(KEY, JSON.stringify(orders)) } catch { /* private mode */ }
  try { globalThis.window?.api?.flushStorage?.() } catch { /* best effort */ }
  listeners.forEach((listener) => listener())
}

export const treeOrder = {
  subscribe: (listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  snapshot: () => current(),
  of: (dir) => current()[normalizePathKey(dir)] || null,
  set: (dir, names) => {
    const key = normalizePathKey(dir)
    const { [key]: _old, ...rest } = current()
    commit({ ...rest, [key]: names })
  },
  clear: (dir) => {
    const key = normalizePathKey(dir)
    if (!current()[key]) return
    const { [key]: _old, ...rest } = current()
    commit(rest)
  },
  // Renamed or moved by HorseMD: a renamed entry keeps its place, a folder
  // keeps the order of what is in it.
  moved: (oldPath, newPath) => {
    const from = normalizePathKey(oldPath)
    const to = normalizePathKey(newPath)
    if (!from || !to || from === to) return
    const parent = normalizePathKey(dirName(from))
    const sameParent = parent === normalizePathKey(dirName(to))
    let changed = false
    const next = {}
    for (const [dir, names] of Object.entries(current())) {
      const inside = dir === from || dir.startsWith(from + '/')
      let list = names
      if (dir === parent && names.includes(baseName(from))) {
        list = sameParent
          ? names.filter((name) => name !== baseName(to)).map((name) => (name === baseName(from) ? baseName(to) : name))
          : names.filter((name) => name !== baseName(from))
      }
      if (inside || list !== names) changed = true
      if (list.length) next[inside ? to + dir.slice(from.length) : dir] = list
    }
    if (changed) commit(next)
  }
}

// `nodes` (folders first, by name) in the order of `names`. An entry the
// order does not know (made by an agent, another program, a sync) goes next to
// its neighbour by name: 第11集 after 第10集 — before it where the newest was
// put on top.
export function orderNodes(nodes, names) {
  if (!names?.length || !Array.isArray(nodes) || nodes.length < 2) return nodes
  const rank = new Map(names.map((name, i) => [name, i]))
  const result = nodes.filter((node) => rank.has(node.name)).sort((a, b) => rank.get(a.name) - rank.get(b.name))
  if (!result.length) return nodes
  const natural = new Map(nodes.map((node, i) => [node, i]))
  const placed = new Set(result)
  let up = 0
  let down = 0
  for (let i = 1; i < result.length; i += 1) {
    if (result[i].type !== result[i - 1].type) continue
    if (natural.get(result[i]) > natural.get(result[i - 1])) up += 1
    else down += 1
  }
  const newestFirst = down > up && down > 1
  nodes.forEach((node, i) => {
    if (placed.has(node)) return
    const before = nodes[i - 1]?.type === node.type ? nodes[i - 1] : null
    const after = before ? null : nodes.slice(i + 1).find((other) => other.type === node.type && placed.has(other))
    if (before) result.splice(result.indexOf(before) + (newestFirst ? 0 : 1), 0, node)
    else if (after) result.splice(result.indexOf(after) + (newestFirst ? 1 : 0), 0, node)
    else if (node.type === 'dir') result.unshift(node)
    else result.push(node)
    placed.add(node)
  })
  return result
}

// The list with `item` put before `before` (null: at the end).
export function placeBefore(list, item, before) {
  const rest = list.filter((entry) => entry !== item)
  const at = before == null ? -1 : rest.indexOf(before)
  if (at < 0) rest.push(item)
  else rest.splice(at, 0, item)
  return rest
}
