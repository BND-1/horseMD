// Inline Markdown pairs an edit completes (lib/inline-pairs.js): the same
// characters give the same pair in whatever order they were typed.
import assert from 'node:assert/strict'
import { ATOM, CODE, completedPair, pairEndingAt } from '../src/renderer/src/lib/inline-pairs.js'

const ON = { subscript: true, superscript: true }
const PAIRS = [
  ['`', 'perf', '`', 'code'], ['**', '粗体', '**', 'strong'], ['__', 'bold', '__', 'strong'], ['*', 'it', '*', 'emphasis'], ['_', 'it', '_', 'emphasis'],
  ['***', 'both', '***', 'strong-emphasis'], ['___', 'both', '___', 'strong-emphasis'], ['~~', 'del', '~~', 'strike_through'], ['==', 'hi', '==', 'highlight'],
  ['~', '2', '~', 'subscript'], ['^', '2', '^', 'superscript'], ['$', 'x^2', '$', 'math'], ['[', '文字', '](https://a.cn/x_(y))', 'link'],
  ['![', 'alt', '](p.png)', 'image'], ['![', '', '](my pic.png "题")', 'image'], ['<u>', 'un', '</u>', 'html'], ['<kbd class="a">', 'K', '</kbd>', 'html'],
  ['<', 'https://a.cn/x_(y)', '>', 'autolink'], ['<', 'mailto:a@b.cn', '>', 'autolink'],
  ['**', 'a_b', '**', 'strong'], ['**', '3*4', '**', 'strong'], ['__', 'a_b', '__', 'strong'], ['**', `用 ${CODE}${CODE} 装`, '**', 'strong'], ['*', `图 ${ATOM} 片`, '*', 'emphasis']
]
// Every order in which the last character typed can be any of them.
let orders = 0
for (const [open, content, close, kind] of PAIRS) {
  for (const [head, tail] of [['', ''], ['前文 ', ' 后文'], ['中', '文'], ['(', ')']]) {
    const raw = open + content + close
    const after = head + raw + tail
    for (let at = 0; at < raw.length; at += 1) {
      const from = head.length + at
      const before = after.slice(0, from) + after.slice(from + 1)
      const old = pairEndingAt(before, head.length + raw.length - 1, ON)
      // A character inside a pair that was one already is not news.
      const pair = completedPair({ before, after, from, oldTo: from, to: from + 1 }, ON)
      if (old?.from === head.length && old.kind === kind) assert.equal(pair, null, `${after} at ${at}: was a pair before`)
      else {
        assert.ok(pair, `${after} at ${at}: not found`)
        assert.deepEqual([pair.kind, pair.from, pair.to, after.slice(pair.contentFrom, pair.contentTo)], [kind, head.length, head.length + raw.length, content], `${after} at ${at}`)
      }
      orders += 1
    }
  }
}

const none = (before, after, from, oldTo, to, note) => assert.equal(completedPair({ before, after, from, oldTo, to }, {}), null, note)
// Literal text beside and around an edit stays literal.
none('a *b* c', 'a *b* cd', 7, 7, 8, 'typing after a literal pair')
none('a *b* c', 'ax *b* c', 1, 1, 2, 'typing before a literal pair')
none('a *b* c', 'a *bd* c', 4, 4, 5, 'typing inside a literal pair')
none('a *bd* c', 'a *b* c', 4, 5, 4, 'deleting inside a literal pair')
none('', '看 `x` 和 **y**', 0, 0, 13, 'pasted whole')
// No pair at all.
for (const text of ['2 * 3 * 4', 'a ** b ** c', 'a ~~ b ~~', 'a == b == c', '`` `', '\\*x*', '*x\\*', '\\`x`', 'snake_case_name', 'src/**/a/**', '{~~a~>b~~}', '{==a==}', '价 $3，价 $5', 'f[](x)', '[x]()', '![a]()', '[^1](x)', '~x~', 'x^2^', '<b></b>', '<a.cn>', '<https://a b>', '\\<https://a.cn>', '1~2天，3~4元', '* a *', '****', '$$']) {
  for (let at = 0; at < text.length; at += 1) {
    const pair = completedPair({ before: text.slice(0, at) + text.slice(at + 1), after: text, from: at, oldTo: at, to: at + 1 }, {})
    assert.equal(pair, null, `${text} at ${at}: ${JSON.stringify(pair)}`)
  }
}
// A blank deleted next to a delimiter, a backslash deleted before one.
assert.equal(completedPair({ before: 'a **粗 ** b', after: 'a **粗** b', from: 5, oldTo: 6, to: 5 }).kind, 'strong')
assert.equal(completedPair({ before: '\\*粗*', after: '*粗*', from: 0, oldTo: 1, to: 0 }).kind, 'emphasis')
// Pasted between the two delimiters.
assert.equal(completedPair({ before: 'a `` b', after: 'a `npm i` b', from: 3, oldTo: 3, to: 8 }).kind, 'code')
// Long text stays fast.
const long = 'a * b _ c ~ d ` e $ [f] ( '.repeat(2000)
const started = performance.now()
for (let index = 0; index < 50; index += 1) completedPair({ before: long, after: `${long.slice(0, 900)}x${long.slice(900)}`, from: 900, oldTo: 900, to: 901 }, ON)
assert.ok(performance.now() - started < 1000, `50 edits took ${Math.round(performance.now() - started)} ms`)
console.log(`PASS inline pairs: ${PAIRS.length} pairs, ${orders} typing orders, literal text untouched (50 edits in ${long.length} characters: ${Math.round(performance.now() - started)} ms)`)
