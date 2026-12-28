import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Icon } from './icons.jsx'
import { displayPath } from '../paths.js'
import { externalEdits } from '../lib/external-edits.js'
import { isTabMissing } from '../lib/tab-state.js'

const LOOK_AGAIN_MS = 5000

// The end of a path that tells two places apart: folder / file.
const shortPath = (path) => displayPath(path).split(/[\\/]/).filter(Boolean).slice(-2).join('/')

// Over a document's pane: another program is changing the file (a dot that
// breathes, no words, fades by itself), or the file is no longer there (it stays, so at the
// bottom: at the top it covered the title). The text never moves for it.
export default function FileNotice({ tab, left, width, below, onOpenMoved, onSaveAs, onClose, t }) {
  const phase = useSyncExternalStore(externalEdits.subscribe, () => externalEdits.phase(tab.id))
  const missing = isTabMissing(tab)
  const [moved, setMoved] = useState(null)
  const [hidden, setHidden] = useState('')
  const savedRef = useRef('')
  savedRef.current = tab.savedContent ?? ''

  // Looked for again while the notice shows: an agent that renumbers folders
  // writes the new file a moment after the old one is gone.
  useEffect(() => {
    setMoved(null)
    if (!missing) {
      setHidden('')
      return undefined
    }
    if (!window.api.findMovedFile) return undefined
    let live = true
    let timer = null
    const look = async () => {
      const found = document.visibilityState === 'hidden'
        ? undefined
        : await window.api.findMovedFile(tab.path, savedRef.current).catch(() => null)
      if (!live) return
      if (found !== undefined) setMoved((prev) => (prev?.path === found?.path ? prev : found))
      timer = setTimeout(look, LOOK_AGAIN_MS)
    }
    look()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [missing, tab.path])

  const place = { left: `calc(${left}% + ${width / 2}%)`, maxWidth: `calc(${width}% - 24px)` }
  if (missing) {
    if (hidden === tab.path) return null
    return (
      <div className="hm-file-notice is-missing" role="status" style={place}>
        <span className="hm-file-notice-text">
          {moved ? t(moved.exact ? 'fileNotice.moved' : 'fileNotice.renumbered', { place: shortPath(moved.path) }) : t('fileNotice.missing')}
        </span>
        <span className="hm-file-notice-actions">
          {moved && (
            <button type="button" className="primary" title={displayPath(moved.path)} onClick={() => onOpenMoved(tab.id, moved.path)}>
              {t('fileNotice.open')}
            </button>
          )}
          <button type="button" onClick={() => onSaveAs(tab.id)}>{t('fileNotice.saveAs')}</button>
          <button type="button" onClick={() => onClose(tab.id)}>{t('fileNotice.closeTab')}</button>
          <button type="button" className="is-icon" title={t('fileNotice.hide')} aria-label={t('fileNotice.hide')} onClick={() => setHidden(tab.path)}>
            <Icon name="close" size={13} />
          </button>
        </span>
      </div>
    )
  }
  if (!phase) return null
  // Beside the text, in the page's right margin; `below` what is in that corner
  // (a close button, the large-file notice).
  const label = t('fileNotice.busy')
  return (
    <div
      className={`hm-file-pulse is-${phase}`}
      role="status"
      aria-label={label}
      title={label}
      style={{ left: `calc(${left + width}% - 48px)`, top: below ? 54 : undefined }}
    />
  )
}
