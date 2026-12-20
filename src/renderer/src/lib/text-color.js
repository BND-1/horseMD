// Text colour (#210), the pure part: how a colour is written in Markdown and
// the palette the menus offer.
//
// Markdown has no colour and Typora none of its own ("use HTML"), so it is
// written as `<span style="color:#c62828">text</span>` — what Obsidian's
// colour plugins write, and what Typora, Obsidian, VS Code's preview and
// 公众号 show. Any authored `<span style="color:…">` / `<font color="…">` /
// `<font style="color:…">` (Yuque) whose ONLY job is a colour is the same
// thing; its tag keeps its bytes.

// Light: at least 4.5:1 on white and on every light theme's page — the hex in the file is also what every
// other app and the exports show. Dark: what a dark theme shows instead
// (display only, app.css `[data-hm-text-color]`; locked together by
// scripts/test-text-color.mjs).
export const TEXT_COLORS = [
  { id: 'gray', hex: '#616875', dark: '#a9afb9' },
  { id: 'red', hex: '#c62828', dark: '#ff8a80' },
  { id: 'orange', hex: '#b34700', dark: '#ffab5c' },
  { id: 'yellow', hex: '#8a6100', dark: '#e8c547' },
  { id: 'green', hex: '#1f7a3a', dark: '#7ccf8f' },
  { id: 'blue', hex: '#1d5fd1', dark: '#8ab4ff' },
  { id: 'purple', hex: '#7b35c9', dark: '#c9a2ff' }
]

const VALUE = String.raw`(?:#[0-9a-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([\d\s.,%/a-z-]*\))`
const STYLE = String.raw`\s*color\s*:\s*(${VALUE})\s*;?\s*`
const COLOR_STYLE_RE = new RegExp(`^<(span|font)\\s+style\\s*=\\s*(?:"${STYLE}"|'${STYLE}')\\s*>$`, 'i')
const COLOR_ATTR_RE = new RegExp(`^<(font)\\s+color\\s*=\\s*(?:"\\s*(${VALUE})\\s*"|'\\s*(${VALUE})\\s*'|(#?[0-9a-z]+))\\s*>$`, 'i')
// Words CSS reads as "no colour of its own": left as raw styling.
const NOT_A_COLOR = /^(?:inherit|initial|unset|revert|currentcolor|transparent)$/i

/** The colour of an open tag that does nothing but colour its text, or null. */
export function colorOfOpenTag(open) {
  const match = COLOR_STYLE_RE.exec(open || '') || COLOR_ATTR_RE.exec(open || '')
  const value = match && (match[2] || match[3] || match[4])
  return value && !NOT_A_COLOR.test(value) ? value : null
}

const TAG_COLOR_RE = /^<font(?=\s)[^>]*\scolor\s*=/i
const STYLE_ATTR_RE = /(\sstyle\s*=\s*)("([^"]*)"|'([^']*)')/i
const isColorDeclaration = (declaration) => /^\s*color\s*:/i.test(declaration)
// `;` inside url(…) / quotes does not end a declaration.
const declarations = (style) => style.match(/(?:[^;"'(]|"[^"]*"|'[^']*'|\([^)]*\))+/g) || []

/** Does this open tag set a text colour, alone or among other things? */
export function setsTextColor(open) {
  if (TAG_COLOR_RE.test(open || '')) return true
  const style = STYLE_ATTR_RE.exec(open || '')
  return Boolean(style && declarations(style[3] ?? style[4]).some(isColorDeclaration))
}

/**
 * The same open tag without its text colour (`<font style="color:red;
 * background:#eee">` → `<font style="background:#eee">`); null when nothing is
 * left of it but the bare <font> / <span>.
 */
export function withoutTextColor(open) {
  let out = String(open || '').replace(STYLE_ATTR_RE, (whole, name, quoted, double, single) => {
    const all = declarations(double ?? single)
    const kept = all.filter((declaration) => !isColorDeclaration(declaration))
    if (kept.length === all.length) return whole
    const quote = quoted[0]
    return kept.some((declaration) => declaration.trim()) ? `${name}${quote}${kept.join(';').trim()}${quote}` : ''
  })
  if (/^<font(?=\s)/i.test(out)) out = out.replace(/\scolor\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, '')
  return /^<(?:span|font)\s*>$/i.test(out) ? null : out
}

const HEX_RE = /^#[0-9a-f]{6}$/i
export const isTextColor = (color) => HEX_RE.test(color || '')
export const colorOpenTag = (color) => `<span style="color:${String(color).toLowerCase()}">`
export const COLOR_CLOSE_TAG = '</span>'

/** The palette entry of a colour as written, or null (a custom colour). */
export const paletteColor = (color) => {
  const hex = String(color || '').trim().toLowerCase()
  return TEXT_COLORS.find((entry) => entry.hex === hex) || null
}
