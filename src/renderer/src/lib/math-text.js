// Inline `$x$` math, with two formulas side by side read as two (2026-12-15).
//
// remark-math's `mathText` (micromark-extension-math 3.1.0) reads a `$` run
// as one delimiter, like a code span's backticks: in `$x^2$$y$` the `$$` is
// not a closer of the one-dollar formula, so the line was ONE formula,
// `x^2$$y`. TeX and Pandoc (markdown and gfm+tex_math_dollars, checked with
// 3.12.1) read two formulas there. In the editor, a formula typed right after
// another one is two `math_inline` nodes, written `$x^2$$y$` — which read back
// as one, so every save after it ended in「富文本与源码不一致」(Windows fuzz,
// footnote fixture seed 305; 0.14.15 too).
//
// The same tokenizer, with one change. A formula opened by n dollars that
// meets a LONGER run ends at its first n dollars when the rest of the run
// opens the next formula (checked ahead; micromark then reads it right where
// this one ended): `$x^2$$y$`, `$$x$$$y$`. When a blank stands before the
// run, the next formula must also start with a non-blank (Pandoc: an opening
// `$` has a non-space on its right, a closing one on its left), so text keeps
// its old reading: `$a $$ b$` is one formula, `$5 和 $$10` stays text. A run
// that opens nothing is formula text, as before.
//
// The writer spells a value holding `$` with a run longer than any of its own
// (remark-table-math-pipes.js `inlineMathStringifyHandler`), so no run inside
// a written formula ever ends it. Not writable: two formulas side by side
// where the first ends in a blank (or is padded: its value starts or ends with
// `$`) and the second is padded too.
//
// Registered with remark-math's construct switched off by name, in
// `mathFlowSyntax` (math-flow.js), which every parser of ours already uses.
import { math } from 'micromark-extension-math'

const DOLLAR = 36
const SPACE = 32
// micromark codes: -5 / -4 / -3 line endings, null end of input.
const lineEnding = (code) => code !== null && code < -2
const blank = (code) => code === SPACE || lineEnding(code)

const remarkMathText = math().text[DOLLAR]

// `tight`: the formula's first character after its opening run is not blank.
function tokenizeFormula(effects, ok, nok, tight) {
  let sizeOpen = 0
  let size = 0
  let token
  let afterBlank = false

  return start

  function start(code) {
    effects.enter('mathText')
    effects.enter('mathTextSequence')
    return sequenceOpen(code)
  }

  function sequenceOpen(code) {
    if (code === DOLLAR) {
      effects.consume(code)
      sizeOpen += 1
      return sequenceOpen
    }
    if (tight && (code === null || blank(code))) return nok(code)
    effects.exit('mathTextSequence')
    return between(code)
  }

  function between(code) {
    if (code === null) return nok(code)
    if (code === DOLLAR) {
      token = effects.enter('mathTextSequence')
      size = 0
      return sequenceClose(code)
    }
    // Tabs are data, as in remark-math.
    if (code === SPACE) {
      effects.enter('space')
      effects.consume(code)
      effects.exit('space')
      afterBlank = true
      return between
    }
    if (lineEnding(code)) {
      effects.enter('lineEnding')
      effects.consume(code)
      effects.exit('lineEnding')
      afterBlank = true
      return between
    }
    effects.enter('mathTextData')
    afterBlank = false
    return data(code)
  }

  function data(code) {
    if (code === null || code === SPACE || code === DOLLAR || lineEnding(code)) {
      effects.exit('mathTextData')
      return between(code)
    }
    effects.consume(code)
    return data
  }

  function sequenceClose(code) {
    if (code === DOLLAR) {
      if (size === sizeOpen) return effects.check(afterBlank ? nextTightFormula : nextFormula, close, more)(code)
      return more(code)
    }
    if (size === sizeOpen) return close(code)
    // A run of another length is formula text.
    token.type = 'mathTextData'
    afterBlank = false
    return data(code)
  }

  function more(code) {
    effects.consume(code)
    size += 1
    return sequenceClose
  }

  function close(code) {
    effects.exit('mathTextSequence')
    effects.exit('mathText')
    return ok(code)
  }
}

const nextFormula = {
  partial: true,
  tokenize (effects, ok, nok) { return tokenizeFormula.call(this, effects, ok, nok, false) }
}
const nextTightFormula = {
  partial: true,
  tokenize (effects, ok, nok) { return tokenizeFormula.call(this, effects, ok, nok, true) }
}

// Same as remark-math's: a `$` right after a `$` does not open a formula
// (`$$` is one run) — unless that `$` ended a formula.
function previous(code) {
  if (code !== DOLLAR) return true
  const last = this.events[this.events.length - 1]
  if (!last) return true
  return last[1].type === 'characterEscape' || (last[0] === 'exit' && last[1].type === 'mathText')
}

export const mathText = {
  name: 'hmMathText',
  tokenize (effects, ok, nok) { return tokenizeFormula.call(this, effects, ok, nok, false) },
  resolve: remarkMathText.resolve,
  previous
}
