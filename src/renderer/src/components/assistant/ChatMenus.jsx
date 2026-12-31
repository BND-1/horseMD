// The two menus of AI 对话's field: `/` commands and the service / model.
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { aiErrorText } from '../../lib/assistant/ai-client.js'
import { ServiceMark } from './ServiceMark.jsx'
import { isChatModel } from '../../../../shared/ai/services.js'
import { contextLimit, tokenCount } from '../../../../shared/ai/model-about.js'
import { lastAbout, modelSettings, useModelAbout } from './ModelSettings.jsx'
import ContextUsage from './ContextUsage.jsx'
import { useMenu } from './useMenu.js'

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

// One setting of the model, beside its name.
function Setting({ name, short, label, value, text, options, hint, onPick }) {
  const { open, setOpen, ref, onKeyDown } = useMenu()
  return (
    <div className="hm-chat-setting" ref={ref} data-chat-setting={name} data-value={value || 'default'}>
      <button type="button" className="hm-chat-service-button" aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${text}`} title={`${label}: ${text}`} onClick={() => setOpen(!open)}>
        {value ? <strong>{text}</strong> : <span>{short}</span>}
        <Icon name="chevron-down" size={11} />
      </button>
      {open && (
        <div className="hm-chat-menu hm-chat-setting-menu" role="dialog" aria-label={label} onKeyDown={onKeyDown}>
          <div className="hm-chat-menu-list" role="radiogroup" aria-label={label}>
            {options.map(({ id, text: word, note }) => (
              <button key={id} type="button" role="radio" className="hm-chat-menu-item" aria-checked={id === value} tabIndex={id === value ? 0 : -1} data-choice={id || 'default'} onClick={() => { if (id !== value) onPick(id); setOpen(false) }}>
                <span>{word}{note && <small>{note}</small>}</span>{id === value && <Icon name="check" size={14} />}
              </button>
            ))}
          </div>
          {hint && <p className="hm-chat-menu-hint">{hint}</p>}
        </div>
      )}
    </div>
  )
}

// The lists of models, by service: shown at once, asked for again whenever the
// menu opens (a model just downloaded is there).
const listed = new Map()
const asides = new Map()
const MANY = 8

// The model, and beside it what it lets the user set (user 2026-12-30: "take
// them out, right where the model is chosen"; as in Codex): a list each,
// nothing for what a model does not have.
export function ServiceMenu({ services, service, active, onPick, onManage, menuRef, usage, onCompact, t }) {
  const { open, setOpen, ref, onKeyDown } = useMenu()
  const [, redraw] = useState(0)
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [all, setAll] = useState(false) // also the models that write no text
  const [error, setError] = useState(null)
  const id = service?.id
  menuRef.current = () => setOpen(true)
  const [about, askAgain] = useModelAbout(service && { id, model: service.model }, active || open)
  const load = async () => {
    setLoading(true)
    setError(null)
    const result = await window.api.aiModels({ id })
    setLoading(false)
    if (result.ok) { listed.set(id, result.models); asides.set(id, result.aside); redraw((n) => n + 1) } else setError(result)
    askAgain() // the list may say more of the model, or the service is there again
  }
  useEffect(() => {
    if (!open) { setQuery(''); setAll(false); return }
    if (id) load()
  }, [open, id])
  // The list came: the chosen one stays in sight.
  const count = listed.get(id)?.length
  useEffect(() => { if (open) ref.current?.querySelector('[data-model][aria-checked=true]')?.scrollIntoView({ block: 'nearest' }) }, [open, id, count, ref])
  if (!service) return null

  const save = async (item, what) => {
    const { service: kind, name, baseUrl, model } = item
    const result = await window.api.aiSave({ id: item.id, service: kind, name, baseUrl, model, ...what })
    if (!result.ok) setError(result)
  }
  const pick = (item, model) => {
    setOpen(false)
    onPick(item.id, model)
    if (model !== item.model) save(item, { model })
  }
  // For this conversation, and from now on for new ones and the rewrite.
  const change = (what) => {
    onPick(id, service.model, what)
    save(services.items.find((item) => item.id === id), what)
  }
  const wanted = query.trim().toLowerCase()
  const groups = services.items.map((item) => {
    const now = item.id === id ? service.model : item.model
    const names = listed.get(item.id) || []
    const chat = all ? names : names.filter((name) => isChatModel(name, asides.get(item.id)) || name === now)
    const base = chat.includes(now) ? chat : [now, ...chat]
    return { item, now, models: base.filter((name) => name.toLowerCase().includes(wanted)), hidden: names.length - chat.length }
  }).filter(({ models }) => models.length)
  const hidden = groups.find(({ item }) => item.id === id)?.hidden
  const total = [...listed].reduce((sum, [key, names]) => sum + (services.items.some((item) => item.id === key) ? names.length : 0), 0)
  const known = about || lastAbout(service)
  // How much goes along only where there is something to choose from: the
  // service said how much the model holds, or it is Ollama's to be told.
  const limit = contextLimit(service.context, known)
  const settings = modelSettings({ service: service.service, about: known, thinking: service.thinking, context: service.context, t })
    .filter(({ name, options, value }) => options.length > 1 && (name !== 'context' || value || known.context || service.service === 'ollama'))
  return (
    <>
      <div className="hm-chat-service" ref={ref} data-model-about={about ? 'told' : 'asking'}>
        <button type="button" className="hm-chat-service-button" data-chat-service aria-haspopup="dialog" aria-expanded={open} aria-label={t('chat.service')} title={`${service.name} · ${service.model}`} onClick={() => setOpen(!open)}>
          <ServiceMark service={service.service} size="xs" />
          <span>{service.model}</span>
          <Icon name="chevron-down" size={11} />
        </button>
        {open && (
          <div className="hm-chat-menu hm-chat-service-menu" role="dialog" aria-label={t('chat.service')} data-models={loading ? 'asking' : 'told'} onKeyDown={onKeyDown}>
            {total > MANY && (
              <label className="hm-chat-search hm-chat-model-search">
                <Icon name="search" size={13} />
                <input value={query} spellCheck={false} placeholder={t('chat.findModel')} aria-label={t('chat.findModel')} onChange={(event) => setQuery(event.target.value)} />
              </label>
            )}
            <div className="hm-chat-menu-list" role="radiogroup" aria-label={t('settings.assistant.model')}>
              {groups.map(({ item, now, models }) => (
                <div key={item.id} role="presentation">
                  <div className="hm-chat-menu-label"><ServiceMark service={item.service} size="xs" />{item.name}{item.id === id && loading && !listed.has(id) && <Icon name="refresh" size={12} className="spin" />}</div>
                  {models.map((name) => {
                    const on = item.id === id && name === now
                    return (
                      <button key={name} type="button" role="radio" className="hm-chat-menu-item" data-model={name} data-service={item.id} aria-checked={on} tabIndex={on ? 0 : -1} title={name} onClick={() => pick(item, name)}>
                        <span>{name}</span>{on && <Icon name="check" size={14} />}
                      </button>
                    )
                  })}
                </div>
              ))}
              {!groups.length && <p className="hm-chat-pick-none">{t('chat.noModel')}</p>}
              {hidden > 0 && !wanted && <button type="button" className="hm-chat-menu-item hm-chat-more-models" data-chat-all-models onClick={() => setAll(true)}>{t('chat.moreModels', { n: hidden })}</button>}
            </div>
            {error && (
              <p className="hm-chat-service-error" role="alert">
                <span>{aiErrorText(t, error)}</span>
                <button type="button" className="hm-assistant-link" data-about-again onClick={load}>{t('think.again')}</button>
                {error.code === 'auth' && <button type="button" className="hm-assistant-link" data-chat-check onClick={() => { setOpen(false); onManage() }}>{t('chat.checkKey')}</button>}
              </p>
            )}
            <button type="button" className="hm-chat-menu-row" data-chat-manage onClick={() => { setOpen(false); onManage() }}><Icon name="settings" size={14} />{t('chat.manage')}</button>
          </div>
        )}
      </div>
      {settings.map(({ name, label, value, text, options }) => (
        <Setting key={name} name={name} label={label} value={value} text={text} options={options} short={t(`${name === 'thinking' ? 'think' : name}.short`)} hint={name === 'context' && service.service === 'ollama' ? t('context.ollama') : ''} onPick={(to) => change({ [name]: to })} />
      ))}
      {usage && <ContextUsage usage={usage} limit={limit} max={limit ? tokenCount(limit) : ''} onCompact={onCompact} t={t} />}
    </>
  )
}
