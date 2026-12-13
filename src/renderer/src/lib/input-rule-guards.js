// Mark input rules that must only fire on what was just typed.
//
// ProseMirror runs an input rule's regexp against the text before the caret
// plus the typed character and does NOT require the match to end there — the
// regexp has to end with `$`. Milkdown's underscore emphasis rule is
// `/\b_(?![_\s])(.*?[^_\s])_\b/` (no `$`): with `_x_` anywhere earlier in the
// paragraph (inline code `_<font …>equals()</font>_`, Yuque's `_…_` italics),
// every keystroke turned that range into emphasis, deleted a character and
// swallowed the typed one. That text also includes inline code, which an
// emphasis/strong rule must never reach into.
//
// The rules live in Milkdown's `inputRulesCtx` array and ProseMirror reads
// `rule.match` / `rule.handler` on every keystroke, so they are patched in
// place after the editor is created.

// Milkdown's rule → the rule used instead. The same meaning, plus what
// CommonMark says about delimiters: none touches a blank on its inner side
// (`2 * 3 * 4` became italic, `*a **b** c*` at the first of the `**`), and a
// backslash takes one away.
const REPLACED = new Map([
  // Anchored at the caret: `_text_` just closed by the typed `_`, not
  // preceded by a word character or another underscore.
  [String.raw`\b_(?![_\s])(.*?[^_\s])_\b`, /(?:^|[^\w_\\])_(?![_\s])([^_]*?[^_\s\\])_$/],
  [String.raw`(?:^|[^*])\*([^*]+)\*$`, /(?:^|[^*\\])\*((?!\s)[^*]*[^*\s\\])\*$/],
  [String.raw`(?<![\w:/])(?:\*\*|__)([^*_]+?)(?:\*\*|__)(?![\w/])$`, /(?<![\w/\\])(\*\*|__)((?!\s)[^*_]*[^*_\s\\])\1$/],
  [String.raw`(?<![\w:/])(~{1,2})(.+?)\1(?!\w|\/)`, /(?<![\w:/~\\])(~~)((?!\s)[^~]*[^~\s\\])\1$/]
])

export function guardMarkInputRules(rules, schema) {
  if (!Array.isArray(rules) || !schema) return 0
  const code = schema.marks.inlineCode || schema.marks.code_inline
  let patched = 0
  for (const rule of rules) {
    if (!rule || !(rule.match instanceof RegExp) || typeof rule.handler !== 'function' || rule.__hmGuarded) continue
    const replacement = REPLACED.get(rule.match.source)
    if (replacement) {
      rule.match = replacement
      patched += 1
    }
    // The inline-code rule itself builds code from backticks; every other
    // mark rule stays out of text that is already code.
    if (code && !/`/.test(rule.match.source)) {
      const handler = rule.handler
      rule.handler = (state, match, start, end) => {
        if (start < end && state.doc.rangeHasMark(start, end, code)) return null
        return handler(state, match, start, end)
      }
    }
    rule.__hmGuarded = true
  }
  return patched
}
