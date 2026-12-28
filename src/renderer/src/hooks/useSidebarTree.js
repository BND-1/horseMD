import { useCallback, useEffect, useRef, useState } from 'react'
import { dirName as parentDir, normalizePathKey } from '../paths.js'
import { withoutImageFolders } from '../lib/tree-image-folders.js'
import { movedPath } from '../lib/moved-path.js'
import { PLACES_MOVED_EVENT } from './useSharePlaces.js'
import { collapsedToRoots, openWholeTree, treeFoldAction } from '../lib/tree-fold.js'

// Folders on a network share (user report 2026-12-10: the Air shows the
// mini's folder through its SMB share while an agent on the mini writes
// there). The system reports only changes made by this computer (FSEvents
// on an SMB share), so the folder watcher never hears of a file another
// machine creates, deletes or renames. The open folders there are read
// again every few seconds while the tree shows them, and when the window
// comes back to the front (JetBrains: synchronize on frame activation). A
// listing there is fresh (Air ⇄ mini: a new file listed within 0.1 s).
// Local folders keep the watcher only. Tests change the interval with
// window.__hmNetworkTreePollMs.
export const NETWORK_TREE_POLL_MS = 3000
const pollInterval = () => Number(globalThis.__hmNetworkTreePollMs) || NETWORK_TREE_POLL_MS
const NO_ROOTS = []

const sameListing = (a, b) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
  a.every((node, i) => node.path === b[i].path && node.type === b[i].type)

const inside = (dir, rootKeys) => {
  const key = normalizePathKey(dir)
  return rootKeys.some((root) => key === root || key.startsWith(root + '/'))
}

