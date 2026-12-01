// LaTeX math delimiters `\( … \)` and `\[ … \]` (#124; Typora 1.11 parity:
// an option in its preferences, off by default). ChatGPT, DeepSeek and other
// AI tools write formulas this way; with the option off they read as escaped
// brackets — `\(x^2\)` showed `(x^2)`.
//
// Settings › 编辑器 › Markdown 语法 › LaTeX 公式写法 (`markdownLatexDelimiters`,
// default OFF). The micromark constructs below produce exactly the tokens of
// remark-math's `$` math (`mathText`, `mathFlow`), so the editor, the reprint
// engine, export and the checks see the same `inlineMath` / `math` nodes as
// for `$x$` / `$$`. Only the source bytes differ; the reprint keeps them.
//
//   \( x \)     inline math, inside a paragraph (one line or several).
//   \[          display math on its own lines (a fence: content is raw LaTeX
//   x           until a line that is `\]`; it can interrupt a paragraph, like
//   \]          a `$$` block).
//   \[ x \]     display math alone on one line.
//
// `\[` is a block only (Typora's table lists it under block math). Inside a
// paragraph it stays an escaped bracket: the serializer writes every literal
// `[` as `\[` and a `]` inside link text as `\]`, so reading `\[…\]` inline
// would turn link text into a formula on the next save. For the same reason
// the serializer writes a `[` that is alone on its line as `&#91;`
// (`escapeLoneOpenBracketLines`): `\[` there would open a block.
//
// With the option off every construct declines at once: nothing changes.

let enabled = false
let generation = 0

export function setLatexDelimitersEnabled(value) {
  const next = value === true
  if (next !== enabled) {
    enabled = next
    generation += 1
  }
}
export const latexDelimitersEnabled = () => enabled
// Bumped on every change, for caches keyed by text only.
export const latexDelimitersGeneration = () => generation

const BACKSLASH = 92
const LEFT_PAREN = 40
const RIGHT_PAREN = 41
const LEFT_BRACKET = 91
const RIGHT_BRACKET = 93
const SPACE = 32
// micromark codes: -2 tab, -1 virtual space, -3/-4/-5 line endings, null EOF.
const lineEnding = (code) => code !== null && code < -2
const blank = (code) => code === -2 || code === -1 || code === SPACE

// ---------------------------------------------------------------------------
// Inline `\( … \)`: the tokens of remark-math's `$x$`. A backslash and the
// character after it are one unit of formula text (MathJax reads `\\)` as a
// LaTeX line break followed by `)`), so only an unpaired `\)` closes. An
// empty formula (`\(\)`, `\( \)`) is not math.

function tokenizeParenMath(effects, ok, nok) {
  let hasData = false
  let token
  return start

  function start(code) {
    if (!enabled) return nok(code)
    effects.enter('mathText')
    effects.enter('mathTextSequence')
    effects.consume(code)
    return openParen
  }
  function openParen(code) {
    if (code !== LEFT_PAREN) return nok(code)
    effects.consume(code)
    effects.exit('mathTextSequence')
    return between
  }
  function between(code) {
    if (code === null) return nok(code)
    if (code === BACKSLASH) {
      token = effects.enter('mathTextSequence')
      effects.consume(code)
      return maybeClose
    }
    if (code === SPACE) {
      effects.enter('space')
      effects.consume(code)
      effects.exit('space')
      return between
    }
    if (lineEnding(code)) {
      effects.enter('lineEnding')
      effects.consume(code)
      effects.exit('lineEnding')
      return between
    }
    effects.enter('mathTextData')
    hasData = true
    return data(code)
  }
  function maybeClose(code) {
    if (code === RIGHT_PAREN) {
      if (!hasData) return nok(code)
      effects.consume(code)
      effects.exit('mathTextSequence')
      effects.exit('mathText')
      return ok
    }
    // Not a closing `\)`: the backslash (and the character it pairs with)
    // is formula text.
    token.type = 'mathTextData'
    hasData = true
    if (code === null || code === SPACE || lineEnding(code)) {
      effects.exit('mathTextData')
      return between(code)
    }
    effects.consume(code)
    return data
  }
  function data(code) {
    if (code === null || code === SPACE || code === BACKSLASH || lineEnding(code)) {
      effects.exit('mathTextData')
      return between(code)
    }
    effects.consume(code)
    return data
  }
}

