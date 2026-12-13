export const HTML_THEMES = ['clean', 'paper', 'reading', 'night']
// The editor's custom (Typora) theme (#198 step 2): desktop only, offered
// while one is active. The main process loads its CSS by file name.
export const HTML_CURRENT_THEME = 'current'
export const HTML_THEME_CHOICES = [...HTML_THEMES, HTML_CURRENT_THEME]
export const HTML_WIDTHS = ['compact', 'standard', 'wide', 'full']
// Where the contents go (#205): beside the document, following the scrolling
// (Typora), or before it.
export const HTML_TOC_POSITIONS = ['side', 'top']
export const HTML_DIRS = ['rtl', 'ltr', 'auto']
// Custom CSS (#198) is the user's own stylesheet: a generous cap that no
// hand-written theme reaches.
export const HTML_CUSTOM_CSS_MAX = 200000

export const DEFAULT_HTML_OPTIONS = Object.freeze({
  theme: 'clean',
  contentWidth: 'standard',
  fontSizePx: 17,
  lineHeight: 1.8,
  includeDocumentTitle: false,
  includeFrontmatter: true,
  includeToc: false,
  tocPosition: 'side',
  tocDepth: 3,
  tocTitle: 'Contents',
  // <html lang>: the interface language unless the front matter sets one.
  lang: 'zh-CN',
  customCss: '',
  // With theme 'current': the theme file, relative to the themes folder.
  customTheme: ''
})

const clamp = (value, min, max, fallback) => {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback
}

// A BCP 47-shaped tag (`ar`, `en-US`, `zh-Hant-TW`; `zh_CN` is read as
// `zh-CN`), else ''. It ends up in an attribute: nothing else gets through.
export function normalizeHtmlLang(value) {
  if (typeof value !== 'string') return ''
  const tag = value.trim().replace(/_/g, '-')
  return /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,7}$/.test(tag) ? tag : ''
}

export function normalizeHtmlDir(value) {
  const dir = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return HTML_DIRS.includes(dir) ? dir : ''
}

export function normalizeHtmlCustomCss(value) {
  if (typeof value !== 'string') return ''
  const css = value.trim()
  return css.length > HTML_CUSTOM_CSS_MAX ? css.slice(0, HTML_CUSTOM_CSS_MAX) : css
}

// A theme file as the theme list names it: a relative `.css` path inside the
// themes folder (`name.css`, `folder/name.css`), else ''. The main process
// checks it again against the folder (theme-css.js `resolveThemeFile`).
export function normalizeHtmlThemeFile(value) {
  if (typeof value !== 'string') return ''
  const file = value.trim()
  if (!file || file.length > 1024 || !/\.css$/i.test(file) || file.includes('..') || file.includes('\0')) return ''
  if (/^(?:[\\/]|[A-Za-z]:)/.test(file)) return ''
  return file
}

// 'current' needs a theme file; without one (no custom theme active, a
// phone) the export is the clean style.
const normalizeTheme = (theme, customTheme) => {
  if (theme === HTML_CURRENT_THEME) return customTheme ? theme : DEFAULT_HTML_OPTIONS.theme
  return HTML_THEMES.includes(theme) ? theme : DEFAULT_HTML_OPTIONS.theme
}

export function normalizeHtmlOptions(options = {}) {
  const customTheme = normalizeHtmlThemeFile(options.customTheme)
  const theme = normalizeTheme(options.theme, customTheme)
  return {
    theme,
    contentWidth: HTML_WIDTHS.includes(options.contentWidth) ? options.contentWidth : DEFAULT_HTML_OPTIONS.contentWidth,
    fontSizePx: clamp(options.fontSizePx, 12, 24, DEFAULT_HTML_OPTIONS.fontSizePx),
    lineHeight: clamp(options.lineHeight, 1.4, 2.4, DEFAULT_HTML_OPTIONS.lineHeight),
    includeDocumentTitle: options.includeDocumentTitle === true,
    includeFrontmatter: options.includeFrontmatter !== false,
    includeToc: options.includeToc === true,
    tocPosition: HTML_TOC_POSITIONS.includes(options.tocPosition) ? options.tocPosition : DEFAULT_HTML_OPTIONS.tocPosition,
    tocDepth: Math.round(clamp(options.tocDepth, 1, 6, DEFAULT_HTML_OPTIONS.tocDepth)),
    tocTitle: String(options.tocTitle || DEFAULT_HTML_OPTIONS.tocTitle).slice(0, 100),
    lang: normalizeHtmlLang(options.lang) || DEFAULT_HTML_OPTIONS.lang,
    customCss: normalizeHtmlCustomCss(options.customCss),
    customTheme: theme === HTML_CURRENT_THEME ? customTheme : ''
  }
}

export function createHtmlOptions(tocTitle = DEFAULT_HTML_OPTIONS.tocTitle, lang = DEFAULT_HTML_OPTIONS.lang) {
  return normalizeHtmlOptions({ ...DEFAULT_HTML_OPTIONS, tocTitle, lang })
}
