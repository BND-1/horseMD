// Mermaid colours that follow the document's theme (user report 2026-12-01:
// a sequence diagram was nearly invisible on a dark theme).
//
// Mermaid's own themes assume their own page colour ('dark' assumes #333,
// 'default' white) and some diagrams hard-code colours (`#333` sequence
// arrowheads, 'white' Gantt bands, 'lightgrey' done tasks — Obsidian's forum
// has years of "unreadable in dark mode" reports). So, like Obsidian's
// "follow theme" Mermaid plugins, a diagram is drawn with Mermaid's `base`
// theme and variables derived from the colours actually on screen: the page
// background, the text colour and the accent. A Typora theme that sets
// `--mermaid-theme` keeps that choice (Typora's variable).
//
// Pure: colour parsing / mixing / WCAG contrast + the palette. The renderer
// (editor-mermaid.js) reads the live colours; editor-mermaid-contrast.js uses
// `readableInk` after a render.

export function parseColor(value) {
  const s = String(value || '').trim().toLowerCase()
  if (!s || s === 'none' || s === 'transparent') return null
  let m = /^#([0-9a-f]{3,8})$/.exec(s)
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('')
    if (h.length !== 6 && h.length !== 8) return null
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
    }
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s)
  if (m) {
    let a = m[4] == null ? 1 : parseFloat(m[4])
    if (m[4] && m[4].endsWith('%')) a /= 100
    return { r: +m[1], g: +m[2], b: +m[3], a: Math.max(0, Math.min(1, a)) }
  }
  // Computed `color-mix()` values.
  m = /^color\(srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)(?:\s*\/\s*([\d.]+))?\s*\)$/.exec(s)
  if (m) return { r: +m[1] * 255, g: +m[2] * 255, b: +m[3] * 255, a: m[4] == null ? 1 : Math.max(0, Math.min(1, +m[4])) }
  if (s === 'white') return { r: 255, g: 255, b: 255, a: 1 }
  if (s === 'black') return { r: 0, g: 0, b: 0, a: 1 }
  return null
}

const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)))
export const toHex = ({ r, g, b }) => '#' + [r, g, b].map((n) => clamp(n).toString(16).padStart(2, '0')).join('')

// `fg` painted over `bg` (alpha compositing; bg opaque).
export function over(fg, bg) {
  if (!fg) return bg
  const a = fg.a ?? 1
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 }
}

// `t` of the way from a to b (sRGB, like CSS color-mix).
export function mix(a, b, t) {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: 1 }
}

