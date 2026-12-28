// AI 对话 in the side panel (docs/ai-and-agent-prd.md §5). A question goes out
// with what the chips above the field name — the document being worked in, the
// selection, files and folders the user picked — read at that moment; nothing
// else is read. Conversations are kept on this computer (useChats); several are
// open side by side, each with its own model, and answered at the same time.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../icons.jsx'
import { copyToClipboard, fireToast } from '../../ui.js'
import { baseName } from '../../paths.js'
import { copiedFiles, entriesOf } from '../../lib/panel-drop.js'
import { useChats } from '../../hooks/useChats.js'
import { useSelectedText } from '../../hooks/useSelectedText.js'
import { chatSystem, MATERIAL_MAX, runAi } from '../../lib/assistant/ai-client.js'
import { chatCommands, commandPrompt, matchCommands, parseCommand } from '../../lib/assistant/chat-commands.js'
import { getPrompts } from '../../lib/assistant/prompts.js'
import { CommandMenu, ServiceMenu } from './ChatMenus.jsx'
import { ServiceMark } from './ServiceMark.jsx'
import ChatHistory, { chatTime } from './ChatHistory.jsx'
import ChatMessage from './ChatMessage.jsx'
import ContextChip from './ContextChip.jsx'
import ContextPicker from './ContextPicker.jsx'
import PaneTabs from './PaneTabs.jsx'

const SUGGESTIONS = ['summary', 'unclear', 'titles']
const LOGOS = ['deepseek', 'qwen', 'kimi', 'doubao', 'claude', 'openai', 'gemini', 'ollama']
const THOUGHTS_MAX = 40_000
const keyOf = (item) => item.path || item.id

