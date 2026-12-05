// The session snapshot (minimd.session.v1) while the last one is being
// restored, and how soon it goes to disk. Pure; used by useAppLifecycle.js.
//
// At start the files of the last session open one after another, and the
// unsaved untitled documents come back after them. A snapshot written in
// between (0.4 s after the start, on quitting, on reload) knew only the tabs
// there so far, so it replaced the last session with one without the untitled
// documents — their only copy. A crash, a power cut or a quit before the
// restore was done lost them for good (seen on a Mac with 101 files and 63
// untitled documents, 2026-12-04: the empty session stayed on disk for 55 s).
// Until the restore is done every snapshot carries what is still to come.

const norm = (path) => String(path || '').replace(/\\/g, '/')
const hasText = (entry) => Boolean(entry && (entry.content || '').trim())

// What `session` will bring back, or null when that is nothing.
export function pendingRestore(session) {
  const openPaths = (session?.openPaths || []).filter(Boolean)
  const untitled = (session?.untitled || []).filter(hasText)
  if (!openPaths.length && !untitled.length) return null
  return { openPaths, untitled, activePath: session?.activePath || null }
}

// `snapshot` (the tabs there are now) plus what is still to be restored.
export function withPendingRestore(snapshot, pending) {
  if (!pending) return snapshot
  const coming = new Set(pending.openPaths.map(norm))
  return {
    ...snapshot,
    openPaths: [...pending.openPaths, ...(snapshot.openPaths || []).filter((path) => !coming.has(norm(path)))],
    untitled: [...pending.untitled, ...(snapshot.untitled || [])],
    activePath: pending.activePath || snapshot.activePath || null
  }
}

export const sameUntitled = (a, b) => a.length === b.length &&
  a.every((entry, index) => entry.content === b[index].content && entry.title === b[index].title)

// Milliseconds from a changed untitled document to its write to disk: the
// whole session is rewritten each time, so a large one waits a little longer.
export const diskDelay = (untitled) => Math.min(15000, 2000 + untitled.reduce((sum, entry) => sum + entry.content.length, 0) / 100)
