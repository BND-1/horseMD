// What HorseMD needs to know to draw Mermaid diagrams with Pele (#208,
// github.com/obsidianmd/pele). Pure: which diagrams go to which renderer, and
// Pele's colour variables for a page. The renderer is lib/pele-render.js.
import { contrast, mix, over, parseColor, readableInk, sourceChoosesTheme, toHex } from './mermaid-palette.js'

export const DIAGRAM_ENGINES = ['pele', 'mermaid']
export const DEFAULT_DIAGRAM_ENGINE = 'pele'
export const normalizeDiagramEngine = (value) => (
  DIAGRAM_ENGINES.includes(value) ? value : DEFAULT_DIAGRAM_ENGINE
)

// Labels are measured with this font and drawn with it, also in a file that
// is opened on another computer: the system's own sans-serif, not the app's.
export const PELE_FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif"

// Pele's documented variables. A theme or CSS snippet that sets one wins.
export const PELE_VARIABLES = [
  'bg', 'fg', 'fg-on-light', 'fg-on-dark', 'muted', 'line', 'surface', 'surface-alt', 'border', 'accent', 'critical',
  'title-weight', 'heading-weight', 'bold-weight', 'radius',
  ...Array.from({ length: 8 }, (_, i) => `series-${i + 1}`)
].map((name) => `--pele-${name}`)

const WHITE = { r: 255, g: 255, b: 255, a: 1 }
const NOTE_RED = { r: 214, g: 72, b: 72, a: 1 }

// Same colours as the Mermaid look (mermaidLook): the page, its text and the
// accent. Chart series keep Pele's own colours, made for light and dark.
export function peleVariables({ background, text, accent } = {}) {
  const bg = over(parseColor(background) || WHITE, WHITE)
  const dark = contrast(bg, WHITE) > 4.5
  const fg = over(parseColor(text) || (dark ? WHITE : { r: 51, g: 51, b: 51, a: 1 }), bg)
  const ink = readableInk(bg, fg, 4.5)
  const acc = over(parseColor(accent) || { r: 200, g: 107, b: 53, a: 1 }, bg)
  const surface = mix(bg, acc, dark ? 0.24 : 0.13)
  return {
    '--pele-bg': toHex(bg),
    '--pele-fg': toHex(ink),
    '--pele-muted': toHex(readableInk(surface, mix(bg, ink, 0.72), 4.5)),
    '--pele-line': toHex(mix(bg, ink, 0.72)),
    '--pele-surface': toHex(surface),
    '--pele-surface-alt': toHex(mix(bg, ink, dark ? 0.08 : 0.05)),
    '--pele-border': toHex(mix(bg, acc, dark ? 0.62 : 0.58)),
    '--pele-accent': toHex(acc),
    '--pele-critical': toHex(mix(bg, NOTE_RED, dark ? 0.85 : 0.9))
  }
}

// Pele leaves these out without an error, Mermaid draws them: a theme, theme
// variables or CSS the diagram brings along, the hand-drawn look, and HTML in
// labels beyond line breaks, bold, italic, code, sub / superscript.
const OWN_CONFIG = /["']?(?:themeVariables|themeCSS)["']?\s*:|["']?look["']?\s*:\s*["']?handDrawn/i
const RICH_LABEL = /<(?:font|img|ul|ol|table|mark)\b[^<>]*>|<(s|del|strike)>[\s\S]*?<\/\1>|<[a-z][\w-]*\s[^<>]*\bstyle\s*=/i
export function needsMermaid(code) {
  const source = String(code || '')
  const head = /^\s*---\s*\n[\s\S]*?\n\s*---\s*(?:\n|$)/.exec(source)?.[0] || ''
  const directives = (source.match(/%%\{[\s\S]*?\}%%/g) || []).join('\n')
  return sourceChoosesTheme(source) || OWN_CONFIG.test(head + directives) || RICH_LABEL.test(source)
}

// Mermaid 13 dropped `-beta` from its newer diagram names; Pele follows 12.1,
// where they still have it. The same diagram with the old name, or null.
const NAME_WITHOUT_BETA = /^((?:\s*---\s*\n[\s\S]*?\n\s*---\s*(?:\n|$))?(?:\s*%%[^\n]*(?:\n|$))*\s*)(agentflow|architecture|cynefin|radar|railroad(?:-(?:ebnf|abnf|peg))?|swimlane|treeView|usecase|venn|wardley)(?=[\s:]|$)/
export function withBetaName(code) {
  const source = String(code || '')
  return NAME_WITHOUT_BETA.test(source) ? source.replace(NAME_WITHOUT_BETA, '$1$2-beta') : null
}
