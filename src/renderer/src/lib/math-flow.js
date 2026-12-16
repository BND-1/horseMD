// `$$` display math blocks, read the way Pandoc and GitHub read them (#191).
//
// remark-math's `mathFlow` (micromark-extension-math 3) is a code fence: the
// opening `$$` must stand alone and only a `$$` line closes the block.
// Formulas pasted from elsewhere often start and end on the content lines:
//
//   $$\begin{aligned}          $$r_{ij} = \begin{pmatrix}
//   a &= b \\                  1 & 2 \\
//   \end{aligned}$$            \end{pmatrix}$$
//
// There the text after the opening `$$` was the fence's info string (thrown
// away: KaTeX got `a &= b` without `\begin{aligned}` — "Expected 'EOF', got
// '&'"), `\end{aligned}$$` did not close, and the block ran on to the next
// `$$` line or the end of the document, taking the rest of the text with it.
//
// This construct replaces remark-math's by name (same tokens, so
// mdast-util-math still builds the `math` nodes):
//
// - `$$` alone on its line opens a block as before (blank lines allowed, an
//   unclosed block runs to the end of its container, as before).
// - `$$` followed by formula text opens a block only when a later line ends
//   the formula before any blank line; otherwise the line is ordinary text
//   (Pandoc: display math holds no blank line). A first line with any `$` in
//   it is left to the inline rules, as before (`$$x$$` is a one-line block
//   via remarkSingleLineDisplayMath).
// - A block ends at a line that is a `$` run at least as long as the opening
//   one (as before), or at a content line ending in such a run:
//   `\end{aligned}$$`. A `$` escaped by an odd number of backslashes is
//   formula text (`\$`).
//
// The formula is the text between the delimiters; the reprint keeps the
// authored spelling (patchCodeBlock in source-reprint/reprint.js).

import { mathText } from './math-text.js'

const DOLLAR = 36
const BACKSLASH = 92
const SPACE = 32
// micromark codes: -2 tab, -1 virtual space, -3/-4/-5 line endings, null EOF.
const lineEnding = (code) => code !== null && code < -2
const blank = (code) => code === -2 || code === -1 || code === SPACE

function spaces(effects, next, type, max) {
  const limit = max ? max - 1 : Infinity
  let size = 0
  return start
  function start(code) {
    if (blank(code)) {
      effects.enter(type)
      return inside(code)
    }
    return next(code)
  }
  function inside(code) {
    if (blank(code) && size++ < limit) {
      effects.consume(code)
      return inside
    }
    effects.exit(type)
    return next(code)
  }
}

const nonLazyContinuation = { partial: true, tokenize: tokenizeNonLazyContinuation }
function tokenizeNonLazyContinuation(effects, ok, nok) {
  const self = this
  return start
  function start(code) {
    if (code === null) return ok(code)
    effects.enter('lineEnding')
    effects.consume(code)
    effects.exit('lineEnding')
    return lineStart
  }
  function lineStart(code) {
    return self.parser.lazy[self.now().line] ? nok(code) : ok(code)
  }
}

