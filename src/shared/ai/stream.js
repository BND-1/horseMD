// Reading a streamed answer. Pure: no network, no DOM.

// Server-sent events → the text of each event's `data:` lines. push() takes
// decoded text in pieces of any size and returns the finished events.
export function createSseReader() {
  let buffer = ''
  let data = []
  const takeLine = (line, out) => {
    if (line === '') {
      if (data.length) out.push(data.join('\n'))
      data = []
    } else if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5))
  }
  return {
    push(text) {
      buffer += text
      const out = []
      // A lone \r at the end may be the first half of \r\n: wait for more.
      let match
      while ((match = /\r\n|\n|\r(?!$)/.exec(buffer))) {
        takeLine(buffer.slice(0, match.index), out)
        buffer = buffer.slice(match.index + match[0].length)
      }
      return out
    },
    end() {
      const out = []
      if (buffer) takeLine(buffer.replace(/\r$/, ''), out)
      buffer = ''
      takeLine('', out)
      return out
    }
  }
}

// Reasoning models behind an OpenAI-compatible address put their thinking in
// the answer as <think>…</think> at its start. push() returns the answer only;
// `thinking` says whether it is inside the block now, takeThought() gives what
// the block held since the last call.
export function createThinkFilter() {
  const OPEN = '<think>'
  const CLOSE = '</think>'
  let state = 'start'
  let held = ''
  let thought = ''
  return {
    takeThought() {
      const out = thought
      thought = ''
      return out
    },
    get thinking() { return state === 'inside' },
    push(text) {
      if (state === 'answer') return text
      if (state === 'after') {
        const out = text.replace(/^\s+/, '')
        if (out) state = 'answer'
        return out
      }
      held += text
      if (state === 'start') {
        const lead = held.trimStart()
        if (lead.startsWith(OPEN)) {
          state = 'inside'
          held = lead.slice(OPEN.length)
        } else if (OPEN.startsWith(lead)) return ''
        else {
          state = 'answer'
          const out = held
          held = ''
          return out
        }
      }
      const at = held.indexOf(CLOSE)
      if (at < 0) {
        thought += held.slice(0, -(CLOSE.length - 1))
        held = held.slice(-(CLOSE.length - 1))
        return ''
      }
      thought += held.slice(0, at)
      const out = held.slice(at + CLOSE.length).replace(/^\s+/, '')
      held = ''
      // Blank lines after the block may still be coming.
      state = out ? 'answer' : 'after'
      return out
    },
    end() {
      const out = state === 'start' ? held : ''
      held = ''
      return out
    }
  }
}
