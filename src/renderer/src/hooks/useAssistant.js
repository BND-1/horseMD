// AI chat, AI rewrite and the terminal panel in a document window
// (docs/ai-and-agent-prd.md): which is showing, and what they may read from
// and write to the document being worked in.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fireToast } from '../ui.js'
import { clearSourcePreview, insertIntoSource, previewSourceInsert } from '../lib/assistant/source-insert.js'
import { listNotes, matchNotes, noteIn, noteKey } from '../lib/assistant/note-edits.js'
import { replaceInSource } from '../lib/assistant/note-source.js'

const PANEL_KEY = 'horsemd.assistant.v1'
export const PANEL_MIN = 320
export const PANEL_DEFAULT = 440
const PANEL_MAX = 1200

// Where `text` is in `value` when that is one place; -1: nowhere, or many.
const onlyPlace = (value, text) => {
  const at = text ? value.indexOf(text) : -1
  return at >= 0 && value.indexOf(text, at + 1) < 0 ? at : -1
}

const loadPanel = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(PANEL_KEY) || '{}')
    return { open: false, tab: raw.tab === 'terminal' ? 'terminal' : 'chat', width: Math.max(PANEL_MIN, Math.min(PANEL_MAX, Number(raw.width) || PANEL_DEFAULT)) }
  } catch {
    return { open: false, tab: 'chat', width: PANEL_DEFAULT }
  }
}

