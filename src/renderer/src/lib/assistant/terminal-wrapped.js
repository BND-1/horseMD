// A path or a URL on several rows, whole. An Agent breaks its lines itself
// (xterm sees rows, not one long line) and a double click there copies the
// clicked row only — Claude Code does so in every terminal (user 2026-12-27).
//
// `rows`: the screen, per row one string per cell ('' = the second half of a
// wide character).
const BORDER = /^[\u2500-\u259f]$/
export const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/
export const STARTS = /^(?:https?:\/\/|file:\/\/|~?\/|\.{1,2}\/|[A-Za-z]:[\\/])/
// Another one begins here. A row may also be cut right before a `/`.
export const ANOTHER = /^(?:https?:\/\/|file:\/\/|~\/|\.{1,2}\/|[A-Za-z]:[\\/]|\/(?:Users|Volumes|Applications|Library|System|private|home|root|tmp|var|opt|etc|usr|mnt)(?:\/|$))/
export const BEFORE = /[(（「『“‘《【<"'`[:：,，。;；、]/
export const AFTER = /[，。；：、！？>"'`|]/
const PAIRS = { '）': '（', '」': '「', '』': '『', '”': '“', '’': '‘', '》': '《', '】': '【', ')': '(', ']': '[' }
const LOOKS = /^(?:https?:\/\/|file:\/\/)|[\p{L}\p{N}_)）.~-][\\/][\p{L}\p{N}_(（.-]|^[~.]{0,2}\/[\p{L}\p{N}_.]/u
const MARKER = /^(?:[-*+>•●○⏺⎿❯]|\d+[.)、])$/
export const EXTENSION = /\.[A-Za-z][A-Za-z0-9]{0,6}$/
// The program's own margin at the right.
const MARGIN = 3

export const filled = (cell) => cell !== ' ' && cell !== undefined

// The words' area a cell is in: between two lines that go on in the next row
// (herdr's sidebar and panes, a table's columns).
export function area(rows, y, x) {
  const line = (at, row) => BORDER.test(rows[row]?.[at] || '')
  const goesOn = (at) => line(at, y) && (line(at, y - 1) || line(at, y + 1))
  let from = x
  while (from > 0 && !goesOn(from - 1)) from -= 1
  let to = x
  while (to < rows[y].length - 1 && !goesOn(to + 1)) to += 1
  return { from, to }
}
// The first and the last word of a row there; null: an empty row.
export function ends(row, { from, to }) {
  let a = from
  while (a <= to && !filled(row[a])) a += 1
  if (a > to) return null
  let b = to
  while (!filled(row[b])) b -= 1
  let first = a
  while (first < b && filled(row[first + 1])) first += 1
  let last = b
  while (last > a && filled(row[last - 1])) last -= 1
  const text = (start, end) => row.slice(start, end + 1).join('')
  return { a, b, goesOn: row.goesOn === true, first: { from: a, to: first, text: text(a, first) }, last: { from: last, to: b, text: text(last, b) } }
}
// Is the word at the end of `upper` cut there and goes on in `lower`? Only when
// what follows had no room left.
export function broken(upper, lower, { to }) {
  // One line of the program that the terminal broke itself.
  if (upper && lower?.goesOn && to - upper.b < 2) return true
  if (!upper || !lower || lower.a < upper.a || lower.a > upper.a + 4 || MARKER.test(lower.first.text) || ANOTHER.test(lower.first.text)) return false
  const { text } = lower.first
  const piece = WIDE.test(text[0]) ? 2 : (/^\/?[A-Za-z0-9_.]*[^A-Za-z0-9_.]?/.exec(text)[0].length || 1)
  return to - upper.b < piece + MARGIN
}

// What the program copied (`copied`) and the click (cell x, y) → null, or
//   text      the whole path / URL, as far as it can be told from the screen
//   others    other readings of it, for asking which one exists
//   cells     where the other rows' parts are [{ y, from, to }]
export function wholeOf(rows, x, y, copied, link = '') {
  if (!copied || /\s/.test(copied) || !rows[y]) return null
  const space = area(rows, y, x)
  const at = (row) => (rows[row] ? ends(rows[row], space) : null)
  const row = at(y)
  if (!row || x < row.a || x > row.b) return null
  const cells = []
  let before = ''
  if (x <= row.first.to && row.first.text.startsWith(copied)) {
    for (let lower = row, up = y - 1; ; up -= 1) {
      const upper = at(up)
      if (!broken(upper, lower, space)) break
      before = upper.last.text + before
      cells.push({ y: up, from: upper.last.from, to: upper.last.to })
      if (upper.last.from !== upper.a) break
      lower = upper
    }
  }
  before = before.slice(startOf(before))
  // One word of a path (a program that stops at `/`) stays that word.
  if (!LOOKS.test(before + copied)) return null
  let after = ''
  const endsAt = [copied.length + before.length]
  if (x >= row.last.from && row.last.text.endsWith(copied)) {
    for (let upper = row, down = y + 1; ; down += 1) {
      const lower = at(down)
      if (!broken(upper, lower, space)) break
      const stop = endOf(before + copied + after, lower.first.text)
      const part = lower.first.text.slice(0, stop)
      if (part) cells.push({ y: down, from: lower.first.from, to: lower.first.from + width(part) - 1 })
      after += part
      endsAt.push(before.length + copied.length + after.length)
      if (part !== lower.first.text || lower.first.to !== lower.b) break
      upper = lower
    }
  }
  if (!cells.length) return null
  const full = tidy(before + copied + after)
  // A program that marks its links says the address itself.
  if (link && link.includes(copied)) return { text: link, others: [], cells }
  const readings = [full]
  // …/index.html里: the file's name ends before the Chinese.
  const name = /^(.*[\\/][^\\/]*?\.[A-Za-z][A-Za-z0-9]{0,6})(?=[^\x00-\x7f][^\\/]*$)/.exec(full)
  if (name) readings.push(name[1])
  for (const end of endsAt.slice(0, -1).reverse()) readings.push(tidy((before + copied + after).slice(0, end)))
  const all = [...new Set(readings)]
  // Ended with the row by chance: …/notes.md and the next word under it.
  const complete = !/^https?:/.test(full) && all.slice(1).reverse().find((text) => EXTENSION.test(text) && !/^[\\/:#?&=%-]/.test(full.slice(text.length)))
  const text = complete || full
  return { text, others: all.filter((other) => other !== text), cells }
}
// Where the path starts in `text`: 见（/Users/…
function startOf(text) {
  for (let i = 0; i < text.length; i += 1) if ((!i || BEFORE.test(text[i - 1])) && STARTS.test(text.slice(i))) return i
  let i = 0
  while (i < text.length && BEFORE.test(text[i])) i += 1
  return i
}
// Where it ends in `text`, which goes on after `head`. A bracket belongs to a
// name that opened it: 第1集（改）/剧本.md
export function endOf(head, text) {
  for (let i = 0; i < text.length; i += 1) {
    if (AFTER.test(text[i])) return i
    const open = PAIRS[text[i]]
    const so = open && head + text.slice(0, i)
    if (open && so.split(open).length <= so.split(text[i]).length) return i
  }
  return text.length
}
const width = (text) => [...text].reduce((sum, char) => sum + (WIDE.test(char) ? 2 : 1), 0)
export const tidy = (text) => text.replace(/[.,;:!?]+$/, '')

// Which reading there is on a disk (`found`, '' = none of them, or not known).
// A folder that is there proves nothing against a file in it that is not.
export function chosen(plan, found) {
  if (!found || found === plan.text) return plan.text
  return found.length < plan.text.length && /[\\/]$/.test(found) && /^[\x21-\x7e]/.test(plan.text.slice(found.length)) ? plan.text : found
}

// The screen as `rows`; `near`: only these rows around it are read.
export function screenRows(term, near = null, around = 8) {
  const buffer = term.buffer.active
  return Array.from({ length: term.rows }, (_, y) => {
    if (near !== null && Math.abs(y - near) > around) return []
    const line = buffer.getLine(buffer.viewportY + y)
    const row = Array.from({ length: term.cols }, (_, x) => {
      const cell = line?.getCell(x)
      return !cell ? ' ' : cell.getWidth() ? cell.getChars() || ' ' : ''
    })
    row.goesOn = line?.isWrapped === true
    return row
  })
}
// The cell under the pointer.
export function cellAt(term, box, event) {
  const screen = box.querySelector('.xterm-screen')?.getBoundingClientRect()
  if (!screen?.width) return null
  const x = Math.floor((event.clientX - screen.left) / screen.width * term.cols)
  const y = Math.floor((event.clientY - screen.top) / screen.height * term.rows)
  return x >= 0 && y >= 0 && x < term.cols && y < term.rows ? { x, y } : null
}

// Watches the double clicks of a terminal. `whole(text)`: what was copied at
// the last one → the plan above or null.
export function wrappedCopies(term, box, { link = () => '' } = {}) {
  let press = null
  const onDown = (event) => {
    if (event.button || event.detail < 2) { press = null; return }
    const cell = cellAt(term, box, event)
    if (cell) press = { ...cell, at: Date.now(), rows: screenRows(term), link: link() }
  }
  box.addEventListener('mousedown', onDown, true)
  return {
    whole: (text, within = Infinity) => (press && Date.now() - press.at < within ? wholeOf(press.rows, press.x, press.y, text, press.link) : null),
    dispose: () => box.removeEventListener('mousedown', onDown, true)
  }
}
