// Settings › AI 与 Agent (docs/ai-and-agent-prd.md §6): the terminal panel and
// AI, two blocks that do not need each other, both off until turned on.
import { useState } from 'react'
import Toggle from '../ui/Toggle.jsx'
import { AGENTS } from '../../lib/assistant/agents.js'
import { TERMINAL_THEMES } from '../../lib/assistant/terminal-themes.js'
import { AgentMark } from '../assistant/ServiceMark.jsx'
import AiServices from './AiServices.jsx'
import { useAiServices } from '../../hooks/useAiServices.js'
import '../../styles/assistant.css'

function Row({ label, desc, children }) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <div className="settings-row-label">{label}</div>
        {desc && <div className="settings-row-desc">{desc}</div>}
      </div>
      {children}
    </div>
  )
}

function Field({ label, hint, children }) {
  return (
    <label className="hm-assistant-field">
      <span>{label}</span>
      <div>{children}{hint && <small>{hint}</small>}</div>
    </label>
  )
}

// Ready start commands; the field beside them takes any other.
function AgentPresets({ value, onPick, t }) {
  return (
    <div className="hm-agent-presets" role="group" aria-label={t('settings.assistant.command')}>
      {[...AGENTS, { id: 'shell', name: t('ais.agentShell'), command: '' }].map((agent) => (
        <button key={agent.id} type="button" className="hm-agent-preset" data-agent={agent.id} aria-pressed={value.trim() === agent.command} onClick={() => onPick(agent.command)}>
          <AgentMark command={agent.command} />
          {agent.name}
        </button>
      ))}
    </div>
  )
}

// Each theme as a small terminal in its own colours.
function ThemePicker({ value, onPick, t }) {
  return (
    <div className="hm-terminal-themes" role="group" aria-label={t('settings.assistant.theme')}>
      {[{ id: '', name: t('settings.assistant.themeApp') }, ...TERMINAL_THEMES].map(({ id, name, colors }) => (
        <button key={id} type="button" className="hm-terminal-theme" data-terminal-theme={id} aria-pressed={value === id} onClick={() => onPick(id)}>
          <span className="hm-terminal-theme-look" aria-hidden="true" style={colors && { background: colors.background, color: colors.foreground }}>
            <span>~ claude</span>
            <span className="hm-terminal-theme-dots">{['red', 'yellow', 'green', 'cyan', 'blue', 'magenta'].map((color) => <i key={color} className={color} style={colors && { background: colors[color] }} />)}</span>
          </span>
          <span className="hm-terminal-theme-name">{name}</span>
        </button>
      ))}
    </div>
  )
}

const HOST = /^(?:ssh:\/\/)?[A-Za-z0-9_][A-Za-z0-9_.@:%-]*$/

function ComputerForm({ computer, onSave, onCancel, t }) {
  const [form, setForm] = useState(computer || { name: '', host: '', command: '', local: '', remote: '' })
  const [hosts, setHosts] = useState([])
  const [state, setState] = useState(null)
  const set = (name) => (event) => setForm((current) => ({ ...current, [name]: event.target.value }))
  const host = form.host.trim()
  const valid = HOST.test(host)
  const test = async () => {
    setState({ text: t('settings.assistant.testing') })
    const result = await window.api.terminalSessions(host)
    setState(result.ok
      ? { ok: true, text: t('settings.assistant.testOk', { n: result.sessions.length }) }
      : result.code === 'none'
        ? { ok: true, text: t('settings.assistant.testNoHerdr') }
        : { text: t({ login: 'term.needLogin', unreachable: 'term.unreachable', 'no-ssh': 'term.noSsh' }[result.code] || 'aiError.failed'), bad: true })
  }
  return (
    <form className="hm-assistant-form" onSubmit={(event) => { event.preventDefault(); if (valid) onSave({ ...form, host, id: computer?.id || crypto.randomUUID() }) }}>
      <Field label={t('settings.assistant.host')} hint={host && !valid ? t('settings.assistant.badHost') : t('settings.assistant.hostHint')}>
        <input
          className="settings-input" name="host" list="hm-ssh-hosts" required autoFocus spellCheck={false} value={form.host} onChange={set('host')}
          onFocus={() => { if (!hosts.length) window.api.terminalSshHosts().then((list) => setHosts(Array.isArray(list) ? list : [])) }}
        />
        <datalist id="hm-ssh-hosts">{hosts.map((name) => <option key={name} value={name} />)}</datalist>
      </Field>
      <Field label={t('settings.assistant.name')}><input className="settings-input" name="name" value={form.name} placeholder={host} onChange={set('name')} /></Field>
      <Field label={t('settings.assistant.command')}><input className="settings-input" name="command" spellCheck={false} value={form.command} placeholder="claude" onChange={set('command')} />
        <AgentPresets value={form.command} onPick={(command) => setForm((current) => ({ ...current, command }))} t={t} />
      </Field>
      <Field label={t('settings.assistant.localFolder')}><input className="settings-input" name="local" spellCheck={false} value={form.local} placeholder="/Volumes/docs" onChange={set('local')} /></Field>
      <Field label={t('settings.assistant.remoteFolder')} hint={t('settings.assistant.mapHint')}><input className="settings-input" name="remote" spellCheck={false} value={form.remote} placeholder="~/docs" onChange={set('remote')} /></Field>
      <div className="hm-assistant-form-foot">
        <span className={state?.bad ? 'bad' : ''} role="status">{state?.text}</span>
        <button type="button" className="settings-action-btn" disabled={!valid} onClick={test}>{t('settings.assistant.test')}</button>
        <button type="button" className="settings-action-btn" onClick={onCancel}>{t('settings.assistant.cancel')}</button>
        <button type="submit" className="hm-assistant-button primary" disabled={!valid}>{t('settings.assistant.done')}</button>
      </div>
    </form>
  )
}

