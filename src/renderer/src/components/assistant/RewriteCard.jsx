// AI 改写 of the selected text: a card under it (docs/ai-and-agent-prd.md
// §5.1). The document is not touched until 接受; then the text is replaced in
// one undo step. In a source / plain-text pane the card stands at the bottom.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../icons.jsx'
import { fireToast } from '../../ui.js'
import { aiErrorText, cleanRewrite, rewriteRequest, rewriteSystem, runAi } from '../../lib/assistant/ai-client.js'
import { getPrompts, rewriteActions } from '../../lib/assistant/prompts.js'
import { diffText } from '../../lib/assistant/text-diff.js'
import { changedFacts } from '../../lib/assistant/protected-facts.js'
import { ServiceMark } from './ServiceMark.jsx'
import '../../styles/assistant.css'

function DiffText({ before, after }) {
  const parts = useMemo(() => diffText(before, after), [before, after])
  return (
    <div className="hm-rewrite-text">
      {parts.map((part, index) => (part.type === 'same' ? part.text : part.type === 'del' ? <del key={index}>{part.text}</del> : <ins key={index}>{part.text}</ins>))}
    </div>
  )
}

export default function RewriteCard({ t, target, services, protect, onClose, onOpenSettings }) {
  const original = target.markdown
  const [state, setState] = useState('idle') // idle | running | done | failed
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState(null)
  const [draft, setDraft] = useState('')
  const [layer, setLayer] = useState(null)
  // Changed facts: the first click asks, the second accepts.
  const [sure, setSure] = useState(false)
  const turns = useRef([])
  const request = useRef(null)
  const inputRef = useRef(null)
  const service = services.items.find((item) => item.id === services.defaultId) || null

  const run = useCallback((messages) => {
    request.current?.cancel()
    turns.current = messages
    setState('running')
    setAnswer('')
    setError(null)
    setSure(false)
    let full = ''
    let timer = null
    const mine = runAi({ system: rewriteSystem(getPrompts().rewriteRules), messages }, (part) => {
      if (part.type !== 'text' || request.current !== mine) return
      full += part.text
      timer ??= setTimeout(() => { timer = null; if (request.current === mine) setAnswer(full) }, 60)
    })
    request.current = mine
    mine.done.then((result) => {
      clearTimeout(timer)
      if (request.current !== mine) return
      request.current = null
      const text = cleanRewrite(result.text, original)
      setAnswer(text)
      // A stopped or cut-off answer is not a whole text: never acceptable.
      if (result.ok && !result.truncated && text) setState('done')
      else {
        setState('failed')
        setError(result.ok ? { code: result.truncated ? 'too-long' : 'not-ai' } : result.code === 'canceled' ? null : result)
      }
    })
  }, [original])

  const ask = (instruction) => {
    const text = instruction.trim()
    if (!text) return
    setDraft('')
    run(state === 'done'
      ? [...turns.current, { role: 'assistant', content: answer }, { role: 'user', content: `在上一版的基础上再改：${text}` }]
      : [{ role: 'user', content: rewriteRequest(text, original) }])
  }
  useEffect(() => {
    if (target.action && service) ask(rewriteActions(t).find(({ id }) => id === target.action)?.instruction || '')
    return () => { const current = request.current; request.current = null; current?.cancel() }
    // One card per rewrite (keyed by it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The card's place: a layer in the editor's scroller, under the text.
  useLayoutEffect(() => {
    const host = target.source ? target.source.closest('.pane-center') : target.api?.aiRangeAnchor?.()?.scroller
    if (!host) { onClose(); return undefined }
    const element = document.createElement('div')
    element.className = `hm-rewrite-layer${target.source ? ' at-bottom' : ''}`
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative'
    // The editor's own handlers on the scroller must not see the card's events.
    const keep = (event) => event.stopPropagation()
    const events = ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'keydown', 'keyup', 'input', 'beforeinput', 'paste', 'copy', 'cut', 'compositionstart', 'compositionend']
    for (const type of events) element.addEventListener(type, keep)
    host.appendChild(element)
    const place = () => {
      const anchor = target.source ? null : target.api.aiRangeAnchor()
      if (!anchor) return
      element.style.top = `${Math.round(anchor.top + 8)}px`
      element.style.left = `${Math.round(anchor.left)}px`
      element.style.width = `${Math.round(anchor.width)}px`
    }
    place()
    const observer = target.source ? null : new ResizeObserver(place)
    if (observer) {
      observer.observe(host)
      const content = host.querySelector('.ProseMirror')
      if (content) observer.observe(content)
    }
    setLayer(element)
    return () => {
      observer?.disconnect()
      const focused = document.activeElement
      element.remove()
      // Back to the text: Escape, then ⌘Z or typing goes on there.
      if (focused !== document.body && !element.contains(focused)) return
      if (target.source) target.source.focus({ preventScroll: true })
      else { const view = target.api.getView(); if (view && !view.isDestroyed) view.focus() }
    }
  }, [target, onClose])
  // In view when it opens and when the answer is there.
  useEffect(() => { layer?.firstElementChild?.scrollIntoView({ block: 'nearest' }) }, [layer, state])
  useEffect(() => { if (layer && state !== 'running') inputRef.current?.focus({ preventScroll: true }) }, [layer, state])

  const facts = useMemo(() => (state === 'done' && protect ? changedFacts(original, answer) : { lost: [], added: [] }), [state, protect, original, answer])
  const factsChanged = facts.lost.length + facts.added.length > 0

  const accept = () => {
    if (factsChanged && !sure) { setSure(true); return }
    let result
    if (target.source) {
      const { source, start, end } = target
      if (!source.isConnected || source.value.slice(start, end) !== original) result = 'changed'
      else {
        source.focus()
        source.setSelectionRange(start, end)
        result = document.execCommand('insertText', false, answer) ? 'ok' : 'changed'
      }
    } else result = target.api.replaceAiRange(answer)
    fireToast(t(result === 'ok' ? 'rewrite.done' : result === 'shape' ? 'rewrite.shape' : 'rewrite.changed'))
    if (result !== 'shape') onClose()
  }

  if (!layer) return null
  const quiet = (list) => list.slice(0, 4).join('、') + (list.length > 4 ? '…' : '')
  const factText = [
    facts.lost.length ? `${t('rewrite.factsNone')} ${quiet(facts.lost)}` : '',
    facts.added.length ? `${t('rewrite.factsAdded')} ${quiet(facts.added)}` : ''
  ].filter(Boolean).join('，')
  const same = state === 'done' && answer === original
  return createPortal(
    <div
      className="hm-rewrite-card" role="dialog" aria-label={t('rewrite.title')} data-state={state}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onClose() } }}
    >
      <div className="hm-rewrite-head">
        <Icon name="sparkle" size={14} />
        <strong>{t('rewrite.title')}</strong>
        {service && <span className="hm-rewrite-model" title={`${service.name} · ${service.model}`}><ServiceMark service={service.service} size="xs" />{service.name} · {service.model}</span>}
        {/* Up here it stands still: the card grows downwards while the text comes. */}
        {state === 'running' && <button type="button" className="hm-assistant-button" data-rewrite-stop onClick={() => request.current?.cancel()}>{t('assistant.stop')}</button>}
        <button type="button" className="icon-btn" aria-label={t('rewrite.reject')} data-tip={t('rewrite.reject')} onClick={onClose}><Icon name="close" size={14} /></button>
      </div>
      {!service ? (
        <div className="hm-rewrite-foot">
          <span className="hm-rewrite-fact">{t('aiError.no-service')}</span>
          <button type="button" className="hm-assistant-button primary" onClick={() => { onClose(); onOpenSettings() }}>{t('assistant.openSettings')}</button>
        </div>
      ) : (
        <>
          {state === 'idle' && (
            <div className="hm-rewrite-actions">
              {rewriteActions(t).map(({ id, name, instruction }) => <button key={id} type="button" onClick={() => ask(instruction)}>{name}</button>)}
              <button type="button" className="quiet" data-rewrite-customize onClick={() => onOpenSettings('prompts')}>{t('pr.customize')}</button>
            </div>
          )}
          {state === 'running' && <div className="hm-rewrite-text pending">{answer || t('chat.waiting')}</div>}
          {state === 'done' && (same ? <p className="hm-chat-note">{t('rewrite.same')}</p> : <DiffText before={original} after={answer} />)}
          {state === 'failed' && (
            <>
              {answer && <div className="hm-rewrite-text pending">{answer}</div>}
              <p className={error ? 'hm-assistant-error' : 'hm-chat-note'} role="alert">{error ? aiErrorText(t, error) : t('chat.stopped')}</p>
            </>
          )}
          {state === 'done' && protect && !same && (
            <p className={`hm-rewrite-fact${factsChanged ? ' changed' : ''}`}>
              <Icon name={factsChanged ? 'alert' : 'check'} size={13} />
              {factsChanged ? t('rewrite.factsChanged', { list: factText }) : t('rewrite.factsKept')}
            </p>
          )}
          {state !== 'running' && (
            <div className="hm-rewrite-foot">
              <input
                ref={inputRef}
                value={draft}
                placeholder={t(state === 'done' ? 'rewrite.again' : 'rewrite.placeholder')}
                aria-label={t(state === 'done' ? 'rewrite.again' : 'rewrite.placeholder')}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return
                  event.preventDefault()
                  ask(draft)
                }}
              />
              {state !== 'idle' && <button type="button" className="hm-assistant-button" onClick={() => run(turns.current)}>{t('rewrite.redo')}</button>}
              {state === 'done' && !same && (
                <button type="button" className={`hm-assistant-button ${factsChanged ? 'caution' : 'primary'}`} data-rewrite-accept onClick={accept}>
                  {t(sure ? 'rewrite.acceptAnyway' : 'rewrite.accept')}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>,
    layer
  )
}
