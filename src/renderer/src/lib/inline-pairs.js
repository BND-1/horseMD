// Inline Markdown pairs in the text of one text block (pure; used by
// components/editor-inline-pairs.js). `text` has one character per document
// position: characters of inline code are CODE, inline atoms are ATOM.
export const CODE = ''
export const ATOM = '￼'

const REACH = 500
const LINK_REACH = 4000
// The destination is checked by the Markdown parser; here only where it ends.
const DESTINATION = String.raw`\((?=[^\s)])((?:[^()]|\([^()]*\))+)\)$`
const lastIs = (chars) => (char) => chars.includes(char)

// `group`: the content. `next`: what may not follow the closing delimiter.
// A delimiter never touches a blank on its inner side and is never escaped
// (CommonMark); a `/` before `**` keeps paths (`src/**/a/**`) as typed.
const RULES = [
  { kind: 'code', closes: lastIs('`'), re: /(?<![`\\])`([^`￼]+)`$/ },
  { kind: 'image', closes: lastIs(')'), reach: LINK_REACH, re: new RegExp(String.raw`(?<!\\)!\[([^[\]\\￼]*)\]` + DESTINATION) },
  { kind: 'link', closes: lastIs(')'), reach: LINK_REACH, re: new RegExp(String.raw`(?<![!\\\]])\[((?!\^)[^[\]\\]+)\]` + DESTINATION) },
  { kind: 'autolink', closes: lastIs('>'), re: /(?<!\\)<((?:https?|ftp):\/\/[^\s<>￼]+|mailto:[^\s<>￼]+)>$/i },
  { kind: 'html', closes: lastIs('>'), re: /(?<!\\)<([A-Za-z][A-Za-z0-9-]*)(?:[ \t][^<>￼]*)?>([^<>￼]+)<\/\1>$/ },
  { kind: 'strong-emphasis', closes: lastIs('*'), width: 3, re: /(?<![*\\/])\*{3}((?!\s)[^*]*[^*\s\\])\*{3}$/ },
  { kind: 'strong-emphasis', closes: lastIs('_'), width: 3, next: /\w/, re: /(?<![\w\\/])_{3}((?!\s)[^_]*[^_\s\\])_{3}$/ },
  { kind: 'strong', closes: lastIs('*'), width: 2, re: /(?<![*\\/])\*\*((?!\s)(?:[^*]|\*(?!\*))*?[^*\s\\])\*\*$/ },
  { kind: 'strong', closes: lastIs('_'), width: 2, next: /\w/, re: /(?<![\w\\/])__((?!\s)(?:[^_]|_(?!_))*?[^_\s\\])__$/ },
  { kind: 'emphasis', closes: lastIs('*'), width: 1, re: /(?<![*\\])\*((?!\s)[^*]*[^*\s\\])\*$/ },
  { kind: 'emphasis', closes: lastIs('_'), width: 1, next: /\w/, re: /(?<![\w\\])_((?!\s)[^_]*[^_\s\\])_$/ },
  // `{~~a~>b~~}`, `{==a==}` are review markup.
  { kind: 'strike_through', closes: lastIs('~'), width: 2, next: /\}/, re: /(?<![~\\{/])~~((?!\s)[^~]*[^~\s\\])~~$/ },
  { kind: 'highlight', closes: lastIs('='), width: 2, next: /\}/, re: /(?<![={\\])==((?![\s}])[^=]*[^=\s\\])==$/ },
  { kind: 'subscript', closes: lastIs('~'), width: 1, optional: true, re: /(?<![~\\])~([^~\s￼]+)~$/ },
  { kind: 'superscript', closes: lastIs('^'), width: 1, optional: true, re: /(?<![\^\\])\^([^\^\s￼]+)\^$/ },
  // Pandoc's rule: a `$` before a digit is a price.
  { kind: 'math', closes: lastIs('$'), width: 1, next: /\d/, re: /(?<![$\\])\$((?!\s)[^$￼]*[^$\s\\￼])\$$/ }
]
const CLOSERS = /[`)>*_~=^$]/

/**
 * The pair whose closing delimiter ends at `end`: { kind, from, contentFrom,
 * contentTo, to, delimiter }, or null. `options.subscript` / `.superscript`:
 * those syntaxes are on.
 */
export function pairEndingAt(text, end, options = {}) {
  const last = text[end - 1]
  if (!last || !CLOSERS.test(last)) return null
  const next = text[end] || ''
  if (next === last && last !== ')' && last !== '>') return null // inside a run
  for (const rule of RULES) {
    if (!rule.closes(last) || (rule.optional && !options[rule.kind]) || (next && rule.next?.test(next))) continue
    const base = Math.max(0, end - (rule.reach || REACH))
    const match = rule.re.exec(text.slice(base, end))
    if (!match) continue
    const from = base + match.index
    if (rule.kind === 'html') {
      const contentTo = end - `</${match[1]}>`.length
      return { kind: 'html', tag: match[1].toLowerCase(), from, contentFrom: contentTo - match[2].length, contentTo, to: end }
    }
    const width = rule.kind === 'image' ? 2 : rule.width || 1
    const contentFrom = from + width
    return { kind: rule.kind, from, contentFrom, contentTo: contentFrom + match[1].length, to: end, delimiter: last }
  }
  return null
}

/**
 * The pair an edit completed: one that touches what changed and was not there
 * before. `before` / `after`: the block's text; [from, to) the new text,
 * which replaced [from, oldTo). Text that already was such a pair (escaped in
 * the file, or put back by undo) stays as it is, and so does a pair that came
 * in whole (a paste decides that itself).
 */
export function completedPair({ before, after, from, oldTo, to }, options = {}) {
  const limit = Math.min(after.length, to + LINK_REACH)
  const deleted = from === to
  for (let end = from + (deleted ? 0 : 1); end <= limit; end += 1) {
    if (!CLOSERS.test(after[end - 1] || '')) continue
    const pair = pairEndingAt(after, end, options)
    if (!pair || (deleted ? pair.from > from : pair.from >= to)) continue
    if (to - from > 1 && pair.from >= from && pair.to <= to) continue
    if (pair.from <= from && end >= to) {
      const was = pairEndingAt(before, end - to + oldTo, options)
      if (was && was.kind === pair.kind && was.from === pair.from) continue
    }
    return pair
  }
  return null
}
