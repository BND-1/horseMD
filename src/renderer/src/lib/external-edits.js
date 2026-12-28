// "Someone is changing this file" (user request 2026-12-26: an agent edits a
// document that is open here; say so while it does, and stop saying it when
// it is done). A program tells nobody before it writes, so this begins with
// its first write: 'busy' until no change came for BUSY_MS, 'done' for
// DONE_MS, then nothing. Kept outside React state: a change must not render
// the whole app, and a tab shown meanwhile picks its phase up.
export const BUSY_MS = 4000
export const DONE_MS = 1800

export function createExternalEdits({ now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const entries = new Map() // tab id → { phase, timer }
  const listeners = new Set()
  const say = (id) => { for (const listener of listeners) listener(id) }
  const enter = (id, phase, ms, next) => {
    const before = entries.get(id)
    if (before) clearTimer(before.timer)
    entries.set(id, { phase, at: now(), timer: setTimer(next, ms) })
    if (before?.phase !== phase) say(id)
  }
  const drop = (id) => {
    const entry = entries.get(id)
    if (!entry) return
    clearTimer(entry.timer)
    entries.delete(id)
    say(id)
  }
  return {
    // A change by another program was taken into tab `id`.
    changed: (id) => enter(id, 'busy', BUSY_MS, () => enter(id, 'done', DONE_MS, () => drop(id))),
    drop,
    phase: (id) => entries.get(id)?.phase || '',
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

export const externalEdits = createExternalEdits()