export default function ChatPane({ t, visible, documents, document: doc, services, slot, drops, onOpenSettings }) {
  const chats = useChats()
  const { chat, edit } = chats
  const [drafts, setDrafts] = useState({})
  const [editing, setEditing] = useState(null) // { chat, index } of a sent question
  const [choice, setChoice] = useState(null) // { serviceId, model } for a new conversation
  const [unread, setUnread] = useState({}) // answered while another was in front
  const [at, setAt] = useState(0) // the marked command
  const [menuOff, setMenuOff] = useState(false) // closed with Escape
  const [view, setView] = useState('chat') // 'history'
  const [picking, setPicking] = useState(false)
  const [away, setAway] = useState(false) // scrolled up from the newest text
  const openServices = useRef(null)
  const running = useRef(new Map())
  const listRef = useRef(null)
  const inputRef = useRef(null)
  const scroll = useRef({ stick: true, top: 0, frame: 0 })
  const places = useRef(new Map()) // where each conversation was left, when scrolled up
  const chatId = chat.id
  const { messages, attachments } = chat
  const withDoc = chat.withDoc !== false && Boolean(doc)
  const picked = useSelectedText({ documents, id: doc?.id, visible })
  const withSelection = picked.size > 0
  const draft = drafts[chatId] || ''
  const last = messages[messages.length - 1]
  const busy = last?.state === 'running'
  const changing = editing?.chat === chatId ? editing.index : null
  // A conversation keeps the service and model of its last question.
  const chosen = [chat, choice].find((from) => from?.serviceId && services.items.some((item) => item.id === from.serviceId))
  const saved = services.items.find((item) => item.id === (chosen?.serviceId || services.defaultId)) || null
  const service = saved && chosen?.model ? { ...saved, model: chosen.model } : saved
  const pickService = (id, model = services.items.find((item) => item.id === id)?.model) => {
    const next = { serviceId: id, model }
    setChoice(next)
    edit(chatId, () => next)
  }
  const inFront = useRef(null)
  inFront.current = visible && view === 'chat' ? chatId : null
  useEffect(() => { if (visible && view === 'chat') setUnread((all) => (all[chatId] ? { ...all, [chatId]: false } : all)) }, [visible, view, chatId])

  const setDraft = (text) => { setDrafts((all) => ({ ...all, [chatId]: text })); setAt(0); setMenuOff(false) }
  const commands = menuOff || picking ? null : matchCommands(draft, t, { answered: Boolean(last?.text) && !busy, selection: withSelection, attached: !withDoc })
  const focus = () => inputRef.current?.focus()

  useEffect(() => { if (visible && view === 'chat') focus() }, [visible, view, chatId, chats.ready])
  useEffect(() => () => { for (const job of running.current.values()) job.cancel() }, [])
  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${Math.min(180, input.scrollHeight)}px`
  }, [draft, visible, view, chats.ready])

  // The newest text stays in view while it grows, gliding rather than jumping
  // from line to line, until the reader scrolls up.
  const follow = useCallback((atOnce = false) => {
    const state = scroll.current
    cancelAnimationFrame(state.frame)
    const step = () => {
      const list = listRef.current
      if (!list || !state.stick) return
      const left = list.scrollHeight - list.clientHeight - list.scrollTop
      if (left < 1) return
      const jump = atOnce || left > 1200 || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches
      list.scrollTop += jump ? left : Math.max(1, left * 0.22)
      state.top = list.scrollTop
      if (!jump) state.frame = requestAnimationFrame(step)
    }
    step()
  }, [])
  const showing = view === 'chat' && services.items.length > 0 && chats.ready
  const begun = messages.length > 0
  useLayoutEffect(() => {
    if (!showing) return undefined
    const list = listRef.current
    const place = places.current.get(chatId)
    scroll.current.stick = begun && place === undefined // the start page is read from its top
    if (begun && place !== undefined) list.scrollTop = place
    scroll.current.top = list.scrollTop
    setAway(begun && place !== undefined)
    follow(true)
    const observer = new ResizeObserver(() => follow())
    observer.observe(list.firstElementChild)
    observer.observe(list)
    return () => { observer.disconnect(); cancelAnimationFrame(scroll.current.frame) }
  }, [chatId, showing, begun, follow])
  const onScroll = (event) => {
    const list = event.currentTarget
    const state = scroll.current
    const left = list.scrollHeight - list.clientHeight - list.scrollTop
    // Back at the end by the reader's own scrolling down: a late event of the
    // gliding must not take back a wheel upwards.
    if (left < 24) { if (list.scrollTop > state.top) state.stick = begun } else if (list.scrollTop < state.top - 2) state.stick = false
    state.top = list.scrollTop
    setAway(!state.stick && left > 80)
    if (state.stick) places.current.delete(chatId)
    else places.current.set(chatId, list.scrollTop)
  }
  // The reader's hand comes first: a wheel upwards, or opening the thinking
  // (what opens would be scrolled out of sight), ends the following at once.
  const letGo = (event) => {
    if (event.type === 'wheel' ? event.deltaY < 0 : event.target.closest('.hm-chat-thoughts')) scroll.current.stick = false
  }
  const toNewest = () => { scroll.current.stick = true; setAway(false); follow() }

  // The attached files as text, as they are now.
  const gather = async (doc, markdown, items) => {
    const files = items.filter((item) => item.kind === 'tab').map((item) => ({ rel: item.name, text: documents.markdown(item.id) })).filter((file) => file.text)
    const paths = items.filter((item) => item.path)
    if (!paths.length) return { files, folders: [], notes: [] }
    const used = markdown.length + files.reduce((sum, file) => sum + file.text.length, 0)
    const result = await window.api.aiCollect(paths.map(({ path }) => ({ path })), { budget: Math.max(20_000, MATERIAL_MAX - used), live: documents.unsaved(), exclude: markdown && doc?.path ? [doc.path] : [] })
    if (!result?.ok) return { files, folders: [], notes: [t('chat.unreadable', { names: paths.map((item) => item.name).join('、') })] }
    const read = result.items.flatMap((item) => item.files)
    const failed = result.items.filter((item) => item.error).map((item) => item.name)
    const notes = []
    if (failed.length) notes.push(t('chat.unreadable', { names: failed.join('、') }))
    if (result.items.some((item) => !item.complete)) notes.push(t('chat.partly', { read: read.length, total: result.items.reduce((sum, item) => sum + item.total, 0), n: result.items.reduce((sum, item) => sum + item.chars, 0).toLocaleString() }))
    return { files: [...files, ...read], folders: result.items.filter((item) => item.kind === 'folder' && !item.error), notes }
  }

  // `label`: what the conversation shows for a `/` command's long request.
  const ask = async (question, history = messages, label = '') => {
    const text = question.trim()
    if (!text || busy || !service) return
    const id = chatId
    const selection = withSelection ? documents.selectionText(doc.id) : ''
    const markdown = withDoc ? documents.markdown(doc.id) : ''
    const context = [
      ...(withDoc ? [{ kind: 'document', name: doc.title, path: doc.path }] : []),
      ...(selection ? [{ kind: 'selection' }] : []),
      ...attachments.map(({ kind, name, path }) => ({ kind, name, path }))
    ]
    const past = [...history, { role: 'user', text, label, context }]
    const name = label && doc ? `${label} · ${doc.title}` : label || text
    scroll.current.stick = true
    edit(id, (now) => ({
      title: now.title || name.replace(/\s+/g, ' ').slice(0, 60),
      about: now.about || context.find((item) => item.name)?.name || '',
      updated: Date.now(),
      serviceId: service.id,
      model: service.model,
      messages: [...past, { role: 'assistant', text: '', state: 'running', service: service.service, model: service.model }]
    }), { soon: 0 })
    setDrafts((all) => ({ ...all, [id]: '' }))
    setEditing(null)
    setPicking(false)

    const job = { canceled: false, request: null, cancel() { this.canceled = true; this.request?.cancel() } }
    running.current.set(id, job)
    const update = (change) => edit(id, ({ messages: list }) => ({ messages: list.length ? [...list.slice(0, -1), { ...list[list.length - 1], ...change }] : list }), { soon: 3000 })
    let full = ''
    let thoughts = ''
    let thinkingSince = 0
    let thoughtMs = 0
    let timer = null
    const draw = () => { timer = null; update({ text: full, ...(thinkingSince ? { thinkingSince, thoughts: thoughts.slice(0, THOUGHTS_MAX), thoughtMs } : {}) }) }
    const finish = (result, notes) => {
      clearTimeout(timer)
      running.current.delete(id)
      full = result.text ?? full
      if (thinkingSince && !thoughtMs) thoughtMs = Date.now() - thinkingSince
      draw()
      edit(id, ({ messages: list }) => ({
        updated: Date.now(),
        messages: [...list.slice(0, -1), {
          ...list[list.length - 1],
          state: result.ok ? 'done' : result.code === 'canceled' ? 'stopped' : 'failed',
          error: result.ok || result.code === 'canceled' ? null : { code: result.code, detail: result.detail },
          note: [...notes, ...(result.truncated ? [t('chat.truncated')] : [])].join('\n')
        }]
      }), { soon: 0 })
      if (inFront.current !== id) setUnread((all) => ({ ...all, [id]: true }))
    }
    const { files, folders, notes } = await gather(doc, markdown, attachments).catch(() => ({ files: [], folders: [], notes: [] }))
    if (job.canceled) { finish({ ok: false, code: 'canceled', text: '' }, []); return }
    const { system, truncatedTo } = chatSystem({ title: doc?.title, markdown, selection, files, folders, rules: getPrompts().chatRules })
    if (truncatedTo) notes.push(t('chat.docTruncated', { n: truncatedTo.toLocaleString() }))
    job.request = runAi({
      system,
      serviceId: service.id,
      model: service.model,
      messages: past.filter((message) => message.text).map((message) => ({ role: message.role, content: message.text }))
    }, (part) => {
      if (part.type === 'text') {
        if (thinkingSince && !thoughtMs) thoughtMs = Date.now() - thinkingSince
        full += part.text
      } else {
        if (full) return
        thinkingSince ||= Date.now()
        thoughts += part.text || ''
      }
      timer ??= setTimeout(draw, 40)
    })
    finish(await job.request.done, notes)
  }
  const stop = () => running.current.get(chatId)?.cancel()
  const retry = () => {
    const from = messages.findLastIndex((message) => message.role === 'user')
    if (from >= 0) ask(messages[from].text, messages.slice(0, from), messages[from].label)
  }
  // What the document shows says it went well; only a failure needs a message.
  const insert = (text) => {
    const { error } = documents.insert(text)
    if (error) fireToast(t(`chat.insertFailed.${error}`))
    return !error
  }
  const preview = (text) => {
    const { error, where, block, side } = documents.previewInsert(text)
    return error ? t(`chat.insertFailed.${error}`) : t(`chat.insertAt.${where}`, { block: block && t(`chat.insertBlock.${block}`), side: side && t(`chat.insertSide.${side}`) })
  }
  const startOver = () => { chats.create(); setView('chat'); setEditing(null); setPicking(false); focus() }
  const actions = useRef(null)
  actions.current = {
    insert,
    preview,
    retry,
    edit(index) { setEditing({ chat: chatId, index }); setDraft(messages[index].text); focus() }
  }
  const act = useMemo(() => ({
    insert: (text) => actions.current.insert(text), preview: (text) => actions.current.preview(text), previewEnd: () => documents.previewEnd(), retry: () => actions.current.retry(), edit: (index) => actions.current.edit(index)
  }), [documents])
  const stopEditing = () => { setEditing(null); setDraft('') }

  const attach = useCallback((id, items) => {
    edit(id, (now) => ({ attachments: [...now.attachments, ...items.filter((item) => !now.attachments.some((entry) => keyOf(entry) === keyOf(item)))] }))
    for (const item of items) {
      if (!item.path) continue
      const known = (change) => edit(id, (now) => ({ attachments: change === null ? now.attachments.filter((entry) => entry.path !== item.path) : now.attachments.map((entry) => (entry.path === item.path ? { ...entry, ...change } : entry)) }))
      window.api.aiCollect([{ path: item.path }], { texts: false }).then((result) => {
        const found = result?.items?.[0]
        if (found?.kind === 'file' && found.error) { known(null); fireToast(t(found.error === 'not-text' ? 'chat.notText' : 'chat.unreadable', { name: item.name, names: item.name })) } else if (found) known({ total: found.total, more: !found.complete })
      }, () => {})
    }
  }, [edit, t])
  const toggle = ({ kind, path, id, name }) => {
    const item = { kind, name, ...(path ? { path } : { id }) }
    if (attachments.some((entry) => keyOf(entry) === keyOf(item))) edit(chatId, (now) => ({ attachments: now.attachments.filter((entry) => keyOf(entry) !== keyOf(item)) }))
    else attach(chatId, [item])
  }
  const fromDisk = async (kind) => {
    const id = chatId
    const paths = kind === 'folder' ? [await window.api.openFolder()].filter(Boolean) : await window.api.openFiles()
    if (paths.length) { attach(id, paths.map((path) => ({ kind, path, name: baseName(path) }))); setPicking(false) }
    focus()
  }
  // Files and folders dropped anywhere on the panel, from the file tree or the system.
  const take = async (entries) => {
    const id = chatId
    const lost = entries.filter((entry) => !entry.path).map((entry) => entry.file.name)
    if (lost.length) fireToast(t('chat.unreadable', { names: lost.join('、') }))
    const found = await window.api.classifyDroppedPaths(entries.map((entry) => entry.path).filter(Boolean))
    setView('chat')
    attach(id, found.map(({ path, type }) => ({ kind: type === 'dir' ? 'folder' : 'file', path, name: baseName(path) })))
    focus()
  }
  drops.current.chat = services.items.length ? { hint: 'chat.drop', take } : { hint: 'chat.dropNone', take: () => {} }

  const removeChat = async (id) => {
    running.current.get(id)?.cancel()
    const gone = await chats.remove(id)
    if (gone) fireToast(t('chat.deleted'), { sticky: true, duration: 7000, action: { label: t('chat.undo'), run: () => chats.restore(gone) } })
  }
  // An empty tab makes room for what is opened from it.
  const openChat = async (id) => { if (await chats.open(id, messages.length || draft || attachments.length ? null : chatId)) setView('chat') }
  const closeChat = (id) => {
    chats.close(id)
    places.current.delete(id)
    setDrafts(({ [id]: _gone, ...all }) => all)
    setPicking(false)
  }

  const runCommand = (command, extra = '') => {
    if (!command.run) {
      if (!withSelection && !withDoc && !attachments.length) { fireToast(t('chat.noDoc')); return }
      ask(commandPrompt(command, extra, t, { selection: withSelection, attached: !withDoc }), messages, [command.name, extra].filter(Boolean).join(' · '))
      return
    }
    setDraft('')
    if (command.id === 'new') startOver()
    else if (command.id === 'history') setView('history')
    else if (command.id === 'model') openServices.current?.()
    else if (command.id === 'settings') onOpenSettings()
    else if (last?.text && !busy) {
      if (command.id === 'copy') copyToClipboard(last.text, t('assistant.copied'))
      else if (command.id === 'insert') insert(last.text)
      else retry()
    }
  }
  const send = () => {
    const typed = parseCommand(draft, t)
    if (typed) runCommand(typed.command, typed.extra)
    else ask(draft, changing === null ? messages : messages.slice(0, changing))
  }
  const onChange = (event) => {
    const { value, selectionStart: caret } = event.target
    // `@` at the start of a word opens the picker (Cursor, Claude Code).
    if (value.length === draft.length + 1 && value[caret - 1] === '@' && !event.nativeEvent.isComposing && /(?:^|\s)$/.test(value.slice(0, caret - 1))) {
      setDraft(value.slice(0, caret - 1) + value.slice(caret))
      setPicking(true)
      return
    }
    setDraft(value)
  }
  const onKeyDown = (event) => {
    // While an IME composes, the keys pick its candidate.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (commands?.length) {
      const command = commands[Math.min(at, commands.length - 1)]
      const move = { ArrowDown: 1, ArrowUp: -1 }[event.key]
      if (move) { event.preventDefault(); setAt((now) => (now + move + commands.length) % commands.length); return }
      if (event.key === 'Tab' && !event.shiftKey) {
        event.preventDefault()
        if (command.run) runCommand(command)
        else setDraft(`/${command.name} `)
        return
      }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMenuOff(true); return }
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); runCommand(command); return }
    }
    if (event.key === 'Escape' && changing !== null) { event.preventDefault(); event.stopPropagation(); stopEditing(); return }
    if (event.key !== 'Enter' || event.shiftKey) return
    event.preventDefault()
    send()
  }

  if (!services.items.length) {
    return (
      <div className="hm-assistant-empty">
        <div className="hm-chat-logos" aria-hidden="true">{LOGOS.map((id) => <ServiceMark key={id} service={id} size="sm" />)}</div>
        <h3>{t('chat.noService')}</h3>
        <p>{t('chat.noServiceDesc')}</p>
        <button type="button" className="hm-assistant-button primary" onClick={onOpenSettings}>{t('assistant.openSettings')}</button>
      </div>
    )
  }
  const head = <>{slot && createPortal(
      <button type="button" className={`icon-btn${view === 'history' ? ' active' : ''}`} data-chat-history-button aria-pressed={view === 'history'} data-tip={t('chat.history')} aria-label={t('chat.history')} onClick={() => setView(view === 'history' ? 'chat' : 'history')}><Icon name="history" size={16} /></button>, slot)}
    <PaneTabs
      t={t} label={t('chat.tabs')} activeId={chatId} onAdd={startOver} addLabel={t('chat.new')} addProps={{ 'data-chat-new': '' }}
      items={chats.tabs.map(({ id, title, messages: list }) => ({
        id, title: title || t('chat.new'), icon: <Icon name="message" size={13} />,
        state: list.at(-1)?.state === 'running' ? 'running' : unread[id] ? 'new' : '',
        closable: chats.tabs.length > 1 || list.length > 0
      }))}
      onPick={(id) => { chats.activate(id); setView('chat'); setPicking(false); if (id === chatId) focus() }} onClose={closeChat}
    />
  </>
  if (!chats.ready) return null
  if (view === 'history') {
    return <>{head}<ChatHistory chats={chats.list} activeId={chatId} isRunning={chats.running} onOpen={openChat} onRename={chats.rename} onRemove={removeChat} onClose={() => setView('chat')} t={t} /></>
  }
  const chip = (kind, name, props) => <ContextChip key={(props.title || name) + kind} t={t} kind={kind} name={name} {...props} onRemove={() => { props.onRemove(); focus() }} />
  const recent = chats.list.slice(0, 3)
  return (
    <div className="hm-chat">
      {head}
      <div className="hm-chat-list" ref={listRef} onScroll={onScroll} onWheel={letGo} onPointerDown={letGo}>
        <div className="hm-chat-thread">
          {messages.length === 0 && (
            <div className="hm-chat-start">
              <h3>{t('chat.emptyTitle')}</h3>
              <p>{t('chat.emptyDesc')}</p>
              {withDoc && chatCommands(t).filter((command) => SUGGESTIONS.includes(command.id)).map((command) => {
                const name = command.id
                return <button key={name} type="button" className="hm-chat-suggestion" onClick={() => runCommand(command)}><Icon name={command.icon} size={15} />{t(`chat.suggest.${name}`)}</button>
              })}
              {recent.length > 0 && (
                <div className="hm-chat-recent">
                  <div className="hm-chat-menu-label">{t('chat.recent')}</div>
                  {recent.map((item) => <button key={item.id} type="button" data-chat-recent={item.id} title={item.title} onClick={() => openChat(item.id)}><Icon name="message" size={14} /><span>{item.title}</span><small>{chatTime(item.updated, t('chat.lang'))}</small></button>)}
                </div>
              )}
            </div>
          )}
          {messages.map((message, index) => (
            <ChatMessage key={`${chatId}-${index}-${message.role}`} message={message} index={index} last={index === messages.length - 1} busy={busy} act={act} t={t} />
          ))}
        </div>
      </div>
      <div className="hm-chat-composer">
        {away && <button type="button" className="hm-chat-newest" data-tip={t('chat.toBottom')} aria-label={t('chat.toBottom')} onClick={toNewest}><Icon name="arrow-down" size={15} /></button>}
        {commands?.length > 0 && <CommandMenu commands={commands} at={Math.min(at, commands.length - 1)} onHover={setAt} onPick={(command) => { runCommand(command); focus() }} onCustomize={() => onOpenSettings('prompts')} t={t} />}
        {picking && (
          <ContextPicker
            documents={documents} document={doc} withDocument={withDoc} items={attachments} t={t}
            onToggle={toggle} onDocument={(on) => edit(chatId, () => ({ withDoc: on }))} onFromDisk={fromDisk}
            onClose={() => { setPicking(false); focus() }}
          />
        )}
        {changing !== null && <div className="hm-chat-editing"><Icon name="pencil" size={13} /><span>{t('chat.editing')}</span><button type="button" data-tip={t('chat.cancelEdit')} aria-label={t('chat.cancelEdit')} onClick={stopEditing}><Icon name="close" size={12} /></button></div>}
        {(withDoc || withSelection || attachments.length > 0) && (
          <div className="hm-chat-chips">
            {withDoc && chip('document', doc.title, { title: doc.path || doc.title, onRemove: () => edit(chatId, () => ({ withDoc: false })) })}
            {withSelection && chip('selection', t('chat.withSelection'), { count: t('chat.count', { n: picked.size.toLocaleString() }), onRemove: picked.drop })}
            {attachments.map((item) => chip(item.kind, item.name, {
              title: item.path || item.name,
              count: item.kind !== 'folder' ? '' : item.total === undefined ? t('chat.counting') : t('chat.filesIn', { n: `${item.total}${item.more ? '+' : ''}` }),
              onRemove: () => toggle(item)
            }))}
          </div>
        )}
        <textarea
          ref={inputRef}
          rows={1}
          value={draft}
          placeholder={t('chat.placeholder')}
          aria-label={t('chat.placeholder')}
          onChange={onChange}
          onPaste={(event) => {
            const files = copiedFiles(event.clipboardData, window.api.getPathForDroppedFile)
            if (files.length) { event.preventDefault(); take(entriesOf(files, window.api.getPathForDroppedFile)) }
          }}
          aria-controls={commands?.length ? 'hm-chat-commands' : undefined}
          onKeyDown={onKeyDown}
        />
        <div className="hm-chat-bar">
          <button type="button" className="hm-chat-attach" data-chat-attach aria-haspopup="dialog" aria-expanded={picking} data-tip={t('chat.attach')} aria-label={t('chat.attach')} onClick={() => setPicking(!picking)}><Icon name="plus" size={17} /></button>
          <span className="hm-chat-spacer" />
          <ServiceMenu services={services} service={service} onPick={pickService} onManage={onOpenSettings} menuRef={openServices} t={t} />
          {busy
            ? <button type="button" className="hm-chat-send" data-chat-stop aria-label={t('assistant.stop')} data-tip={t('assistant.stop')} onClick={stop}><i /></button>
            : <button type="button" className="hm-chat-send" aria-label={t('chat.send')} data-tip={t('chat.send')} disabled={!draft.trim()} onClick={send}><Icon name="arrow-up" size={16} /></button>}
        </div>
      </div>
    </div>
  )
}
