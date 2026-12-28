// The terminals in the side panel (docs/ai-and-agent-prd.md §4), one per tab:
// pick this computer's shell, another computer over ssh, a running herdr (all
// of it, or one of its Agents); then work with the Agent there. 填入批注 / 填入选中文字 only put text into
// its input — the user reads it and presses Enter.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import '@xterm/xterm/css/xterm.css'
import { agentOf } from '../../lib/assistant/agents.js'
import { AgentMark, ServiceMark } from './ServiceMark.jsx'
import { Icon } from '../icons.jsx'
import { fireToast } from '../../ui.js'
import { copiedFiles, entriesOf } from '../../lib/panel-drop.js'
import PaneTabs from './PaneTabs.jsx'
import ContextChip from './ContextChip.jsx'
import FileLook from './FileLook.jsx'
import { useSelectedText } from '../../hooks/useSelectedText.js'
import { afterClosing, freeNumber, programTitle } from '../../lib/assistant/pane-tabs.js'
import { HM_OPEN_DOCUMENT_EVENT } from '../../lib/link-anchor.js'
import { listReviewItems } from '../../lib/review-items.js'
import { clipboardText } from '../../lib/assistant/terminal-clipboard.js'
import { terminalPixels } from '../../lib/assistant/terminal-pixels.js'
import { terminalThemeColors } from '../../lib/assistant/terminal-themes.js'
import { imageExtension, isImage, pastedImages, pathWord } from '../../lib/assistant/terminal-images.js'
import { attachTerminalWheel } from '../../lib/assistant/terminal-wheel.js'
import { terminalAddresses } from '../../lib/assistant/terminal-paths.js'
import { chosen, wrappedCopies } from '../../lib/assistant/terminal-wrapped.js'
import { agentListens, typingGate } from '../../lib/assistant/typing-gate.js'
import { annotationPrompt, asOneLine, remotePath, selectionPrompt, sessionNearness, terminalSafeText } from '../../lib/assistant/agent-prompt.js'

const LAST_KEY = 'horsemd.assistant.sessions.v1'
const HERE = ''
// More than this goes in by the button only.
const SELECTION_MAX = 20_000
const MAX_IMAGE_BYTES = 30 * 1024 * 1024
const folderOf = (path) => (path ? path.replace(/[\\/][^\\/]*$/, '') : '')
const nameOf = (path) => path.split(/[\\/]/).filter(Boolean).pop() || path

