// Settings › AI 与 Agent › AI 服务: pick a service by its logo, see what to
// prepare, paste the key, choose a model — like 云同步 › 云端连接 (the same
// cards and rows). The catalog is shared/ai/services.js.
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import { copyToClipboard, fireToast } from '../../ui.js'
import { AI_SERVICES, aiServiceById, checkAiBaseUrl } from '../../../../shared/ai/services.js'
import { aiErrorText, runAi } from '../../lib/assistant/ai-client.js'
import { ServiceMark } from '../assistant/ServiceMark.jsx'
import ModelPicker from '../assistant/ModelPicker.jsx'
import { modelSettings, useModelAbout } from '../assistant/ModelSettings.jsx'

const GROUPS = ['cn', 'world', 'local', 'other']
const optional = (t, key) => { const text = t(key); return text === key ? '' : text }
export const serviceName = (service, t) => optional(t, `ais.name.${service.id}`) || service.name

// Which field an error is about.
const FIELD = { auth: 'key', 'no-key': 'key', 'key-again': 'key', quota: 'key', model: 'model', 'no-model': 'model', 'bad-url': 'baseUrl', 'http-public': 'baseUrl', network: 'baseUrl', timeout: 'baseUrl', 'not-ai': 'baseUrl' }
// One fixed sentence, nothing of the user's.
const tryService = (id) => runAi({ messages: [{ role: 'user', content: '只回复：好' }], serviceId: id }, () => {}).done

function Link({ url, icon = 'external', children }) {
  return <button type="button" className="sync-provider-link hm-ai-link" data-ai-link={url} onClick={() => window.api.openExternal(url)}>{children}<Icon name={icon} size={12} /></button>
}

function Command({ text, t }) {
  return (
    <span className="hm-ai-command">
      <code>{text}</code>
      <button type="button" className="sync-icon-btn" title={t('ais.copyCommand')} aria-label={`${t('ais.copyCommand')} ${text}`} onClick={() => copyToClipboard(text, t('ais.copied'))}><Icon name="copy" size={13} /></button>
    </span>
  )
}

