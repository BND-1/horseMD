// Settings › 提示词 (docs/ai-and-agent-prd.md §5.3): every text HorseMD sends
// to AI and Agents for the user can be changed, the menus' entries hidden, and
// own ones added. Saved while typing; only what differs from the ready-made
// text is stored (lib/assistant/prompts.js).
import { useRef, useState } from 'react'
import Toggle from '../ui/Toggle.jsx'
import { Icon } from '../icons.jsx'
import { annotationPrompt, selectionPrompt } from '../../lib/assistant/agent-prompt.js'
import { CHAT_COMMANDS } from '../../lib/assistant/chat-commands.js'
import { firstLine, inLanguage, isWhole, NAME_MAX, PROMPT_MAX, REWRITE_ACTIONS } from '../../lib/assistant/prompts.js'
import '../../styles/assistant.css'

// `value`: the user's own text ('' = `standard`, the ready-made one).
function PromptEditor({ value, standard = '', onChange, name, onRemove, tokens = [], hint, preview, unfinished, t }) {
  const [draft, setDraft] = useState(value || standard)
  const [before, setBefore] = useState(null)
  const area = useRef(null)
  const write = (next) => { setDraft(next); onChange(next.trim() && next.trim() !== standard.trim() ? next : '') }
  const insert = (token) => {
    area.current.focus()
    document.execCommand('insertText', false, `{${token}}`) // in the field's own undo
  }
  return (
    <div className="hm-prompt-body">
      {name && (
        <label>
          {t('pr.name')}
          <input className="settings-input" name="prompt-name" autoFocus={!name.value} maxLength={NAME_MAX} spellCheck={false} defaultValue={name.value || name.standard} placeholder={name.standard} onChange={(event) => name.onChange(event.target.value)} />
        </label>
      )}
      <label>
        {t('pr.text')}
        <textarea ref={area} name="prompt-text" rows={3} maxLength={PROMPT_MAX} spellCheck={false} value={draft} placeholder={standard || hint} onChange={(event) => { setBefore(null); write(event.target.value) }} />
      </label>
      <div className="hm-prompt-foot">
        {tokens.length > 0 && <span>{t('pr.insert')}</span>}
        {tokens.map((token) => (
          <button key={token} type="button" className="hm-prompt-token" data-token={token} onMouseDown={(event) => event.preventDefault()} onClick={() => insert(t(`pr.token.${token}`))}>{`{${t(`pr.token.${token}`)}}`}</button>
        ))}
        {unfinished && <span>{t('pr.unfinished')}</span>}
        <span className="grow" />
        {before !== null
          ? <button type="button" className="hm-assistant-link" data-prompt-undo onClick={() => { write(before); setBefore(null) }}>{t('pr.undo')}</button>
          : standard && draft.trim() !== standard.trim() && <button type="button" className="hm-assistant-link" data-prompt-restore onClick={() => { setBefore(draft); write(standard) }}>{t('pr.restore')}</button>}
        {onRemove && <button type="button" className="hm-assistant-link danger" data-prompt-remove onClick={onRemove}>{t('pr.remove')}</button>}
      </div>
      {preview && <div className="hm-prompt-preview">{t('pr.preview')}<pre>{preview(draft.trim() ? draft : standard)}</pre></div>}
    </div>
  )
}

function PromptRow({ id, title, summary, tag, open, onOpen, hidden, onHide, children, t }) {
  return (
    <div className="hm-prompt" data-prompt={id} data-open={open} data-hidden={Boolean(hidden)}>
      <div className="hm-prompt-head">
        <button type="button" className="hm-prompt-open" aria-expanded={open} onClick={onOpen}>
          <Icon name="chevron-right" size={12} />
          <strong>{title}</strong>
          <small>{open ? '' : summary}</small>
          {tag && <span className="hm-prompt-tag">{tag}</span>}
        </button>
        {onHide && <Toggle checked={!hidden} onChange={(on) => onHide(!on)} label={t('pr.show', { name: title })} />}
      </div>
      {open && children}
    </div>
  )
}

