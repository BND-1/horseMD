// The two menus of AI 对话's field: `/` commands and the service / model.
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { usePopover } from '../../hooks/usePopover.js'
import { aiErrorText } from '../../lib/assistant/ai-client.js'
import { ServiceMark } from './ServiceMark.jsx'
import ModelPicker from './ModelPicker.jsx'

export function CommandMenu({ commands, at, onHover, onPick, onCustomize, t }) {
  const ref = useRef(null)
  useEffect(() => { ref.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [at, commands.length])
  return (
    <div className="hm-chat-menu" data-chat-commands>
      <div className="hm-chat-menu-list" role="listbox" id="hm-chat-commands" aria-label={t('chat.commands')} ref={ref}>
        {commands.map((command, index) => (
          <div key={command.id} role="presentation">
            {(index === 0 || commands[index - 1].group !== command.group) && <div className="hm-chat-menu-label">{t(`chat.cmdGroup.${command.group}`)}</div>}
            <button
              type="button" role="option" tabIndex={-1} id={`hm-chat-command-${command.id}`} aria-selected={index === at} data-chat-command={command.id} className="hm-chat-menu-item"
              onMouseDown={(event) => event.preventDefault()} onMouseMove={() => { if (index !== at) onHover(index) }} onClick={() => onPick(command)}
            >
              <Icon name={command.icon} size={15} />
              <strong>{command.name}</strong>
              <small>{command.desc}</small>
            </button>
          </div>
        ))}
      </div>
      <div className="hm-chat-menu-foot">
        <span>{t('chat.commandHint')}</span>
        <button type="button" className="hm-assistant-link" data-chat-customize onMouseDown={(event) => event.preventDefault()} onClick={onCustomize}>{t('pr.customize')}</button>
      </div>
    </div>
  )
}

export function ServiceMenu({ services, service, onPick, onManage, menuRef, t }) {
  const { open, setOpen, ref } = usePopover()
  const [models, setModels] = useState(null) // the current service's list
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [error, setError] = useState(null)
  const [choosing, setChoosing] = useState(false)
  menuRef.current = () => setOpen(true)
  useEffect(() => { if (!open) { setChoosing(false); setQuery(''); setError(null) } }, [open])
  useEffect(() => { setModels(null) }, [service?.id])
  const load = async () => {
    setLoading(true)
    setError(null)
    const result = await window.api.aiModels({ id: service.id })
    setLoading(false)
    if (result.ok) setModels(result.models)
    else setError(result)
  }
  const useModel = async (model) => {
    setLoading(true)
    const { id, service: kind, name, baseUrl } = service
    const result = await window.api.aiSave({ id, service: kind, name, baseUrl, model })
    setLoading(false)
    if (result.ok) { onPick(id, model); setOpen(false) } else setError(result)
  }
  if (!service) return null
  return (
    <div className="hm-chat-service" ref={ref}>
      <button type="button" className="hm-chat-service-button" data-chat-service aria-haspopup="dialog" aria-expanded={open} aria-label={t('chat.service')} title={`${service.name} · ${service.model}`} onClick={() => setOpen(!open)}>
        <ServiceMark service={service.service} size="xs" />
        <span>{service.model}</span>
        <Icon name="chevron-down" size={11} />
      </button>
      {open && (
        <div className="hm-chat-menu hm-chat-service-menu" role="dialog" aria-label={t('chat.service')}>
          <div className="hm-chat-menu-list">
            {services.items.map((item) => (
              <button key={item.id} type="button" className="hm-chat-menu-item service" data-chat-service-id={item.id} aria-pressed={item.id === service.id} onClick={() => { onPick(item.id); if (item.id !== service.id) setOpen(false) }}>
                <ServiceMark service={item.service} size="sm" />
                <span className="hm-chat-service-copy"><strong>{item.name}</strong><small>{item.model}</small></span>
                {item.id === service.id && <Icon name="check" size={14} />}
              </button>
            ))}
          </div>
          {choosing ? (
            <div className="hm-chat-models">
              <ModelPicker t={t} autoFocus value={query} models={models} loading={loading} open={Boolean(models)} setOpen={(on) => { if (!on) setChoosing(false) }} onReload={load} onChange={(name, picked) => { setQuery(name); if (picked) useModel(name) }} />
              {error && <p className="hm-assistant-error" role="alert">{aiErrorText(t, error)}</p>}
            </div>
          ) : (
            <button type="button" className="hm-chat-menu-row" data-chat-models onClick={() => { setChoosing(true); if (!models) load() }}><Icon name="command" size={14} />{t('chat.otherModel', { name: service.name })}</button>
          )}
          <button type="button" className="hm-chat-menu-row" data-chat-manage onClick={() => { setOpen(false); onManage() }}><Icon name="settings" size={14} />{t('chat.manage')}</button>
        </div>
      )}
    </div>
  )
}