const loadLast = () => { try { return JSON.parse(localStorage.getItem(LAST_KEY) || '{}') || {} } catch { return {} } }
const saveLast = (folder, id) => {
  try {
    const entries = Object.entries({ ...loadLast(), [folder]: id }).slice(-200)
    localStorage.setItem(LAST_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch { /* full */ }
}

// The page's colours, and a palette readable on them.
const PALETTES = {
  light: { black: '#2b2724', red: '#b3261e', green: '#2f7d32', yellow: '#8a6100', blue: '#1f5fa8', magenta: '#8e3a8a', cyan: '#0f7280', white: '#6b645d', brightBlack: '#7a726a', brightRed: '#c8372d', brightGreen: '#3b8f3e', brightYellow: '#9c6f00', brightBlue: '#2d72c4', brightMagenta: '#a24a9e', brightCyan: '#178595', brightWhite: '#3a3531' },
  dark: { black: '#3b3835', red: '#f28b82', green: '#8fce92', yellow: '#e6c07b', blue: '#8ab4f8', magenta: '#d7a4e0', cyan: '#7fd1d9', white: '#d8d3cc', brightBlack: '#918a82', brightRed: '#ff9f96', brightGreen: '#a6dfa9', brightYellow: '#f3d08e', brightBlue: '#a3c5ff', brightMagenta: '#e5b9ed', brightCyan: '#98e2e9', brightWhite: '#ffffff' }
}
function themeOf(element, id) {
  const chosen = terminalThemeColors(id)
  if (chosen) return chosen
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const rgb = (color) => {
    canvas.clearRect(0, 0, 1, 1)
    canvas.fillStyle = color
    canvas.fillRect(0, 0, 1, 1)
    return [...canvas.getImageData(0, 0, 1, 1).data]
  }
  const hex = (color) => `#${rgb(color).slice(0, 3).map((part) => part.toString(16).padStart(2, '0')).join('')}`
  const style = getComputedStyle(element)
  const accent = hex(getComputedStyle(element.querySelector('.hm-terminal-accent')).color)
  const [r, g, b] = rgb(style.backgroundColor)
  const palette = (r * 299 + g * 587 + b * 114) / 1000 < 128 ? PALETTES.dark : PALETTES.light
  return { ...palette, background: hex(style.backgroundColor), foreground: hex(style.color), cursor: accent, cursorAccent: hex(style.backgroundColor), selectionBackground: `${accent}55` }
}

// The parts of a copied path on the other rows, tinted for a moment: the
// program marks the clicked row only.
function markCells(box, term, screen, cells) {
  if (!screen) return
  const from = box.getBoundingClientRect()
  const [w, h] = [screen.width / term.cols, screen.height / term.rows]
  for (const { y, from: a, to: b } of cells) {
    const mark = document.createElement('div')
    mark.className = 'hm-terminal-copied'
    Object.assign(mark.style, { left: `${screen.left - from.left + a * w}px`, top: `${screen.top - from.top + y * h}px`, width: `${(b - a + 1) * w}px`, height: `${h}px` })
    box.append(mark)
    setTimeout(() => mark.remove(), 1600)
  }
}

// One live terminal: xterm over the process main holds.
function TerminalView({ spec, visible, theme, onReady, onExit, onTitle, onBell, onTyping, onFiles, onWhole, onHover, onOpen, onFocus }) {
  const boxRef = useRef(null)
  const live = useRef(null)
  const callbacks = useRef({})
  const focused = useRef(false)
  callbacks.current = { onReady, onExit, onTitle, onBell, onTyping, onFiles, onWhole, onHover, onOpen }
  const look = useRef(theme)
  look.current = theme
  const setFocused = (on) => { focused.current = on; window.api.terminalFocus?.(on) }

  useEffect(() => {
    const box = boxRef.current
    const api = window.api
    const mac = api.platform === 'darwin'
    let linkUnder = ''
    const term = new Terminal({
      theme: themeOf(box, look.current),
      // The app's code font; where that ends at Courier, Menlo first (macOS).
      fontFamily: getComputedStyle(box).fontFamily.replace(/"?Courier New"?/, 'Menlo, "Courier New"'),
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      minimumContrastRatio: 4.5,
      macOptionIsMeta: false,
      // Option + drag selects here although the program has the mouse (Shift elsewhere).
      macOptionClickForcesSelection: true,
      // Opened by terminalAddresses below, like every other address.
      linkHandler: { activate: () => {}, allowNonHttpProtocols: true, hover: (_event, uri) => { linkUnder = uri }, leave: () => { linkUnder = '' } }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(box)
    let id = null
    let ended = false
    const drawn = () => box.querySelector('.xterm-screen')?.getBoundingClientRect()
    const pixels = terminalPixels(term, drawn)
    if (mac) {
      attachTerminalWheel(term, {
        cellHeight: () => (drawn()?.height || 0) / term.rows,
        zoom: () => Number(document.documentElement.style.getPropertyValue('--hm-ui-zoom')) || 1
      })
    }
    // A path / URL on several rows, of which the program copied the clicked one.
    const wrapped = wrappedCopies(term, box, { link: () => linkUnder })
    const addresses = terminalAddresses(term, box, {
      mac, link: () => linkUnder, onHover: (name) => callbacks.current.onHover(name), onOpen: (address) => callbacks.current.onOpen(address)
    })
    let copies = 0
    const copyWhole = (plan, part) => {
      const copy = copies += 1
      const put = (text) => {
        api.copyText(text)
        if (text === part) return
        callbacks.current.onWhole(text)
        markCells(box, term, drawn(), plan.cells)
      }
      put(plan.text)
      if (!plan.others.length || /^\w+:\/\//.test(plan.text)) return
      const asked = Date.now()
      api.terminalFirstPath(id, [plan.text, ...plan.others].sort((a, b) => b.length - a.length)).then((found) => {
        const text = chosen(plan, found)
        // Late, or something else was copied meanwhile: leave the clipboard alone.
        if (text === plan.text || copy !== copies || Date.now() - asked > 2000) return
        put(text)
      }).catch(() => {})
    }
    term.parser.registerOscHandler(52, (data) => {
      const text = clipboardText(data)
      const plan = text && wrapped.whole(text, 3000)
      if (plan) copyWhole(plan, text)
      else if (text) { copies += 1; api.copyText(text) }
      return true
    })
    // The same for a word selected here (a program without the mouse).
    const onCopy = (event) => {
      const plan = term.hasSelection() && wrapped.whole(term.getSelection())
      if (!plan) { copies += 1; return }
      event.preventDefault()
      event.stopPropagation()
      copyWhole(plan, term.getSelection())
    }
    box.addEventListener('copy', onCopy, true)
    // A right click belongs to a program that has the mouse (herdr's menu):
    // xterm would mark a word under it as well.
    const onContextMenu = () => { term.options.rightClickSelectsWord = mac && term.modes.mouseTrackingMode === 'none' }
    box.addEventListener('contextmenu', onContextMenu, true)
    // Drawn by the graphics card; a page has few such contexts, so only while
    // it is shown. Without one xterm draws with elements, as before.
    let webgl = null
    const draw = (on) => {
      if (on === Boolean(webgl)) return
      if (!on) { webgl.dispose(); webgl = null; return }
      try {
        const addon = new WebglAddon()
        addon.onContextLoss(() => { if (webgl === addon) { draw(false); resize() } })
        term.loadAddon(addon)
        webgl = addon
      } catch { webgl = null }
    }
    const send = (data) => { if (id != null && !ended) api.terminalWrite(id, data) }
    pixels.answers(send)
    const paste = (text) => {
      let safe = terminalSafeText(text)
      if (!term.modes.bracketedPasteMode) safe = safe.replace(/\n+$/, '')
      if (safe) term.paste(safe)
    }
    const gate = typingGate()
    // Filled in by HorseMD: never a line break that a program takes as Enter.
    const fill = (text) => {
      const safe = terminalSafeText(text).trimEnd()
      // The user's own words go on the next line.
      term.paste(term.modes.bracketedPasteMode ? `${safe}\n` : `${asOneLine(safe)} `)
      gate.filled()
      term.focus()
    }
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || !event.ctrlKey || event.altKey) return true
      const key = event.key.toLowerCase()
      if (mac) {
        // Claude Code's own key for a picture: it would look into the
        // clipboard of the computer it runs on.
        if (key !== 'v' || !spec.host || event.metaKey || event.shiftKey) return true
        event.preventDefault()
        api.terminalClipboardImage().catch(() => false).then((image) => (image ? api.editCommand('paste') : send('\x16')))
        return false
      }
      if (key === 'c' && term.hasSelection()) {
        const plan = wrapped.whole(term.getSelection())
        if (plan) copyWhole(plan, term.getSelection())
        else navigator.clipboard?.writeText(term.getSelection()).catch(() => {})
        term.clearSelection()
        event.preventDefault()
        return false
      }
      // The paste event follows; the program must not get ^V as well.
      return key !== 'v'
    })
    let askedAgain = false
    const onPaste = (event) => {
      event.preventDefault()
      event.stopPropagation()
      // Now and then the event comes with nothing in it although the clipboard
      // is full (1 of 30, with a clipboard manager and screen sharing at
      // work): asked for once more.
      if (!event.clipboardData?.types.length) {
        if (askedAgain) { askedAgain = false; return }
        askedAgain = true
        setTimeout(() => { if (box.contains(document.activeElement)) api.editCommand('paste'); else askedAgain = false }, 200)
        return
      }
      askedAgain = false
      const images = pastedImages(event.clipboardData, api.getPathForDroppedFile)
      const files = images.length ? images : copiedFiles(event.clipboardData, api.getPathForDroppedFile)
      if (files.length) callbacks.current.onFiles(entriesOf(files, api.getPathForDroppedFile))
      else paste(event.clipboardData?.getData('text/plain') || '')
    }
    box.addEventListener('paste', onPaste, true)
    // Paths, in one paste: Claude Code takes each picture as [Image #n].
    // Not through xterm: they are not the words a selected text goes with.
    const insertPaths = (paths) => {
      const text = `${paths.map((path) => pathWord(path, api.platform)).join(' ')} `
      send(term.modes.bracketedPasteMode ? `\x1b[200~${text}\x1b[201~` : text)
      gate.filled()
      term.scrollToBottom()
      if (box.offsetParent) term.focus()
    }
    const resize = () => {
      if (!box.offsetWidth || !box.offsetHeight) return
      fit.fit()
    }
    let timer = null
    const observer = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(resize, 40) })
    observer.observe(box)
    const themes = new MutationObserver(() => { term.options.theme = themeOf(box, look.current) })
    themes.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    themes.observe(document.head, { childList: true })
    // Output can arrive before main's answer with the terminal's id.
    const early = []
    const take = (data) => term.write(data, () => { if (!ended && id != null) api.terminalDrawn(id, data.length) })
    const offData = api.onTerminalData((message) => {
      if (id == null) early.push(message)
      else if (message.id === id) take(message.data)
    })
    const finish = (message) => { ended = true; callbacks.current.onExit(message) }
    let earlyExit = null
    const offExit = api.onTerminalExit((message) => {
      if (id == null) (earlyExit ??= []).push(message)
      else if (message.id === id) finish(message)
    })
    term.onData((data) => {
      const typed = gate.next(data)
      const along = typed && term.modes.bracketedPasteMode && callbacks.current.onTyping()
      if (along) send(`\x1b[200~${`${typed === 'more' ? '\n' : ''}${along}`.replace(/\n/g, '\r')}\x1b[201~`)
      send(pixels.input(data))
    })
    let title = ''
    term.onTitleChange((text) => { const next = programTitle(text); if (next !== title) callbacks.current.onTitle(title = next) })
    term.onBell(() => callbacks.current.onBell())
    const tellSize = () => { const { width, height } = pixels.size(); if (id != null && !ended) api.terminalResize(id, term.cols, term.rows, width, height) }
    // After xterm has laid the new size out.
    term.onResize(() => setTimeout(tellSize))
    resize()
    let gone = false
    api.terminalOpen(spec, { cols: term.cols, rows: term.rows, ...pixels.size() }).then((result) => {
      if (gone) { if (result?.ok) api.terminalClose(result.id); return }
      if (!result?.ok) { finish({ error: result?.code || 'failed' }); return }
      id = result.id
      tellSize()
      for (const message of early.splice(0)) if (message.id === id) take(message.data)
      const over = earlyExit?.find((message) => message.id === id)
      if (over) finish(over)
      callbacks.current.onReady({ fill, insertPaths, id })
    })
    live.current = { term, resize, draw }
    if (window.api.testRun) Object.assign(box, { __hmTerminal: term, __hmTerminalDraw: draw })
    return () => {
      gone = true
      clearTimeout(timer)
      observer.disconnect()
      themes.disconnect()
      offData?.()
      offExit?.()
      box.removeEventListener('paste', onPaste, true)
      box.removeEventListener('contextmenu', onContextMenu, true)
      box.removeEventListener('copy', onCopy, true)
      wrapped.dispose()
      addresses.dispose()
      if (id != null && !ended) api.terminalClose(id)
      if (focused.current) setFocused(false)
      term.dispose()
      live.current = null
    }
  }, [spec])
  useEffect(() => { if (live.current) live.current.term.options.theme = themeOf(boxRef.current, theme) }, [theme])
  useEffect(() => {
    live.current?.draw(visible)
    if (!visible) return
    live.current?.resize()
    live.current?.term.focus()
  }, [visible])

  const colors = terminalThemeColors(theme)
  return (
    <div className="hm-terminal-frame" data-terminal-theme={theme} style={colors ? { '--hm-terminal-bg': colors.background } : undefined}>
      <div
        className="hm-terminal" ref={boxRef}
        onFocus={() => { setFocused(true); onFocus() }}
        onBlur={() => setFocused(false)}
      ><span className="hm-terminal-accent" aria-hidden="true" /></div>
    </div>
  )
}