// remark-math's resolver for `$x$` (micromark-extension-math 3.1.0,
// math-text.js, MIT): one padding space each side is not content when both
// ends have one, and runs of data / spaces become one data token.
function resolveMathText(events) {
  let tailExitIndex = events.length - 4
  let headEnterIndex = 3
  let index
  let enter
  if (
    (events[headEnterIndex][1].type === 'lineEnding' || events[headEnterIndex][1].type === 'space') &&
    (events[tailExitIndex][1].type === 'lineEnding' || events[tailExitIndex][1].type === 'space')
  ) {
    index = headEnterIndex
    while (++index < tailExitIndex) {
      if (events[index][1].type === 'mathTextData') {
        events[tailExitIndex][1].type = 'mathTextPadding'
        events[headEnterIndex][1].type = 'mathTextPadding'
        headEnterIndex += 2
        tailExitIndex -= 2
        break
      }
    }
  }
  index = headEnterIndex - 1
  tailExitIndex++
  while (++index <= tailExitIndex) {
    if (enter === undefined) {
      if (index !== tailExitIndex && events[index][1].type !== 'lineEnding') enter = index
    } else if (index === tailExitIndex || events[index][1].type === 'lineEnding') {
      events[enter][1].type = 'mathTextData'
      if (index !== enter + 2) {
        events[enter][1].end = events[index - 1][1].end
        events.splice(enter + 2, index - enter - 2)
        tailExitIndex -= index - enter - 2
        index = enter + 2
      }
      enter = undefined
    }
  }
  return events
}

const parenMathText = { name: 'latexParenMath', tokenize: tokenizeParenMath, resolve: resolveMathText }

// ---------------------------------------------------------------------------
// Block `\[ … \]`: the tokens of remark-math's `$$` block (math-flow.js).

// Up to `max - 1` blanks as one token of `type` (micromark-factory-space).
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

