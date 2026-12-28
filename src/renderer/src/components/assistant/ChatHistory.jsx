// The kept conversations of AI 对话: find, open, rename, delete (with undo).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import IconAction from './IconAction.jsx'

const DAY = 86_400_000
const groupOf = (time) => {
  const today = new Date().setHours(0, 0, 0, 0)
  if (time >= today) return 'today'
  if (time >= today - DAY) return 'yesterday'
  return time >= today - 6 * DAY ? 'week' : 'older'
}
export const chatTime = (time, lang) => {
  const date = new Date(time)
  const recent = ['today', 'yesterday'].includes(groupOf(time))
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }
  return new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en', recent ? { hour: '2-digit', minute: '2-digit', hour12: false } : { ...year, month: 'numeric', day: 'numeric' }).format(date)
}

export default function ChatHistory({ chats, activeId, isRunning, onOpen, onRename, onRemove, onClose, t }) {
  const [query, setQuery] = useState('')
  const [naming, setNaming] = useState(null)
  const input = useRef(null)
  useEffect(() => { input.current?.focus() }, [])
  const found = useMemo(() => {
    const parts = query.toLowerCase().split(/\s+/).filter(Boolean)
    return chats.filter((chat) => parts.every((part) => `${chat.title} ${chat.about}`.toLowerCase().includes(part)))
  }, [chats, query])
  const finish = (save) => {
    const title = naming.title.trim()
    if (save && title) onRename(naming.id, title)
    setNaming(null)
  }
  return (
    <div className="hm-chat-history" data-chat-history onKeyDown={(event) => { if (event.key === 'Escape' && !naming) { event.stopPropagation(); onClose() } }}>
      <div className="hm-chat-history-head">
        <button type="button" className="icon-btn" data-tip={t('chat.back')} aria-label={t('chat.back')} onClick={onClose}><Icon name="chevron-left" size={16} /></button>
        <label className="hm-chat-search"><Icon name="search" size={14} /><input ref={input} value={query} placeholder={t('chat.historySearch')} aria-label={t('chat.historySearch')} onChange={(event) => setQuery(event.target.value)} /></label>
      </div>
      <div className="hm-chat-history-list">
        {!found.length && <div className="hm-assistant-empty"><Icon name="history" size={26} /><p>{t(chats.length ? 'chat.historyNone' : 'chat.historyEmpty')}</p></div>}
        {found.map((chat, index) => (
          <div key={chat.id} role="presentation">
            {(index === 0 || groupOf(found[index - 1].updated) !== groupOf(chat.updated)) && <div className="hm-chat-menu-label">{t(`chat.group.${groupOf(chat.updated)}`)}</div>}
            <div className={`hm-chat-history-row${chat.id === activeId ? ' active' : ''}`} data-chat-id={chat.id}>
              {naming?.id === chat.id ? (
                <input
                  className="hm-chat-rename" autoFocus value={naming.title} aria-label={t('chat.rename')}
                  onChange={(event) => setNaming({ ...naming, title: event.target.value })}
                  onFocus={(event) => event.target.select()} onBlur={() => finish(true)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return
                    if (event.key === 'Enter') { event.preventDefault(); finish(true) }
                    if (event.key === 'Escape') { event.stopPropagation(); finish(false) }
                  }}
                />
              ) : (
                <>
                  <button type="button" className="hm-chat-history-open" title={chat.title} onClick={() => onOpen(chat.id)}>
                    <strong>{chat.title}</strong>
                    <small>{isRunning(chat.id) ? <span className="hm-chat-shimmer">{t('chat.answering')}</span> : [chatTime(chat.updated, t('chat.lang')), chat.about].filter(Boolean).join(' · ')}</small>
                  </button>
                  <IconAction icon="pencil" label={t('chat.rename')} data-chat-rename onClick={() => setNaming({ id: chat.id, title: chat.title })} />
                  <IconAction icon="trash" label={t('chat.delete')} data-chat-delete onClick={() => onRemove(chat.id)} />
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      {chats.length > 0 && <div className="hm-chat-menu-foot">{t('chat.historyFoot')}</div>}
    </div>
  )
}
