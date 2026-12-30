// AI 对话 in the side panel (docs/ai-and-agent-prd.md §5). A question goes out
// with what the chips above the field name — the document being worked in, the
// selection, files and folders the user picked — read at that moment; nothing
// else is read. Conversations are kept on this computer (useChats); several are
// open side by side, each with its own model, and answered at the same time.
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../icons.jsx'
import { copyToClipboard, fireToast } from '../../ui.js'
import { baseName } from '../../paths.js'
import { copiedFiles, entriesOf } from '../../lib/panel-drop.js'
import { isPdf, readPdf } from '../../lib/assistant/pdf-text.js'
import { isOffice } from '../../../../shared/ai/office-files.js'
import { isPictureName, MAX_PICTURES, preparePicture } from '../../lib/assistant/pictures.js'
import { isImage, pastedImages } from '../../lib/assistant/terminal-images.js'
import { useChats } from '../../hooks/useChats.js'
import { useSelectedText } from '../../hooks/useSelectedText.js'
import { aiErrorText, chatSystem, MATERIAL_MAX, runAi } from '../../lib/assistant/ai-client.js'
import { chatCommands, commandPrompt, matchCommands, parseCommand } from '../../lib/assistant/chat-commands.js'
import { fitQuestion, materialMax, weighFit } from '../../lib/assistant/fit-question.js'
import { earlierBlock, inForce, planCompact, ratioOf, summarize, usageNow, wordsOf } from '../../lib/assistant/compact.js'
import { tokensOf } from '../../../../shared/ai/tokens.js'
import { contextLimit, tokenCount } from '../../../../shared/ai/model-about.js'
import { getPrompts } from '../../lib/assistant/prompts.js'
import { byNumber, listNotes, matchNotes, NOTE_RULES, noteOf, notesBlock, plainAnswer } from '../../lib/assistant/note-edits.js'
import { HM_OPEN_DOCUMENT_EVENT } from '../../lib/link-anchor.js'
import { CommandMenu, ServiceMenu } from './ChatMenus.jsx'
import { askAboutSoon, lastAbout } from './ModelSettings.jsx'
import { ServiceMark } from './ServiceMark.jsx'
import ChatHistory, { chatTime } from './ChatHistory.jsx'
import ChatMessage, { CompactLine } from './ChatMessage.jsx'
import { shortCount } from './ContextUsage.jsx'
import ContextChip from './ContextChip.jsx'
import ContextPicker from './ContextPicker.jsx'
import { NoteList } from './NoteAnswer.jsx'
import PaneTabs from './PaneTabs.jsx'
import Pictures, { PictureViewer } from './Pictures.jsx'

const SUGGESTIONS = ['summary', 'unclear', 'titles']
const LOGOS = ['deepseek', 'qwen', 'kimi', 'doubao', 'claude', 'openai', 'gemini', 'ollama']
const THOUGHTS_MAX = 40_000
const keyOf = (item) => item.path || item.id
const NO_PICTURES = []
const NO_NOTES = []
const sameDocument = (one, other) => Boolean(one && other) && (one.path ? one.path === other.path : one.id === other.id)

// The notes in the document in front, as it is on screen (as in the 批注 list).
function useDocumentNotes({ documents, id, content, visible }) {
  const [notes, setNotes] = useState(NO_NOTES)
  const read = useCallback(() => { const next = id ? documents.notes(id) : NO_NOTES; setNotes((now) => (next.length || now.length ? next : now)) }, [documents, id])
  useEffect(() => {
    if (!visible) return undefined
    if (!id) { setNotes(NO_NOTES); return undefined }
    const timer = setTimeout(() => setNotes((now) => { const next = listNotes(content); return next.length || now.length ? next : now }), 300)
    return () => clearTimeout(timer)
  }, [visible, id, content])
  // Source mode keeps its text in the textarea.
  useEffect(() => {
    if (!visible) return undefined
    let timer = null
    const typed = (event) => { if (!event.target.matches?.('textarea.source-editor')) return; clearTimeout(timer); timer = setTimeout(read, 300) }
    document.addEventListener('input', typed, true)
    return () => { clearTimeout(timer); document.removeEventListener('input', typed, true) }
  }, [visible, read])
  return [notes, read]
}