function tokenizeMathFlow(effects, ok, nok) {
  const self = this
  const tail = self.events[self.events.length - 1]
  const initialSize = tail && tail[1].type === 'linePrefix' ? tail[2].sliceSerialize(tail[1], true).length : 0
  let sizeOpen = 0
  // Backslashes right before the current position (an odd count escapes `$`).
  let slashes = 0
  const closingRest = { partial: true, tokenize: tokenizeClosingRest }
  const closingLine = { partial: true, tokenize: tokenizeClosingLine }
  const closedLater = { partial: true, tokenize: tokenizeClosedLater }
  return start

  function start(code) {
    effects.enter('mathFlow')
    effects.enter('mathFlowFence')
    effects.enter('mathFlowFenceSequence')
    return sequenceOpen(code)
  }
  function sequenceOpen(code) {
    if (code === DOLLAR) {
      effects.consume(code)
      sizeOpen += 1
      return sequenceOpen
    }
    if (sizeOpen < 2) return nok(code)
    effects.exit('mathFlowFenceSequence')
    return spaces(effects, afterOpen, 'whitespace')(code)
  }
  function afterOpen(code) {
    if (code === null || lineEnding(code)) {
      effects.exit('mathFlowFence')
      if (self.interrupt) return ok(code)
      return effects.attempt(nonLazyContinuation, lineStart, after)(code)
    }
    // Formula text after the opening `$$`.
    return effects.check(closedLater, firstLine, nok)(code)
  }
  function firstLine(code) {
    effects.exit('mathFlowFence')
    if (self.interrupt) return ok(code)
    effects.enter('mathFlowValue')
    return firstLineText(code)
  }
  function firstLineText(code) {
    if (code === null || lineEnding(code)) {
      effects.exit('mathFlowValue')
      return effects.attempt(nonLazyContinuation, lineStart, after)(code)
    }
    effects.consume(code)
    return firstLineText
  }

  // ---- content lines ----
  function lineStart(code) {
    return effects.attempt(closingLine, after, contentStart)(code)
  }
  function contentStart(code) {
    return (initialSize ? spaces(effects, lineContent, 'linePrefix', initialSize + 1) : lineContent)(code)
  }
  function lineContent(code) {
    if (code === null) return after(code)
    if (lineEnding(code)) return effects.attempt(nonLazyContinuation, lineStart, after)(code)
    slashes = 0
    if (code === DOLLAR || blank(code)) return effects.check(closingRest, closeFence, startValue)(code)
    return startValue(code)
  }
  function startValue(code) {
    effects.enter('mathFlowValue')
    return valueChar(code)
  }
  function valueChar(code) {
    slashes = code === BACKSLASH ? slashes + 1 : 0
    effects.consume(code)
    return valueNext
  }
  function valueNext(code) {
    if (code === null || lineEnding(code)) {
      effects.exit('mathFlowValue')
      return lineContent(code)
    }
    if ((code === DOLLAR && slashes % 2 === 0) || blank(code)) {
      return effects.check(closingRest, closeAfterValue, valueChar)(code)
    }
    return valueChar(code)
  }
  function closeAfterValue(code) {
    effects.exit('mathFlowValue')
    return closeFence(code)
  }
  function closeFence(code) {
    effects.enter('mathFlowFence')
    return spaces(effects, closeSequenceStart, 'whitespace')(code)
  }
  function closeSequenceStart(code) {
    effects.enter('mathFlowFenceSequence')
    return closeSequence(code)
  }
  function closeSequence(code) {
    if (code === DOLLAR) {
      effects.consume(code)
      return closeSequence
    }
    effects.exit('mathFlowFenceSequence')
    return spaces(effects, closeEnd, 'whitespace')(code)
  }
  function closeEnd(code) {
    effects.exit('mathFlowFence')
    return after(code)
  }
  function after(code) {
    effects.exit('mathFlow')
    return ok(code)
  }

  // A closing line: up to 3 spaces, a `$` run ≥ the opening one, blanks
  // (remark-math's closing fence).
  function tokenizeClosingLine(effects, ok, nok) {
    let size = 0
    return spaces(effects, sequenceStart, 'linePrefix', self.parser.constructs.disable.null.includes('codeIndented') ? undefined : 4)
    function sequenceStart(code) {
      if (code !== DOLLAR) return nok(code)
      effects.enter('mathFlowFence')
      effects.enter('mathFlowFenceSequence')
      return sequence(code)
    }
    function sequence(code) {
      if (code === DOLLAR) {
        size += 1
        effects.consume(code)
        return sequence
      }
      if (size < sizeOpen) return nok(code)
      effects.exit('mathFlowFenceSequence')
      return spaces(effects, end, 'whitespace')(code)
    }
    function end(code) {
      if (code === null || lineEnding(code)) {
        effects.exit('mathFlowFence')
        return ok(code)
      }
      return nok(code)
    }
  }

  // The rest of the line is blanks, a `$` run ≥ the opening one, blanks.
  function tokenizeClosingRest(effects, ok, nok) {
    let size = 0
    return spaces(effects, sequenceStart, 'whitespace')
    function sequenceStart(code) {
      if (code !== DOLLAR) return nok(code)
      effects.enter('mathFlowFenceSequence')
      return sequence(code)
    }
    function sequence(code) {
      if (code === DOLLAR) {
        size += 1
        effects.consume(code)
        return sequence
      }
      if (size < sizeOpen) return nok(code)
      effects.exit('mathFlowFenceSequence')
      return spaces(effects, end, 'whitespace')(code)
    }
    function end(code) {
      return code === null || lineEnding(code) ? ok(code) : nok(code)
    }
  }

  // From the formula text after an opening `$$`: no `$` on this line, and
  // a later line (no lazy line, no blank line in between) ends with a `$`
  // run ≥ the opening one and holds no other such run.
  function tokenizeClosedLater(effects, ok, nok) {
    const look = this
    let content = false
    let run = 0
    let inRun = false
    let inner = false
    let escapes = 0
    return first
    function first(code) {
      if (code === null || code === DOLLAR) return nok(code)
      if (lineEnding(code)) return lineBreak(code)
      effects.consume(code)
      return first
    }
    function lineBreak(code) {
      effects.enter('lineEnding')
      effects.consume(code)
      effects.exit('lineEnding')
      return nextLine
    }
    function nextLine(code) {
      if (look.parser.lazy[look.now().line]) return nok(code)
      content = false
      run = 0
      inRun = false
      inner = false
      escapes = 0
      return line(code)
    }
    function line(code) {
      if (code === null || lineEnding(code)) {
        if (!content || inner) return nok(code)
        if (run >= sizeOpen) return ok(code)
        if (code === null) return nok(code)
        return lineBreak(code)
      }
      if (blank(code)) {
        inRun = false
        escapes = 0
      } else {
        content = true
        if (code === DOLLAR && (inRun || escapes % 2 === 0)) {
          // A new run after a long one: the long one was not at the end.
          if (!inRun && run >= sizeOpen) inner = true
          run = inRun ? run + 1 : 1
          inRun = true
          escapes = 0
        } else {
          if (run >= sizeOpen) inner = true
          run = 0
          inRun = false
          escapes = code === BACKSLASH ? escapes + 1 : 0
        }
      }
      effects.consume(code)
      return line
    }
  }
}

