import { TREE_PATH_TYPE } from '../lib/panel-drop.js'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Icon } from './icons.jsx'
import { useI18n } from '../i18n.jsx'
import {
  baseName,
  displayPath,
  dirName as parentDir,
  joinPath as join,
  isValidName,
  isExistsError,
  normalizePathKey
} from '../paths.js'
import { copyToClipboard, fireToast } from '../ui.js'
import { useSidebarTree } from '../hooks/useSidebarTree.js'
import { orderNodes, placeBefore, treeOrder } from '../lib/tree-order.js'
import SidebarContextMenu from './SidebarContextMenu.jsx'

// A closed folder the drag rests on opens.
const OPEN_ON_HOVER_MS = 700
const INDENT = 14
const rowIndent = (depth) => 8 + depth * INDENT

export default function Sidebar({
  folderRoots,
  onAddFolder,
  onRemoveFolder,
  // The folders of the workspace in another order (undefined in 云空间).
  onReorderRoots,
  activePath,
  onOpenFile,
  onOpenRight,
  onExportPdf,
  onExportHtml,
  onExportImage,
  onPrint,
  onExportPandoc,
  // 历史版本… on a file row (undefined where there is no history store).
  onShowHistory,
  refreshNonce,
  // A folder on a network share was read again and lists other entries
  // (useWorkspace patchListedDir: the quick-open list follows).
  onDirRelisted,
  syncSupported = false,
  syncFolderPaths = [],
  onEnableSyncFolder,
  // Which roots may be added to cloud sync (phones: the library only).
  canSyncRoot = null,
  // Open tabs follow a file/folder renamed or moved in the tree.
  onPathMoved,
  // Filled with { startRename(path) } for the rename command (F2, #156).
  apiRef,
  // One section of the sidebar (SidebarPanes): 'workspace' (the folder
  // roots) or 'cloud' (云空间: every folder in cloud sync). `collapsible`:
  // the title folds the section (only when there are two).
  variant = 'workspace',
  collapsible = false,
  collapsed = false,
  onToggleCollapsed,
  // Folders in 云空间 — their rows carry a ☁ in either tree.
  cloudRootPaths = [],
  // 云空间 only: roots not connected to a cloud yet (muted note), the
  // title's sync status, + (add a sync folder), and the root menu actions.
  unconnectedPaths = [],
  headStatus = null,
  onAddCloudFolder,
  onAddToWorkspace,
  onOpenSyncSettings,
  onStopSync,
  workspaceRootPaths = [],
  // Workspace folders that cannot be reached now (useSharePlaces.js), and
  // those of them whose share can be connected from here.
  awayPaths = [],
  connectablePaths = [],
  onConnectFolder
}) {
  const touchUi = window.api?.platform === 'ios' || window.api?.platform === 'android'
  const cloud = variant === 'cloud'
  const { t } = useI18n()
  const copyText = (text) => copyToClipboard(text, t('code.copied'))
  const [menu, setMenu] = useState(null) // { x, y, node }
  const [rename, setRename] = useState(null) // { path, value }
  // Inline creation: { dir, type: 'file'|'folder', value }
  const [creating, setCreating] = useState(null)
  // Guards against committing a creation twice (e.g. Enter immediately followed
  // by the input's blur, or a click on the confirm button + blur).
  const committingRef = useRef(false)
  // Drag-and-drop: path being dragged, and where it would land (dropSpot):
  // { into: dir } or a place between two rows, { dir, before, line }.
  const dragPathRef = useRef(null)
  const [drop, setDrop] = useState(null)
  const { childrenMap, expanded, setExpanded, loadDir, toggle, toggleAll, foldAction, expanding, activeRowRef } =
    useSidebarTree({ folderRoots, activePath, refreshNonce, onDirRelisted, active: !collapsed })
  useSyncExternalStore(treeOrder.subscribe, treeOrder.snapshot)
  // What a folder shows, in the order it was given by hand (else by name).
  const entriesOf = (dir) => orderNodes(childrenMap[dir], treeOrder.of(dir))
  const folderRootsKey = folderRoots.join('\n')
  const defaultRoot = folderRoots[0] || null
  const rootSet = new Set(folderRoots.map(normalizePathKey))
  const syncRootSet = new Set(syncFolderPaths.map(normalizePathKey))
  const cloudRootSet = new Set(cloudRootPaths.map(normalizePathKey))
  const unconnectedSet = new Set(unconnectedPaths.map(normalizePathKey))
  const workspaceRootSet = new Set(workspaceRootPaths.map(normalizePathKey))
  const awaySet = new Set(awayPaths.map(normalizePathKey))
  const connectableSet = new Set(connectablePaths.map(normalizePathKey))
  const isRootPath = (p) => rootSet.has(normalizePathKey(p))
  const syncRootForPath = (path) => {
    // 云空间's folders are in cloud sync already: no 加入云同步 item there.
    if (cloud) return null
    const key = normalizePathKey(path)
    return folderRoots
      .map(normalizePathKey)
      .filter((root) => key === root || key.startsWith(root + '/'))
      .sort((a, b) => b.length - a.length)[0] || null
  }

  useEffect(() => {
    setCreating(null)
  }, [folderRootsKey])

  const closeMenu = useCallback(() => setMenu(null), [])
  useEffect(() => {
    if (!menu) return
    // Esc closes it like every menu (and Android's back button, which sends one).
    const onKey = (event) => { if (event.key === 'Escape') closeMenu() }
    window.addEventListener('click', closeMenu)
    window.addEventListener('blur', closeMenu)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', closeMenu)
      window.removeEventListener('blur', closeMenu)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu, closeMenu])

  const refreshParentOf = async (path) => {
    const p = parentDir(path)
    if (childrenMap[p] !== undefined) await loadDir(p)
  }

  // Start inline creation for a file
  const startNewFile = (dirNode) => {
    const dir = dirNode ? dirNode.path : defaultRoot
    if (!dir) return
    setCreating({ dir, type: 'file', value: 'untitled.md' })
    // The root is rendered as a normal tree node in a multi-root workspace.
    // Ensure it is visible before mounting its single inline creation field.
    setExpanded((s) => new Set(s).add(dir))
    if (!childrenMap[dir]) loadDir(dir)
  }

  // Start inline creation for a folder
  const startNewFolder = (dirNode) => {
    const dir = dirNode ? dirNode.path : defaultRoot
    if (!dir) return
    setCreating({ dir, type: 'folder', value: t('prompt.newFolderDefault') })
    setExpanded((s) => new Set(s).add(dir))
    if (!childrenMap[dir]) loadDir(dir)
  }

  // Commit the inline creation
  const commitCreate = async () => {
    if (!creating || committingRef.current) return
    committingRef.current = true
    const { dir, type, value } = creating
    const name = value.trim()
    setCreating(null)
    if (!name) {
      committingRef.current = false
      return
    }
    if (!isValidName(name)) {
      committingRef.current = false
      window.alert((t('err.invalidName') || 'Invalid name: ') + name)
      return
    }

    try {
      if (type === 'file') {
        let fileName = name
        if (!/\.[a-z0-9]+$/i.test(fileName)) fileName += '.md'
        const path = join(dir, fileName)
        await window.api.createFile(path, '')
        await loadDir(dir)
        onOpenFile(path)
      } else {
        await window.api.createDir(join(dir, name))
        await loadDir(dir)
        setExpanded((s) => new Set(s).add(dir))
      }
    } catch (e) {
      window.alert(
        isExistsError(e)
          ? t('err.nameExists')
          : (type === 'file' ? t('err.createFile') : t('err.createFolder')) + e.message
      )
    } finally {
      committingRef.current = false
    }
  }

  const doDelete = async (node) => {
    // Phones have no trash to move to (the files are deleted for good).
    if (!window.confirm(t(touchUi ? 'confirm.deleteForever' : 'confirm.trash', { name: node.name }))) return
    try {
      await window.api.deleteItem(node.path)
      await refreshParentOf(node.path)
    } catch (e) {
      window.alert((t('err.delete') || 'Could not delete: ') + e.message)
    }
  }

  const doDuplicate = async (node) => {
    try {
      await window.api.duplicate(node.path)
      await refreshParentOf(node.path)
    } catch (e) {
      window.alert(isExistsError(e) ? t('err.nameExists') : (t('err.duplicate') || 'Could not duplicate: ') + e.message)
    }
  }

  // Move a dragged file/folder into a destination directory; answers whether
  // it is there now.
  const moveInto = async (srcPath, destDir) => {
    if (!srcPath || !destDir) return false
    const src = normalizePathKey(srcPath)
    const dest = normalizePathKey(destDir)
    // Workspace roots are mount points, not movable tree items. Moving one would
    // physically relocate the user's folder but leave folderRoots pointing at the
    // old path.
    if (isRootPath(srcPath)) return false
    // No-op if it's already in that folder; never move a folder into itself or
    // one of its own descendants.
    if (parentDir(src) === dest) return false
    if (dest === src || dest.startsWith(src + '/')) return false
    try {
      await window.api.rename(srcPath, join(destDir, baseName(srcPath)))
    } catch (e) {
      window.alert(isExistsError(e) ? t('err.nameExists') : (t('err.move') || 'Could not move: ') + e.message)
      return false
    }
    onPathMoved?.(srcPath, join(destDir, baseName(srcPath)))
    await refreshParentOf(srcPath)
    if (childrenMap[destDir] !== undefined) await loadDir(destDir)
    setExpanded((s) => new Set(s).add(destDir))
    return true
  }

  const namesIn = (dir) => (entriesOf(dir) || []).map((entry) => entry.name)

  // Put an entry at a place in a folder: before the entry named `before`, or
  // last. From another folder it is moved there first.
  const placeInto = async (srcPath, dir, before) => {
    const name = baseName(srcPath)
    const names = namesIn(dir)
    if (normalizePathKey(parentDir(srcPath)) !== normalizePathKey(dir) && !(await moveInto(srcPath, dir))) return
    treeOrder.set(dir, placeBefore(names, name, before))
  }

  // One step up or down among its neighbours (Alt+↑ / Alt+↓ on a row; the
  // menu on phones, which have no drag).
  const nudge = (node, place, step) => {
    const list = place.roots ? folderRoots : namesIn(place.dir)
    const item = place.roots ? node.path : node.name
    const at = list.indexOf(item)
    if (at < 0 || !list[at + step]) return
    const next = placeBefore(list, item, step < 0 ? list[at - 1] : list[at + 2] ?? null)
    if (place.roots) onReorderRoots?.(next)
    else treeOrder.set(place.dir, next)
    // React moves the row in the DOM, which takes the focus from it.
    requestAnimationFrame(() => {
      const row = [...(treeRef.current?.querySelectorAll('.tree-row[data-path]') || [])].find((el) => el.dataset.path === node.path)
      row?.focus({ preventScroll: true })
      row?.scrollIntoView({ block: 'nearest' })
    })
  }

  // Where a drag over this row would land. Between two rows: the upper / lower
  // edge of a row (a folder's middle is the folder itself); under an open
  // folder's row it is that folder's first place; under the last entry of a
  // folder the pointer further left means the folder around it (Notion).
  // null: nowhere (onto itself, a folder into itself, where it already is).
  const dropSpot = (event, node, depth, place) => {
    const src = dragPathRef.current
    if (!src) return null
    const srcKey = normalizePathKey(src)
    const rect = event.currentTarget.getBoundingClientRect()
    const at = (event.clientY - rect.top) / rect.height
    if (isRootPath(src)) {
      // A workspace folder only changes places with the others.
      if (!onReorderRoots) return null
      let top = { node, place }
      while (top.place.up) top = top.place.up
      if (!top.place.roots) return null
      const index = top.place.index + (top.node === node && at < 0.5 ? 0 : 1)
      const before = folderRoots[index] ?? null
      const from = folderRoots.indexOf(src)
      if (index === from || index === from + 1) return null
      return { roots: true, before, line: before ? { path: before, edge: 'before', depth: 0 } : { end: true } }
    }
    const between = (dir, before, line) => {
      const dirKey = normalizePathKey(dir)
      if (dirKey === srcKey || dirKey.startsWith(srcKey + '/')) return null
      if (normalizePathKey(parentDir(src)) === dirKey) {
        const names = namesIn(dir)
        const from = names.indexOf(baseName(src))
        const to = before == null ? names.length : names.indexOf(before)
        if (to === from || to === from + 1) return null
      }
      return { dir, before, line }
    }
    if (node.type === 'dir') {
      const open = expanded.has(node.path)
      const inner = open ? entriesOf(node.path) || [] : []
      if (inner.length && at > 0.72) return between(node.path, inner[0].name, { path: node.path, edge: 'after', depth: depth + 1 })
      if (place.roots || (at >= 0.28 && at <= 0.72) || (open && at > 0.72)) {
        const key = normalizePathKey(node.path)
        if (key === srcKey || key.startsWith(srcKey + '/') || normalizePathKey(parentDir(src)) === key) return null
        return { into: node.path }
      }
    }
    if (at < 0.5) return between(place.dir, node.name, { path: node.path, edge: 'before', depth })
    let level = { node, place, depth }
    while (
      level.place.index === level.place.count - 1 && level.place.up && !level.place.up.place.roots &&
      event.clientX - rect.left < rowIndent(level.depth)
    ) level = level.place.up
    const siblings = entriesOf(level.place.dir) || []
    return between(level.place.dir, siblings[level.place.index + 1]?.name ?? null, { path: node.path, edge: 'after', depth: level.depth })
  }

  const dropKey = JSON.stringify(drop)
  const hoverHandlers = (spotOf) => ({
    onDragOver: (e) => {
      if (!dragPathRef.current) return
      e.stopPropagation()
      const spot = spotOf(e)
      if (JSON.stringify(spot) !== dropKey) setDrop(spot)
      if (!spot) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) setDrop(null)
    },
    onDrop: (e) => {
      const src = dragPathRef.current
      if (!src) return
      e.preventDefault()
      e.stopPropagation()
      const spot = spotOf(e)
      dragPathRef.current = null
      setDrop(null)
      if (!spot) return
      if (spot.into) moveInto(src, spot.into)
      else if (spot.roots) onReorderRoots?.(placeBefore(folderRoots, src, spot.before))
      else placeInto(src, spot.dir, spot.before)
    }
  })

  // The empty space under the rows: the end of the list.
  const emptySpot = () => {
    const src = dragPathRef.current
    if (!src || !defaultRoot) return null
    if (isRootPath(src)) {
      return onReorderRoots && folderRoots[folderRoots.length - 1] !== src ? { roots: true, before: null, line: { end: true } } : null
    }
    if (normalizePathKey(parentDir(src)) !== normalizePathKey(defaultRoot)) return { into: defaultRoot }
    const names = namesIn(defaultRoot)
    return folderRoots.length === 1 && names[names.length - 1] !== baseName(src)
      ? { dir: defaultRoot, before: null, line: { end: true } }
      : null
  }

  const hoverDir = drop?.into && !expanded.has(drop.into) ? drop.into : null
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle
  useEffect(() => {
    if (!hoverDir) return undefined
    const timer = setTimeout(() => toggleRef.current({ path: hoverDir }), OPEN_ON_HOVER_MS)
    return () => clearTimeout(timer)
  }, [hoverDir])

  const commitRename = async () => {
    if (!rename || committingRef.current) return
    const { path, value } = rename
    const clean = value.trim()
    setRename(null)
    if (!clean || clean === baseName(path)) return
    if (!isValidName(clean)) {
      window.alert((t('err.invalidName') || 'Invalid name: ') + clean)
      return
    }
    committingRef.current = true
    try {
      await window.api.rename(path, join(parentDir(path), clean))
      onPathMoved?.(path, join(parentDir(path), clean))
      await refreshParentOf(path)
    } catch (e) {
      window.alert(isExistsError(e) ? t('err.nameExists') : (t('err.rename') || 'Could not rename: ') + e.message)
    } finally {
      committingRef.current = false
    }
  }

  // Inline rename of a row that is currently shown (not a workspace root).
  // Returns false when the row is not in the tree, so the caller can fall
  // back to the rename dialog.
  const treeRef = useRef(null)
  const startRenameRef = useRef(null)
  startRenameRef.current = (path) => {
    if (!path || isRootPath(path)) return false
    const key = normalizePathKey(path)
    const row = [...(treeRef.current?.querySelectorAll('.tree-row[data-path]') || [])]
      .find((el) => normalizePathKey(el.dataset.path) === key)
    if (!row) return false
    row.scrollIntoView?.({ block: 'nearest' })
    setMenu(null)
    setRename({ path: row.dataset.path, value: baseName(row.dataset.path) })
    return true
  }
  useEffect(() => {
    if (!apiRef) return
    apiRef.current = { startRename: (path) => startRenameRef.current?.(path) ?? false }
    return () => { apiRef.current = null }
  }, [apiRef])

  // The section title: folds the section when there are two (VS Code's
  // explorer sections), else a plain label.
  const title = cloud ? t('cloud.title') : t('workspace.title')
  const titleNode = collapsible ? (
    <button
      type="button"
      className="sidebar-title sidebar-section-toggle"
      aria-expanded={!collapsed}
      title={collapsed ? t('side.expandSection') : t('side.collapseSection')}
      onClick={() => onToggleCollapsed?.()}
    >
      <Icon name="chevron-right" size={13} className={`sidebar-section-chevron${collapsed ? '' : ' chevron-expanded'}`} />
      <span>{title}</span>
    </button>
  ) : (
    <span className="sidebar-title">{title}</span>
  )

  // 云空间: its own head (title, sync status, +) and empty state.
  if (cloud && (collapsed || !folderRoots.length)) {
    return (
      <div className={`sidebar sidebar-cloud${collapsed ? ' collapsed' : ''}`} data-variant="cloud">
        <div className="sidebar-head">
          {titleNode}
          <div className="sidebar-head-actions">
            {headStatus}
            <button title={t('cloud.addTitle')} onClick={() => onAddCloudFolder?.()}>
              <Icon name="plus" size={15} />
            </button>
          </div>
        </div>
        {!collapsed && (
          <div className="tree-empty sidebar-cloud-empty">
            {t('cloud.empty')}
            {' · '}
            <button type="button" className="sidebar-cloud-add" onClick={() => onAddCloudFolder?.()}>{t('cloud.add')}</button>
          </div>
        )}
      </div>
    )
  }

  // Workspace folded (a second section is shown below it).
  if (!cloud && collapsible && collapsed) {
    return (
      <div className="sidebar collapsed" data-variant="workspace">
        <div className="sidebar-head">{titleNode}</div>
      </div>
    )
  }

  // Empty state: no folder roots yet.
  if (!folderRoots.length) {
    if (collapsible) {
      return (
        <div className="sidebar" data-variant="workspace">
          <div className="sidebar-head">{titleNode}</div>
          <div className="sidebar-empty">
            <div className="sidebar-empty-panel">
              <div className="sidebar-empty-icon">
                <Icon name="folder" size={24} />
              </div>
              <button className="btn-primary sidebar-empty-action" onClick={() => onAddFolder()}>
                <Icon name="folder" size={15} />
                {t('workspace.addFolder')}
              </button>
            </div>
          </div>
        </div>
      )
    }
    return (
      <div className="sidebar-empty">
        <div className="sidebar-empty-panel">
          <div className="sidebar-empty-icon">
            <Icon name="folder" size={24} />
          </div>
          <button className="btn-primary sidebar-empty-action" onClick={() => onAddFolder()}>
            <Icon name="folder" size={15} />
            {t('workspace.addFolder')}
          </button>
        </div>
      </div>
    )
  }

  // Inline confirm (✓) / cancel (✗) buttons shown while creating or renaming.
  // onMouseDown preventDefault keeps the input focused so clicking a button
  // doesn't first fire the input's blur-to-commit.
  const editActions = (onConfirm, onCancel) => (
    <span className="tree-edit-actions" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="tree-edit-btn confirm"
        title={t('edit.confirm')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => { e.stopPropagation(); onConfirm() }}
      >
        <Icon name="check" size={13} />
      </button>
      <button
        type="button"
        className="tree-edit-btn cancel"
        title={t('edit.cancel')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => { e.stopPropagation(); onCancel() }}
      >
        <Icon name="close" size={12} />
      </button>
    </span>
  )

  // Render the inline creation input
  const renderCreatingInput = (depth) => (
    <div className="tree-row creating-row" style={{ paddingLeft: 8 + depth * 14 }}>
      <span className="tree-chevron" />
      <Icon name={creating.type === 'file' ? 'file' : 'folder'} size={15} className="tree-icon" />
      <input
        className="tree-rename"
        autoFocus
        value={creating.value}
        onFocus={(e) => {
          // Preselect the name without its extension — once, on mount. (Doing
          // this in an effect keyed on `creating` reselected on every keystroke,
          // so each new character overwrote the last.)
          const dot = creating.value.lastIndexOf('.')
          if (dot > 0) e.target.setSelectionRange(0, dot)
          else e.target.select()
        }}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setCreating({ ...creating, value: e.target.value })}
        // Commit when focus leaves the input (clicking elsewhere), matching the
        // rename field — so a typed name is never silently lost.
        onBlur={commitCreate}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') { e.preventDefault(); commitCreate() }
          if (e.key === 'Escape') setCreating(null)
        }}
      />
      {editActions(commitCreate, () => setCreating(null))}
    </div>
  )

  // `place`: where the row stands — { dir, index, count, roots, up }, `up`
  // being the folder around it ({ node, place, depth }).
  const renderNode = (node, depth, place) => {
    const isDir = node.type === 'dir'
    const isOpen = expanded.has(node.path)
    const isActive = node.path === activePath
    const renaming = rename && rename.path === node.path
    const isDropTarget = isDir && drop?.into === node.path
    const line = drop?.line?.path === node.path ? drop.line : null
    const isRoot = isRootPath(node.path)
    const away = isRoot && awaySet.has(normalizePathKey(node.path))
    const connectable = away && connectableSet.has(normalizePathKey(node.path))
    const canDrag = !renaming && !touchUi && (!isRoot || (place.roots && Boolean(onReorderRoots) && folderRoots.length > 1))
    const self = { node, place, depth }
    const inner = isDir && isOpen ? entriesOf(node.path) || [] : []
    return (
      <div key={node.path}>
        <div
          ref={isActive ? activeRowRef : undefined}
          className={`tree-row${isActive ? ' active' : ''}${isDropTarget ? ' drag-over' : ''}${line ? ` drop-${line.edge}` : ''}${away ? ' is-away' : ''}`}
          style={{ paddingLeft: rowIndent(depth), '--drop-left': line ? `${rowIndent(line.depth)}px` : undefined }}
          data-path={node.path}
          // Focusable on click, so F2 renames the row the user picked
          // (a folder too) rather than the open document.
          tabIndex={-1}
          // No drag on phones (like the tabs): a long press is the menu there,
          // and Android's WebView turned it into a drag that tried to move
          // the file onto whatever row it ended on.
          draggable={canDrag}
          onDragStart={(e) => {
            if (!canDrag) {
              e.preventDefault()
              return
            }
            dragPathRef.current = node.path
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData('text/plain', node.path)
            e.dataTransfer.setData(TREE_PATH_TYPE, node.path)
          }}
          onDragEnd={() => {
            dragPathRef.current = null
            setDrop(null)
          }}
          {...hoverHandlers((e) => dropSpot(e, node, depth, place))}
          onKeyDown={(e) => {
            if (renaming || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
            if (place.roots && !onReorderRoots) return
            e.preventDefault()
            e.stopPropagation()
            nudge(node, place, e.key === 'ArrowUp' ? -1 : 1)
          }}
          onClick={() => (isDir ? toggle(node) : onOpenFile(node.path))}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            const syncCandidate = syncSupported ? syncRootForPath(node.path) : null
            const syncRootPath = syncCandidate && (!canSyncRoot || canSyncRoot(syncCandidate)) ? syncCandidate : null
            setMenu({
              x: e.clientX,
              y: e.clientY,
              node,
              isRoot,
              place,
              // Folders of this row arranged by hand: back to the order by name.
              handOrdered: [isDir && node.path, !place.roots && place.dir].filter((dir) => dir && treeOrder.of(dir)),
              variant,
              inWorkspace: workspaceRootSet.has(normalizePathKey(node.path)),
              syncRootPath,
              syncRootRegistered: syncRootPath ? syncRootSet.has(normalizePathKey(syncRootPath)) : false
            })
          }}
          title={displayPath(node.path)}
        >
          {isDir ? (
            <Icon name="chevron-right" size={14} className={`tree-chevron${isOpen ? ' chevron-expanded' : ''}`} />
          ) : (
            <span className="tree-chevron" />
          )}
          <Icon name={isDir ? (isOpen ? 'folder-open' : 'folder') : 'file'} size={15} className="tree-icon" />
          {renaming ? (
            <>
              <input
                className="tree-rename"
                autoFocus
                value={rename.value}
                onFocus={(e) => {
                  // Preselect the name (without extension), like the new-file input.
                  const dot = rename.value.lastIndexOf('.')
                  if (dot > 0) e.target.setSelectionRange(0, dot)
                  else e.target.select()
                }}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setRename({ ...rename, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename()
                  if (e.key === 'Escape') setRename(null)
                }}
                onBlur={commitRename}
              />
              {editActions(commitRename, () => setRename(null))}
            </>
          ) : (
            <span className="tree-label">{node.name}</span>
          )}
          {!renaming && cloud && isRoot && unconnectedSet.has(normalizePathKey(node.path)) && (
            <span className="tree-note">{t('cloud.notConnected')}</span>
          )}
          {!renaming && away && (
            <span className="tree-note tree-away" title={t(connectable ? 'workspace.awayHint' : 'workspace.missingHint')}>
              {t(connectable ? 'workspace.away' : 'workspace.missing')}
            </span>
          )}
          {!renaming && connectable && onConnectFolder && (
            <button
              type="button"
              className="tree-connect"
              onClick={(e) => { e.stopPropagation(); onConnectFolder(node.path) }}
            >
              {t('workspace.connect')}
            </button>
          )}
          {!renaming && cloudRootSet.has(normalizePathKey(node.path)) && (
            <span className="tree-cloud-badge" title={t('cloud.badge')} aria-label={t('cloud.badge')}>
              <Icon name="cloud" size={13} />
            </span>
          )}
        </div>
        {/* Inline creation input inside this directory */}
        {isDir && isOpen && creating && creating.dir === node.path && renderCreatingInput(depth + 1)}
        {inner.map((c, index) => renderNode(c, depth + 1, { dir: node.path, index, count: inner.length, up: self }))}
        {/* Expanded but nothing to show (the tree only lists Markdown/text and
            subfolders) — say so instead of looking like the click did nothing. */}
        {isDir && isOpen && childrenMap[node.path]?.length === 0 &&
          !(creating && creating.dir === node.path) && (
            <div className="tree-empty tree-empty-nested" style={{ paddingLeft: 8 + (depth + 1) * 14 }}>
              {t(connectable ? 'workspace.awayHint' : away ? 'workspace.missingHint' : 'side.emptyFolder')}
            </div>
          )}
      </div>
    )
  }

  return (
    <div className={`sidebar${cloud ? ' sidebar-cloud' : ''}`} data-variant={variant}>
      <div className="sidebar-head">
        {titleNode}
        <div className="sidebar-head-actions">
          {cloud && headStatus}
          {cloud && (
            <button title={t('cloud.addTitle')} onClick={() => onAddCloudFolder?.()}>
              <Icon name="plus" size={15} />
            </button>
          )}
          {/* 云空间 keeps its title short (status + add); new file / folder
              are in the context menu there. */}
          {!cloud && <>
          <button className="workspace-add-root" title={t('workspace.addFolder')} onClick={() => onAddFolder()}>
            <Icon name="folder-open" size={15} />
          </button>
          <span className="sidebar-action-sep" aria-hidden="true" />
          <button title={t('side.newFile')} onClick={() => startNewFile(null)}>
            <Icon name="file-plus" size={15} />
          </button>
          <button title={t('side.newFolder')} onClick={() => startNewFolder(null)}>
            <Icon name="folder-plus" size={15} />
          </button>
          <span className="sidebar-action-sep" aria-hidden="true" />
          <button
            className={`tree-fold-all${expanding ? ' is-busy' : ''}`}
            data-fold-action={foldAction || 'none'}
            aria-busy={expanding}
            disabled={!foldAction}
            title={expanding ? t('side.expanding') : foldAction === 'expand' || !foldAction ? t('side.expandAll') : t('side.collapseAll')}
            onClick={async () => {
              const limited = await toggleAll()
              if (limited) fireToast(t('side.expandLimited', { n: limited }))
            }}
          >
            <Icon name={foldAction === 'expand' || !foldAction ? 'expand' : 'collapse'} size={15} />
          </button>
          </>}
        </div>
      </div>
      <div
        ref={treeRef}
        className="tree"
        {...hoverHandlers(emptySpot)}
        onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, node: null, isRoot: false }) }}
        onDoubleClick={(e) => {
          // Only the empty area (the .tree itself, not a row) surfaces the menu —
          // double-clicking a file/folder keeps its normal open/toggle behavior.
          if (e.target === e.currentTarget) setMenu({ x: e.clientX, y: e.clientY, node: null, isRoot: false })
        }}
      >
        {/* Multi-root: each folderRoot is a synthetic top-level folder node. */}
        {!folderRoots.length ? (
          <div className="tree-empty">{t('side.empty')}</div>
        ) : (
          folderRoots.map((root, index) =>
            renderNode({ name: baseName(root), path: root, type: 'dir' }, 0, { roots: true, index, count: folderRoots.length })
          )
        )}
        {drop?.line?.end && <div className="tree-drop-end" aria-hidden="true" />}
      </div>

      <SidebarContextMenu
        menu={menu}
        t={t}
        onClose={closeMenu}
        onNewFile={startNewFile}
        onNewFolder={startNewFolder}
        onAddFolder={onAddFolder}
        onOpenRight={onOpenRight}
        onRemoveFolder={onRemoveFolder}
        onEnableSyncFolder={onEnableSyncFolder}
        onCopyText={copyText}
        onRename={(node) => setRename({ path: node.path, value: node.name })}
        onDuplicate={doDuplicate}
        onExportPdf={onExportPdf}
        onExportHtml={onExportHtml}
        onExportImage={onExportImage}
        onPrint={onPrint}
        onExportPandoc={onExportPandoc}
        onShowHistory={onShowHistory}
        onDelete={doDelete}
        onNudge={touchUi ? nudge : undefined}
        onSortByName={(dir) => treeOrder.clear(dir)}
        onAddToWorkspace={onAddToWorkspace}
        onOpenSyncSettings={onOpenSyncSettings}
        onStopSync={onStopSync}
      />
    </div>
  )
}
