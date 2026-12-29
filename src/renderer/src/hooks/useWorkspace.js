import { useCallback, useEffect, useState } from 'react'
import { movedPath } from '../lib/moved-path.js'
import { setWikiWorkspace } from '../lib/wiki-files.js'
import {
  dirName,
  isAbsolutePath,
  isRestrictedPath,
  normalizePathKey,
  sanitizeFolderRoots
} from '../paths.js'

// Owns the renderer-side multi-root workspace. Open-document file watchers stay
// in useFileOps because they have a different lifecycle and dirty-content guard.
// On a phone the app's own folder (window.api.libraryRoot, where new
// documents are saved) is always the first root, like iA Writer's "On My
// iPhone": 添加文件夹 then picks other folders through the system picker.
const withLibrary = (roots) => {
  const lib = window.api?.libraryRoot
  return lib && !roots.includes(lib) ? [lib, ...roots] : roots
}

// `watchFolders` false (a secondary window, tab tear-off): the folders are
// still listed (command palette) but not watched — the main window owns the
// workspace and its watchers.
export function useWorkspace({ initialFolderRoots, setSidebarOpen, watchFolders = true }) {
  const [folderRoots, setFolderRoots] = useState(() => withLibrary(sanitizeFolderRoots(initialFolderRoots)))
  // Which folders, whatever their order: putting them in another order must
  // not watch and list them all again (minutes over a share).
  const folderRootsKey = [...folderRoots].sort().join('\n')
  const [files, setFiles] = useState([])
  const [listedKey, setListedKey] = useState(null) // the folders `files` is the list of
  const [refreshNonce, setRefreshNonce] = useState(0)

  const bumpRefresh = useCallback(() => setRefreshNonce((value) => value + 1), [])

  const addFolder = useCallback(
    (dir) => {
      if (!dir || !isAbsolutePath(dir) || isRestrictedPath(dir)) return
      setFolderRoots((prev) => sanitizeFolderRoots([...prev, dir]))
      setSidebarOpen(true)
    },
    [setSidebarOpen]
  )

  const removeFolder = useCallback((rootPath) => {
    const target = normalizePathKey(rootPath)
    setFolderRoots((prev) => withLibrary(prev.filter((root) => normalizePathKey(root) !== target)))
  }, [])

  // The folders dragged into another order in the tree.
  const reorderFolders = useCallback((roots) => {
    setFolderRoots((prev) => (
      roots.length === prev.length && roots.every((root) => prev.includes(root)) ? [...roots] : prev
    ))
  }, [])

  // The share a folder is on is mounted at another address now
  // (useSharePlaces.js). One that was added again there becomes one with it.
  const moveFolders = useCallback((from, to) => {
    setFolderRoots((prev) => (prev.some((root) => movedPath(root, from, to) !== root)
      ? sanitizeFolderRoots(prev.map((root) => movedPath(root, from, to)))
      : prev))
  }, [])

  const openFolder = useCallback(async () => {
    const dir = await window.api.openFolder()
    if (dir) addFolder(dir)
  }, [addFolder])

  const listAllRoots = useCallback(() => {
    const roots = folderRootsKey ? folderRootsKey.split('\n') : []
    if (!roots.length) {
      setFiles([])
      setListedKey(folderRootsKey)
      return Promise.resolve()
    }
    return Promise.all(roots.map((root) => window.api.listFiles(root).catch(() => []))).then((lists) => {
      setFiles(lists.flat())
      setListedKey(folderRootsKey)
    })
  }, [folderRootsKey])

  useEffect(() => {
    const roots = folderRootsKey ? folderRootsKey.split('\n') : []
    if (watchFolders) for (const root of roots) window.api.watchStart(root)
    listAllRoots()
    return () => {
      if (watchFolders) for (const root of roots) window.api.watchStop(root)
    }
    // listAllRoots is keyed by the same stable root string.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderRootsKey])

  // Folders that could not be reached are there again: their watchers were
  // started on nothing, and their files were never listed.
  const reviveFolders = useCallback((roots) => {
    if (!roots.length) return
    if (watchFolders) {
      for (const root of roots) {
        Promise.resolve(window.api.watchStop(root)).then(() => window.api.watchStart(root)).catch(() => {})
      }
    }
    bumpRefresh()
    listAllRoots()
  }, [watchFolders, bumpRefresh, listAllRoots])

  // The tree read a folder on a network share again and found other entries
  // (useSidebarTree.js): that folder's files in the quick-open list are
  // replaced by what it lists now. Listing the whole workspace again would
  // take minutes over a share (Air, 2026-12-11: 9 785 folders, 4 min).
  const patchListedDir = useCallback((dir, nodes) => {
    const key = normalizePathKey(dir)
    const root = (folderRootsKey ? folderRootsKey.split('\n') : [])
      .filter((candidate) => {
        const rootKey = normalizePathKey(candidate)
        return key === rootKey || key.startsWith(rootKey + '/')
      })
      .sort((a, b) => b.length - a.length)[0]
    if (!root || !Array.isArray(nodes)) return
    const listed = nodes.filter((node) => node.type === 'file')
    const listedPaths = new Set(listed.map((node) => node.path))
    setFiles((current) => {
      const inDir = (path) => normalizePathKey(dirName(path)) === key
      const kept = current.filter((file) => !inDir(file.path) || listedPaths.has(file.path))
      const have = new Set(kept.map((file) => file.path))
      const added = listed
        .filter((node) => !have.has(node.path))
        .map((node) => ({ name: node.name, path: node.path, rel: node.path.slice(root.length + 1).replace(/\\/g, '/') }))
      return added.length || kept.length !== current.length ? [...kept, ...added] : current
    })
  }, [folderRootsKey])

  // `[[笔记]]` links are looked up in this list.
  useEffect(() => {
    setWikiWorkspace(files, folderRootsKey ? folderRootsKey.split('\n') : [], listedKey === folderRootsKey)
  }, [files, folderRootsKey, listedKey])

  useEffect(() => {
    const off = window.api.onWatchChanged(() => {
      bumpRefresh()
      listAllRoots()
    })
    return off
  }, [listAllRoots, bumpRefresh])

  return {
    openFolder,
    folderRoots,
    addFolder,
    removeFolder,
    reorderFolders,
    moveFolders,
    reviveFolders,
    files,
    refreshNonce,
    bumpRefresh,
    patchListedDir
  }
}
