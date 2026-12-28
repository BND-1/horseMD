// What goes along with a question: the document, the selection, a file…
import { Icon } from '../icons.jsx'
import { CONTEXT_ICONS } from './ChatMessage.jsx'

export default function ContextChip({ t, kind, name, count = '', title = name, onRemove }) {
  return (
    <span className="hm-chat-chip" data-chip={kind} title={title}>
      <Icon name={CONTEXT_ICONS[kind]} size={13} />
      <span className="hm-chat-chip-label">{name}</span>
      {count && <span className="hm-chat-chip-count">{count}</span>}
      <button type="button" data-tip={t('chat.detach', { name })} aria-label={t('chat.detach', { name })} onMouseDown={(event) => event.preventDefault()} onClick={onRemove}><Icon name="close" size={11} /></button>
    </span>
  )
}
