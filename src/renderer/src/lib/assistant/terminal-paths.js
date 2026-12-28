// The address under the pointer in a terminal — a file, a folder or a URL —
// for ⌘ + click (Ctrl elsewhere; user 2026-12-28). What the screen shows does
// not say where a path ends (第1集（改）/剧本.md里, a name with blanks, broken
// over rows): it gives the readings, and the disk says which of them there is
// (main/terminal/terminal-open.js).
import { ANOTHER, AFTER, BEFORE, EXTENSION, STARTS, WIDE, area, broken, cellAt, endOf, ends, filled, screenRows, tidy } from './terminal-wrapped.js'

const MAX_READINGS = 60
const MAX_ROWS = 6
// Names without a folder that are taken for a file.
const KNOWN = /\.(?:md|markdown|mdx|txt|html?|pdf|docx?|xlsx?|pptx?|csv|tsv|rtf|epub|od[tsp]|key|numbers|pages|png|jpe?g|gif|webp|bmp|svg|heic|avif|tiff?|ico|mp4|m4v|mov|webm|mkv|avi|mp3|wav|m4a|aac|flac|ogg|json|jsonl|ya?ml|toml|ini|conf|log|xml|css|scss|jsx?|mjs|cjs|tsx?|vue|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|cs|php|sh|zsh|bash|sql|srt|vtt|ass)$/i
const URL_START = /^https?:\/\//i
const LINE = /(?::\d+(?:[:-]\d+)?|#L\d+(?:-L?\d+)?)$/
const closer = /[）」』”’》】)\]]/

const cut = (text) => tidy(text).replace(LINE, '')
const absolute = (text) => STARTS.test(text)
// Worth a line under it: /help and and/or are not.
export function looksLikePath(text) {
  if (!text || text.length < 3 || !/[\p{L}\p{N}]/u.test(text) || /^[\\/]{2}/.test(text)) return false
  if (absolute(text)) return EXTENSION.test(text) || /[^\\/][\\/]+[^\\/]/.test(text.replace(/^[A-Za-z]:|^(?:~|\.{1,2})(?=[\\/])/, 'x'))
  return KNOWN.test(text) || (/[^\\/][\\/][^\\/]/.test(text) && EXTENSION.test(text))
}

// The rows that go on in each other around the pointed one, as one text.
function passage(rows, x, y) {
  if (!rows[y]?.length || !filled(rows[y][x] === '' ? rows[y][x - 1] : rows[y][x])) return null
  const space = area(rows, y, x)
  const at = (row) => (rows[row]?.length ? ends(rows[row], space) : null)
  const row = at(y)
  if (!row || x < row.a || x > row.b) return null
  const parts = [{ y, ...row }]
  for (let up = y - 1; parts.length < MAX_ROWS; up -= 1) {
    const upper = at(up)
    if (!broken(upper, parts[0], space)) break
    parts.unshift({ y: up, ...upper })
  }
  for (let down = y + 1; parts.length < MAX_ROWS * 2; down += 1) {
    const lower = at(down)
    if (!broken(parts[parts.length - 1], lower, space)) break
    parts.push({ y: down, ...lower })
  }
  let text = ''
  const cells = []
  const joins = []
  let pointer = 0
  for (const part of parts) {
    if (text) joins.push(text.length)
    for (let at = part.a; at <= part.b; at += 1) {
      const char = rows[part.y][at] ?? ' '
      if (part.y === y && at === x) pointer = char === '' ? Math.max(0, text.length - 1) : text.length
      for (let i = 0; i < char.length; i += 1) cells.push({ y: part.y, x: at, wide: WIDE.test(char) })
      text += char
    }
  }
  return { text, cells, joins, pointer }
}

const marks = (cells) => {
  const rows = new Map()
  for (const { y, x, wide } of cells) {
    const row = rows.get(y) || { y, from: x, to: x }
    rows.set(y, { y, from: Math.min(row.from, x), to: Math.max(row.to, wide ? x + 1 : x) })
  }
  return [...rows.values()]
}