export default function ChatPane({ t, visible, documents, document: doc, tab, services, slot, drops, onOpenSettings }) {
  const chats = useChats()
  const { chat, edit } = chats
  const [drafts, setDrafts] = useState({})
  const [shots, setShots] = useState({}) // conversation → pictures of the next question
  const [filled, setFilled] = useState({}) // conversation → { doc, without: [raw] }: notes of the next question
  const [viewing, setViewing] = useState(null) // a picture shown large
  const [editing, setEditing] = useState(null) // { chat, index } of a sent question
  const [choice, setChoice] = useState(null) // { serviceId, model, thinking, context } for a new conversation
  const [unread, setUnread] = useState({}) // answered while another was in front
  const [at, setAt] = useState(0) // the marked command
  const [menuOff, setMenuOff] = useState(false) // closed with Escape
  const [view, setView] = useState('chat') // 'history'
  const [picking, setPicking] = useState(false)
  const [packing, setPacking] = useState({}) // conversations being compacted by hand
  const [away, setAway] = useState(false) // scrolled up from the newest text
  const openServices = useRef(null)
  const pastedEmpty = useRef(false)
  const running = useRef(new Map())
  const refused = useRef(new Map()) // conversation → summaries that failed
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
  const [docNotes, readNotes] = useDocumentNotes({ documents, id: doc?.id, content: tab?.content || '', visible })
  const fill = sameDocument(filled[chatId]?.doc, doc) ? filled[chatId] : null
  const notes = useMemo(() => (fill ? byNumber(docNotes.filter((item) => !fill.without.includes(item.raw))) : NO_NOTES), [fill, docNotes])
  const pictures = shots[chatId] || NO_PICTURES
  const last = messages[messages.length - 1]
  const busy = last?.state === 'running' || Boolean(packing[chatId])
  const summary = inForce(chat.compacts, messages.length)
  const changing = editing?.chat === chatId ? editing.index : null
  // A conversation keeps the service and model of its last question.
  const chosen = [chat, choice].find((from) => from?.serviceId && services.items.some((item) => item.id === from.serviceId))
  const saved = services.items.find((item) => item.id === (chosen?.serviceId || services.defaultId)) || null
  const service = saved && chosen?.model ? { ...saved, model: chosen.model, thinking: chosen.thinking ?? saved.thinking, context: chosen.context ?? saved.context } : saved
  const pickService = (id, model, change = {}) => {
    const item = services.items.find((each) => each.id === id)
    const { thinking = '', context = 0 } = (id === service?.id ? service : item) || {}
    const next = { serviceId: id, model: model ?? item?.model, thinking, context, ...change }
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

  const notRead = (name, code) => t({ locked: 'chat.locked', 'too-big': 'chat.tooBig', 'not-text': 'chat.notText', resave: 'chat.resave', 'only-pictures': 'chat.onlyPictures' }[code] || 'chat.unreadable', { name, names: name })
  // The attached files as text, as they are now.
  const gather = async (doc, markdown, items, most) => {
    const files = items.filter((item) => item.kind === 'tab').map((item) => ({ rel: item.name, text: documents.markdown(item.id) })).filter((file) => file.text)
    const notes = []
    const pages = [] // of scans, as pictures
    let used = markdown.length + files.reduce((sum, file) => sum + file.text.length, 0)
    for (const item of items.filter((each) => isPdf(each.path))) {
      try {
        const pdf = await readPdf(item.path)
        const text = pdf.text.slice(0, Math.max(Math.min(20_000, most), most - used))
        const drawn = pdf.pictures.slice(0, Math.max(0, MAX_PICTURES - pages.length))
        used += text.length
        pages.push(...drawn)
        files.push({ rel: item.name, text, about: [`PDF，共 ${pdf.pages} 页`, drawn.length && `第 ${drawn.map((each) => each.page).join('、')} 页没有文字，按顺序作为图片附在最后一个问题里`].filter(Boolean).join('；') })
        if (text.length < pdf.text.length || pdf.read < pdf.pages) notes.push(t('chat.pdfPartly', { name: item.name, n: text.length.toLocaleString() }))
        if (drawn.length < pdf.textless) notes.push(t('chat.pdfScanPartly', { name: item.name, total: pdf.textless, n: drawn.length }))
      } catch (error) { notes.push(notRead(item.name, error.code)) }
    }
    const paths = items.filter((item) => item.path && !isPdf(item.path))
    if (!paths.length) return { files, folders: [], notes, pages }
    const result = await window.api.aiCollect(paths.map(({ path }) => ({ path })), { budget: Math.max(Math.min(20_000, most), most - used), live: documents.unsaved(), exclude: markdown && doc?.path ? [doc.path] : [] })
    if (!result?.ok) return { files, folders: [], pages, notes: [...notes, t('chat.unreadable', { names: paths.map((item) => item.name).join('、') })] }
    const read = result.items.flatMap((item) => item.files)
    notes.push(...result.items.filter((item) => item.error).map((item) => notRead(item.name, item.error)))
    if (result.items.some((item) => !item.complete)) notes.push(t('chat.partly', { read: read.length, total: result.items.reduce((sum, item) => sum + item.total, 0), n: result.items.reduce((sum, item) => sum + item.chars, 0).toLocaleString() }))
    return { files: [...files, ...read], folders: result.items.filter((item) => item.kind === 'folder' && !item.error), notes, pages }
  }

  // The part `plan` names becomes a summary (lib/assistant/compact.js).
  const pack = async (id, job, plan, { list, compacts, limit, focus = '', auto = false }) => {
    const { ok, text = '', ...error } = await summarize({
      messages: list.slice(plan.from, plan.upto), before: plan.before, limit, focus,
      instruction: getPrompts().compact.trim() || t('pr.default.compact'),
      run: async ({ system, content }) => {
        if (job.canceled) return { ok: false, code: 'canceled' }
        job.request = runAi({ system, chatId: id, serviceId: service.id, model: service.model, thinking: '', context: service.context || 0, messages: [{ role: 'user', content }] }, () => {})
        return job.request.done
      }
    })
    if (!ok) return { error }
    const after = tokensOf(text)
    if (after >= plan.tokens) return { error: { code: 'no-gain' } }
    const next = [...compacts.filter((item) => item.upto < plan.upto), { upto: plan.upto, text, at: Date.now(), before: plan.tokens, after, auto }]
    edit(id, () => ({ compacts: next }), { soon: 0 })
    return { compacts: next, after }
  }
  // By hand: `/compact`, `/compact what to keep`, the button in the usage list.
  const compact = async (focus = '') => {
    if (busy || !service) return
    const id = chatId
    let compacts = chat.compacts || []
    const limit = contextLimit(service.context, lastAbout(service))
    let plan = planCompact(messages, compacts, { limit })
    // Once more with other wishes: the same part again, from its messages.
    if (!plan && summary && focus) { compacts = compacts.filter((item) => item !== summary); plan = planCompact(messages, compacts, { limit }) }
    if (!plan) { fireToast(t('compact.nothing')); return }
    const job = { canceled: false, request: null, cancel() { this.canceled = true; this.request?.cancel() } }
    running.current.set(id, job)
    setPacking((all) => ({ ...all, [id]: true }))
    scroll.current.stick = true
    const { error, after } = await pack(id, job, plan, { list: messages, compacts, limit, focus })
    running.current.delete(id)
    setPacking(({ [id]: _done, ...all }) => all)
    if (!error) refused.current.delete(id)
    if (error?.code === 'canceled') return
    fireToast(!error ? t('compact.done', { before: shortCount(plan.tokens), after: shortCount(after) }) : error.code === 'no-gain' ? t('compact.noGain') : t('compact.failed', { reason: aiErrorText(t, error) }))
  }

  // `label`: what the conversation shows for a `/` command's long request.
  // `old`: the notes of a question that is asked again.
  const ask = async (question, history = messages, label = '', shown = pictures, old = null) => {
    const sent = old || (fill ? byNumber(documents.notes(doc.id).filter((item) => !fill.without.includes(item.raw))).map(noteOf) : NO_NOTES)
    const noted = old || (sent.length ? { id: crypto.randomUUID(), doc: { id: doc.id, path: doc.path, title: doc.title }, items: sent } : null)
    const text = question.trim() || (noted ? getPrompts().chatNotes.trim() || t('pr.default.chatNotes') : '')
    if ((!text && !shown.length) || busy || !service || shown.some((item) => !item.id)) return
    const id = chatId
    const selection = withSelection ? documents.selectionText(doc.id) : ''
    const markdown = withDoc ? documents.markdown(doc.id) : ''
    const context = [
      ...(withDoc ? [{ kind: 'document', name: doc.title, path: doc.path }] : []),
      ...(selection ? [{ kind: 'selection' }] : []),
      ...attachments.map(({ kind, name, path }) => ({ kind, name, path }))
    ]
    let compacts = (chat.compacts || []).filter(({ upto }) => upto <= history.length)
    const past = [...history, { role: 'user', text, label, context, ...(shown.length ? { pictures: shown } : {}), ...(noted ? { notes: noted } : {}) }]
    const name = label && doc ? `${label} · ${doc.title}` : label || text || t('chat.image')
    scroll.current.stick = true
    edit(id, (now) => ({
      title: now.title || name.replace(/\s+/g, ' ').slice(0, 60),
      about: now.about || context.find((item) => item.name)?.name || '',
      updated: Date.now(),
      serviceId: service.id,
      model: service.model,
      thinking: service.thinking || '',
      context: service.context || 0,
      compacts,
      messages: [...past, { role: 'assistant', text: '', state: 'running', service: service.service, model: service.model }]
    }), { soon: 0 })
    setDrafts((all) => ({ ...all, [id]: '' }))
    setShots(({ [id]: _sent, ...all }) => all)
    setFilled(({ [id]: _notes, ...all }) => all)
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
    const finish = (result, notes, parts) => {
      clearTimeout(timer)
      running.current.delete(id)
      full = result.text ?? full
      if (thinkingSince && !thoughtMs) thoughtMs = Date.now() - thinkingSince
      draw()
      edit(id, ({ messages: list }) => ({
        updated: Date.now(),
        messages: [...list.slice(0, -1), {
          ...list[list.length - 1],
          step: undefined,
          ...(result.ok && parts ? { used: { model: service.model, input: result.used?.input || 0, parts } } : {}),
          state: result.ok ? 'done' : result.code === 'canceled' ? 'stopped' : 'failed',
          error: result.ok || result.code === 'canceled' ? null : { code: result.code, detail: result.detail },
          note: [...notes, ...(result.ok && result.thinking ? [t(`think.took.${result.thinking}`, { model: service.model })] : []), ...(result.truncated ? [t('chat.truncated')] : [])].join('\n')
        }]
      }), { soon: 0 })
      if (inFront.current !== id) setUnread((all) => ({ ...all, [id]: true }))
    }
    // How much this model holds, as the service says (asked once), or chosen.
    const about = await askAboutSoon({ id: service.id, model: service.model })
    if (job.canceled) { finish({ ok: false, code: 'canceled', text: '' }, []); return }
    const limit = contextLimit(service.context, about)
    const { files, folders, notes: said, pages } = await gather(doc, markdown, attachments, materialMax(limit, MATERIAL_MAX)).catch(() => ({ files: [], folders: [], notes: [], pages: [] }))
    if (job.canceled) { finish({ ok: false, code: 'canceled', text: '' }, []); return }
    // Our count is rather too high; what the service said last time brings it
    // nearer, never all the way: the next material may weigh more.
    const lastUsed = history.findLast((message) => message.used)?.used
    const ratio = lastUsed?.model === service.model ? ratioOf(lastUsed) : 0
    const most = Math.round(limit / (ratio ? Math.min(1, Math.max(0.75, ratio * 1.1)) : 1))
    const compose = () => {
      const earlier = inForce(compacts, history.length)
      const from = earlier?.upto || 0
      const kept = past.slice(from)
      // The newest pictures; what a request may hold has a limit.
      let room = Math.max(shown.length, MAX_PICTURES - pages.length)
      const asked = kept.filter((message) => message.text || message.pictures?.length).reverse().map((message) => {
        const all = message.pictures || []
        const sent = all.slice(0, room)
        room -= sent.length
        return { role: message.role, content: [wordsOf(message), sent.length < all.length && '[这里还有较早的图片，没有再发送]'].filter(Boolean).join('\n\n'), pictures: sent.map((picture) => ({ id: picture.id })) }
      }).reverse()
      // Later answers are still about the last notes, also when their question
      // is in the summary.
      const set = past.findLast((message) => message.notes)?.notes
      const block = [earlierBlock(earlier?.text), set && !kept.some((message) => message.notes) && notesBlock(set.items), set && NOTE_RULES].filter(Boolean).join('\n\n')
      const fit = fitQuestion({ limit: most, rules: [getPrompts().chatRules, block, ...folders.flatMap((folder) => folder.names)].join('\n'), markdown: markdown.slice(0, MATERIAL_MAX), selection, files, pages, messages: asked })
      const parts = weighFit(fit, { rules: [getPrompts().chatRules, set && NOTE_RULES, ...folders.flatMap((folder) => folder.names)].filter(Boolean).join('\n'), earlier: earlier?.text })
      return { fit, block, parts, full: most > 0 && (fit.left.messages > 0 || Object.values(parts).reduce((sum, n) => sum + n, 0) > most * 0.8) }
    }
    // The older part into a summary; not again after two failures.
    const shorten = async () => {
      const plan = (refused.current.get(id) || 0) < 2 && planCompact(history, compacts, { limit: most, auto: true })
      if (!plan) return false
      update({ step: 'compact' })
      const made = await pack(id, job, plan, { list: history, compacts, limit: most, auto: true })
      update({ step: undefined })
      if (made.error) { if (!job.canceled) refused.current.set(id, (refused.current.get(id) || 0) + 1); return false }
      compacts = made.compacts
      refused.current.delete(id)
      return true
    }
    let made = compose()
    if (made.full && await shorten()) made = compose()
    if (job.canceled) { finish({ ok: false, code: 'canceled', text: '' }, []); return }
    const send = ({ fit, block }) => {
      const { system } = chatSystem({ title: doc?.title, markdown: fit.markdown, selection: fit.selection, files: fit.files, folders, rules: getPrompts().chatRules })
      const list = fit.messages.map((message, index) => (index === fit.messages.length - 1 ? { ...message, pictures: [...message.pictures, ...fit.pages.map(({ bytes }) => ({ bytes }))] } : message))
      job.request = runAi({
        system: [system, block].filter(Boolean).join('\n\n'),
        chatId: id,
        serviceId: service.id,
        model: service.model,
        thinking: service.thinking || '',
        context: service.context || 0,
        messages: list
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
      return job.request.done
    }
    let result = await send(made)
    // How much it holds was not known: now it is, too much was sent.
    if (result.code === 'too-long' && !result.text && await shorten()) { made = compose(); if (!job.canceled) result = await send(made) }
    const { fit } = made
    if (markdown && fit.markdown.length < markdown.length) said.push(t(fit.markdown ? 'chat.docTruncated' : 'chat.docLeftOut', { n: fit.markdown.length.toLocaleString() }))
    if (fit.selection.length < selection.length) said.push(t('context.selectionCut'))
    if (fit.left.files.length) said.push(t('context.filesCut', { names: fit.left.files.slice(0, 3).join('、'), n: fit.left.files.length }))
    if (fit.left.pages) said.push(t('context.pagesCut', { n: fit.left.pages }))
    if (fit.left.messages) said.push(t('context.messagesCut', { n: fit.left.messages, max: tokenCount(limit) }))
    finish(result, said, made.parts)
  }
  const stop = () => running.current.get(chatId)?.cancel()
  const retry = () => {
    const from = messages.findLastIndex((message) => message.role === 'user')
    if (from >= 0) ask(messages[from].text, messages.slice(0, from), messages[from].label, messages[from].pictures || NO_PICTURES, messages[from].notes)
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
  // The new texts of a question's notes put into the document, or taken out.
  // What the document holds says which are in; the set keeps what was put in.
  const keepApplied = (set, change) => edit(chatId, ({ messages: list }) => ({ messages: list.map((message) => (message.notes?.id === set.id ? { ...message, notes: { ...message.notes, applied: change(message.notes.applied || {}) } } : message)) }))
  const applyNotes = (set, parts) => {
    const { error, done = [], failed = [], waiting = [] } = documents.applyNotes(set, parts)
    if (error) { fireToast(t(`chat.notes.${error === 'readonly' ? 'readonly' : 'noDoc'}`)); return }
    // Undone in the document (⌘Z) means not put in.
    if (done.length) keepApplied(set, (applied) => ({ ...Object.fromEntries(Object.entries(applied).filter(([n]) => !waiting.includes(Number(n)))), ...Object.fromEntries(parts.filter(({ n }) => done.includes(n)).map(({ n, text }) => [n, text])) }))
    if (failed.length) fireToast(t('chat.notes.failed', { n: failed.join('、') }))
    readNotes()
  }
  const restoreNotes = (set, numbers) => {
    const done = documents.restoreNotes(set, numbers)
    if (done.length) keepApplied(set, (applied) => Object.fromEntries(Object.entries(applied).filter(([n]) => !done.includes(Number(n)))))
    if (done.length < numbers.length) fireToast(t('chat.notes.stale'))
    readNotes()
  }
  const fillNotes = () => { setFilled((all) => ({ ...all, [chatId]: { doc: { id: doc.id, path: doc.path }, without: [] } })); setPicking(false); readNotes(); focus() }
  const dropNotes = () => { setFilled(({ [chatId]: _gone, ...all }) => all); focus() }
  const dropNote = (item) => { if (notes.length < 2) dropNotes(); else { setFilled((all) => ({ ...all, [chatId]: { ...fill, without: [...fill.without, item.raw] } })); focus() } }
  // For each answer: the notes it is about — those of the last question that
  // had any — and where each of them stands now.
  const notedOf = useMemo(() => {
    let current = null
    return messages.map((message) => {
      if (message.role === 'user' && message.notes) {
        const here = sameDocument(message.notes.doc, doc)
        current = { set: message.notes, here, waiting: new Set(here ? matchNotes(docNotes, message.notes).keys() : []), undoable: new Set(here && message.notes.applied ? documents.restorable(message.notes) : []) }
      }
      return message.role === 'user' ? null : current
    })
  }, [messages, docNotes, doc?.id, doc?.path, tab?.content])
  // What the next question takes along already, as far as it is known.
  const usage = useMemo(() => usageNow(messages, chat.compacts), [messages, chat.compacts])
  const canCompact = useMemo(() => !busy && Boolean(planCompact(messages, chat.compacts)), [busy, messages, chat.compacts])
  const startOver = () => { chats.create(); setView('chat'); setEditing(null); setPicking(false); focus() }
  const actions = useRef(null)
  actions.current = {
    insert,
    preview,
    retry,
    applyNotes,
    restoreNotes,
    models: () => openServices.current?.(),
    edit(index) {
      setEditing({ chat: chatId, index })
      setDraft(messages[index].text)
      setShots((all) => ({ ...all, [chatId]: messages[index].pictures || NO_PICTURES }))
      focus()
    }
  }
  const act = useMemo(() => ({
    insert: (text) => actions.current.insert(text), preview: (text) => actions.current.preview(text), previewEnd: () => documents.previewEnd(), retry: () => actions.current.retry(), edit: (index) => actions.current.edit(index), models: () => actions.current.models(), view: setViewing,
    applyNotes: (set, parts) => actions.current.applyNotes(set, parts), restoreNotes: (set, numbers) => actions.current.restoreNotes(set, numbers), openDocument: (path) => window.dispatchEvent(new CustomEvent(HM_OPEN_DOCUMENT_EVENT, { detail: { path } }))
  }), [documents])
  const stopEditing = () => { setEditing(null); setDraft(''); setShots(({ [chatId]: _back, ...all }) => all) }

  // Pictures belong to the next question: made small, kept by the main process,
  // shown above the field. `sources`: [{ path, file, name }].
  const addPictures = async (id, sources) => {
    const room = MAX_PICTURES - (shots[id]?.length || 0)
    if (sources.length > room) fireToast(t('chat.tooManyPictures', { n: MAX_PICTURES }))
    const change = (key, next) => setShots((all) => ({ ...all, [id]: (all[id] || []).flatMap((item) => (item.key === key ? next || [] : item)) }))
    const items = sources.slice(0, Math.max(0, room)).map((source) => ({ source, key: crypto.randomUUID(), name: source.name || t('chat.image') }))
    setShots((all) => ({ ...all, [id]: [...(all[id] || []), ...items.map(({ key, name }) => ({ key, name }))] }))
    for (const { source, key, name } of items) {
      try {
        const read = source.path ? await window.api.aiReadMedia(source.path) : null
        if (read && !read.ok) throw read
        const { bytes, type, ...about } = await preparePicture(read ? new Blob([read.bytes], /\.svg$/i.test(name) ? { type: 'image/svg+xml' } : {}) : source.file, name)
        const saved = await window.api.aiPictureSave(id, bytes, type)
        if (!saved?.ok) throw saved
        change(key, { id: saved.id, name, ...about })
      } catch (error) { change(key, null); fireToast(notRead(name, error?.code)) }
    }
  }
  const dropPicture = (picture) => {
    setShots((all) => ({ ...all, [chatId]: pictures.filter((item) => item !== picture) }))
    // One of a sent question being changed stays with that question.
    if (picture.id && !messages.some((message) => message.pictures?.some((item) => item.id === picture.id))) window.api.aiPictureRemove(chatId, picture.id)
    focus()
  }

  const attach = useCallback((id, items) => {
    edit(id, (now) => ({ attachments: [...now.attachments, ...items.filter((item) => !now.attachments.some((entry) => keyOf(entry) === keyOf(item)))] }))
    for (const item of items) {
      if (!item.path) continue
      const known = (change) => edit(id, (now) => ({ attachments: change === null ? now.attachments.filter((entry) => entry.path !== item.path) : now.attachments.map((entry) => (entry.path === item.path ? { ...entry, ...change } : entry)) }))
      if (isPdf(item.path)) {
        readPdf(item.path).then(({ pages, scanned }) => known({ pages, scanned }), (error) => { known(null); fireToast(notRead(item.name, error.code)) })
        continue
      }
      window.api.aiCollect([{ path: item.path }], { texts: false }).then((result) => {
        const found = result?.items?.[0]
        if (found?.kind === 'file' && found.error) { known(null); fireToast(notRead(item.name, found.error)) } else if (found) known({ total: found.total, more: !found.complete, pages: found.pages, sheets: found.sheets })
      }, () => {})
    }
  }, [edit, t])
  const toggle = ({ kind, path, id, name }) => {
    const item = { kind, name, ...(path ? { path } : { id }) }
    if (attachments.some((entry) => keyOf(entry) === keyOf(item))) edit(chatId, (now) => ({ attachments: now.attachments.filter((entry) => keyOf(entry) !== keyOf(item)) }))
    else attach(chatId, [item])
  }
  const add = (id, items) => {
    const isShot = (item) => item.kind === 'file' && isPictureName(item.path)
    const files = items.filter((item) => !isShot(item))
    const images = items.filter(isShot)
    if (files.length) attach(id, files)
    if (images.length) addPictures(id, images)
  }
  const fromDisk = async (kind) => {
    const id = chatId
    const paths = kind === 'folder' ? [await window.api.openFolder()].filter(Boolean) : await window.api.openFiles('any')
    if (paths.length) { add(id, paths.map((path) => ({ kind, path, name: baseName(path) }))); setPicking(false) }
    focus()
  }
  // Files and folders dropped anywhere on the panel, from the file tree or the system.
  const take = async (entries) => {
    const id = chatId
    // A screenshot, or a picture dragged out of a page, is no file on the disk.
    const loose = entries.filter((entry) => !entry.path && isImage(entry.file))
    const lost = entries.filter((entry) => !entry.path && !loose.includes(entry)).map((entry) => entry.file.name)
    if (lost.length) fireToast(t('chat.unreadable', { names: lost.join('、') }))
    const found = await window.api.classifyDroppedPaths(entries.map((entry) => entry.path).filter(Boolean))
    setView('chat')
    if (loose.length) addPictures(id, loose.map(({ file }) => ({ file })))
    add(id, found.map(({ path, type }) => ({ kind: type === 'dir' ? 'folder' : 'file', path, name: baseName(path) })))
    focus()
  }
  drops.current.chat = services.items.length ? { hint: 'chat.drop', take } : { hint: 'chat.dropNone', take: () => {} }

  const removeChat = async (id) => {
    running.current.get(id)?.cancel()
    const gone = await chats.remove(id)
    if (gone) fireToast(t('chat.deleted'), { sticky: true, duration: 7000, action: { label: t('chat.undo'), run: () => chats.restore(gone) } })
  }
  // An empty tab makes room for what is opened from it.
  const openChat = async (id) => { if (await chats.open(id, messages.length || draft || attachments.length || pictures.length ? null : chatId)) setView('chat') }
  const closeChat = (id) => {
    chats.close(id)
    places.current.delete(id)
    setDrafts(({ [id]: _gone, ...all }) => all)
    setShots(({ [id]: _gone, ...all }) => all)
    setPicking(false)
  }

  const runCommand = (command, extra = '') => {
    if (!command.run) {
      if (!withSelection && !withDoc && !attachments.length && !pictures.length) { fireToast(t('chat.noDoc')); return }
      ask(commandPrompt(command, extra, t, { selection: withSelection, attached: !withDoc }), messages, [command.name, extra].filter(Boolean).join(' · '))
      return
    }
    setDraft('')
    if (command.id === 'new') startOver()
    else if (command.id === 'compact') compact(extra)
    else if (command.id === 'history') setView('history')
    else if (command.id === 'model') openServices.current?.()
    else if (command.id === 'settings') onOpenSettings()
    else if (last?.text && !busy) {
      if (command.id === 'copy') copyToClipboard(plainAnswer(last.text), t('assistant.copied'))
      else if (command.id === 'insert') insert(plainAnswer(last.text))
      else retry()
    }
  }
  const send = () => {
    const typed = parseCommand(draft, t)
    if (typed) runCommand(typed.command, typed.extra)
    else ask(draft, changing === null ? messages : messages.slice(0, changing), '', pictures, changing !== null && !fill ? messages[changing]?.notes : null)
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
              {docNotes.length > 0 && !fill && <button type="button" className="hm-chat-suggestion" data-chat-notes-start onClick={fillNotes}><Icon name="message" size={15} />{t('chat.notes.suggest', { n: docNotes.length })}</button>}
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
            <Fragment key={`${chatId}-${index}-${message.role}`}>
              {summary?.upto === index && <CompactLine summary={summary} t={t} />}
              <ChatMessage message={message} index={index} last={index === messages.length - 1} busy={busy} noted={notedOf[index]} act={act} t={t} />
            </Fragment>
          ))}
          {summary && summary.upto === messages.length && <CompactLine summary={summary} t={t} />}
          {packing[chatId] && <p className="hm-chat-packing" role="status"><span className="hm-chat-shimmer">{t('compact.busy')}</span></p>}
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
              count: item.pages ? t(item.scanned ? 'chat.pdfScan' : 'chat.pdfPages', { n: item.pages }) : item.sheets ? t('chat.sheets', { n: item.sheets }) : isPdf(item.path) || (item.total === undefined && isOffice(item.path)) ? t('chat.reading') : item.kind !== 'folder' ? '' : item.total === undefined ? t('chat.counting') : t('chat.filesIn', { n: `${item.total}${item.more ? '+' : ''}` }),
              onRemove: () => toggle(item)
            }))}
          </div>
        )}
        {notes.length > 0 && (
          <div className="hm-chat-notes" data-chat-notes-filled={notes.length}>
            <div className="hm-chat-notes-head"><Icon name="message" size={13} /><span>{t('chat.notes.count', { n: notes.length })}</span><button type="button" data-tip={t('chat.notes.removeAll')} aria-label={t('chat.notes.removeAll')} onMouseDown={(event) => event.preventDefault()} onClick={dropNotes}><Icon name="close" size={12} /></button></div>
            <NoteList items={notes} onRemove={dropNote} t={t} />
          </div>
        )}
        {pictures.length > 0 && <Pictures items={pictures} onOpen={setViewing} onRemove={dropPicture} t={t} />}
        <textarea
          ref={inputRef}
          rows={1}
          value={draft}
          placeholder={t(notes.length ? 'chat.notes.placeholder' : 'chat.placeholder')}
          aria-label={t('chat.placeholder')}
          onChange={onChange}
          onPaste={(event) => {
            // Now and then the event comes empty although the clipboard is
            // full (see TerminalPane): asked for once more.
            const again = !event.clipboardData.types.length && !pastedEmpty.current
            pastedEmpty.current = again
            if (again) { setTimeout(() => { if (document.activeElement === inputRef.current) window.api.editCommand('paste') }, 200); return }
            const pathOf = window.api.getPathForDroppedFile
            const images = pastedImages(event.clipboardData, pathOf)
            const files = images.length ? images : copiedFiles(event.clipboardData, pathOf)
            if (files.length) { event.preventDefault(); take(entriesOf(files, pathOf)) }
          }}
          aria-controls={commands?.length ? 'hm-chat-commands' : undefined}
          onKeyDown={onKeyDown}
        />
        <div className="hm-chat-bar">
          <button type="button" className="hm-chat-attach" data-chat-attach aria-haspopup="dialog" aria-expanded={picking} data-tip={t('chat.attach')} aria-label={t('chat.attach')} onClick={() => setPicking(!picking)}><Icon name="plus" size={17} /></button>
          {docNotes.length > 0 && !notes.length && <button type="button" className="hm-chat-fill" data-chat-notes data-tip={t('chat.notes.fillTip')} aria-label={t('chat.notes.fillTip')} onMouseDown={(event) => event.preventDefault()} onClick={fillNotes}><Icon name="message" size={14} /><span>{t('term.fillNotes')}</span><b>{docNotes.length}</b></button>}
          <span className="hm-chat-spacer" />
          <ServiceMenu services={services} service={service} active={visible && view === 'chat'} onPick={pickService} onManage={onOpenSettings} menuRef={openServices} usage={usage} onCompact={canCompact ? () => compact() : null} t={t} />
          {busy
            ? <button type="button" className="hm-chat-send" data-chat-stop aria-label={t('assistant.stop')} data-tip={t('assistant.stop')} onClick={stop}><i /></button>
            : <button type="button" className="hm-chat-send" aria-label={t('chat.send')} data-tip={t('chat.send')} disabled={(!draft.trim() && !pictures.length && !notes.length) || pictures.some((item) => !item.id)} onClick={send}><Icon name="arrow-up" size={16} /></button>}
        </div>
      </div>
      {viewing && <PictureViewer chatId={chatId} picture={viewing} onClose={() => { setViewing(null); focus() }} t={t} />}
    </div>
  )
}