// Where to: this computer, the others, and what runs there.
function SessionPicker({ t, document: doc, settings, computers, groups, opened, onRefresh, onPick, onOpenSettings }) {
  const last = loadLast()[folderOf(doc?.path)]
  const sections = useMemo(() => [{ host: HERE, name: t('term.thisComputer') }, ...computers], [computers, t])
  const mark = (key, other = null) => {
    const text = opened.has(key) ? t('term.opened') : last === key ? t('term.last') : other
    return text && <em>{text}</em>
  }
  return (
    <div className="hm-terminal-picker">
      <div className="hm-terminal-picker-head">
        <h3>{t('term.pickTitle')}</h3>
        <button type="button" className="icon-btn" data-tip={t('term.refresh')} aria-label={t('term.refresh')} onClick={onRefresh}><Icon name="refresh" size={14} /></button>
      </div>
      {sections.map((computer) => {
        const { host } = computer
        const group = groups[host]
        const base = host ? { kind: 'ssh', host, command: computer.command } : { kind: 'local', command: settings.terminalCommand }
        const here = host ? remotePath(doc?.path || '', { maps: computer.local && computer.remote ? [computer] : [], cwds: (group?.sessions || []).map((session) => session.cwd) }).path : doc?.path || ''
        const cwd = folderOf(here)
        const shellKey = `shell:${host}`
        const sessions = (group?.sessions || [])
          .map((session) => ({ ...session, near: sessionNearness(session.cwd, here), key: `herdr:${host}:${session.terminalId}` }))
          .sort((a, b) => (b.key === last) - (a.key === last) || b.near - a.near)
        return (
          <section key={host || 'here'} data-terminal-host={host || 'here'}>
            <h4>{computer.name}</h4>
            {(group?.herdrs || []).map((name) => {
              const key = `herdr-all:${host}:${name}`
              const title = name === 'default' ? 'herdr' : `herdr · ${name}`
              return (
                <button
                  key={key} type="button" className="hm-terminal-session" data-terminal-herdr={name}
                  onClick={() => onPick({ kind: 'herdr', host: host || undefined, session: name, key, computer: computer.name, title })}
                >
                  <ServiceMark size="sm" icon="columns" />
                  <span className="hm-terminal-session-copy">
                    <strong>{name === 'default' ? t('term.openHerdr') : t('term.openHerdrNamed', { name })}</strong>
                    <small>{name === 'default' && sessions.length ? t('term.herdrAll', { n: sessions.length }) : t('term.herdrWhole')}</small>
                  </span>
                  {mark(key)}
                </button>
              )
            })}
            <button type="button" className="hm-terminal-session" data-terminal-shell onClick={() => onPick({ ...base, cwd, key: shellKey, computer: computer.name, title: agentOf(base.command)?.name || base.command || t('assistant.terminal') })}>
              <AgentMark command={base.command} />
              <span className="hm-terminal-session-copy">
                <strong>{agentOf(base.command)?.name || base.command || t('term.openShell')}</strong>
                {cwd && <small title={cwd}>{t('term.openIn', { folder: nameOf(cwd) })}</small>}
              </span>
              {last === shellKey && <em>{t('term.last')}</em>}
            </button>
            {sessions.map((session) => (
              <button
                key={session.key} type="button" className="hm-terminal-session" data-terminal-session={session.terminalId}
                onClick={() => onPick({ kind: 'herdr', host: host || undefined, terminalId: session.terminalId, sessionCwd: session.cwd, agent: session.agent, key: session.key, computer: computer.name, title: session.title || nameOf(session.cwd) })}
              >
                <span className="hm-terminal-agent"><AgentMark command={session.agent} /><span className={`hm-terminal-dot ${session.status}`} /></span>
                <span className="hm-terminal-session-copy">
                  <strong>{session.title || nameOf(session.cwd)}</strong>
                  <small title={session.cwd}>{[session.agent, nameOf(session.cwd), t(`term.status.${session.status}`)].filter(Boolean).join(' · ')}</small>
                </span>
                {mark(session.key, session.near === 3 ? t('term.sameFolder') : null)}
              </button>
            ))}
            {group?.loading && <p className="hm-chat-note">{t('term.loading')}</p>}
            {group && !group.loading && !group.ok && host && (
              <p className="hm-chat-note">{t({ login: 'term.needLogin', unreachable: 'term.unreachable', 'no-ssh': 'term.noSsh' }[group.code] || 'term.noHerdr')}</p>
            )}
          </section>
        )
      })}
      <button type="button" className="hm-assistant-link" onClick={onOpenSettings}>{t('term.addComputer')}</button>
    </div>
  )
}

