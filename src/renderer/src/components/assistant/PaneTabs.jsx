// The open conversations or terminals of a pane, side by side (VS Code,
// Cursor): each goes on while another is in front. `state`: 'running' |
// 'new' (something to look at) | 'over'.
import { useEffect, useRef } from 'react'
import { Icon } from '../icons.jsx'

export default function PaneTabs({ t, label, items, activeId, onPick, onClose, onAdd, addLabel, addProps }) {
  const list = useRef(null)
  const active = items.find((item) => item.id === activeId)
  useEffect(() => { list.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [activeId, items.length, active?.title])
  const onKeyDown = (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!move || event.target.getAttribute('role') !== 'tab') return
    event.preventDefault()
    const tabs = [...list.current.querySelectorAll('[role=tab]')]
    tabs[(tabs.indexOf(event.target) + move + tabs.length) % tabs.length].focus()
  }
  // A wheel moves the row sideways; the focus stays where the user types.
  const onWheel = (event) => { if (!event.deltaX) list.current.scrollLeft += event.deltaY }
  return (
    <div className="hm-pane-tabs" onMouseDown={(event) => event.preventDefault()}>
      <div className="hm-pane-tabs-list" role="tablist" aria-label={label} ref={list} onKeyDown={onKeyDown} onWheel={onWheel}>
        {items.map((item) => (
          <div
            key={item.id} role="presentation" data-pane-tab={item.id} data-state={item.state || undefined}
            className={`hm-pane-tab${item.id === activeId ? ' active' : ''}`}
            onAuxClick={(event) => { if (event.button === 1 && item.closable !== false) { event.preventDefault(); onClose(item.id) } }}
          >
            <button type="button" role="tab" aria-selected={item.id === activeId} tabIndex={item.id === activeId ? 0 : -1} title={item.hint || item.title} onClick={() => onPick(item.id)}>
              <span className="hm-pane-tab-icon">{item.icon}{item.state && item.state !== 'over' && <i aria-label={t(`tabs.${item.state}`)} role="img" />}</span>
              <span className="hm-pane-tab-title">{item.title}</span>
              {item.note && <small>{item.note}</small>}
            </button>
            {item.closable !== false && (
              <button type="button" className="hm-pane-tab-close" data-pane-tab-close tabIndex={item.id === activeId ? 0 : -1} data-tip={t('tabs.close')} aria-label={t('tabs.closeNamed', { name: item.title })} onClick={() => onClose(item.id)}><Icon name="close" size={11} /></button>
            )}
          </div>
        ))}
      </div>
      <button type="button" className="icon-btn" data-tip={addLabel} aria-label={addLabel} onClick={onAdd} {...addProps}><Icon name="plus" size={15} /></button>
    </div>
  )
}
