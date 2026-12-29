// An answer to the notes of a document (lib/assistant/note-edits.js): the
// passage and its new text, note by note, each put in its place with one
// click, or all of them. What was put in can be given back as long as it was
// not edited since.
import { useLayoutEffect, useMemo } from 'react'
import { Icon } from '../icons.jsx'
import { plainText } from '../../lib/review-items.js'
import { noteIn, parseNoteEdits } from '../../lib/assistant/note-edits.js'
import MarkdownView, { useDrawnLength } from './MarkdownView.jsx'

// Above the field and under a sent question: what was noted on what.
export function NoteList({ items, onRemove, t }) {
  return (
    <ol className="hm-note-list">
      {items.map((item) => (
        <li key={item.n}>
          <span className="hm-note-n">{item.n}</span>
          <span className="hm-note-words">{item.quote && <q>{plainText(item.quote)}</q>}<b>{item.comment.trim() || t('chat.notes.none')}</b></span>
          {onRemove && <button type="button" data-tip={t('chat.notes.remove')} aria-label={t('chat.notes.remove')} onMouseDown={(event) => event.preventDefault()} onClick={() => onRemove(item)}><Icon name="close" size={11} /></button>}
        </li>
      ))}
    </ol>
  )
}

// `noted`: { set, waiting: Set(n), undoable: Set(n), here } of the question.
export default function NoteAnswer({ text, running, onDrawn, noted, act, t }) {
  const drawn = useDrawnLength(text, running)
  const live = running || drawn < text.length
  const parts = useMemo(() => parseNoteEdits(text.slice(0, drawn)), [text, drawn])
  useLayoutEffect(() => { if (!live) onDrawn?.() }, [live, onDrawn])
  const { set, waiting, undoable, here } = noted
  // Each edit's state: '' (nothing to press yet) | ready | done | gone.
  const edits = parts.filter((part) => part.type === 'edit' && noteIn(set, part.n)).map((part) => {
    const put = set.applied?.[part.n]
    const state = part.open ? (live ? '' : 'cut') : waiting.has(part.n) ? 'ready' : put === part.text ? 'done' : put !== undefined && undoable.has(part.n) ? 'ready' : 'gone'
    return { ...part, state }
  })
  const of = (part) => edits.find((edit) => edit.n === part.n && edit.text === part.text)
  const ready = edits.filter((edit) => edit.state === 'ready')
  const done = edits.filter((edit) => edit.state === 'done')
  const back = done.filter((edit) => undoable.has(edit.n))
  const { doc } = set
  return (
    <div className="hm-note-answer">
      {parts.map((part, index) => {
        if (part.type === 'text') return <MarkdownView key={index} text={part.text} t={t} />
        const item = noteIn(set, part.n)
        const { state } = of(part) || {}
        if (!item) return part.text ? <MarkdownView key={index} text={part.text} t={t} /> : null
        return (
          <section key={index} className="hm-note-edit" data-note-edit={part.n} data-state={here ? state : 'away'}>
            <header><span className="hm-note-n">{part.n}</span><b>{item.comment.trim() || t('chat.notes.none')}</b></header>
            {item.quote && <del>{plainText(item.quote)}</del>}
            {part.text ? <MarkdownView text={part.text} t={t} /> : state ? <p className="hm-note-empty">{t('chat.notes.delete')}</p> : null}
            {!live && here && (
              <footer>
                {state === 'ready' && <button type="button" className="hm-assistant-button" data-note-apply onClick={() => act.applyNotes(set, [part])}>{t(item.kind === 'highlight' ? 'chat.notes.replace' : 'chat.notes.put')}</button>}
                {state === 'done' && <><span className="hm-note-done"><Icon name="check" size={13} />{t('chat.notes.replaced')}</span>{undoable.has(part.n) && <button type="button" className="hm-assistant-link" data-note-undo onClick={() => act.restoreNotes(set, [part.n])}>{t('chat.undo')}</button>}</>}
                {(state === 'gone' || state === 'cut') && <span className="hm-note-gone">{t(`chat.notes.${state}`)}</span>}
              </footer>
            )}
          </section>
        )
      })}
      {!live && edits.length > 0 && !here && (
        <div className="hm-note-all">
          <span>{t('chat.notes.away', { name: doc.title })}</span>
          {doc.path && <button type="button" className="hm-assistant-link" data-note-open onClick={() => act.openDocument(doc.path)}>{t('chat.notes.open')}</button>}
        </div>
      )}
      {!live && here && (ready.length > 1 || (!ready.length && done.length > 1)) && (
        <div className="hm-note-all">
          {ready.length > 0 ? (
            <>
              <span>{t('chat.notes.left', { n: ready.length })}</span>
              <button type="button" className="hm-assistant-button primary" data-note-apply-all onClick={() => act.applyNotes(set, ready)}>{t('chat.notes.replaceAll')}</button>
            </>
          ) : (
            <>
              <span className="hm-note-done"><Icon name="check" size={13} />{t('chat.notes.allDone', { n: done.length })}</span>
              {back.length > 0 && <button type="button" className="hm-assistant-link" data-note-undo-all onClick={() => act.restoreNotes(set, back.map((edit) => edit.n))}>{t('chat.notes.undoAll')}</button>}
            </>
          )}
        </div>
      )}
    </div>
  )
}