export function useSidebarTree({ folderRoots, activePath, refreshNonce, onDirRelisted, active = true }) {
  const [childrenMap, setChildrenMap] = useState({})
  const [expanded, setExpanded] = useState(() => new Set())
  const childrenRef = useRef(childrenMap)
  childrenRef.current = childrenMap
  const expandedRef = useRef(expanded)
  expandedRef.current = expanded
  const onDirRelistedRef = useRef(onDirRelisted)
  onDirRelistedRef.current = onDirRelisted
  const activeRowRef = useRef(null)
  const lastScrolledRef = useRef(null)
  const folderRootsKey = folderRoots.join('\n')
  const [networkRoots, setNetworkRoots] = useState(NO_ROOTS)
  const networkKey = networkRoots.join('\n')
  const networkKeysRef = useRef([])
  networkKeysRef.current = networkRoots.map(normalizePathKey)

  // Folders of pasted images hold no Markdown: not listed (#194).
  const readListing = useCallback(async (dir, options) =>
    withoutImageFolders(await window.api.readDir(dir, options), (path) => window.api.readDir(path)), [])

  // A folder that cannot be read (its share is not connected) keeps what it
  // showed.
  const loadDir = useCallback(async (dir) => {
    let nodes
    try {
      nodes = await readListing(dir, { strict: true })
    } catch {
      nodes = childrenRef.current[dir] || []
    }
    setChildrenMap((current) => ({ ...current, [dir]: nodes }))
    return nodes
  }, [readListing])

  // A folder on a share read again: shown anew only when its entries
  // changed. A folder that cannot be read (the share away while the laptop
  // sleeps) keeps what it shows.
  const relist = useCallback(async (dir) => {
    let nodes
    try {
      nodes = await readListing(dir, { strict: true })
    } catch {
      return false
    }
    if (!Array.isArray(nodes) || sameListing(childrenRef.current[dir], nodes)) return false
    setChildrenMap((current) => ({ ...current, [dir]: nodes }))
    onDirRelistedRef.current?.(dir, nodes)
    return true
  }, [readListing])

  // 全部展开 / 全部折叠 (lib/tree-fold.js). The tree opens while the rest is
  // still being read; `expanding` = a run is under way, and a click then
  // stops it and folds what it opened. A folder the user folds meanwhile
  // stays folded.
  const expandRunRef = useRef(null)
  const [expanding, setExpanding] = useState(false)
  const stopExpanding = useCallback(() => {
    if (!expandRunRef.current) return
    expandRunRef.current = null
    setExpanding(false)
  }, [])
  useEffect(() => () => { expandRunRef.current = null }, [])
  const foldAction = expanding ? 'collapse' : treeFoldAction(folderRoots, expanded, childrenMap)

  // Answers how many folders it opened when it had to stop at the limit.
  const toggleAll = useCallback(async () => {
    const roots = folderRootsKey ? folderRootsKey.split('\n') : []
    const action = expandRunRef.current ? 'collapse' : treeFoldAction(roots, expandedRef.current, childrenRef.current)
    if (action === 'collapse' || action === 'fold-roots') {
      stopExpanding()
      setExpanded((current) => (action === 'collapse' ? collapsedToRoots(roots, current) : new Set()))
      return 0
    }
    if (action !== 'expand') return 0
    const run = { folded: new Set() }
    expandRunRef.current = run
    setExpanding(true)
    const stopped = () => expandRunRef.current !== run
    const { opened, limited } = await openWholeTree({
      roots,
      known: (dir) => childrenRef.current[dir],
      read: (dir) => readListing(dir),
      show: (lists) => {
        setChildrenMap((current) => ({ ...lists, ...current }))
        setExpanded((current) => {
          const next = new Set(current)
          Object.keys(lists).forEach((dir) => { if (!run.folded.has(dir)) next.add(dir) })
          return next
        })
      },
      stopped,
      skip: (dir) => run.folded.has(dir)
    })
    if (stopped()) return 0
    stopExpanding()
    return limited ? opened : 0
  }, [folderRootsKey, readListing, stopExpanding])

  // Roots added or removed (user report 2026-12-15: adding a folder opened
  // every folder the user had folded, and closed the subfolders that were
  // open): a new root opens and is read, the others keep what they show;
  // only what was under a removed root is forgotten. VS Code keeps the
  // explorer's state the same way.
  const shownRootsRef = useRef([])
  useEffect(() => {
    stopExpanding()
    const roots = folderRootsKey ? folderRootsKey.split('\n') : []
    const before = new Set(shownRootsRef.current)
    shownRootsRef.current = roots
    const keys = roots.map(normalizePathKey)
    const kept = (dir) => inside(dir, keys)
    setChildrenMap((current) => {
      const entries = Object.entries(current)
      return entries.every(([dir]) => kept(dir)) ? current : Object.fromEntries(entries.filter(([dir]) => kept(dir)))
    })
    setExpanded((current) => {
      const next = new Set([...current].filter(kept))
      roots.forEach((root) => { if (!before.has(root)) next.add(root) })
      return next
    })
    roots.forEach((root) => { if (!before.has(root) || !childrenRef.current[root]) loadDir(root) })
  }, [folderRootsKey, loadDir, stopExpanding])

  // The share these folders are on is mounted at another address now
  // (useSharePlaces.js): the tree stays as it is open, and is read again.
  useEffect(() => {
    const onMoved = ({ detail: { from, to } }) => {
      const at = (path) => movedPath(path, from, to)
      const dirs = Object.keys(childrenRef.current).filter((dir) => at(dir) !== dir)
      shownRootsRef.current = shownRootsRef.current.map(at)
      setExpanded((current) => new Set([...current].map(at)))
      setChildrenMap((current) => Object.fromEntries(Object.entries(current).map(([dir, nodes]) => (
        at(dir) === dir ? [dir, nodes] : [at(dir), nodes.map((node) => ({ ...node, path: at(node.path) }))]
      ))))
      dirs.forEach((dir) => loadDir(at(dir)))
    }
    window.addEventListener(PLACES_MOVED_EVENT, onMoved)
    return () => window.removeEventListener(PLACES_MOVED_EVENT, onMoved)
  }, [loadDir])

  useEffect(() => {
    if (refreshNonce === 0) return
    Object.keys(childrenRef.current).forEach((dir) => loadDir(dir))
  }, [refreshNonce, loadDir])

  // Which roots are on a share: asked at start and whenever the window comes
  // to the front (a share mounted later — a laptop waking up — counts then).
  useEffect(() => {
    const roots = folderRootsKey ? folderRootsKey.split('\n') : []
    if (!roots.length || typeof window.api?.networkPaths !== 'function') {
      setNetworkRoots(NO_ROOTS)
      return undefined
    }
    let cancelled = false
    const check = () => {
      window.api.networkPaths(roots).then((flags) => {
        if (cancelled || !Array.isArray(flags)) return
        const next = roots.filter((_, i) => flags[i] === true)
        setNetworkRoots((current) => (current.join('\n') === next.join('\n') ? current : next.length ? next : NO_ROOTS))
      }, () => {})
    }
    check()
    window.addEventListener('focus', check)
    return () => {
      cancelled = true
      window.removeEventListener('focus', check)
    }
  }, [folderRootsKey, refreshNonce])

  // The open folders on a share, read again (see the top of this file).
  useEffect(() => {
    if (!networkKey || !active) return undefined
    const rootKeys = new Set(folderRootsKey.split('\n').map(normalizePathKey))
    // Shown: the folder and every folder above it up to its root are open.
    const shown = (dir) => {
      let key = normalizePathKey(dir)
      const open = new Set([...expandedRef.current].map(normalizePathKey))
      for (let guard = 0; guard < 64; guard++) {
        if (!open.has(key)) return false
        if (rootKeys.has(key)) return true
        const up = normalizePathKey(parentDir(key))
        if (!up || up === key) return false
        key = up
      }
      return false
    }
    let stopped = false
    let busy = false
    let timer = null
    const pass = async () => {
      if (busy || stopped) return
      busy = true
      try {
        const dirs = Object.keys(childrenRef.current).filter((dir) => inside(dir, networkKeysRef.current) && shown(dir))
        for (const dir of dirs) {
          if (stopped) return
          await relist(dir)
        }
      } finally {
        busy = false
      }
    }
    const schedule = () => {
      timer = setTimeout(async () => {
        await pass()
        if (!stopped) schedule()
      }, pollInterval())
    }
    const toFront = () => {
      if (document.visibilityState !== 'hidden') pass()
    }
    pass()
    schedule()
    window.addEventListener('focus', toFront)
    document.addEventListener('visibilitychange', toFront)
    return () => {
      stopped = true
      clearTimeout(timer)
      window.removeEventListener('focus', toFront)
      document.removeEventListener('visibilitychange', toFront)
    }
  }, [networkKey, active, folderRootsKey, relist])

  // Reveal an active file opened by the tree, recents, search, or a link.
  // Once per file and root: a folder added to the workspace later must not
  // open again the folders the user has since folded over that file.
  const revealedRef = useRef('')
  useEffect(() => {
    if (!activePath || !folderRoots.length) return
    const activeKey = normalizePathKey(activePath)
    const root = folderRoots
      .map(normalizePathKey)
      .sort((a, b) => b.length - a.length)
      .find((candidate) => activeKey === candidate || activeKey.startsWith(candidate + '/'))
    if (!root) return
    const revealKey = `${activeKey}\n${root}`
    if (revealedRef.current === revealKey) return

    let cancelled = false
    ;(async () => {
      const ancestors = []
      let dir = parentDir(activePath)
      let guard = 0
      while (dir && guard++ < 50) {
        ancestors.unshift(dir)
        if (normalizePathKey(dir) === root) break
        const up = parentDir(dir)
        if (!up || up === dir) break
        dir = up
      }
      for (const ancestor of ancestors) {
        if (cancelled) return
        if (!childrenRef.current[ancestor]) await loadDir(ancestor)
      }
      if (cancelled) return
      revealedRef.current = revealKey
      setExpanded((current) => {
        const next = new Set(current)
        ancestors.forEach((ancestor) => next.add(ancestor))
        return next
      })
    })()

    return () => {
      cancelled = true
    }
  }, [activePath, folderRootsKey, loadDir])

  useEffect(() => {
    if (!activePath) return
    if (activeRowRef.current && lastScrolledRef.current !== activePath) {
      activeRowRef.current.scrollIntoView({ block: 'nearest' })
      lastScrolledRef.current = activePath
    }
  }, [activePath, expanded, childrenMap])

  const toggle = useCallback(async (node) => {
    if (expanded.has(node.path)) {
      expandRunRef.current?.folded.add(node.path)
      setExpanded((current) => {
        const next = new Set(current)
        next.delete(node.path)
        return next
      })
      return
    }
    if (!childrenRef.current[node.path]) await loadDir(node.path)
    // Opened again on a share: what it showed before may be old.
    else if (inside(node.path, networkKeysRef.current)) relist(node.path)
    setExpanded((current) => new Set(current).add(node.path))
  }, [expanded, loadDir, relist])

  return {
    childrenMap,
    expanded,
    setExpanded,
    loadDir,
    toggle,
    toggleAll,
    foldAction,
    expanding,
    activeRowRef
  }
}