export function luminance({ r, g, b }) {
  const lin = (c) => {
    const v = c / 255
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

// WCAG 2 contrast ratio (1 … 21).
export function contrast(a, b) {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

export const isDarkColor = (c) => luminance(c) < 0.18

export function hueOf({ r, g, b }) {
  const R = r / 255, G = g / 255, B = b / 255
  const max = Math.max(R, G, B), min = Math.min(R, G, B)
  if (max === min) return 0
  const d = max - min
  const h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4
  return (h * 60 + 360) % 360
}

export function fromHsl(h, s, l) {
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255, a: 1 }
}

// Categorical colours (pie slices, mind map / timeline sections, chart
// series): hues a golden angle apart starting at the accent, at a lightness
// that stands apart from the page — Mermaid derives them from the primary
// colour, which on a dark page are near-black (mind map) or vanish (pie).
export function categoricalColors(accent, dark, { strong = false, count = 12 } = {}) {
  const h0 = hueOf(accent)
  const [s, l] = dark ? (strong ? [0.5, 0.58] : [0.3, 0.36]) : (strong ? [0.55, 0.6] : [0.5, 0.8])
  return Array.from({ length: count }, (_, i) => fromHsl((h0 + i * 137.508) % 360, s, l))
}

const INK_DARK = { r: 27, g: 27, b: 27, a: 1 }
const INK_LIGHT = { r: 247, g: 247, b: 247, a: 1 }

// The colour to draw on `backdrop`: `preferred` when it reaches `min`, else
// whichever of near-black / near-white reads better.
export function readableInk(backdrop, preferred, min = 4.5) {
  if (preferred && contrast(preferred, backdrop) >= min) return preferred
  const dark = contrast(INK_DARK, backdrop)
  const light = contrast(INK_LIGHT, backdrop)
  const best = dark >= light ? INK_DARK : INK_LIGHT
  if (preferred && contrast(preferred, backdrop) >= Math.max(dark, light)) return preferred
  return best
}

// The Mermaid themes a Typora theme may name in `--mermaid-theme` (`night` is
// Typora's own name for its dark one).
const TYPORA_MERMAID_THEMES = new Set(['default', 'base', 'dark', 'forest', 'neutral'])
export function typoraMermaidTheme(value) {
  const v = String(value || '').trim().replace(/^['"]|['"]$/g, '').toLowerCase()
  if (v === 'night') return 'dark'
  return TYPORA_MERMAID_THEMES.has(v) ? v : null
}

// A Mermaid diagram that picks its own theme (`%%{init: {"theme": …}}%%` or
// front matter `config: theme:`) keeps it: only the contrast pass applies.
export function sourceChoosesTheme(code) {
  const s = String(code || '')
  if (/%%\{\s*(?:init|initialize)\s*:[\s\S]*?["']?theme["']?\s*:/i.test(s)) return true
  const fm = /^\s*---\s*\n([\s\S]*?)\n\s*---\s*(?:\n|$)/.exec(s)
  return !!fm && /^\s*theme\s*:/m.test(fm[1])
}

const NOTE_YELLOW = { r: 224, g: 184, b: 74, a: 1 }
const RED = { r: 214, g: 72, b: 72, a: 1 }

// The Mermaid config for the colours on screen.
// colors: { background, text, accent } (CSS colour strings or parsed);
// typoraTheme: a `--mermaid-theme` value; fontFamily: `--mermaid-font-family`.
export function mermaidLook({ background, text, accent, typoraTheme = null, fontFamily = '' } = {}) {
  const bg = over(parseColor(background) || { r: 255, g: 255, b: 255, a: 1 }, { r: 255, g: 255, b: 255, a: 1 })
  const dark = isDarkColor(bg)
  const fg = over(parseColor(text) || (dark ? INK_LIGHT : { r: 51, g: 51, b: 51, a: 1 }), bg)
  const ink = readableInk(bg, fg, 4.5)
  const acc = over(parseColor(accent) || { r: 200, g: 107, b: 53, a: 1 }, bg)
  const font = String(fontFamily || '').trim()
  const chosen = typoraMermaidTheme(typoraTheme)
  const page = { background: toHex(bg), text: toHex(ink), dark }
  if (chosen) {
    const init = { theme: chosen }
    if (chosen === 'dark') init.darkMode = true
    if (font) init.themeVariables = { fontFamily: font }
    return { key: `typora:${chosen}:${page.background}:${page.text}:${font}`, init, page, line: toHex(mix(bg, ink, 0.75)) }
  }
  const hex = (c) => toHex(c)
  const line = mix(bg, ink, 0.72)
  const faint = (t) => hex(mix(bg, ink, t))
  const tint = (t) => hex(mix(bg, acc, t))
  const primary = mix(bg, acc, dark ? 0.24 : 0.13)
  const note = mix(bg, NOTE_YELLOW, dark ? 0.26 : 0.32)
  const sections = categoricalColors(acc, dark)
  const series = categoricalColors(acc, dark, { strong: true })
  const scales = {}
  sections.forEach((c, i) => {
    scales['cScale' + i] = hex(c)
    scales['cScaleLabel' + i] = hex(readableInk(c, ink))
    scales['pie' + (i + 1)] = hex(c)
  })
  const v = {
    darkMode: dark,
    background: hex(bg),
    fontFamily: font || undefined,
    primaryColor: hex(primary),
    primaryTextColor: hex(readableInk(primary, ink)),
    primaryBorderColor: tint(dark ? 0.62 : 0.58),
    lineColor: hex(line),
    arrowheadColor: hex(line),
    textColor: hex(ink),
    titleColor: hex(ink),
    tertiaryColor: faint(dark ? 0.07 : 0.05),
    tertiaryTextColor: hex(ink),
    noteBkgColor: hex(note),
    noteTextColor: hex(readableInk(note, ink)),
    noteBorderColor: hex(mix(bg, NOTE_YELLOW, dark ? 0.6 : 0.7)),
    edgeLabelBackground: hex(bg),
    clusterBkg: faint(dark ? 0.06 : 0.04),
    clusterBorder: faint(0.35),
    actorLineColor: faint(0.45),
    signalColor: hex(line),
    signalTextColor: hex(ink),
    labelTextColor: hex(readableInk(primary, ink)),
    loopTextColor: hex(ink),
    sequenceNumberColor: hex(readableInk(line, bg)),
    gridColor: faint(0.16),
    // Gantt: Mermaid's base theme hard-codes white / lightgrey / navy.
    sectionBkgColor: tint(dark ? 0.1 : 0.07),
    altSectionBkgColor: hex(bg),
    sectionBkgColor2: faint(dark ? 0.08 : 0.05),
    excludeBkgColor: faint(0.1),
    doneTaskBkgColor: faint(dark ? 0.3 : 0.22),
    doneTaskBorderColor: faint(0.5),
    // Active tasks: Mermaid lightens the primary to a mid tone no ink reads on.
    activeTaskBkgColor: tint(dark ? 0.4 : 0.26),
    activeTaskBorderColor: tint(dark ? 0.7 : 0.6),
    critBkgColor: hex(mix(bg, RED, dark ? 0.45 : 0.3)),
    critBorderColor: hex(mix(bg, RED, 0.8)),
    todayLineColor: hex(mix(bg, RED, 0.85)),
    vertLineColor: hex(acc),
    taskTextClickableColor: hex(readableInk(bg, acc, 3)),
    // Pie: black strokes vanish on a dark page.
    pieStrokeColor: hex(bg),
    pieOuterStrokeColor: hex(line),
    pieTitleTextColor: hex(ink),
    pieLegendTextColor: hex(ink),
    pieSectionTextColor: hex(ink),
    pieOpacity: '1',
    ...scales,
    // Mermaid replaces these objects whole: every key.
    xyChart: {
      backgroundColor: hex(bg),
      titleColor: hex(ink),
      dataLabelColor: hex(ink),
      xAxisTitleColor: hex(ink),
      xAxisLabelColor: hex(ink),
      xAxisTickColor: hex(line),
      xAxisLineColor: hex(line),
      yAxisTitleColor: hex(ink),
      yAxisLabelColor: hex(ink),
      yAxisTickColor: hex(line),
      yAxisLineColor: hex(line),
      plotColorPalette: series.map(hex).join(',')
    },
    packet: {
      startByteColor: faint(0.6),
      endByteColor: faint(0.6),
      labelColor: hex(readableInk(primary, ink)),
      titleColor: hex(ink),
      blockStrokeColor: tint(dark ? 0.62 : 0.58),
      blockFillColor: hex(primary)
    },
    // Architecture: #777 / #000.
    archEdgeColor: hex(line),
    archEdgeArrowColor: hex(line),
    archGroupBorderColor: faint(0.5),
    // Quadrant points: Mermaid darkens them to the text colour.
    quadrantPointFill: hex(mix(bg, acc, 0.85)),
    quadrantTitleFill: hex(ink),
    quadrantExternalBorderStrokeFill: faint(0.5),
    quadrantInternalBorderStrokeFill: faint(0.3)
  }
  const themeVariables = Object.fromEntries(Object.entries(v).filter(([, value]) => value !== undefined))
  return {
    key: `base:${JSON.stringify(themeVariables)}`,
    init: { theme: 'base', darkMode: dark, themeVariables },
    page,
    line: hex(line)
  }
}
