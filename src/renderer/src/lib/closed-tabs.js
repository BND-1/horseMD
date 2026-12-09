// 重新打开关闭的标签页 (#197; VS Code / Chrome / Obsidian Cmd/Ctrl+Shift+T).
// Each window keeps the document tabs it closed, most recent last, in memory
// only (never in the session), at most CLOSED_TABS_MAX. An entry is plain
// data — never an editor, a view, a DOM node, a ref or a closure: a closed tab
// must release its editor (test:closed-tab-memory-ui).
export const CLOSED_TABS_MAX = 20

const finite = (value) => (Number.isFinite(value) ? value : null)

// The entry for a document tab being closed, or null when there is nothing
// to reopen (an untitled tab without text). A file is reopened from disk, so
// only an untitled tab keeps its text. `length` is the length of the text the
// caret / scroll refer to: a reopen restores them only onto text of that
// length (the open-time position rule, #111). `clean`: an untitled tab whose
// text was never edited (the welcome document) comes back clean; any other
// untitled text comes back unsaved.
export function closedTabEntry({
  id = null,
  path = null,
  title = '',
  sourceMode = false,
  richForced = false,
  caretOffset = null,
  scrollTop = null,
  length = null,
  text = '',
  clean = false
} = {}) {
  const file = typeof path === 'string' && path ? path : null
  const body = file ? '' : (typeof text === 'string' ? text : '')
  if (!file && !body.trim()) return null
  return {
    tabId: id == null ? null : String(id),
    path: file,
    title: typeof title === 'string' ? title : '',
    index: null,
    sourceMode: sourceMode === true,
    richForced: richForced === true,
    caretOffset: finite(caretOffset) != null && caretOffset >= 0 ? caretOffset : null,
    scrollTop: finite(scrollTop) != null && scrollTop > 0 ? scrollTop : null,
    length: finite(length),
    text: body,
    clean: !file && clean === true
  }
}

// The stack of one window. `push(entry, index)` records a closed tab at the
// index it had; the same tab recorded twice (a state updater run again) keeps
// one entry, on top. `pop()` takes the most recent one.
export function createClosedTabStack(max = CLOSED_TABS_MAX) {
  let entries = []
  return {
    push(entry, index = null) {
      if (!entry || typeof entry !== 'object') return
      const record = { ...entry, index: Number.isInteger(index) && index >= 0 ? index : null }
      if (record.tabId != null) entries = entries.filter((item) => item.tabId !== record.tabId)
      entries.push(record)
      if (entries.length > max) entries = entries.slice(entries.length - max)
    },
    pop() {
      return entries.pop() || null
    },
    get size() {
      return entries.length
    },
    // Copies, most recent last (tests, diagnostics).
    list() {
      return entries.map((item) => ({ ...item }))
    }
  }
}
