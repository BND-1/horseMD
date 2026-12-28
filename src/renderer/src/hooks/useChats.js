// The conversations of AI 对话: the open ones (tabs, back after a restart),
// those still being answered, and the list of all kept ones
// (main/ai/chat-store.js). A new conversation is kept from its first question on.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { afterClosing } from '../lib/assistant/pane-tabs.js'

const OPEN_KEY = 'horsemd.assistant.chats.v1'
const loadOpen = () => { try { return JSON.parse(localStorage.getItem(OPEN_KEY)) || {} } catch { return {} } }

// `messages[].pictures`: [{ id, name, w, h, thumb }]; the pictures themselves are
// files of their own (main/ai/picture-store.js).
const blank = () => ({ id: crypto.randomUUID(), title: '', about: '', created: Date.now(), updated: Date.now(), messages: [], attachments: [] })
// Text only; the state of a question that was cut off by a quit is over.
const settled = (chat) => ({
  ...chat,
  attachments: Array.isArray(chat.attachments) ? chat.attachments : [],
  messages: chat.messages.map((message) => (message.state === 'running' ? { ...message, state: 'stopped' } : message))
})

export function useChats() {
  const [first] = useState(blank)
  const store = useRef({ loaded: { [first.id]: first }, open: [first.id], active: first.id, list: [], ready: false })
  const timers = useRef(new Map())
  const [, draw] = useState(0)
  const changed = useCallback(() => {
    draw((n) => n + 1)
    const { loaded, open, active, ready } = store.current
    if (!ready) return
    const kept = (id) => loaded[id]?.messages.length > 0
    const text = JSON.stringify({ open: open.filter(kept), active: kept(active) ? active : null })
    try {
      if (localStorage.getItem(OPEN_KEY) === text) return
      localStorage.setItem(OPEN_KEY, text)
      // Chromium may hold it for minutes; a crash would lose the tabs.
      window.api.flushStorage?.()
    } catch { /* full */ }
  }, [])

  const setList = useCallback((result) => {
    if (result?.ok) { store.current.list = result.chats; changed() }
  }, [changed])
  const write = useCallback((id) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    const chat = store.current.loaded[id]
    if (chat?.messages.length) window.api.aiChatSave(chat).then(setList, () => {})
  }, [setList])

  useEffect(() => {
    // Last time's open conversations, then the pane shows (`ready`).
    const last = loadOpen()
    const ids = (Array.isArray(last.open) ? last.open : []).slice(-30)
    Promise.all([window.api.aiChats().then(setList, () => {}), ...ids.map((id) => window.api.aiChatRead(id).catch(() => null))]).then(([, ...results]) => {
      const now = store.current
      if (now.ready) return
      const chats = results.map((result) => result?.chat).filter(Boolean).map(settled)
      const open = chats.map((chat) => chat.id)
      now.ready = true
      now.loaded = { ...now.loaded, ...Object.fromEntries(chats.map((chat) => [chat.id, chat])) }
      if (open.includes(last.active)) Object.assign(now, { open, active: last.active })
      else now.open = [...open, now.active]
      changed()
    })
    const waiting = timers.current
    const flush = () => { for (const id of [...waiting.keys()]) write(id) }
    window.addEventListener('pagehide', flush)
    return () => { window.removeEventListener('pagehide', flush); flush() }
  }, [changed, setList, write])

  const edit = useCallback((id, change, { soon = 400 } = {}) => {
    const chat = store.current.loaded[id]
    if (!chat) return
    store.current.loaded = { ...store.current.loaded, [id]: { ...chat, ...change(chat) } }
    // The end of an answer does not wait for the slow saves while it runs.
    if (soon === 0) { clearTimeout(timers.current.get(id)); timers.current.delete(id) }
    if (!timers.current.has(id)) timers.current.set(id, setTimeout(() => write(id), soon))
    changed()
  }, [changed, write])
  const activate = useCallback((id) => {
    if (!store.current.open.includes(id)) return
    store.current.active = id
    changed()
  }, [changed])
  // Shown in its tab, or in a new one; `instead`: an empty tab it may take.
  const open = useCallback(async (id, instead = null) => {
    if (!store.current.loaded[id]) {
      const result = await window.api.aiChatRead(id).catch(() => null)
      if (!result?.chat) return false
      store.current.loaded = { ...store.current.loaded, [id]: settled(result.chat) }
    }
    const now = store.current
    if (!now.open.includes(id)) now.open = now.open.includes(instead) ? now.open.map((each) => (each === instead ? id : each)) : [...now.open, id]
    else if (instead !== id) now.open = now.open.filter((each) => each !== instead)
    now.active = id
    changed()
    return true
  }, [changed])
  const create = useCallback(() => {
    const chat = blank()
    store.current.loaded = { ...store.current.loaded, [chat.id]: chat }
    store.current.open = [...store.current.open, chat.id]
    store.current.active = chat.id
    changed()
  }, [changed])
  // Out of the tabs; it stays in the history, an answer still coming goes on.
  const close = useCallback((id) => {
    const now = store.current
    const next = afterClosing(now.open, id, now.active)
    now.open = now.open.filter((each) => each !== id)
    if (timers.current.has(id)) write(id)
    if (now.loaded[id]?.messages.at(-1)?.state !== 'running') {
      const { [id]: _gone, ...loaded } = now.loaded
      now.loaded = loaded
    }
    if (next) { now.active = next; changed() } else create()
  }, [changed, create, write])
  // → what was removed, for restore().
  const remove = useCallback(async (id) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    const chat = store.current.loaded[id] || (await window.api.aiChatRead(id).catch(() => null))?.chat
    if (store.current.open.includes(id)) close(id)
    const { [id]: _gone, ...loaded } = store.current.loaded
    store.current.loaded = loaded
    setList(await window.api.aiChatRemove(id))
    changed()
    return chat ? settled(chat) : null
  }, [changed, close, setList])
  const restore = useCallback(async (chat) => setList(await window.api.aiChatSave(chat)), [setList])
  const rename = useCallback(async (id, title) => {
    const chat = store.current.loaded[id] || (await window.api.aiChatRead(id).catch(() => null))?.chat
    if (!chat) return
    const next = { ...chat, title }
    if (store.current.loaded[id]) store.current.loaded = { ...store.current.loaded, [id]: next }
    setList(await window.api.aiChatSave(next))
  }, [setList])

  const actions = useMemo(() => ({ edit, open, activate, create, close, remove, restore, rename }), [edit, open, activate, create, close, remove, restore, rename])
  const { loaded, open: tabs, active, list, ready } = store.current
  return { ready, chat: loaded[active], tabs: tabs.map((id) => loaded[id]), list, running: (id) => loaded[id]?.messages.at(-1)?.state === 'running', ...actions }
}