export function useAssistant({ settings, isMobile, isSecondary, pickEditableId, tabsRef, getMarkdownForTab, editorApis, sourceTextareas, saveTab, isTabDirty, folderRoots, files, tRef }) {
  const caps = window.api.capabilities || {}
  const chatOn = !isMobile && caps.ai === true && settings.aiEnabled
  const terminalOn = !isMobile && caps.terminal === true && settings.terminalEnabled
  const [panel, setPanel] = useState(loadPanel)
  // Once opened it stays mounted (a hidden terminal keeps running).
  const [mounted, setMounted] = useState(false)
  const [rewrite, setRewrite] = useState(null)
  const available = isSecondary ? [] : [chatOn && 'chat', terminalOn && 'terminal'].filter(Boolean)
  const tab = available.includes(panel.tab) ? panel.tab : available[0] || null
  const open = panel.open && Boolean(tab)

  useEffect(() => {
    try { localStorage.setItem(PANEL_KEY, JSON.stringify({ tab: panel.tab, width: panel.width })) } catch { /* full */ }
  }, [panel.tab, panel.width])

  const stateRef = useRef(null)
  stateRef.current = { open, tab, available, chatOn }

  const show = useCallback((name) => {
    if (!stateRef.current.available.includes(name)) return
    setMounted(true)
    setPanel((current) => ({ ...current, open: true, tab: name }))
  }, [])
  const close = useCallback(() => setPanel((current) => ({ ...current, open: false })), [])
  const toggle = useCallback((name) => {
    if (stateRef.current.open && stateRef.current.tab === name) close()
    else show(name)
  }, [close, show])
  const setWidth = useCallback((width) => {
    const room = Math.max(PANEL_MIN, window.innerWidth - 480)
    setPanel((current) => ({ ...current, width: Math.round(Math.max(PANEL_MIN, Math.min(PANEL_MAX, room, width))) }))
  }, [])

  // Documents the user has clicked or typed in: their caret is where they put
  // it (by tab: it goes along when source mode is switched on or off).
  const touched = useRef(new Set())
  useEffect(() => {
    if (!chatOn) return undefined
    const onHand = (event) => {
      const editor = event.target.closest?.('.ProseMirror, textarea.source-editor')
      if (!editor) return
      for (const { id } of tabsRef.current) if (sourceTextareas.current[id] === editor || editorApis.current[id]?.dom?.() === editor) touched.current.add(id)
    }
    const kinds = ['pointerdown', 'keydown']
    kinds.forEach((kind) => document.addEventListener(kind, onHand, true))
    return () => kinds.forEach((kind) => document.removeEventListener(kind, onHand, true))
  }, [chatOn, editorApis, sourceTextareas, tabsRef])

  // The document being worked in, read at the moment it is asked for.
  const documentRef = useRef(null)
  const withTarget = (run) => {
    const doc = documentRef.current.current()
    const source = doc && sourceTextareas.current[doc.id]
    const api = doc && editorApis.current[doc.id]
    if (!source && !api?.insertMarkdown) return { error: 'none' }
    if (source?.readOnly) return { error: 'readonly' }
    return run({ source, api, touched: touched.current.has(doc.id) })
  }
  documentRef.current = {
    current() {
      const id = pickEditableId()
      const doc = id ? tabsRef.current.find((entry) => entry.id === id && entry.kind !== 'settings') : null
      return doc ? { id: doc.id, title: doc.title, path: doc.path } : null
    },
    markdown(id) {
      return getMarkdownForTab(id) ?? tabsRef.current.find((entry) => entry.id === id)?.content ?? ''
    },
    // What can be attached to a question: open documents, the workspace.
    open: () => tabsRef.current.filter((entry) => (entry.kind || 'doc') === 'doc').map(({ id, title, path }) => ({ id, title, path })),
    roots: () => folderRoots,
    files: () => files,
    // Unsaved text counts as it is on screen: path → text.
    unsaved: () => Object.fromEntries(tabsRef.current.filter((entry) => entry.path && (entry.kind || 'doc') === 'doc' && isTabDirty(entry)).map((entry) => [entry.path, documentRef.current.markdown(entry.id)])),
    // Characters selected now (cheap: asked on every selection change).
    selectionSize(id) {
      const source = sourceTextareas.current[id]
      if (source) return source.selectionEnd - source.selectionStart
      return editorApis.current[id]?.getSelectionCounts?.()?.chars || 0
    },
    selectionPlace(id) {
      const source = sourceTextareas.current[id]
      if (source) return `${source.selectionStart}-${source.selectionEnd}`
      return editorApis.current[id]?.getSelectionPlace?.() || ''
    },
    selectionText(id) {
      const source = sourceTextareas.current[id]
      if (source) return source.value.slice(source.selectionStart, source.selectionEnd)
      return editorApis.current[id]?.getSelectionMarkdown?.() || ''
    },
    // Where an answer goes in: shown while the pointer is on the button, then
    // done. → { where, side } | { error: 'none' | 'readonly' | 'failed' }.
    previewInsert: (markdown) => withTarget(({ source, api, touched }) => {
      const options = { touched, label: tRef.current('chat.insertHere') }
      return (source ? previewSourceInsert(source, markdown, options) : api.previewInsert(markdown, options)) || { error: 'readonly' }
    }),
    previewEnd() {
      clearSourcePreview()
      for (const api of Object.values(editorApis.current)) api?.clearInsertPreview?.()
    },
    insert: (markdown) => withTarget(({ source, api, touched }) => {
      const t = tRef.current
      const options = { touched, label: t('chat.inserted'), undoLabel: t('chat.undo'), onStale: () => fireToast(tRef.current('chat.insertStale')) }
      if (!source && !api.isEditable()) return { error: 'readonly' }
      return (source ? insertIntoSource(source, markdown, options) : api.insertMarkdown(markdown, options)) ? {} : { error: 'failed' }
    }),
    // 填入批注: the notes of the document in front, and the new texts of a set
    // of them (lib/assistant/note-edits.js) put in their places.
    notes: (id) => listNotes(documentRef.current.markdown(id)),
    // `wanted`: [{ n, text }]. → { done: [n], failed: [n], waiting: [n] } |
    // { error }. `waiting`: which stood in the document before.
    applyNotes: (set, wanted) => withTarget(({ source, api }) => {
      if (!source && !api.isEditable()) return { error: 'readonly' }
      const id = documentRef.current.current().id
      const items = documentRef.current.notes(id)
      const at = matchNotes(items, set)
      if (source) {
        const edits = wanted.flatMap(({ n, text }) => {
          if (at.has(n)) { const { start, end } = items[at.get(n)]; return [{ n, start, end, text }] }
          const start = onlyPlace(source.value, set.applied?.[n])
          return start < 0 ? [] : [{ n, start, end: start + set.applied[n].length, text }]
        })
        const put = edits.length ? replaceInSource(source, edits) : null
        const done = put ? put.map((edit) => edit.n) : []
        return { done, failed: wanted.map(({ n }) => n).filter((n) => !done.includes(n)), waiting: [...at.keys()] }
      }
      const edits = wanted.map(({ n, text }) => ({ key: noteKey(set, n), index: at.has(n) ? at.get(n) : null, comment: noteIn(set, n).comment, markdown: text }))
      const { done } = api.applyNoteEdits(edits, items.length)
      const numbers = wanted.map(({ n }) => n)
      return { done: numbers.filter((n) => done.includes(noteKey(set, n))), failed: numbers.filter((n) => !done.includes(noteKey(set, n))), waiting: [...at.keys()] }
    }),
    // The passage with its note again. → the numbers given back.
    restoreNotes(set, numbers) {
      const result = withTarget(({ source, api }) => {
        if (!source) { const done = api.restoreNoteEdits(numbers.map((n) => noteKey(set, n))); return { done: numbers.filter((n) => done.includes(noteKey(set, n))) } }
        const edits = numbers.map((n) => ({ n, start: onlyPlace(source.value, set.applied?.[n]) })).filter(({ start }) => start >= 0)
          .map(({ n, start }) => ({ n, start, end: start + set.applied[n].length, text: noteIn(set, n).raw.replace(/\r\n?/g, '\n') }))
        return { done: (edits.length && replaceInSource(source, edits) || []).map((edit) => edit.n) }
      })
      return result.done || []
    },
    restorable: (set) => withTarget(({ source, api }) => {
      const numbers = Object.keys(set.applied || {}).map(Number)
      if (source) return { done: numbers.filter((n) => onlyPlace(source.value, set.applied[n]) >= 0) }
      const keys = api.restorableNotes?.() || []
      return { done: numbers.filter((n) => keys.includes(noteKey(set, n))) }
    }).done || [],
    unsavedChanges: (id) => { const entry = tabsRef.current.find((item) => item.id === id); return Boolean(entry) && isTabDirty(entry) },
    // What an Agent reads is the file: it has to hold what is on screen.
    async save(id) {
      const find = () => tabsRef.current.find((entry) => entry.id === id)
      if (!find()?.path) return false
      if (isTabDirty(find())) await saveTab(id)
      return Boolean(find()) && !isTabDirty(find())
    }
  }
  const documents = useMemo(() => new Proxy({}, { get: (_target, name) => (...args) => documentRef.current[name](...args) }), [])

  const startRewrite = useCallback((action = null) => {
    if (!stateRef.current.chatOn) return
    const doc = documentRef.current.current()
    if (!doc) return
    const source = sourceTextareas.current[doc.id]
    let target
    if (source) {
      if (source.readOnly) return
      const { selectionStart: start, selectionEnd: end } = source
      const text = source.value.slice(start, end)
      target = text.trim() ? { markdown: text, source, start, end } : { error: 'empty' }
    } else {
      const api = editorApis.current[doc.id]
      target = api?.startAiRange?.() || { error: 'empty' }
      target.api = api
    }
    if (target.error) {
      fireToast(tRef.current(`rewrite.${target.error}`))
      return
    }
    setRewrite((current) => {
      if (current?.api && current.api !== target.api) current.api.clearAiRange?.()
      return { ...target, tabId: doc.id, action, key: (current?.key || 0) + 1 }
    })
  }, [editorApis, sourceTextareas, tRef])
  const endRewrite = useCallback(() => setRewrite((current) => {
    current?.api?.clearAiRange?.()
    return null
  }), [])
  // Right-click › AI 改写 (Editor.jsx, TextContextMenu.jsx).
  useEffect(() => {
    if (!chatOn) return undefined
    const onRewrite = (event) => startRewrite(event.detail?.action || null)
    window.addEventListener('hm:ai-rewrite', onRewrite)
    return () => window.removeEventListener('hm:ai-rewrite', onRewrite)
  }, [chatOn, startRewrite])

  return {
    available, tab, open, mounted: mounted && available.length > 0, width: panel.width,
    show, close, toggle, setWidth, documents,
    rewrite: startRewrite, rewriteTarget: chatOn ? rewrite : null, endRewrite
  }
}