function Gallery({ running, onPick, onClose, t }) {
  return (
    <div className="sync-provider-gallery" data-ai-gallery>
      <div className="sync-provider-gallery-head">
        <div><strong>{t('ais.pick')}</strong><small>{t('ais.pickDesc')}</small></div>
        {onClose && <button type="button" className="sync-icon-btn" title={t('settings.assistant.cancel')} aria-label={t('settings.assistant.cancel')} onClick={onClose}><Icon name="close" size={14} /></button>}
      </div>
      {GROUPS.map((group) => (
        <div key={group}>
          <div className="sync-provider-group-label">{t(`ais.group.${group}`)}</div>
          <div className="sync-provider-list hm-ai-grid">
            {AI_SERVICES.filter((service) => service.group === group).map((service) => (
              <button key={service.id} type="button" className="sync-provider-row" data-ai-provider={service.id} onClick={() => onPick(service.id)}>
                <ServiceMark service={service.id} />
                <span className="sync-provider-row-copy"><strong>{serviceName(service, t)}</strong><small>{t(`ais.desc.${service.id}`)}</small></span>
                {running[service.id] && <span className="hm-ai-running">{t('ais.running', { n: running[service.id].length })}</span>}
                <Icon name="chevron-right" size={14} className="sync-provider-row-arrow" />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function Field({ label, error, hint, children }) {
  return (
    <div className={`sync-field${error ? ' sync-field-invalid' : ''}`}>
      <span className="sync-field-label">{label}</span>
      <div className="hm-ai-field-body">{children}{hint && <small>{hint}</small>}</div>
    </div>
  )
}

function ServiceForm({ service, saved, onDone, onCancel, t }) {
  const [form, setForm] = useState(saved
    ? { name: saved.name, baseUrl: saved.baseUrl, model: saved.model, thinking: saved.thinking || '', context: saved.context || 0, key: '' }
    : { name: '', baseUrl: service.baseUrl, model: '', thinking: '', context: 0, key: '' })
  const [models, setModels] = useState(null)
  const [aside, setAside] = useState([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [visible, setVisible] = useState(false)
  const [advanced, setAdvanced] = useState(!service.baseUrl)
  const asked = useRef('') // the address and key the list was last asked with
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const local = service.group === 'local'
  const custom = service.group === 'other'
  const checked = checkAiBaseUrl(form.baseUrl)
  const ready = checked.ok && (!service.key || Boolean(form.key.trim() || saved?.hasKey))
  const draft = { ...form, service: service.id, id: saved?.id, name: form.name.trim() || (custom ? '' : serviceName(service, t)) }
  // Asked once the name is a chosen one, not at every letter of it.
  const [about, askAgain] = useModelAbout(draft, ready && !open && Boolean(form.model.trim()))
  const set = (name) => (event) => { setForm((now) => ({ ...now, [name]: event.target.value })); setError((now) => (now && FIELD[now.code] === name ? null : now)) }
  const fail = (result) => { setError(result); if (FIELD[result.code] === 'baseUrl' && !local) setAdvanced(true) }

  // The list comes by itself once there is an address and a key.
  const load = async (again) => {
    const mark = `${draft.baseUrl}\n${draft.key}`
    if (!ready || (!again && asked.current === mark)) return
    asked.current = mark
    setLoading(true)
    const result = await window.api.aiModels(draft)
    if (!alive.current || asked.current !== mark) return
    setLoading(false)
    // A local program that is not running is a state (shown above), not an error.
    if (!result.ok) { setModels(null); if (!local || result.code !== 'network') fail(result); return }
    setError(null)
    setModels(result.models)
    setAside(result.aside)
    if (!draft.model && result.models.length === 1) setForm((now) => ({ ...now, model: result.models[0] }))
    else if (!draft.model && result.models.length) setOpen(true)
  }
  const latest = useRef(load)
  latest.current = load
  useEffect(() => { if (saved || local) latest.current() }, [saved, local])
  const pasted = () => setTimeout(() => { if (alive.current) latest.current() }, 0)

  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    if (!form.model.trim()) { fail({ code: ready ? 'no-model' : service.key ? 'no-key' : 'no-model' }); return }
    setBusy(true)
    setError(null)
    setOpen(false)
    const result = await window.api.aiSave(draft)
    if (!result.ok) { setBusy(false); fail(result); return }
    const id = saved?.id || result.items[result.items.length - 1].id
    const answer = await tryService(id)
    if (answer.ok) { onDone(); return }
    // Kept as typed, so one field can be corrected; a new service that does
    // not work is not left in the list.
    if (!saved) await window.api.aiRemove(id)
    if (!alive.current) return
    setBusy(false)
    fail(answer)
  }
  const wrong = error ? FIELD[error.code] : ''
  const note = optional(t, `ais.note.${service.id}`)
  const address = (
    <Field label={t('settings.assistant.address')} error={wrong === 'baseUrl'} hint={checked.ok && checked.insecure ? t('settings.assistant.insecure') : form.baseUrl && !checked.ok ? t(`aiError.${checked.error}`) : null}>
      <input name="baseUrl" spellCheck={false} autoFocus={custom && !saved} aria-label={t('settings.assistant.address')} value={form.baseUrl} placeholder="https://api.example.com/v1" onChange={set('baseUrl')} />
    </Field>
  )
  return (
    <form className="sync-provider-form hm-ai-form" onSubmit={submit}>
      {!saved && !custom && (
        <div className="sync-provider-prepare hm-ai-prepare">
          {local ? (
            <>
              <div className="sync-provider-section-label">{t('ais.localPrepare')}</div>
              <ol className="sync-provider-steps">
                <li><span className="sync-provider-step-no">1</span><span><Link url={service.install}>{t('ais.install', { name: service.name })}</Link>{t(`ais.${service.id}.step1`)}</span></li>
                <li><span className="sync-provider-step-no">2</span><span>{t(`ais.${service.id}.step2`)}<Command text={service.commands.get || service.commands.start} t={t} /></span></li>
              </ol>
              <div className="hm-ai-local" data-ai-local={models ? 'on' : loading ? 'asking' : 'off'}>
                <span className={`hm-terminal-dot${models ? ' idle' : ''}`} />
                <span>{models ? t('ais.running', { n: models.length }) : loading ? t('ais.testing') : t('ais.notRunning')}</span>
                <button type="button" className="hm-assistant-link" disabled={loading} onClick={() => load(true)}>{t('ais.checkAgain')}</button>
              </div>
            </>
          ) : (
            <div className="hm-ai-keys">
              <Link url={service.keyUrl}>{t('ais.getKey')}</Link>
              {service.setupUrl && <Link url={service.setupUrl}>{t('ais.setup')}</Link>}
              {note && <p className="sync-provider-note"><Icon name="info" size={13} /><span>{note}</span></p>}
            </div>
          )}
        </div>
      )}
      <div className="sync-provider-fields">
        {custom && address}
        {!local && (
          <Field label={t('settings.assistant.key')} error={wrong === 'key'} hint={t('ais.keyHint')}>
            <div className="hm-ai-key">
              <input
                name="key" type={visible ? 'text' : 'password'} autoComplete="off" spellCheck={false} autoFocus={!custom && !saved} aria-label={t('settings.assistant.key')}
                value={form.key} onChange={set('key')} onPaste={pasted} onBlur={() => { if (form.key.trim()) load() }}
                placeholder={saved?.hasKey ? t('settings.assistant.keySaved') : service.key ? t('ais.pasteKey') : t('settings.assistant.keyOptional')}
              />
              <button type="button" className="hm-assistant-link" onMouseDown={(event) => event.preventDefault()} onClick={() => setVisible((now) => !now)}>{t(visible ? 'ais.hideKey' : 'ais.showKey')}</button>
            </div>
          </Field>
        )}
        <Field label={t('settings.assistant.model')} error={wrong === 'model'}>
          <ModelPicker
            t={t} value={form.model} models={models} aside={aside} loading={loading} open={open} setOpen={setOpen}
            placeholder={ready || models ? undefined : t(local ? 'ais.notRunning' : 'ais.modelFirst')}
            onChange={(model) => { setForm((now) => ({ ...now, model })); setError((now) => (now && FIELD[now.code] === 'model' ? null : now)) }}
            onNeed={() => load()} onReload={() => (ready ? load(true) : fail({ code: checked.ok ? 'no-key' : checked.error }))}
          />
        </Field>
        {form.model.trim() && modelSettings({ service: service.id, about, thinking: form.thinking, context: form.context, t }).map(({ name, label, value, options, hint, failed }) => (
          <Field key={name} label={label} hint={<>{hint}{failed && <button type="button" className="hm-assistant-link" data-about-again onClick={askAgain}>{t('think.again')}</button>}</>}>
            <select className="sync-select" data-model-setting={name} aria-label={label} value={value} disabled={options.length < 2} onChange={(event) => { const id = event.target.value; setForm((now) => ({ ...now, [name]: name === 'context' ? Number(id) : id })) }}>
              {options.map(({ id, text, note }) => <option key={id} value={id}>{note ? t('think.with', { text, note }) : text}</option>)}
            </select>
          </Field>
        ))}
        {!custom && (
          <button type="button" className="hm-ai-advanced" data-ai-advanced aria-expanded={advanced} onClick={() => setAdvanced((now) => !now)}>
            <Icon name={advanced ? 'chevron-down' : 'chevron-right'} size={12} />{t('ais.advanced')}
          </button>
        )}
        {advanced && !custom && address}
        {advanced && (
          <Field label={t('settings.assistant.name')}>
            <input name="name" aria-label={t('settings.assistant.name')} value={form.name} placeholder={custom ? (checked.ok ? checked.host : '') : serviceName(service, t)} onChange={set('name')} />
          </Field>
        )}
      </div>
      {error && (
        <div className="sync-provider-error" role="alert" data-ai-error={error.code}>
          {t(`aiError.${error.code}`) === `aiError.${error.code}` ? t('aiError.failed') : t(`aiError.${error.code}`)}
          {error.detail && <span>{error.detail}</span>}
          {(error.code === 'model' || error.code === 'auth') && service.setupUrl && <Link url={service.setupUrl}>{t('ais.setup')}</Link>}
        </div>
      )}
      <div className="sync-provider-actions">
        <span className="sync-provider-actions-spacer" />
        <button type="button" className="settings-action-btn" onClick={onCancel}>{t('settings.assistant.cancel')}</button>
        <button type="submit" className="settings-action-btn primary" disabled={busy}>{t(busy ? 'ais.testing' : 'settings.assistant.save')}</button>
      </div>
    </form>
  )
}

export default function AiServices({ services, t }) {
  const [adding, setAdding] = useState(null) // null | 'gallery' | service id
  const [editing, setEditing] = useState(null)
  const [testing, setTesting] = useState(null)
  const [running, setRunning] = useState({})
  const empty = !services.items.length
  const gallery = adding === 'gallery' || (empty && !adding)
  // Is a model program running on this computer?
  useEffect(() => {
    if (!gallery) return undefined
    let alive = true
    for (const service of AI_SERVICES.filter((item) => item.group === 'local')) {
      window.api.aiModels({ service: service.id }).then((result) => { if (alive) setRunning((now) => ({ ...now, [service.id]: result.ok ? result.models : null })) }).catch(() => {})
    }
    return () => { alive = false }
  }, [gallery])
  const picked = adding && adding !== 'gallery' ? aiServiceById(adding) : null
  const test = async (item) => {
    setTesting(item.id)
    const answer = await tryService(item.id)
    setTesting(null)
    fireToast(answer.ok ? `${item.name}：${t('ais.testOk')}` : `${item.name}：${aiErrorText(t, answer)}`)
  }
  return (
    <div className="sync-connections hm-ai-services">
      <div className="hm-ai-services-head">
        <div className="settings-row-label">{t('settings.assistant.services')}</div>
        {!empty && !adding && <button type="button" className="settings-action-btn" data-add-service onClick={() => { setEditing(null); setAdding('gallery') }}><Icon name="plus" size={13} />{t('settings.assistant.addService')}</button>}
      </div>
      {gallery && <Gallery running={running} onPick={setAdding} onClose={empty ? null : () => setAdding(null)} t={t} />}
      {picked && (
        <div className="sync-provider-panel" data-ai-panel={picked.id}>
          <div className="sync-provider-panel-head">
            <button type="button" className="sync-icon-btn" title={t('ais.back')} aria-label={t('ais.back')} onClick={() => setAdding('gallery')}><Icon name="chevron-left" size={16} /></button>
            <ServiceMark service={picked.id} />
            <div className="sync-provider-panel-title"><strong>{serviceName(picked, t)}</strong><small>{t(`ais.desc.${picked.id}`)}</small></div>
          </div>
          <div className="sync-provider-panel-body">
            <ServiceForm key={picked.id} service={picked} onDone={() => setAdding(null)} onCancel={() => setAdding(empty ? null : 'gallery')} t={t} />
          </div>
        </div>
      )}
      {!empty && (
        <div className="sync-connection-list">
          {services.items.map((item) => (
            <div key={item.id} className={`sync-connection-card${editing === item.id ? ' editing' : ''}`} data-ai-service={item.service}>
              <div className="sync-connection-card-row">
                <ServiceMark service={item.service} />
                <div className="sync-connection-card-copy">
                  <div className="sync-connection-card-name">{item.name}{item.id === services.defaultId && <span className="sync-protocol-badge hm-ai-default">{t('settings.assistant.default')}</span>}</div>
                  <div className="sync-connection-card-detail">
                    <span className="sync-connection-card-where" title={item.baseUrl}>{[item.model, item.local ? t('settings.assistant.local') : item.host, item.insecure ? t('settings.assistant.insecure') : ''].filter(Boolean).join(' · ')}</span>
                  </div>
                </div>
                {item.id !== services.defaultId && <button type="button" className="hm-assistant-link" onClick={() => window.api.aiSetDefault(item.id)}>{t('settings.assistant.makeDefault')}</button>}
                <div className="sync-icon-actions">
                  {[['pencil', t('settings.assistant.edit'), () => setEditing(editing === item.id ? null : item.id)],
                    ['refresh', t('ais.test'), () => test(item)],
                    ['trash', t('settings.assistant.remove'), () => { if (window.confirm(t('settings.assistant.removeConfirm', { name: item.name }))) window.api.aiRemove(item.id) }]
                  ].map(([icon, label, run]) => (
                    <button key={icon} type="button" className="sync-icon-btn" title={label} aria-label={label} disabled={testing === item.id} onClick={run}><Icon name={icon} size={14} className={icon === 'refresh' && testing === item.id ? 'spin' : ''} /></button>
                  ))}
                </div>
              </div>
              {editing === item.id && (
                <div className="sync-connection-card-edit">
                  <ServiceForm service={aiServiceById(item.service)} saved={item} onDone={() => setEditing(null)} onCancel={() => setEditing(null)} t={t} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