// `\]`, blanks, then the line end — the rest of a one-line block.
const closeOnThisLine = { partial: true, tokenize: tokenizeCloseOnThisLine }
function tokenizeCloseOnThisLine(effects, ok, nok) {
  return spaces(effects, backslash, 'whitespace')
  function backslash(code) {
    if (code !== BACKSLASH) return nok(code)
    effects.consume(code)
    return bracket
  }
  function bracket(code) {
    if (code !== RIGHT_BRACKET) return nok(code)
    effects.consume(code)
    return spaces(effects, end, 'whitespace')
  }
  function end(code) {
    return code === null || lineEnding(code) ? ok(code) : nok(code)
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

function tokenizeBracketMathFlow(effects, ok, nok) {
  const self = this
  const tail = self.events[self.events.length - 1]
  const initialSize = tail && tail[1].type === 'linePrefix' ? tail[2].sliceSerialize(tail[1], true).length : 0
  let oneLineData = false
  return start

  function start(code) {
    if (!enabled) return nok(code)
    effects.enter('mathFlow')
    effects.enter('mathFlowFence')
    effects.enter('mathFlowFenceSequence')
    effects.consume(code)
    return openBracket
  }
  function openBracket(code) {
    if (code !== LEFT_BRACKET) return nok(code)
    effects.consume(code)
    effects.exit('mathFlowFenceSequence')
    return spaces(effects, afterOpen, 'whitespace')
  }
  function afterOpen(code) {
    effects.exit('mathFlowFence')
    if (code === null || lineEnding(code)) {
      if (self.interrupt) return ok(code)
      return effects.attempt(nonLazyContinuation, beforeNonLazyContinuation, after)(code)
    }
    // `\[ x \]` on one line.
    effects.enter('mathFlowValue')
    return oneLine(code)
  }

  // ---- one line ----
  function oneLine(code) {
    if (code === null || lineEnding(code)) return nok(code)
    if (code === BACKSLASH || blank(code)) {
      return effects.check(closeOnThisLine, oneLineClose, oneLineText)(code)
    }
    oneLineData = true
    effects.consume(code)
    return oneLine
  }
  function oneLineText(code) {
    oneLineData = true
    effects.consume(code)
    // A backslash and the character after it are one unit (`\\]` is a
    // LaTeX line break and a `]`).
    return code === BACKSLASH ? oneLinePair : oneLine
  }
  function oneLinePair(code) {
    if (code === null || lineEnding(code)) return nok(code)
    effects.consume(code)
    return oneLine
  }
  function oneLineClose(code) {
    if (!oneLineData) return nok(code)
    effects.exit('mathFlowValue')
    effects.enter('mathFlowFence')
    return spaces(effects, oneLineCloseBackslash, 'whitespace')(code)
  }
  function oneLineCloseBackslash(code) {
    effects.enter('mathFlowFenceSequence')
    effects.consume(code)
    return oneLineCloseBracket
  }
  function oneLineCloseBracket(code) {
    effects.consume(code)
    effects.exit('mathFlowFenceSequence')
    return spaces(effects, oneLineEnd, 'whitespace')
  }
  function oneLineEnd(code) {
    effects.exit('mathFlowFence')
    if (self.interrupt) return ok(code)
    return after(code)
  }

  // ---- several lines (math-flow.js) ----
  function beforeNonLazyContinuation(code) {
    return effects.attempt({ tokenize: tokenizeClosingFence, partial: true }, after, contentStart)(code)
  }
  function contentStart(code) {
    return (initialSize ? spaces(effects, beforeContentChunk, 'linePrefix', initialSize + 1) : beforeContentChunk)(code)
  }
  function beforeContentChunk(code) {
    if (code === null) return after(code)
    if (lineEnding(code)) return effects.attempt(nonLazyContinuation, beforeNonLazyContinuation, after)(code)
    effects.enter('mathFlowValue')
    return contentChunk(code)
  }
  function contentChunk(code) {
    if (code === null || lineEnding(code)) {
      effects.exit('mathFlowValue')
      return beforeContentChunk(code)
    }
    effects.consume(code)
    return contentChunk
  }
  function after(code) {
    effects.exit('mathFlow')
    return ok(code)
  }

  function tokenizeClosingFence(effects, ok, nok) {
    return spaces(effects, beforeSequence, 'linePrefix', 4)
    function beforeSequence(code) {
      if (code !== BACKSLASH) return nok(code)
      effects.enter('mathFlowFence')
      effects.enter('mathFlowFenceSequence')
      effects.consume(code)
      return bracket
    }
    function bracket(code) {
      if (code !== RIGHT_BRACKET) return nok(code)
      effects.consume(code)
      effects.exit('mathFlowFenceSequence')
      return spaces(effects, end, 'whitespace')
    }
    function end(code) {
      if (code === null || lineEnding(code)) {
        effects.exit('mathFlowFence')
        return ok(code)
      }
      return nok(code)
    }
  }
}

const bracketMathFlow = { name: 'latexBracketMath', tokenize: tokenizeBracketMathFlow, concrete: true }

// The micromark extension (with remark-math's mdast-util-math, which builds
// the nodes from these tokens).
export const latexDelimitersSyntax = {
  text: { [BACKSLASH]: parenMathText },
  flow: { [BACKSLASH]: bracketMathFlow }
}

// remark plugin: registers the syntax; the math nodes come from remark-math.
export function remarkLatexDelimiters() {
  const data = this.data()
  const list = data.micromarkExtensions || (data.micromarkExtensions = [])
  if (!list.includes(latexDelimitersSyntax)) list.push(latexDelimitersSyntax)
}

// ---------------------------------------------------------------------------
// Source spelling helpers (reprint, serializer).

// A math node's source starts with one of the delimiters.
export const isLatexInlineSpelling = (raw) => /^\\\(/.test(raw) && /\\\)$/.test(raw)
export const LATEX_BLOCK_OPEN_LINE = /^[ \t]*\\\[[ \t]*$/
export const LATEX_BLOCK_CLOSE_LINE = /^[ \t]*\\\][ \t]*$/

// The serializer writes a literal `[` as `\[`. A `[` alone on its line (a
// paragraph of `[` / JSON-like lines) would then open a `\[` block with the
// option on: written `&#91;` instead (reads back as `[`). `lines` maps only
// Markdown lines (not fenced code / math content).
const LONE_ESCAPED_BRACKET = /^((?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)*)\\\[([ \t]*)$/
export function escapeLoneOpenBracketLine(line) {
  if (!enabled || !line.includes('\\[')) return line
  return line.replace(LONE_ESCAPED_BRACKET, '$1&#91;$2')
}
