// The file tree's 全部展开 / 全部折叠 button (user report 2026-12-27: now
// and then it did nothing). Pure: what a click does, read from what the tree
// SHOWS. It used to compare two numbers (open folders <= roots): with one
// root folded and a subfolder open in another they are equal, so the button
// offered to expand; a subfolder still open inside a folded root made it
// offer to collapse a tree that was folded already.
import { normalizePathKey } from '../paths.js'

// A tree with more open folders than this is slow to draw and, on a network
// share, slow to keep fresh: 全部展开 stops there and says so.
export const EXPAND_ALL_LIMIT = 1500

const subfolders = (childrenMap, dir) => (childrenMap[dir] || []).filter((node) => node.type === 'dir')

// What a click does:
//   'collapse'   a folder inside a root is open → back to the roots' first level
//   'expand'     something shown is folded → open everything
//   'fold-roots' everything is open and no root has a folder in it → fold the
//                roots (VS Code's Collapse All), so a click always does something
//   null         no folder in the tree
export function treeFoldAction(roots, expanded, childrenMap) {
  if (!roots.length) return null
  let folded = false
  for (const root of roots) {
    if (!expanded.has(root) || childrenMap[root] === undefined) {
      folded = true
      continue
    }
    for (const node of subfolders(childrenMap, root)) {
      if (expanded.has(node.path)) return 'collapse'
      folded = true
    }
  }
  return folded ? 'expand' : 'fold-roots'
}

// The open folders after 全部折叠: the roots the user has open and nothing
// else. A root that lies inside another root is a folder there: folded too.
export function collapsedToRoots(roots, expanded) {
  const keys = roots.map(normalizePathKey)
  return new Set(roots.filter((root, i) =>
    expanded.has(root) && !keys.some((key, j) => j !== i && keys[i].startsWith(key + '/'))
  ))
}

// Opens the whole tree level by level, several folders read at a time, and
// hands over what is ready every `every` ms: the tree opens while the rest is
// still being read (a share answers in about 30 ms a folder). `skip(dir)`:
// folded by the user meanwhile, nothing below it is opened. Answers
// { opened, limited }.
export async function openWholeTree({
  roots, known, read, show, stopped = () => false, skip = () => false,
  limit = EXPAND_ALL_LIMIT, parallel = 8, every = 120, now = () => Date.now()
}) {
  const seen = new Set()
  const fresh = (dirs) => dirs.filter((dir) => !seen.has(normalizePathKey(dir)) && seen.add(normalizePathKey(dir)))
  let level = fresh(roots)
  let opened = 0
  let limited = false
  let ready = {}
  let last = now()
  const flush = () => {
    if (!stopped() && Object.keys(ready).length) show(ready)
    ready = {}
    last = now()
  }
  while (level.length && !stopped()) {
    if (opened + level.length > limit) {
      level = level.slice(0, Math.max(0, limit - opened))
      limited = true
    }
    const lists = new Array(level.length)
    let next = 0
    const worker = async () => {
      while (next < level.length && !stopped()) {
        const at = next++
        const dir = level[at]
        const nodes = known(dir) ?? await Promise.resolve(read(dir)).catch(() => [])
        if (stopped()) return
        lists[at] = nodes || []
        ready[dir] = lists[at]
        opened += 1
        if (now() - last >= every) flush()
      }
    }
    await Promise.all(Array.from({ length: Math.min(parallel, level.length) }, worker))
    flush()
    if (limited || stopped()) break
    const below = []
    level.forEach((dir, i) => {
      if (skip(dir)) return
      for (const node of lists[i] || []) if (node.type === 'dir') below.push(node.path)
    })
    level = fresh(below)
  }
  return { opened, limited }
}