export default function PromptSettings({ settings, onUpdateSettings, onOpenAssistant, t }) {
  const caps = window.api.capabilities || {}
  const prompts = settings.aiPrompts
  const [open, setOpen] = useState(null)
  const save = (change) => onUpdateSettings({ aiPrompts: { ...prompts, ...change } })
  // An added entry left empty is not kept.
  const show = (id) => {
    const tidy = (list) => ({ ...list, own: list.own.filter((item) => item.id === id || item.name.trim() || item.prompt.trim()) })
    if (prompts.chat.own.length + prompts.rewrite.own.length) save({ chat: tidy(prompts.chat), rewrite: tidy(prompts.rewrite) })
    setOpen(open === id ? null : id)
  }
  const row = (id) => ({ id, open: open === id, onOpen: () => show(id), t })

  const single = (key, { standard = '', summary, ...editor }) => (
    <PromptRow key={key} {...row(key)} title={t(key.endsWith('Rules') ? 'pr.rules' : `pr.${key}`)} summary={summary || firstLine(prompts[key] || standard)} tag={standard && prompts[key] ? t('pr.changed') : ''}>
      <PromptEditor value={prompts[key]} standard={standard} onChange={(text) => save({ [key]: text })} t={t} {...editor} />
    </PromptRow>
  )

  // A menu's entries: the user's own, then the ready-made ones.
  const list = (kind, { ids, nameOf, textOf, tokens, hint, title, desc, add, blank, cleanName = (name) => name }) => {
    const { changed, own } = prompts[kind]
    const saveOwn = (id, change) => save({ [kind]: { changed, own: own.map((item) => (item.id === id ? { ...item, ...change } : item)) } })
    const saveChanged = (id, change) => {
      const next = Object.fromEntries(Object.entries({ ...changed[id], ...change }).filter(([, value]) => value))
      const { [id]: _was, ...others } = changed
      save({ [kind]: { own, changed: Object.keys(next).length ? { ...others, [id]: next } : others } })
    }
    const create = () => {
      const id = `own-${crypto.randomUUID()}`
      save({ [kind]: { changed, own: [...own.filter((item) => item.name.trim() || item.prompt.trim()), { id, name: '', prompt: '' }] } })
      setOpen(id)
    }
    return (
      <>
        <div className="hm-prompts-head">
          <span><strong>{t(title)}</strong><small>{t(desc)}</small></span>
          <button type="button" className="settings-action-btn" data-prompt-add={kind} onClick={create}><Icon name="plus" size={13} />{t(add)}</button>
        </div>
        <div className="hm-assistant-cards" data-prompt-list={kind}>
          {own.map((item) => (
            <PromptRow key={item.id} {...row(item.id)} title={item.name.trim() || t(blank)} summary={isWhole(item) ? firstLine(item.prompt) : t('pr.unfinished')} tag={t('pr.own')} hidden={item.hidden} onHide={(hidden) => saveOwn(item.id, { hidden })}>
              <PromptEditor
                value={item.prompt} onChange={(prompt) => saveOwn(item.id, { prompt })} tokens={tokens} hint={t(hint)} unfinished={!isWhole(item)} t={t}
                name={{ value: item.name, standard: '', onChange: (name) => saveOwn(item.id, { name: cleanName(name) }) }}
                onRemove={() => { if ((item.name + item.prompt).trim() && !window.confirm(t('pr.removeConfirm', { name: item.name || t(blank) }))) return; save({ [kind]: { changed, own: own.filter((entry) => entry.id !== item.id) } }); setOpen(null) }}
              />
            </PromptRow>
          ))}
          {ids.map((id) => {
            const mine = changed[id] || {}
            const standard = inLanguage(textOf(id), t)
            const rowId = `${kind}-${id}`
            return (
              <PromptRow key={id} {...row(rowId)} title={mine.name || nameOf(id)} summary={firstLine(mine.prompt || standard)} tag={mine.name || mine.prompt ? t('pr.changed') : ''} hidden={mine.hidden} onHide={(hidden) => saveChanged(id, { hidden })}>
                <PromptEditor
                  value={mine.prompt} standard={standard} onChange={(prompt) => saveChanged(id, { prompt })} tokens={tokens} t={t}
                  name={{ value: mine.name || nameOf(id), standard: nameOf(id), onChange: (name) => saveChanged(id, { name: cleanName(name) === nameOf(id) ? '' : cleanName(name) }) }}
                />
              </PromptRow>
            )
          })}
        </div>
      </>
    )
  }

  const off = (text) => (
    <p className="hm-prompts-note">{t(text)} <button type="button" className="hm-assistant-link" onClick={onOpenAssistant}>{t('pr.turnOn')}</button></p>
  )
  const about = (text) => <div className="hm-prompts-head"><span><small>{t(text)}</small></span></div>
  const samples = [{ kind: 'highlight', quote: t('pr.sample.quote1'), comment: t('pr.sample.comment1') }, { kind: 'highlight', quote: t('pr.sample.quote2'), comment: t('pr.sample.comment2') }]
  const file = t('pr.sample.file')
  return (
    <>
      <p className="hm-prompts-note">{t('pr.intro')}</p>
      {caps.terminal && (
        <section className="settings-block" data-settings-prompts="terminal">
          <h2 className="settings-block-title">{t('pr.group.terminal')}</h2>
          {settings.terminalEnabled ? (
            <div className="hm-assistant-cards hm-prompts">
              {single('notes', { standard: t('pr.default.notes'), tokens: ['file', 'notes'], preview: (text) => annotationPrompt(samples, file, t, text) })}
              {single('selection', { standard: t('pr.default.selection'), tokens: ['file', 'text'], preview: (text) => selectionPrompt(t('pr.sample.text'), { path: file }, t, text) })}
            </div>
          ) : off('pr.off.terminal')}
        </section>
      )}
      {caps.ai && (
        <section className="settings-block" data-settings-prompts="chat">
          <h2 className="settings-block-title">{t('pr.group.chat')}</h2>
          {settings.aiEnabled ? (
            <>
              {about('pr.rulesChat')}
              <div className="hm-assistant-cards">{single('chatRules', { summary: firstLine(prompts.chatRules) || t('pr.rulesNone'), hint: t('pr.rulesHint') })}</div>
              {about('pr.chatNotesDesc')}
              <div className="hm-assistant-cards">{single('chatNotes', { standard: t('pr.default.chatNotes') })}</div>
              {about('pr.compactDesc')}
              <div className="hm-assistant-cards">{single('compact', { standard: t('pr.default.compact') })}</div>
              {list('chat', {
                ids: CHAT_COMMANDS.filter((command) => !command.run).map((command) => command.id), nameOf: (id) => t(`chat.cmd.${id}`), textOf: (id) => t(`chat.cmdText.${id}`),
                // A command's name is one word: "/name more" is the name and an addition.
                cleanName: (name) => name.trim().replace(/([a-z0-9])\s+(?=[a-z0-9])/gi, '$1-').replace(/\s+/g, ''),
                tokens: ['target'], hint: 'pr.commandHint', title: 'pr.commands', desc: 'pr.commandsDesc', add: 'pr.addCommand', blank: 'pr.newCommand'
              })}
            </>
          ) : off('pr.off.ai')}
        </section>
      )}
      {caps.ai && settings.aiEnabled && (
        <section className="settings-block" data-settings-prompts="rewrite">
          <h2 className="settings-block-title">{t('pr.group.rewrite')}</h2>
          {about('pr.rulesRewrite')}
          <div className="hm-assistant-cards">{single('rewriteRules', { summary: firstLine(prompts.rewriteRules) || t('pr.rulesNone'), hint: t('pr.rulesHint') })}</div>
          {list('rewrite', {
            ids: REWRITE_ACTIONS, nameOf: (id) => t(`rewrite.${id}`), textOf: (id) => t(`rewrite.text.${id}`),
            tokens: [], hint: 'pr.actionHint', title: 'pr.actions', desc: 'pr.actionsDesc', add: 'pr.addAction', blank: 'pr.newAction'
          })}
        </section>
      )}
      <section className="settings-block" data-settings-prompts="review">
        <h2 className="settings-block-title">{t('pr.group.review')}</h2>
        {about('pr.reviewDesc')}
        <div className="hm-assistant-cards">{single('review', { standard: t('pr.default.review'), tokens: ['content'] })}</div>
      </section>
    </>
  )
}
