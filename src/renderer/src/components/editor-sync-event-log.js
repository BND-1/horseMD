// Always-on, in-memory record of the last input events for the sync
// diagnostic report (lib/sync-diagnostics.js). Nothing is written anywhere;
// the user sees it only in the report they choose to open. Passive capture
// listeners: they never change what the editor does.
//
// They sit on the editor's PARENT, in the capture phase, so they run before
// every listener on the editor itself: the Markdown paste handler stops the
// paste event (stopImmediatePropagation), and a log on the editor never saw
// a Markdown paste (#171: the report's last two Ctrl+V had no paste entry).

const blockPath = (view) => {
  try {
    const $head = view.state.selection.$head
    const names = []
    for (let depth = 1; depth <= $head.depth; depth += 1) names.push($head.node(depth).type.name)
    return names.join('>') || 'doc'
  } catch {
    return ''
  }
}

// Editor controls that are not text (image resize handle, caption button).
const CONTROLS = '.image-resize-handle, .hm-image-resize-handle, .operation-item, .caption-input'

// Keys that produce no beforeinput, or whose handling decides structure.
const NAMED = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'])

export function mountSyncEventLog({ view, log, cleanups }) {
  const dom = view?.dom
  if (!dom || !log) return
  const host = dom.parentElement || dom
  const push = (entry) => {
    try { log.push({ ...entry, block: blockPath(view) }) } catch { /* never affect editing */ }
  }
  const onKeyDown = (event) => {
    const mods = [event.ctrlKey && 'Ctrl', event.metaKey && 'Cmd', event.altKey && 'Alt', event.shiftKey && 'Shift'].filter(Boolean)
    // Plain printable keys show up as beforeinput below.
    if (!NAMED.has(event.key) && !(mods.length && !(mods.length === 1 && mods[0] === 'Shift'))) return
    push({ type: 'key', key: [...mods, event.key].join('+') + (event.isComposing ? ' (IME)' : '') })
  }
  const onBeforeInput = (event) => push({ type: 'input', inputType: event.inputType, data: event.data || '' })
  const onComposition = (event) => push({ type: event.type, data: event.type === 'compositionend' ? event.data || '' : '' })
  const onClipboard = (event) => {
    const types = [...(event.clipboardData?.types || [])].join(',')
    const text = event.clipboardData?.getData?.('text/plain') || ''
    // The start of a paste says what kind it was (a fence, a list, prose).
    push({ type: event.type, mime: types, length: event.type === 'paste' ? text.length : undefined, data: event.type === 'paste' ? text.slice(0, 24) : '' })
  }
  const onDrop = (event) => push({ type: 'drop', mime: [...(event.dataTransfer?.types || [])].join(',') })
  const onPointer = () => push({ type: 'click' })
  // Crepe's image controls prevent their pointerdown, so no mouseup follows:
  // an image resize left the report with no event at all (Air 2026-11-29).
  const onPress = (event) => {
    const control = event.target.closest?.(CONTROLS)
    if (control) push({ type: 'press', target: control.classList[0] || control.tagName.toLowerCase() })
  }
  const listeners = [
    ['keydown', onKeyDown], ['beforeinput', onBeforeInput], ['compositionstart', onComposition],
    ['compositionend', onComposition], ['paste', onClipboard], ['cut', onClipboard], ['drop', onDrop],
    ['mouseup', onPointer], ['pointerdown', onPress]
  ]
  // Only events inside this editor (the parent also holds widgets around it).
  const inEditor = (fn) => (event) => { if (event.target instanceof Node && dom.contains(event.target)) fn(event) }
  const bound = listeners.map(([type, fn]) => [type, inEditor(fn)])
  for (const [type, fn] of bound) host.addEventListener(type, fn, true)
  cleanups.push(() => { for (const [type, fn] of bound) host.removeEventListener(type, fn, true) })
}
