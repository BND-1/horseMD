// One question or answer of AI 对话, as a bubble with its actions.
import { memo, useCallback, useEffect, useState } from 'react'
import { Icon } from '../icons.jsx'
import { aiErrorText } from '../../lib/assistant/ai-client.js'
import { ServiceMark } from './ServiceMark.jsx'
import { shortCount } from './ContextUsage.jsx'
import IconAction from './IconAction.jsx'
import MarkdownView from './MarkdownView.jsx'
import NoteAnswer, { NoteList } from './NoteAnswer.jsx'
import { hasNoteEdits, plainAnswer } from '../../lib/assistant/note-edits.js'
import Pictures from './Pictures.jsx'

export const CONTEXT_ICONS = { document: 'file', file: 'file', tab: 'file', folder: 'folder', selection: 'text-select' }

function Thoughts({ message, t }) {
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(Date.now)
  const active = message.state === 'running' && !message.thoughtMs
  useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  const n = Math.max(1, Math.round((message.thoughtMs || now - message.thinkingSince) / 1000))
  const label = t(active ? 'chat.thinking' : 'chat.thought', { n })
  return (
    <div className="hm-chat-thoughts">
      <button type="button" disabled={!message.thoughts} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="bulb" size={14} />
        <span className={active ? 'hm-chat-shimmer' : ''}>{label}</span>
        {message.thoughts && <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />}
      </button>
      {open && <div className="hm-chat-thoughts-text">{message.thoughts}</div>}
    </div>
  )
}

// Where the summary of the earlier conversation begins to stand for it.
export function CompactLine({ summary, t }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="hm-chat-compact" data-chat-compact={summary.upto}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{t('compact.line')}</span><small>{shortCount(summary.before)} → {shortCount(summary.after)}</small>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
      </button>
      {open && <div className="hm-chat-compact-text"><MarkdownView text={summary.text} t={t} /></div>}
    </div>
  )
}

function Context({ items, t }) {
  return (
    <div className="hm-chat-context">
      {items.map((item, index) => (
        <span key={index} title={item.path || item.name}><Icon name={CONTEXT_ICONS[item.kind]} size={12} /><em>{item.kind === 'selection' ? t('chat.withSelection') : item.name}</em></span>
      ))}
    </div>
  )
}

// 插入文档: while the pointer (or the focus) is on it the document shows the
// place and the button says it in words.
function InsertAction({ text, act, t }) {
  const [place, setPlace] = useState('')
  const look = () => setPlace(act.preview(text))
  const leave = () => act.previewEnd()
  useEffect(() => leave, [])
  return (
    <IconAction
      icon="file-input" text={t('chat.insert')} label={place || t('chat.insertAt.caret', { side: '' })} doneLabel={t('chat.inserted')} data-chat-insert
      onPointerEnter={look} onPointerLeave={leave} onFocus={(event) => { if (event.target.matches(':focus-visible')) look() }} onBlur={leave}
      onClick={() => act.insert(text)}
    />
  )
}

// `act`: the same object for the life of the panel. `noted`: the notes an
// answer is about (NoteAnswer.jsx).
export default memo(function ChatMessage({ message, index, last, busy, noted = null, act, t }) {
  const running = message.state === 'running'
  // An answer is over when all of it is drawn.
  const [drawing, setDrawing] = useState(running)
  const drawn = useCallback(() => setDrawing(false), [])
  if (message.role === 'user') {
    const pictures = message.pictures?.length > 0 && <Pictures items={message.pictures} onOpen={act.view} t={t} />
    return (
      <div className="hm-chat-message user">
        {message.text && pictures}
        <div className="hm-chat-own">
          <div className="hm-chat-actions">
            {!busy && <IconAction icon="pencil" label={t('chat.edit')} data-chat-edit onClick={() => act.edit(index)} />}
            {message.text && <IconAction icon="copy" label={t('assistant.copy')} doneLabel={t('assistant.copied')} onClick={() => window.api.copyText(message.label || message.text)} />}
          </div>
          {message.text ? <div className="hm-chat-question">{message.label || message.text}</div> : pictures}
        </div>
        {message.notes && <div className="hm-chat-noted"><NoteList items={message.notes.items} t={t} /></div>}
        {message.context?.length > 0 && <Context items={message.context} t={t} />}
      </div>
    )
  }
  const live = running || (drawing && Boolean(message.text))
  const edits = noted && hasNoteEdits(message.text)
  return (
    <div className={`hm-chat-message hm-chat-answer${last ? ' last' : ''}`} data-state={live ? 'running' : message.state}>
      <div className="hm-chat-from"><ServiceMark service={message.service || 'custom'} size="xs" /><span>{message.model || t('assistant.chat')}</span></div>
      {message.thinkingSince && <Thoughts message={message} t={t} />}
      {(message.text || message.error || (running && !message.thinkingSince)) && (
        <div className={`hm-chat-bubble${message.error && !message.text ? ' failed' : ''}${edits ? ' noted' : ''}`}>
          {message.text && (edits ? <NoteAnswer text={message.text} running={running} onDrawn={drawn} noted={noted} act={act} t={t} /> : <MarkdownView text={message.text} running={running} onDrawn={drawn} t={t} />)}
          {running && !message.text && <span className="hm-chat-dots" role="status" aria-label={t(message.step === 'compact' ? 'compact.busy' : 'chat.waiting')}><i /><i /><i />{message.step === 'compact' && <em>{t('compact.busy')}</em>}</span>}
          {message.error && !live && <p className="hm-assistant-error" role="alert"><Icon name="alert" size={14} /><span>{aiErrorText(t, message.error)}{last && message.error.code === 'no-pictures' && <><br /><button type="button" className="hm-assistant-link" data-chat-models onClick={() => act.models()}>{t('chat.otherModel')}</button></>}</span></p>}
        </div>
      )}
      {!live && message.state === 'stopped' && <p className="hm-chat-note">{t('chat.stopped')}</p>}
      {!live && message.note && <p className="hm-chat-note">{message.note}</p>}
      {!live && (
        <div className="hm-chat-actions">
          {message.text && <IconAction icon="copy" label={t('assistant.copy')} doneLabel={t('assistant.copied')} data-chat-copy onClick={() => window.api.copyText(plainAnswer(message.text))} />}
          {message.text && !edits && <InsertAction text={message.text} act={act} t={t} />}
          {last && <IconAction icon="refresh" label={t('assistant.retry')} data-chat-retry onClick={() => act.retry()} />}
        </div>
      )}
    </div>
  )
})