export default function AssistantSettings({ settings, onUpdateSettings, t }) {
  const caps = window.api.capabilities || {}
  const services = useAiServices(true)
  const [computer, setComputer] = useState(null)
  const { terminalComputers: computers } = settings
  const saveComputer = (next) => {
    const item = { ...next, name: next.name.trim() || next.host }
    onUpdateSettings({ terminalComputers: computers.some((entry) => entry.id === item.id) ? computers.map((entry) => (entry.id === item.id ? item : entry)) : [...computers, item] })
    setComputer(null)
  }
  const actions = (item, name, remove, edit) => (
    <span className="hm-assistant-card-actions">
      <button type="button" className="hm-assistant-link" onClick={edit}>{t('settings.assistant.edit')}</button>
      <button type="button" className="hm-assistant-link" onClick={() => { if (window.confirm(t('settings.assistant.removeConfirm', { name }))) remove() }}>{t('settings.assistant.remove')}</button>
    </span>
  )
  return (
    <>
      {caps.terminal && (
        <section className="settings-block" data-settings-assistant="terminal">
          <h2 className="settings-block-title">{t('settings.assistant.terminal')}</h2>
          <Row label={t('settings.assistant.terminalOn')} desc={t('settings.assistant.terminalOnDesc')}>
            <Toggle checked={settings.terminalEnabled} onChange={(on) => onUpdateSettings({ terminalEnabled: on })} label={t('settings.assistant.terminalOn')} />
          </Row>
          {settings.terminalEnabled && (
            <>
              <Row label={t('settings.assistant.command')} desc={t('settings.assistant.commandDesc')}>
                <input className="settings-input hm-assistant-command" spellCheck={false} aria-label={t('settings.assistant.command')} placeholder="claude" value={settings.terminalCommand} onChange={(event) => onUpdateSettings({ terminalCommand: event.target.value })} />
              </Row>
              <AgentPresets value={settings.terminalCommand} onPick={(command) => onUpdateSettings({ terminalCommand: command })} t={t} />
              <Row label={t('settings.assistant.theme')} desc={t('settings.assistant.themeDesc')} />
              <ThemePicker value={settings.terminalTheme} onPick={(id) => onUpdateSettings({ terminalTheme: id })} t={t} />
              <Row label={t('settings.assistant.along')} desc={t('settings.assistant.alongDesc')}>
                <Toggle checked={settings.terminalSelection} onChange={(on) => onUpdateSettings({ terminalSelection: on })} label={t('settings.assistant.along')} />
              </Row>
              <Row label={t('settings.assistant.computers')} desc={t('settings.assistant.computersDesc')}>
                {computer !== 'new' && <button type="button" className="settings-action-btn" data-add-computer onClick={() => setComputer('new')}>{t('settings.assistant.addComputer')}</button>}
              </Row>
              {(computers.length > 0 || computer === 'new') && (
                <div className="hm-assistant-cards">
                  {computers.map((item) => (computer === item.id
                    ? <ComputerForm key={item.id} computer={item} onSave={saveComputer} onCancel={() => setComputer(null)} t={t} />
                    : (
                      <div key={item.id} className="hm-assistant-card" data-computer={item.host}>
                        <AgentMark command={item.command} />
                        <span className="hm-assistant-card-copy">
                          <strong>{item.name}</strong>
                          <small>{[`ssh ${item.host}`, item.command, item.local && item.remote ? `${item.local} → ${item.remote}` : ''].filter(Boolean).join(' · ')}</small>
                        </span>
                        {actions(item, item.name, () => onUpdateSettings({ terminalComputers: computers.filter((entry) => entry.id !== item.id) }), () => setComputer(item.id))}
                      </div>
                    )))}
                  {computer === 'new' && <ComputerForm onSave={saveComputer} onCancel={() => setComputer(null)} t={t} />}
                </div>
              )}
            </>
          )}
        </section>
      )}
      {caps.ai && (
        <section className="settings-block" data-settings-assistant="ai">
          <h2 className="settings-block-title">{t('settings.assistant.ai')}</h2>
          <Row label={t('settings.assistant.aiOn')} desc={t('settings.assistant.aiOnDesc')}>
            <Toggle checked={settings.aiEnabled} onChange={(on) => onUpdateSettings({ aiEnabled: on })} label={t('settings.assistant.aiOn')} />
          </Row>
          {settings.aiEnabled && (
            <>
              <AiServices services={services} t={t} />
              <Row label={t('settings.assistant.protect')} desc={t('settings.assistant.protectDesc')}>
                <Toggle checked={settings.aiProtectFacts} onChange={(on) => onUpdateSettings({ aiProtectFacts: on })} label={t('settings.assistant.protect')} />
              </Row>
            </>
          )}
        </section>
      )}
    </>
  )
}