// `link`: the address the program itself gives the place (OSC 8).
// → null, { url, cells } or { paths: readings, longest first; name; cells }
export function addressAt(rows, x, y, link = '') {
  const found = passage(rows, x, y)
  if (!found) return null
  const { text, cells, joins, pointer } = found
  let from = pointer
  while (from > 0 && text[from - 1] !== ' ') from -= 1
  let to = pointer
  while (to < text.length && text[to] !== ' ') to += 1

  if (/^file:\/\//i.test(link)) {
    const path = fileOf(link)
    return path ? { paths: [path], name: nameOf(path), cells: marks(cells.slice(from, to)) } : null
  }
  const url = /https?:\/\//gi
  url.lastIndex = from
  for (let match = url.exec(text); match && match.index <= pointer; match = url.exec(text)) {
    const whole = tidy(text.slice(match.index, match.index + endOf('', text.slice(match.index, to))))
    if (match.index + whole.length > pointer) return { url: link || whole, cells: marks(cells.slice(match.index, match.index + whole.length)) }
  }
  if (link) return URL_START.test(link) ? { url: link, cells: marks(cells.slice(from, to)) } : null

  const guess = likely(text, from, to, pointer, joins)
  if (!guess) return null
  return { paths: readings(text, from, to, pointer, joins, guess.text), name: nameOf(guess.text), cells: marks(cells.slice(guess.at, guess.at + guess.text.length)) }
}
const nameOf = (path) => path.split(/[\\/]/).filter(Boolean).pop() || path
function fileOf(link) {
  try {
    const path = decodeURIComponent(new URL(link).pathname)
    return /^\/[A-Za-z]:[\\/]/.test(path) ? path.slice(1) : path
  } catch { return '' }
}