export const mathFlow = { name: 'hmMathFlow', tokenize: tokenizeMathFlow, concrete: true }

// The micromark extension: remark-math's `mathFlow` and `mathText` off by
// name, ours on `$` (inline: math-text.js, `$a$$b$` is two formulas).
// Needs remark-math (or mdast-util-math) for the nodes.
export const mathFlowSyntax = {
  flow: { [DOLLAR]: mathFlow },
  text: { [DOLLAR]: mathText },
  disable: { null: ['mathFlow', 'mathText'] }
}

// remark plugin: registers the syntax (with remark-math in the processor).
export function remarkMathFlow() {
  const data = this.data()
  const list = data.micromarkExtensions || (data.micromarkExtensions = [])
  if (!list.includes(mathFlowSyntax)) list.push(mathFlowSyntax)
}

// ---------------------------------------------------------------------------
// The same rules for line-based scanners and the reprint.

// Where the `$` run that ends `line` starts, when it closes a block opened
// by `size` dollars (blanks may follow it); -1 otherwise. A `$` escaped by an
// odd number of backslashes is formula text.
export function mathCloseIndex(line, size = 2) {
  const text = String(line || '').replace(/[ \t]+$/, '')
  let start = text.length
  while (start > 0 && text[start - 1] === '$') start -= 1
  let slashes = 0
  for (let at = start - 1; at >= 0 && text[at] === '\\'; at -= 1) slashes += 1
  if (slashes % 2) start += 1
  return text.length - start >= size ? start : -1
}

// A `$` run of at least `size` (unescaped) that is not at the end of the
// line: such a line cannot end a block opened on a content line.
export function hasInnerMathRun(line, size = 2) {
  const text = String(line || '').replace(/[ \t]+$/, '')
  const end = mathCloseIndex(text, size)
  const body = end < 0 ? text : text.slice(0, end)
  let run = 0
  let slashes = 0
  for (const char of body) {
    if (char === '$' && (run || slashes % 2 === 0)) {
      run += 1
      if (run >= size) return true
      slashes = 0
      continue
    }
    run = 0
    slashes = char === '\\' ? slashes + 1 : 0
  }
  return false
}

// Every opening line in `lines` (container prefixes removed) that starts a
// `$$` block, with the line that ends it: [{ open, close, size }] (close =
// lines.length when it runs to the end). Inline-opened openers that do not
// close before a blank line are no blocks. For scanners that skip math.
export function mathBlockLines(lines) {
  const blocks = []
  for (let at = 0; at < lines.length; at += 1) {
    const open = mathOpenLine(lines[at])
    if (!open || (open.text && !inlineOpenedMathCloses(lines, at, open.size))) continue
    let close = at + 1
    while (close < lines.length && mathCloseIndex(lines[close], open.size) < 0) close += 1
    blocks.push({ open: at, close, size: open.size })
    at = close
  }
  return blocks
}

// An opening line: `$$` (or more) at up to 3 spaces, then nothing or formula
// text without `$`. `{ size, text }` (text '' for a bare opener), else null.
export function mathOpenLine(line) {
  const match = /^ {0,3}(\${2,})[ \t]*([^$\r\n]*)$/.exec(String(line || ''))
  return match ? { size: match[1].length, text: match[2].replace(/[ \t]+$/, '') } : null
}

// Does a block opened on `lines[index]` with formula text close in time?
// `lines` are the following lines (container prefixes removed by the
// caller); a blank line or the end first means it is not a block.
export function inlineOpenedMathCloses(lines, index, size) {
  for (let at = index + 1; at < lines.length; at += 1) {
    const text = lines[at]
    if (!String(text || '').trim()) return false
    if (hasInnerMathRun(text, size)) return false
    if (mathCloseIndex(text, size) >= 0) return true
  }
  return false
}
