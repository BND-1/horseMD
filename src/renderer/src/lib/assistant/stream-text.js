// An answer while it is still being written (docs/ai-and-agent-prd.md §5.6).
// Pure text → text.

// Marks inside one piece of text.
function settleInline(text) {
  let rest = text
  // Code first: symbols inside it are text.
  const ticks = rest.replace(/``+/g, '').split('`').length - 1
  let code = ''
  if (ticks % 2) {
    const open = rest.lastIndexOf('`')
    code = rest.slice(open + 1)
    rest = rest.slice(0, open)
    code = code ? `\`${code}\`` : ''
  } else {
    rest = rest
      .replace(/!\[[^\]\n]*(?:\](?:\([^)\n]*)?)?$/, '')
      .replace(/\[([^\]\n]*)(?:\](?:\([^)\n]*)?)?$/, '$1')
  }
  const plain = () => rest.replace(/`[^`\n]*`/g, (match) => ' '.repeat(match.length))
  const close = (mark, open) => {
    if (code) return open ? mark : ''
    if (!open) return ''
    if (rest.endsWith(mark)) { rest = rest.slice(0, -mark.length); return '' }
    const blanks = /\s*$/.exec(rest)[0]
    rest = rest.slice(0, rest.length - blanks.length)
    return mark
  }
  // Half of a closing mark; one that closes something is put back below.
  if (!code) rest = rest.replace(/(^|[^*])\*$/, '$1').replace(/(^|[^~])~$/, '$1')
  const odd = (mark) => (plain().split(mark).length - 1) % 2 === 1
  const single = /(?:^|[^*\w])\*(?![\s*])[^*\n]*$/.test(plain().replaceAll('**', '  '))
  let end = ''
  if (single) end += close('*', true)
  const bold = close('**', odd('**'))
  const strike = close('~~', odd('~~'))
  end += bold + strike
  return rest + code + end
}

// What to draw of an unfinished answer: Markdown that is only half there must
// not flash as symbols and change its shape a moment later. Open **bold**,
// `code` … are closed, a half link shows its words, a table waits for its
// second line, a line that is only a marker waits for its text.
export function settleMarkdown(text) {
  const fences = text.match(/^ {0,3}(?:```|~~~)/gm)?.length || 0
  if (fences % 2) return text.replace(/\n {0,3}[`~]{1,2}$/, '')
  const start = text.lastIndexOf('\n\n') + 1
  const head = text.slice(0, start)
  const tail = text.slice(start)

  const lines = tail.split('\n')
  const table = lines.findIndex((line) => /^\s*\|/.test(line))
  if (table >= 0) {
    const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').length
    const rule = lines[table + 1]
    const ready = rule !== undefined && lines.length > table + 2 && /^[\s:|-]+$/.test(rule) && cells(rule) === cells(lines[table])
    if (!ready && /^\s*[|:\s-]*$/.test(rule ?? '')) return head + lines.slice(0, table).join('\n')
    const cell = text.lastIndexOf('|') + 1
    return text.slice(0, cell) + settleInline(text.slice(cell))
  }

  const at = tail.lastIndexOf('\n') + 1
  const line = tail.slice(at)
  if (/^\s*(?:#{1,6}|[-*+](?:\s+\[[ xX]?\]?)?|\d{1,3}[.)]?|>|[-*_`~|]{1,3})\s*$/.test(line)) return head + tail.slice(0, at).replace(/\n$/, '')

  return head + settleInline(tail)
}

const LIST = /^(?:[-*+]|\d{1,9}[.)])\s/

// The answer in pieces that no longer change once the next one has begun, so
// a long answer is not read again from its start for every new word.
export function splitBlocks(text) {
  if (/^ {0,3}\[[^\]\n]+\]:\s/m.test(text)) return [text] // link definitions reach everywhere
  const blocks = []
  let block = []
  let fence = null
  let blank = false
  for (const line of text.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (!fence && line.trim() === '') { blank = true; if (block.length) block.push(line); continue }
    if (!fence && blank && block.length && !/^\s/.test(line) && !(LIST.test(line) && LIST.test(block[0]))) {
      blocks.push(block.join('\n').trimEnd())
      block = []
    }
    blank = false
    if (mark) {
      if (!fence) fence = mark
      else if (mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length)) fence = null
    }
    block.push(line)
  }
  if (block.length) blocks.push(fence ? block.join('\n') : block.join('\n').trimEnd())
  return blocks
}

// How far the drawn text moves on in one step: it follows what has arrived
// with a short delay, so uneven parts from the service come out evenly.
export function nextLength(text, shown, finished) {
  const left = text.length - shown
  if (left <= 0) return text.length
  let next = shown + Math.max(1, Math.ceil(left * (finished ? 0.3 : 0.14)))
  if (/[\uDC00-\uDFFF]/.test(text[next] || '')) next += 1
  return Math.min(next, text.length)
}