// What it looks like, for the line under it.
function likely(text, from, to, pointer, joins) {
  const starts = []
  for (let i = pointer; i >= from; i -= 1) if (i === from || BEFORE.test(text[i - 1]) || ANOTHER.test(text.slice(i, to))) starts.push(i)
  // A path from the top first: its own brackets belong to it.
  const ordered = [...starts.filter((i) => absolute(text.slice(i, to))).reverse(), ...starts]
  for (const at of ordered) {
    const full = text.slice(at, at + endOf('', text.slice(at, to)))
    const short = [/^(.*[\\/]?[^\\/]*?\.[A-Za-z][A-Za-z0-9]{0,6})(?=[^\x00-\x7f][^\\/]*$)/.exec(full)?.[1], ...joins.filter((join) => join > pointer && join < at + full.length).map((join) => text.slice(at, join))]
      .filter((part) => part && EXTENSION.test(cut(part)) && !/^[\\/:#?&=%-]/.test(full.slice(part.length)) && at + part.length > pointer)
      .sort((a, b) => a.length - b.length)
    for (const part of [...short, full]) {
      const path = cut(part)
      if (at + tidy(part).length > pointer && looksLikePath(path)) return { at, text: path }
    }
  }
  return null
}

// Everything it may be. A blank belongs to a path only when that starts at the
// top or something stands around it: Write(docs/my file.md)
function readings(text, from, to, pointer, joins, guess) {
  const edge = (i) => joins.includes(i) || /\s/.test(text[i - 1] || ' ') || BEFORE.test(text[i - 1]) || (WIDE.test(text[i - 1]) && !WIDE.test(text[i]))
  const stop = (i) => joins.includes(i) || /[\s,(（、]/.test(text[i] || ' ') || AFTER.test(text[i]) || text[i] === ':' || closer.test(text[i]) || (WIDE.test(text[i]) && EXTENSION.test(text.slice(Math.max(0, i - 12), i)))
  const starts = []
  for (let i = pointer; i >= 0 && i > pointer - 600; i -= 1) if (edge(i) || (i >= from && ANOTHER.test(text.slice(i, i + 12)))) starts.push(i)
  // 看第1集/剧本.md: Chinese before a Chinese name, nothing between them.
  const slash = text.slice(from, pointer).search(/[\\/]/)
  const name = slash < 0 ? pointer : from + slash
  for (const start of starts.filter((i) => i >= from && i <= name && (i === from || BEFORE.test(text[i - 1])))) {
    for (let i = start + 1; i < start + 16 && i <= name && WIDE.test(text[i - 1]); i += 1) if (!starts.includes(i)) starts.push(i)
  }
  const stops = []
  for (let i = pointer + 1; i <= text.length && i < pointer + 600; i += 1) if (stop(i)) stops.push(i)
  const plain = new Set()
  const spaced = new Set()
  for (const start of starts) {
    for (const end of stops) {
      const raw = text.slice(start, end)
      for (const path of new Set([tidy(raw), cut(raw)])) {
        if (path.length < 2 || path !== path.trim() || start + raw.length <= pointer || /:\/\//.test(path) || /^[\\/]{2}/.test(path)) continue
        if (!/\s/.test(path)) { if (absolute(path) || /[\\/]/.test(path) || EXTENSION.test(path)) plain.add(path) }
        else if (path.split(/\s+/).length < 10 && EXTENSION.test(path) && (absolute(path) || /[(（「『“‘《"'`]/.test(text[start - 1] || ''))) spaced.add(path)
      }
    }
  }
  const long = (a, b) => b.length - a.length
  const kept = [...[...plain].sort(long).slice(0, MAX_READINGS * 0.6), ...[...spaced].sort(long)].slice(0, MAX_READINGS - 1)
  return [...new Set([...kept, guess])].sort(long)
}

// Watches the pointer over a terminal: a line under an address, and the click
// with the key held, which the program does not get to see.
//   onHover(name | '')  onOpen(address)
export function terminalAddresses(term, box, { link = () => '', mac, onHover, onOpen }) {
  const held = (event) => (mac ? event.metaKey : event.ctrlKey)
  const find = (cell) => addressAt(screenRows(term, cell.y), cell.x, cell.y, link())
  let over = null // { cell, address, lines }
  let pressed = null
  let frame = 0
  let again = 0
  const leave = () => {
    cancelAnimationFrame(frame)
    frame = 0
    if (!over) return
    over.lines.forEach((line) => line.remove())
    box.classList.remove('hm-over-address')
    over = null
    onHover('')
  }
  const key = (address) => JSON.stringify([address.url || address.paths[0], address.cells])
  const draw = (cell) => {
    const address = find(cell)
    if (!address) { leave(); return }
    if (over && key(over.address) === key(address)) { over.cell = cell; return }
    leave()
    const screen = box.querySelector('.xterm-screen').getBoundingClientRect()
    const at = box.getBoundingClientRect()
    // The page's zoom is in both: these are CSS pixels.
    const [w, h] = [screen.width / term.cols, screen.height / term.rows]
    const lines = address.cells.map(({ y, from, to }) => {
      const line = document.createElement('div')
      line.className = 'hm-terminal-address'
      Object.assign(line.style, { left: `${screen.left - at.left + from * w}px`, top: `${screen.top - at.top + y * h}px`, width: `${(to - from + 1) * w}px`, height: `${h}px` })
      box.append(line)
      return line
    })
    over = { cell, address, lines }
    box.classList.add('hm-over-address')
    onHover(address.url ? new URL(address.url).host : address.name)
  }
  const onMove = (event) => {
    box.classList.toggle('hm-open-key', held(event))
    if (event.buttons) { leave(); return }
    const cell = cellAt(term, box, event)
    if (!cell) { leave(); return }
    if (over && over.cell.x === cell.x && over.cell.y === cell.y) return
    cancelAnimationFrame(frame)
    // The program's own link is known only after xterm has seen the move.
    frame = requestAnimationFrame(() => { frame = 0; draw(cell) })
  }
  const swallow = (event) => { event.preventDefault(); event.stopPropagation() }
  const onDown = (event) => {
    pressed = null
    if (event.button || !held(event)) return
    const cell = cellAt(term, box, event)
    const address = cell && find(cell)
    if (!address) return
    swallow(event)
    pressed = { address, x: event.clientX, y: event.clientY }
  }
  const onUp = (event) => {
    if (!pressed || event.button) return
    swallow(event)
    const { address, x, y } = pressed
    pressed = null
    if (Math.hypot(event.clientX - x, event.clientY - y) < 5) onOpen(address)
  }
  const onKey = (event) => box.classList.toggle('hm-open-key', held(event))
  const onBlur = () => box.classList.remove('hm-open-key')
  // What stands there may be something else by now.
  const drawn = term.onRender(() => {
    if (!over || again) return
    again = setTimeout(() => { again = 0; if (over) draw(over.cell) }, 120)
  })
  const scrolled = term.onScroll(() => leave())
  box.addEventListener('mousemove', onMove, true)
  box.addEventListener('mouseleave', leave)
  box.addEventListener('mousedown', onDown, true)
  window.addEventListener('mouseup', onUp, true)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('keyup', onKey, true)
  window.addEventListener('blur', onBlur)
  return {
    dispose() {
      leave()
      clearTimeout(again)
      drawn.dispose()
      scrolled.dispose()
      box.removeEventListener('mousemove', onMove, true)
      box.removeEventListener('mouseleave', leave)
      box.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('mouseup', onUp, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      window.removeEventListener('blur', onBlur)
    }
  }
}