// One tab: a terminal with its foot. Hidden ones stay mounted and go on.
function Session({ t, tab, visible, notes, picked, settings, documents, document: doc, computers, groups, takers, onChange, onOpenSettings }) {
  const { spec, ended } = tab
  const [live, setLive] = useState(null)
  const [notice, setNotice] = useState(null)
  const [filling, setFilling] = useState(false)
  const again = (takeover) => {
    setNotice(null)
    setLive(null)
    onChange({ ended: null, name: '', bell: false, spec: { ...spec, takeover, run: (spec.run || 0) + 1 } })
  }

  // Text selected in the document waits as a chip and goes in with the first
  // words typed to an Agent; in a plain shell only by the button.
  const inFront = Boolean(visible) && !ended
  const waiting = inFront && live && picked.size > 0
  const [agent, setAgent] = useState(false)
  const lookForAgent = async () => {
    const running = spec.kind === 'local' && live ? (await window.api.terminalBusy(live.id))[0] : null
    setAgent(agentListens(spec, running, agentOf))
  }
  const along = waiting && settings.terminalSelection && agent && picked.size <= SELECTION_MAX
  const [there, setThere] = useState(null) // { doc, path, missing }
  useEffect(() => {
    if (!waiting) return
    setNotice(null)
    // Asked now: when the words are typed there is no time for it.
    if (doc?.path && there?.doc !== doc.path) pathThere().then((found) => setThere({ ...found, doc: doc.path }), () => {})
  }, [waiting, picked.key, live])
  // While it waits an Agent can be started in this computer's shell, or ended.
  useEffect(() => {
    if (!waiting) return undefined
    lookForAgent()
    if (spec.kind !== 'local') return undefined
    const timer = setInterval(lookForAgent, 2000)
    return () => clearInterval(timer)
  }, [waiting, live])
  const used = useRef('') // the next key can come before the chip is gone
  useEffect(() => { if (!picked.key) used.current = '' }, [picked.key])
  const onTyping = () => {
    const text = along && used.current !== picked.key ? documents.selectionText(doc.id) : ''
    if (!text.trim()) return ''
    used.current = picked.key
    picked.drop()
    setNotice({ text: t('term.sentAlong') })
    const path = there?.doc === doc.path && !there.missing ? there.path : ''
    return selectionPrompt(text, { path, title: doc.title, unsaved: documents.unsavedChanges(doc.id) }, t)
  }

  // A path of this computer as it is on the terminal's.
  const onComputer = (path) => {
    const computer = computers.find((item) => item.host === spec.host)
    const sessions = groups[spec.host]?.sessions || []
    return remotePath(path, {
      maps: computer?.local && computer?.remote ? [{ local: computer.local, remote: computer.remote }] : [],
      cwds: [spec.sessionCwd, ...sessions.map((session) => session.cwd)].filter(Boolean)
    })
  }
  // The document's path where the terminal is, checked when it was mapped.
  const pathThere = async () => {
    if (!spec.host) return { path: doc.path }
    const there = onComputer(doc.path)
    const check = await window.api.terminalFileExists(spec.host, there.path)
    return { path: there.path, missing: check.ok && !check.exists, unchecked: !check.ok }
  }
  // Pictures, files and folders, pasted or dropped: where the terminal's
  // program finds them, then their paths in the input. On another computer
  // that is the shared folder when they are in it, else a copy.
  const place = async ({ file, path }, id) => {
    const image = isImage(file || { name: path })
    if (!spec.host && path) return { ok: true, path }
    if (image && file) {
      if (spec.host) setNotice({ text: t('term.imageSending', { computer: spec.computer }) })
      if (file.size > MAX_IMAGE_BYTES) return { ok: false, code: 'too-large' }
      return window.api.terminalPutImage(id, new Uint8Array(await file.arrayBuffer()), imageExtension(file))
    }
    if (!path) return { ok: false, code: 'failed' }
    setNotice({ text: t('term.fileSending', { name: nameOf(path), computer: spec.computer }) })
    const there = onComputer(path)
    if (there.path !== path) {
      const check = await window.api.terminalFileExists(spec.host, there.path)
      if (check.exists) return { ok: true, path: check.path }
    }
    return { ...await window.api.terminalSendFile(id, path), copy: true }
  }
  const sending = useRef(Promise.resolve())
  const onFiles = (entries) => {
    const target = live
    if (!target) return
    // One after another, so they stand in the order they were given.
    sending.current = sending.current.then(async () => {
      const paths = []
      let copy = false
      let pictures = true
      for (const entry of entries) {
        const kind = isImage(entry.file || { name: entry.path }) ? 'image' : 'file'
        const result = await place(entry, target.id).catch(() => null)
        // A line break or an escape in a name would act as a key.
        // eslint-disable-next-line no-control-regex
        if (!result?.ok || /[\0-\x1f\x7f]/.test(result.path)) {
          const reason = { login: `term.${kind}Login`, unreachable: 'term.unreachable', 'too-large': `term.${kind}TooLarge` }[result?.code] || `term.${kind}Failed`
          setNotice({ text: t(reason, { name: nameOf(entry.path || entry.file.name) }), bad: true })
          return
        }
        copy ||= Boolean(result.copy)
        if (kind === 'file') pictures = false
        paths.push(result.path)
      }
      target.insertPaths(paths)
      setNotice({ text: t(pictures ? 'term.imageDone' : copy ? 'term.fileCopied' : 'term.fileDone', { computer: spec.computer }) })
    }).catch(() => setNotice({ text: t('term.imageFailed'), bad: true }))
  }
  takers.current[tab.id] = live && !ended ? onFiles : null
  useEffect(() => () => { delete takers.current[tab.id] }, [])
  // Said for a moment only: the foot is also the place of the waiting chip.
  const said = useRef(null)
  const say = (text, bad = false) => {
    const next = { text, bad }
    setNotice(next)
    clearTimeout(said.current)
    said.current = setTimeout(() => setNotice((now) => (now === next ? null : now)), bad ? 9000 : 5000)
  }
  const onWhole = (text) => say(/^\w+:\/\//.test(text) ? t('term.copiedUrl') : t('term.copiedPath', { name: nameOf(text) }))
  useEffect(() => () => clearTimeout(said.current), [])

  // An address clicked with ⌘ (Ctrl elsewhere): main finds the file and says
  // what to do with it (main/terminal/terminal-open.js).
  const [over, setOver] = useState('')
  const [look, setLook] = useState(null)
  const closeLook = useCallback(() => setLook(null), [])
  const opening = useRef(false)
  const onOpen = async (address) => {
    if (address.url) { window.api.openExternal(address.url); return }
    if (opening.current || !live) return
    opening.current = true
    const { name } = address
    const { computer } = spec
    // Only when it takes a while.
    const slow = setTimeout(() => setNotice({ text: t('term.opening', { name }) }), 500)
    const off = window.api.onTerminalFetching((message) => {
      if (message.id !== live.id) return
      clearTimeout(slow)
      setNotice({ text: t('term.fetching', { name: message.name, computer }) })
    })
    const shared = computers.find((item) => item.host === spec.host)
    const result = await window.api.terminalOpenAddress(live.id, { paths: address.paths, maps: shared?.local && shared?.remote ? [{ local: shared.local, remote: shared.remote }] : [] }).catch(() => null)
    clearTimeout(slow)
    off()
    opening.current = false
    if (!result?.ok) {
      const code = ['missing', 'login', 'unreachable', 'no-ssh', 'folder-there', 'too-large'].includes(result?.code) ? result.code : 'failed'
      say(t({ unreachable: 'term.unreachable', 'no-ssh': 'term.noSsh' }[code] || `term.address.${code}`, { name: result?.name || name, computer: spec.host ? computer : t('term.thisComputer') }), true)
      return
    }
    setNotice(null)
    if (result.did === 'tab') window.dispatchEvent(new CustomEvent(HM_OPEN_DOCUMENT_EVENT, { detail: { path: result.path } }))
    else if (result.did === 'look') setLook(result)
    else say(t(`term.address.${result.copy && result.did === 'app' ? 'copy' : result.did}`, { name: result.name, computer }))
  }
  const fill = async (kind) => {
    if (!doc || !live || filling) return
    setFilling(true)
    try {
      const selection = kind === 'selection' ? documents.selectionText(doc.id) : ''
      if (kind === 'selection' && !selection.trim()) { setNotice({ text: t('term.noSelection'), bad: true }); return }
      if (!doc.path && kind === 'selection') {
        live.fill(selectionPrompt(selection, { title: doc.title }, t))
        picked.drop()
        setNotice({ text: t(`term.filledSelection${spec.session ? 'Herdr' : ''}`) })
        return
      }
      if (!doc.path) { setNotice({ text: t('term.needSave'), bad: true }); return }
      if (!await documents.save(doc.id)) { setNotice({ text: t('term.saveFailed'), bad: true }); return }
      const there = await pathThere()
      if (there.missing && kind === 'notes') {
        setNotice({ text: t('term.fileMissing', { path: there.path, computer: spec.computer }), bad: true, settings: true })
        return
      }
      const items = kind === 'notes' ? listReviewItems(documents.markdown(doc.id)) : []
      live.fill(kind === 'notes' ? annotationPrompt(items, there.path, t) : selectionPrompt(selection, { path: there.missing ? '' : there.path, title: doc.title }, t))
      if (kind === 'selection') picked.drop()
      setNotice({ text: there.unchecked ? t('term.unchecked', { path: there.path }) : t(`term.${kind === 'notes' ? 'filled' : 'filledSelection'}${spec.session ? 'Herdr' : ''}`, { n: items.length }) })
    } finally {
      setFilling(false)
    }
  }

  return (
    <div className="hm-terminal-pane" data-terminal-tab={tab.id} style={visible === null ? { display: 'none' } : undefined}>
      <TerminalView
        key={spec.run || 0}
        spec={spec}
        visible={inFront}
        theme={settings.terminalTheme}
        onTyping={onTyping}
        onFiles={onFiles}
        onWhole={onWhole}
        onHover={setOver}
        onOpen={onOpen}
        onFocus={() => { if (waiting) lookForAgent() }}
        onReady={(ready) => { setLive(ready); onChange({ terminal: ready.id }) }}
        onExit={(message) => { setLive(null); onChange({ ended: message, terminal: null }) }}
        onTitle={(name) => onChange({ name })}
        onBell={() => onChange({ bell: true })}
      />
      {ended && (
        <div className="hm-terminal-notice" role="alert">
          <span>{ended.error
            ? t('term.failed', { reason: ended.error })
            : t(spec.kind === 'local' ? 'term.ended' : 'term.disconnected')}</span>
          <span className="hm-chat-spacer" />
          {spec.terminalId && !spec.takeover && ended.code > 0 && (
            <button type="button" className="hm-assistant-button" title={t('term.takeoverHint')} onClick={() => again(true)}>{t('term.takeover')}</button>
          )}
          <button type="button" className="hm-assistant-button primary" onClick={() => again(false)}>{t('term.reconnect')}</button>
        </div>
      )}
      {look && <FileLook t={t} file={look} computer={spec.computer} onClose={closeLook} />}
      <div className="hm-terminal-foot">
        {/* Over the words, not instead of them: the foot keeps its height. */}
        {over && <span className="hm-terminal-over">{t('term.openHint', { key: window.api.platform === 'darwin' ? '⌘' : 'Ctrl', name: over })}</span>}
        {waiting && !notice && (
          <>
            <ContextChip
              t={t} kind="selection" name={t('chat.withSelection')} count={t('chat.count', { n: picked.size.toLocaleString() })}
              title={t(along ? 'term.alongHint' : 'term.notAlongHint')} onRemove={picked.drop}
            />
            <span className="hm-terminal-along">{along && t('term.along')}</span>
          </>
        )}
        <span className={`hm-terminal-status${notice?.bad ? ' bad' : ''}`} role="status" hidden={Boolean(waiting && !notice)}>
          {notice?.text || (notes.length ? t('term.notes', { n: notes.length }) : t('term.noNotes'))}
          {notice?.settings && <button type="button" className="hm-assistant-link" onClick={onOpenSettings}>{t('assistant.openSettings')}</button>}
        </span>
        <button type="button" className="hm-assistant-button" data-fill="selection" disabled={!live || !doc || filling} onMouseDown={(event) => event.preventDefault()} onClick={() => fill('selection')}>{t('term.fillSelection')}</button>
        <button type="button" className="hm-assistant-button primary" data-fill="notes" disabled={!live || !notes.length || filling} onMouseDown={(event) => event.preventDefault()} onClick={() => fill('notes')}>{t('term.fillNotes')}</button>
      </div>
    </div>
  )
}

let tabCounter = 0
const blankTab = () => ({ id: `t${(tabCounter += 1)}`, spec: null, number: 1, name: '', terminal: null, ended: null, bell: false })

// The tabs: any number of terminals at once, each on the computer picked in it.
export default function TerminalPane({ t, visible, documents, document: doc, tab, settings, drops, onOpenSettings }) {
  const { platform } = window.api
  const [{ tabs, active }, setAll] = useState(() => { const first = blankTab(); return { tabs: [first], active: first.id } })
  const [groups, setGroups] = useState({})
  const computers = settings.terminalComputers
  const front = tabs.find((item) => item.id === active)
  const frontRef = useRef(null)
  frontRef.current = visible ? active : null

  // Files dropped on the panel go to the terminal in front.
  const takers = useRef({})
  drops.current.terminal = {
    get hint() { return takers.current[active] ? 'term.drop' : 'term.dropNone' },
    take: (entries) => { if (takers.current[active]) takers.current[active](entries); else fireToast(t('term.dropNone.hint')) }
  }

  const lookUp = useCallback(async (host) => {
    setGroups((all) => ({ ...all, [host]: { ...all[host], loading: true } }))
    const result = await window.api.terminalSessions(host || null).catch(() => ({ ok: false, code: 'failed' }))
    setGroups((all) => ({ ...all, [host]: result }))
  }, [])
  const refresh = useCallback(() => {
    if (platform !== 'win32') lookUp(HERE)
    for (const computer of computers) lookUp(computer.host)
  }, [computers, lookUp, platform])
  const picking = !front.spec
  useEffect(() => { if (visible && picking) refresh() }, [visible, picking, active, refresh])

  const change = (id, next) => {
    // A bell in the terminal in front has been heard.
    if (next.bell && frontRef.current === id) return
    setAll((all) => ({ ...all, tabs: all.tabs.map((item) => (item.id === id ? { ...item, ...next } : item)) }))
  }
  useEffect(() => { if (visible && front.bell) change(active, { bell: false }) }, [visible, active, front.bell])
  const add = () => setAll((all) => { const next = blankTab(); return { tabs: [...all.tabs, next], active: next.id } })
  const drop = (id) => setAll((all) => {
    const tabs = all.tabs.filter((item) => item.id !== id)
    if (tabs.length) return { tabs, active: afterClosing(all.tabs.map((item) => item.id), id, all.active) }
    const next = blankTab()
    return { tabs: [next], active: next.id }
  })
  const close = async (id) => {
    const { spec, terminal, ended } = tabs.find((item) => item.id === id) || {}
    if (spec?.kind === 'local' && !ended && terminal != null) {
      const [name] = await window.api.terminalBusy(terminal)
      if (name && !window.confirm(t('term.closeBusy', { name }))) return
    }
    drop(id)
  }
  const pick = (spec) => {
    saveLast(folderOf(doc?.path), spec.key)
    // One running session is one tab: attached twice, the two would share its size.
    const open = spec.kind === 'herdr' && tabs.find((item) => item.spec?.key === spec.key)
    if (open) {
      if (open.ended) change(open.id, { ended: null, spec: { ...open.spec, takeover: false, run: (open.spec.run || 0) + 1 } })
      setAll((all) => ({ tabs: all.tabs.filter((item) => item.id !== active), active: open.id }))
      return
    }
    change(active, { spec, number: freeNumber(tabs, spec.title) })
  }

  const markdown = tab?.content || ''
  const [notes, setNotes] = useState([])
  useEffect(() => {
    if (!visible) return undefined
    const timer = setTimeout(() => setNotes(listReviewItems(markdown)), 300)
    return () => clearTimeout(timer)
  }, [visible, markdown])

  const picked = useSelectedText({ documents, id: doc?.id, visible: visible && !picking })
  const items = tabs.map(({ id, spec, number, name, ended, bell }) => {
    if (!spec) return { id, title: t('term.newTab'), icon: <ServiceMark size="xs" icon="terminal" />, closable: tabs.length > 1 }
    const title = (spec.kind !== 'herdr' && name) || (number > 1 ? `${spec.title} ${number}` : spec.title)
    return {
      id, title, note: spec.host ? spec.computer : '', hint: `${title} · ${spec.computer}`, state: ended ? 'over' : bell ? 'new' : '',
      icon: spec.session ? <ServiceMark size="xs" icon="columns" /> : <AgentMark command={spec.agent || spec.command} size="xs" />
    }
  })
  return (
    <>
      <PaneTabs
        t={t} label={t('term.tabs')} items={items} activeId={active} onClose={close} onAdd={add} addLabel={t('term.new')} addProps={{ 'data-terminal-new': '' }}
        onPick={(id) => setAll((all) => ({ ...all, active: id }))}
      />
      {picking && (
        <SessionPicker
          t={t} document={doc} settings={settings} computers={computers} groups={groups} onRefresh={refresh} onPick={pick} onOpenSettings={onOpenSettings}
          opened={new Set(tabs.filter((item) => item.spec?.kind === 'herdr').map((item) => item.spec.key))}
        />
      )}
      {tabs.filter((item) => item.spec).map((item) => (
        <Session
          key={item.id} t={t} tab={item} visible={item.id === active ? visible : null} notes={notes} picked={picked} settings={settings} documents={documents} document={doc}
          computers={computers} groups={groups} takers={takers} onChange={(next) => change(item.id, next)} onOpenSettings={onOpenSettings}
        />
      ))}
    </>
  )
}
