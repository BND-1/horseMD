// Text put into the terminal for an Agent (docs/ai-and-agent-prd.md §4.3).
// It is only filled in: the user reads it and presses Enter.

import { fillTemplate, getPrompts, phrase } from './prompts.js'

const MAX_NOTES = 20000 // as for selected text

// Nothing in a document may act as a key in the terminal: control characters
// go (ESC would end a bracketed paste and what follows would be typed), line
// breaks and tabs stay. C1 controls and the bidi overrides go too.
export function terminalSafeText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, '')
}

// A program without bracketed paste takes every line break as Enter.
export const asOneLine = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean).join('  ')

const quote = (text, t) => phrase(t, 'pr.quote', { text: String(text).replace(/\s+/g, ' ').trim() })

function noteLine(item, t) {
  switch (item.kind) {
    case 'highlight': return `${quote(item.quote, t)} → ${item.comment || t('pr.note.none')}`
    case 'comment': return `${item.heading ? phrase(t, 'pr.note.section', { heading: quote(item.heading, t) }) : t('pr.note.start')} → ${item.comment}`
    case 'addition': return phrase(t, 'pr.note.add', { text: quote(item.newText, t) })
    case 'deletion': return phrase(t, 'pr.note.del', { text: quote(item.oldText, t) })
    case 'substitution': return phrase(t, 'pr.note.sub', { old: quote(item.oldText, t), new: quote(item.newText, t) })
    default: return ''
  }
}

// The notes and the file they are in, nothing else: what is to be done with
// them the user says (2026-12-26), here or in their own `template`.
export function annotationPrompt(items, path, t, template = getPrompts().notes) {
  const lines = items.map((item) => noteLine(item, t)).filter(Boolean).map((line, index) => `${index + 1}. ${line.replace(/\s*\n\s*/g, ' ')}`)
  let notes = lines.join('\n')
  if (notes.length > MAX_NOTES) notes = phrase(t, 'pr.notesLong', { n: lines.length, file: path })
  return terminalSafeText(`${fillTemplate(template || t('pr.default.notes'), { file: path, notes }, 'notes').trim()}\n`)
}

// `path` '' = not where the Agent is, or not a file yet: the document's name.
export function selectionPrompt(text, { path, title, unsaved = false }, t, template = getPrompts().selection) {
  const file = path || phrase(t, 'pr.untitled', { title })
  const passage = `${unsaved ? `${t('pr.unsaved')}\n` : ''}${String(text).trim()}`
  return terminalSafeText(`${fillTemplate(template || t('pr.default.selection'), { file, text: passage }, 'text').trim()}\n`)
}

// The document's path on the computer the Agent runs on. `maps`: the
// computer's [{ local, remote }] from Settings; without one, a share opened
// under /Volumes/<name> is looked for in the folders of the sessions there
// (…/<name>/… ), else it is taken to be ~/<name>.
export function remotePath(path, { maps = [], cwds = [] } = {}) {
  const local = String(path || '')
  const map = maps
    .filter((entry) => entry?.local && entry?.remote)
    .map((entry) => ({ local: entry.local.replace(/\/+$/, ''), remote: entry.remote.replace(/\/+$/, '') }))
    .filter((entry) => local === entry.local || local.startsWith(`${entry.local}/`))
    .sort((a, b) => b.local.length - a.local.length)[0]
  if (map) return { path: map.remote + local.slice(map.local.length), guessed: false }
  const share = /^\/Volumes\/([^/]+)(\/.*)?$/.exec(local)
  if (!share) return { path: local, guessed: false }
  const name = `/${share[1]}`
  for (const cwd of cwds) {
    const at = `${cwd || ''}/`.indexOf(`${name}/`)
    if (at >= 0) return { path: `${cwd.slice(0, at)}${name}${share[2] || ''}`, guessed: true }
  }
  return { path: `~${name}${share[2] || ''}`, guessed: true }
}

const folderOf = (path) => path.replace(/\/[^/]*$/, '')

// How near a session's folder is to the document: 2 = the document is in it
// (or it is in the document's folder), 0 = elsewhere.
export function sessionNearness(cwd, documentPath) {
  if (!cwd || !documentPath || documentPath.startsWith('~')) return 0
  const folder = folderOf(documentPath)
  if (cwd === folder) return 3
  if (folder.startsWith(`${cwd}/`)) return 2
  return cwd.startsWith(`${folder}/`) ? 1 : 0
}
