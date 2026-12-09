export const HTML_THEMES = ['clean', 'paper', 'reading', 'night']
export const HTML_WIDTHS = ['compact', 'standard', 'wide', 'full']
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
  tocDepth: 3,
  tocTitle: 'Contents',
  // <html lang>: the interface language unless the front matter sets one.
  lang: 'zh-CN',
  customCss: ''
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

export function normalizeHtmlOptions(options = {}) {
  return {
    theme: HTML_THEMES.includes(options.theme) ? options.theme : DEFAULT_HTML_OPTIONS.theme,
    contentWidth: HTML_WIDTHS.includes(options.contentWidth) ? options.contentWidth : DEFAULT_HTML_OPTIONS.contentWidth,
    fontSizePx: clamp(options.fontSizePx, 12, 24, DEFAULT_HTML_OPTIONS.fontSizePx),
    lineHeight: clamp(options.lineHeight, 1.4, 2.4, DEFAULT_HTML_OPTIONS.lineHeight),
    includeDocumentTitle: options.includeDocumentTitle === true,
    includeFrontmatter: options.includeFrontmatter !== false,
    includeToc: options.includeToc === true,
    tocDepth: Math.round(clamp(options.tocDepth, 1, 6, DEFAULT_HTML_OPTIONS.tocDepth)),
    tocTitle: String(options.tocTitle || DEFAULT_HTML_OPTIONS.tocTitle).slice(0, 100),
    lang: normalizeHtmlLang(options.lang) || DEFAULT_HTML_OPTIONS.lang,
    customCss: normalizeHtmlCustomCss(options.customCss)
  }
}

export function createHtmlOptions(tocTitle = DEFAULT_HTML_OPTIONS.tocTitle, lang = DEFAULT_HTML_OPTIONS.lang) {
  return normalizeHtmlOptions({ ...DEFAULT_HTML_OPTIONS, tocTitle, lang })
}
