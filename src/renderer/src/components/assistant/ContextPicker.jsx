// What to send along with a question: the current document, open documents,
// any file or whole folder of the workspace, or something else from this
// computer. Folders are walked one level at a time (a workspace may be a slow
// network share); a search looks through the list quick open uses.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { baseName as basename, dirName as dirname } from '../../paths.js'

const LIMIT = 60

export default function ContextPicker({ documents, document: doc, withDocument, items, onToggle, onDocument, onFromDisk, onClose, t }) {
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState(null) // { path, root }
  const [children, setChildren] = useState([])
  const [loading, setLoading] = useState(false)
  const [at, setAt] = useState(0)
  const input = useRef(null)
  const list = useRef(null)
  const box = useRef(null)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    const onDown = (event) => { if (!box.current?.contains(event.target) && !event.target.closest?.('[data-chat-attach]')) onClose() }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [onClose])
  useEffect(() => {
    if (!folder) return undefined
    let current = true
    setLoading(true)
    setChildren([])
    window.api.readDir(folder.path).then((nodes) => { if (current) { setChildren(nodes || []); setLoading(false) } }, () => { if (current) setLoading(false) })
    return () => { current = false }
  }, [folder])

  const chosen = useMemo(() => new Set(items.map((item) => item.path || item.id)), [items])
  const rows = useMemo(() => {
    const roots = documents.roots()
    const open = documents.open().filter((entry) => entry.id !== doc?.id)
    const file = (path, where) => ({ kind: 'file', path, name: basename(path), where })
    const dir = (path, where) => ({ kind: 'folder', path, name: basename(path), where })
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (words.length) {
      const hit = (text) => words.every((word) => text.toLowerCase().includes(word))
      const files = documents.files()
      const inName = (row) => (hit(row.name) ? 0 : 1)
      const folders = new Map(roots.map((root) => [root, dir(root, dirname(root))]))
      for (const entry of files) {
        const root = roots.find((path) => entry.path.startsWith(path))
        for (let path = dirname(entry.path); root && path.length > root.length && !folders.has(path); path = dirname(path)) folders.set(path, dir(path, basename(root) + dirname(path).slice(root.length)))
      }
      const foundFolders = [...folders.values()].filter((row) => hit(row.name)).slice(0, 12)
      const openPaths = new Set(open.map((entry) => entry.path).filter(Boolean))
      const found = [
        ...open.filter((entry) => hit(entry.title)).map((entry) => (entry.path ? file(entry.path, dirname(entry.path)) : { kind: 'tab', id: entry.id, name: entry.title })),
        ...files.filter((entry) => !openPaths.has(entry.path) && entry.path !== doc?.path && hit(entry.rel || entry.name)).map((entry) => file(entry.path, dirname(entry.rel || '')))
      ].sort((a, b) => inName(a) - inName(b)).slice(0, LIMIT)
      return [
        ...(foundFolders.length ? [{ label: t('chat.pick.folders') }, ...foundFolders] : []),
        ...(found.length ? [{ label: t('chat.pick.files') }, ...found] : [])
      ]
    }
    if (folder) {
      return [
        { back: true, name: basename(folder.path) },
        { ...dir(folder.path), whole: true },
        ...children.map((node) => (node.type === 'dir' ? dir(node.path) : file(node.path)))
      ]
    }
    return [
      ...(doc ? [{ label: t('chat.withDoc') }, { kind: 'document', name: doc.title }] : []),
      ...(roots.length ? [{ label: t('chat.pick.workspace') }, ...roots.map((root) => dir(root))] : []),
      ...(open.length ? [{ label: t('chat.pick.open') }, ...open.slice(0, 30).map((entry) => (entry.path ? file(entry.path, basename(dirname(entry.path))) : { kind: 'tab', id: entry.id, name: entry.title }))] : [])
    ]
  }, [query, folder, children, doc?.id, doc?.title, doc?.path, documents, t])
  const usable = rows.filter((row) => !row.label)
  const marked = usable[Math.min(at, usable.length - 1)]
  useEffect(() => { list.current?.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' }) }, [at, rows])

  const enter = (path) => { setQuery(''); setFolder({ path }); setAt(1); input.current?.focus() }
  const goBack = () => {
    const roots = documents.roots()
    setFolder(roots.includes(folder.path) || !roots.some((root) => folder.path.startsWith(root)) ? null : { path: dirname(folder.path) })
    setAt(0)
    input.current?.focus()
  }
  const pick = (row) => {
    if (row.back) goBack()
    else if (row.kind === 'document') onDocument(!withDocument)
    else if (row.kind === 'folder' && !row.whole) enter(row.path)
    else onToggle(row)
  }
  const onKeyDown = (event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (move && usable.length) { event.preventDefault(); setAt((now) => (Math.min(now, usable.length - 1) + move + usable.length) % usable.length) }
    else if (event.key === 'Enter' && marked) { event.preventDefault(); pick(marked) }
    else if (event.key === 'Backspace' && !query && folder) { event.preventDefault(); goBack() }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() }
  }
  const isOn = (row) => (row.kind === 'document' ? withDocument : chosen.has(row.path || row.id))
  return (
    <div className="hm-chat-menu hm-chat-picker" role="dialog" aria-label={t('chat.attach')} data-chat-picker ref={box} onKeyDown={onKeyDown}>
      <label className="hm-chat-search"><Icon name="search" size={14} /><input ref={input} value={query} placeholder={t('chat.pick.search')} aria-label={t('chat.pick.search')} onChange={(event) => { setQuery(event.target.value); setAt(0) }} /></label>
      <div className="hm-chat-menu-list" ref={list}>
        {rows.map((row, index) => {
          if (row.label) return <div key={`label-${index}`} className="hm-chat-menu-label">{row.label}</div>
          const on = !row.back && isOn(row)
          const enters = row.kind === 'folder' && !row.whole
          return (
            <div key={row.back ? 'back' : `${row.whole ? 'whole' : row.kind}-${row.path || row.id || ''}`} className="hm-chat-pick" aria-current={row === marked || undefined} onMouseMove={() => { const to = usable.indexOf(row); if (to !== at) setAt(to) }}>
              <button type="button" tabIndex={-1} className="hm-chat-menu-item" title={row.path || row.name} data-pick={row.back ? 'back' : row.whole ? 'whole' : row.kind} aria-pressed={enters || row.back ? undefined : on} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(row)}>
                <Icon name={row.back ? 'chevron-left' : row.whole ? 'folder-plus' : enters ? 'folder' : 'file'} size={15} />
                <strong>{row.whole ? t('chat.pick.whole') : row.name}</strong>
                <small>{row.whole ? t('chat.pick.wholeDesc') : row.where}</small>
                {!enters && on && <Icon name="check" size={14} />}
                {enters && <Icon name="chevron-right" size={13} />}
              </button>
              {enters && <IconAdd on={on} name={row.name} onClick={() => onToggle(row)} t={t} />}
            </div>
          )
        })}
        {folder && !query && !loading && children.length === 0 && <p className="hm-chat-pick-none">{t('chat.pick.emptyFolder')}</p>}
        {query && rows.length === 0 && <p className="hm-chat-pick-none">{t('chat.pick.none')}</p>}
      </div>
      <div className="hm-chat-pick-foot">
        <button type="button" className="hm-chat-menu-row" data-pick-disk="file" onClick={() => onFromDisk('file')}><Icon name="file-plus" size={14} />{t('chat.pick.diskFile')}</button>
        <button type="button" className="hm-chat-menu-row" data-pick-disk="folder" onClick={() => onFromDisk('folder')}><Icon name="folder-plus" size={14} />{t('chat.pick.diskFolder')}</button>
      </div>
    </div>
  )
}

function IconAdd({ on, name, onClick, t }) {
  const label = t(on ? 'chat.pick.removeFolder' : 'chat.pick.addFolder', { name })
  return (
    <button type="button" tabIndex={-1} className={`hm-icon-action${on ? ' done' : ''}`} data-pick-add data-tip={label} aria-label={label} aria-pressed={on} onMouseDown={(event) => event.preventDefault()} onClick={onClick}>
      <Icon name={on ? 'check' : 'plus'} size={15} />
    </button>
  )
}
