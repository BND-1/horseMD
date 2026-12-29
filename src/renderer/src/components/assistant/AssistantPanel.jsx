// The side panel right of the document: AI 对话 and 终端, whichever are on
// (docs/ai-and-agent-prd.md). Loaded with its first opening; hidden, not
// unmounted, when closed — a terminal keeps running.
import { lazy, Suspense, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { useColDrag } from '../../hooks/useColDrag.js'
import { PANEL_DEFAULT } from '../../hooks/useAssistant.js'
import { carriesFiles, dropEffectOf, droppedEntries } from '../../lib/panel-drop.js'
import ChatPane from './ChatPane.jsx'
import { installTips } from './tips.js'
import '../../styles/assistant.css'

installTips()
const TerminalPane = lazy(() => import('./TerminalPane.jsx'))

export default function AssistantPanel({ t, assistant, services, settings, tab, onOpenSettings }) {
  const { available, tab: active, open, width, show, close, setWidth, documents } = assistant
  const [slot, setSlot] = useState(null) // the chat's own buttons go into the head
  // What each pane does with files dropped anywhere on the panel, and the words
  // shown while they are over it: { hint, take }.
  const drops = useRef({})
  const [dropping, setDropping] = useState('')
  const dropHandlers = {
    onDragOver: (event) => {
      if (!carriesFiles(event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = dropEffectOf(event.dataTransfer)
      setDropping(drops.current[active]?.hint || '')
    },
    onDragLeave: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDropping('') },
    onDrop: (event) => {
      setDropping('')
      if (!carriesFiles(event.dataTransfer)) return
      event.preventDefault()
      event.stopPropagation()
      const entries = droppedEntries(event.dataTransfer, window.api.getPathForDroppedFile)
      if (entries.length) drops.current[active]?.take(entries)
    }
  }
  const startDrag = useColDrag({
    bodyClass: 'resizing-pane',
    onStart: (event) => ({ x: event.clientX, width }),
    onMove: (event, start) => setWidth(start.width + start.x - event.clientX)
  })
  const document = tab && tab.kind !== 'settings' ? { id: tab.id, title: tab.title, path: tab.path } : null
  return (
    <>
      <div
        className="pane-left-resizer hm-assistant-resizer" role="separator" aria-orientation="vertical" title={t('side.resize')}
        style={open ? undefined : { display: 'none' }}
        onMouseDown={startDrag} onDoubleClick={() => setWidth(PANEL_DEFAULT)}
      />
      <aside className="hm-assistant" aria-label={t('assistant.panel')} style={{ width, display: open ? undefined : 'none' }} {...dropHandlers}>
        <div className="hm-assistant-head" role="tablist" aria-label={t('assistant.panel')}>
          {available.map((name) => (
            <button key={name} type="button" role="tab" aria-selected={active === name} className={`hm-assistant-tab${active === name ? ' active' : ''}`} onClick={() => show(name)}>
              <Icon name={name === 'chat' ? 'sparkle' : 'terminal'} size={14} />
              {t(`assistant.${name}`)}
            </button>
          ))}
          <span className="hm-chat-spacer" />
          <span className="hm-assistant-slot" ref={setSlot} style={active === 'chat' ? undefined : { display: 'none' }} />
          <button type="button" className="icon-btn" data-assistant-close data-tip={t('assistant.close')} aria-label={t('assistant.close')} onClick={close}><Icon name="close" size={16} /></button>
        </div>
        {available.includes('chat') && (
          <div className="hm-assistant-body" style={active === 'chat' ? undefined : { display: 'none' }}>
            <ChatPane t={t} visible={open && active === 'chat'} documents={documents} document={document} tab={tab} services={services} slot={slot} drops={drops} onOpenSettings={onOpenSettings} />
          </div>
        )}
        {available.includes('terminal') && (
          <div className="hm-assistant-body" style={active === 'terminal' ? undefined : { display: 'none' }}>
            <Suspense fallback={null}>
              <TerminalPane t={t} visible={open && active === 'terminal'} documents={documents} document={document} tab={tab} settings={settings} drops={drops} onOpenSettings={onOpenSettings} />
            </Suspense>
          </div>
        )}
        {dropping && (
          <div className="hm-drop-open-overlay in-panel" aria-hidden="true">
            <div className="hm-drop-open-card">
              <span className="hm-drop-open-icon"><Icon name={active === 'chat' ? 'sparkle' : 'terminal'} size={22} /></span>
              <strong>{t(`${dropping}.title`)}</strong>
              <span>{t(`${dropping}.hint`)}</span>
            </div>
          </div>
        )}
      </aside>
    </>
  )
}
