// The models a service offers, as a list under a field: type to filter, or
// type a name that is not in it. Models that do not write text (pictures,
// speech …) are put aside, one click away. In the flow of the page, never an
// overlay: the cards around it clip.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { isChatModel } from '../../../../shared/ai/services.js'

export default function ModelPicker({ t, value, onChange, models, aside, loading, onNeed, onReload, open, setOpen, invalid, autoFocus = false, placeholder }) {
  const [typed, setTyped] = useState(false) // the text filters only once it was typed
  const [all, setAll] = useState(false)
  const [at, setAt] = useState(-1)
  const listRef = useRef(null)
  const inputRef = useRef(null)
  const listId = useId()
  const chat = useMemo(() => (models || []).filter((name) => isChatModel(name, aside)), [models, aside])
  const hidden = (models?.length || 0) - chat.length
  const base = all || !chat.length ? models || [] : chat
  const query = typed ? value.trim().toLowerCase() : ''
  const matching = (list) => list.filter((name) => name.toLowerCase().includes(query))
  const shown = query ? (matching(base).length ? matching(base) : matching(models || [])) : base

  useEffect(() => { setAt(-1) }, [query, models, all])
  useEffect(() => { if (!open) setTyped(false) }, [open])
  useEffect(() => { if (autoFocus) inputRef.current?.focus() }, [autoFocus])
  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector(at >= 0 ? '[data-at=true]' : '[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [open, at, shown.length])

  const pick = (name) => { onChange(name, true); setTyped(false); setOpen(false) }
  const onKeyDown = (event) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) { setOpen(true); onNeed?.(); return }
      if (shown.length) setAt((now) => (now < 0 ? (event.key === 'ArrowDown' ? 0 : shown.length - 1) : (now + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length))
    } else if (event.key === 'Enter' && open) {
      event.preventDefault()
      const name = at >= 0 ? shown[at] : typed && shown.length === 1 ? shown[0] : value.trim()
      if (name) pick(name)
    } else if (event.key === 'Escape' && open) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
  }
  return (
    <div className={`hm-model-picker${open ? ' open' : ''}${invalid ? ' invalid' : ''}`}>
      <div className="hm-model-input">
        <input
          ref={inputRef} name="model" spellCheck={false} autoComplete="off" role="combobox" aria-expanded={open} aria-controls={listId} aria-label={t('settings.assistant.model')}
          value={value}
          placeholder={placeholder || (loading ? t('ais.modelLoading') : models ? t('ais.modelPick', { n: base.length }) : t('settings.assistant.modelHint'))}
          onFocus={() => { onNeed?.(); if (models) setOpen(true) }}
          onClick={() => { if (models) setOpen(true) }}
          onChange={(event) => { setTyped(true); if (models) setOpen(true); onChange(event.target.value, false) }}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="sync-icon-btn" data-ai-models disabled={loading} title={t(models ? 'ais.modelReload' : 'settings.assistant.loadModels')} aria-label={t(models ? 'ais.modelReload' : 'settings.assistant.loadModels')} onClick={onReload}>
          <Icon name="refresh" size={14} className={loading ? 'spin' : ''} />
        </button>
      </div>
      {open && models && (
        <div className="hm-model-panel">
          <div className="hm-model-list" id={listId} role="listbox" ref={listRef}>
            {shown.map((name, index) => (
              <button
                key={name} type="button" role="option" tabIndex={-1} aria-selected={name === value} data-at={index === at || undefined} data-model={name}
                className="hm-model-option" onMouseDown={(event) => event.preventDefault()} onMouseMove={() => { if (at !== index) setAt(index) }} onClick={() => pick(name)}
              >
                <span>{name}</span>
                {name === value && <Icon name="check" size={13} />}
              </button>
            ))}
            {!shown.length && value.trim() && <p className="hm-model-empty">{t('ais.modelNone', { name: value.trim() })}</p>}
          </div>
          {hidden > 0 && chat.length > 0 && !all && !query && (
            <div className="hm-model-more">
              <span>{t('ais.modelHidden', { n: hidden })}</span>
              <button type="button" className="hm-assistant-link" onMouseDown={(event) => event.preventDefault()} onClick={() => setAll(true)}>{t('ais.modelShowAll')}</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
