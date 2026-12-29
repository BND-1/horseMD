import { HTML_CURRENT_THEME, normalizeHtmlDir, normalizeHtmlLang, normalizeHtmlOptions } from '../html-options.js'
import { frontmatterDocumentLanguage, withoutFrontmatter } from './frontmatter.js'
import { buildSideToc, SIDE_TOC_CSS, SIDE_TOC_PAGE_CSS, SIDE_TOC_SCRIPT, SIDE_TOC_SCRIPT_HASH } from './html-side-toc.js'

// No script can run; images and — for custom CSS (#198): `@import` of a web
// stylesheet, web fonts — may come from the web.
export const HTML_EXPORT_CSP = "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline' https:; font-src data: https:; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'"
// With the contents in the sidebar: our one script (html-side-toc.js), by hash.
export const HTML_EXPORT_SIDE_TOC_CSP = `${HTML_EXPORT_CSP}; script-src '${SIDE_TOC_SCRIPT_HASH}'`

const THEMES = Object.freeze({
  clean: { bg: '#ffffff', page: '#ffffff', text: '#25282d', muted: '#6d737c', line: '#dfe2e6', soft: '#f4f5f6', accent: '#3f6f59', code: '#f2f3f4' },
  paper: { bg: '#eeece6', page: '#fbfaf6', text: '#302d28', muted: '#746e65', line: '#d8d2c7', soft: '#f2eee5', accent: '#6c7650', code: '#f0ece3' },
  reading: { bg: '#eef1ef', page: '#fdfefd', text: '#26302c', muted: '#69746f', line: '#d7ded9', soft: '#eef3f0', accent: '#2f7357', code: '#edf2ef' },
  night: { bg: '#17191c', page: '#202327', text: '#e7e8e9', muted: '#a4a8ad', line: '#3b3f45', soft: '#282c31', accent: '#8fc6a6', code: '#292d32' }
})

const WIDTHS = Object.freeze({ compact: '680px', standard: '820px', wide: '1040px', full: 'none' })

const escapeHtml = (value) => String(value || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;')

// Custom CSS is text inside <style>: only `</style` can end that element (it
// is raw text — no entities, no comments). `<\/style` is the same in CSS
// strings and comments, and cannot close the element.
export function escapeStyleText(css) {
  return String(css || '').replace(/<\/(style)/gi, '<\\/$1')
}

const normalizeHeadings = (headings, depth) => (Array.isArray(headings) ? headings : [])
  .map((heading, index) => ({
    id: String(heading?.id || `hm-html-heading-${index + 1}`),
    level: Math.min(6, Math.max(1, Number(heading?.level) || 1)),
    text: String(heading?.text || '').trim()
  }))
  .filter((heading) => heading.text && heading.level <= depth)

// The headings as a tree; [] when the contents are off or there is none.
const tocTree = (headings, page) => {
  if (!page.includeToc) return []
  const root = { level: 0, children: [] }
  const stack = [root]
  for (const heading of normalizeHeadings(headings, page.tocDepth)) {
    while (stack.length > 1 && stack.at(-1).level >= heading.level) stack.pop()
    const node = { ...heading, children: [] }
    stack.at(-1).children.push(node)
    stack.push(node)
  }
  return root.children
}

// The contents before the document (目录位置 › 正文前面).
export function buildHtmlToc(headings, options = {}) {
  const page = normalizeHtmlOptions(options)
  const nodes = tocTree(headings, page)
  if (!nodes.length) return ''
  const render = (list) => `<ol>${list.map((node) => (
    `<li><a href="#${escapeHtml(node.id)}">${escapeHtml(node.text)}</a>${node.children.length ? render(node.children) : ''}</li>`
  )).join('')}</ol>`
  return `<nav class="hm-html-toc"><h2>${escapeHtml(page.tocTitle)}</h2>${render(nodes)}</nav>`
}

// Where the contents go: in a sidebar (#205, `side`) or before the document
// (`top`); both '' without contents.
const placeToc = (headings, page) => {
  if (page.tocPosition === 'top') return { top: buildHtmlToc(headings, page), side: '' }
  const nodes = tocTree(headings, page)
  return { top: '', side: nodes.length ? buildSideToc(nodes, page.tocTitle, escapeHtml) : '' }
}

// `<head>` up to the styles, and the sidebar's script at the end of <body>.
const documentHead = ({ payload, page, title, side }) => {
  // Pandoc's `lang` / `dir` metadata wins; else the interface language.
  const meta = frontmatterDocumentLanguage(payload.frontmatter)
  const lang = normalizeHtmlLang(meta.lang) || page.lang
  const dir = normalizeHtmlDir(meta.dir)
  return `<!doctype html><html lang="${escapeHtml(lang)}"${dir ? ` dir="${dir}"` : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${side ? HTML_EXPORT_SIDE_TOC_CSP : HTML_EXPORT_CSP}"><title>${escapeHtml(title)}</title>`
}
const sideTocScript = (side) => side ? `<script>${SIDE_TOC_SCRIPT}</script>` : ''

// `themeCss`: the editor's custom theme for the 'current' style, loaded by
// the main process (never sent by the renderer). Without it — a phone, a
// theme that could not be read — 'current' is the clean style.
export function buildHtmlDocument(source, options = {}, { themeCss } = {}) {
  const payload = typeof source === 'string' ? { html: source, headings: [], title: '' } : source || {}
  let page = normalizeHtmlOptions(options)
  if (page.theme === HTML_CURRENT_THEME) {
    if (typeof themeCss === 'string' && themeCss.trim()) return buildThemedHtmlDocument(payload, page, themeCss)
    page = { ...page, theme: 'clean', customTheme: '' }
  }
  const theme = THEMES[page.theme]
  const title = String(payload.title || 'HorseMD')
  const maxWidth = WIDTHS[page.contentWidth]
  const shellWidth = maxWidth === 'none'
    ? 'width:calc(100% - 40px);max-width:none;'
    : `width:min(calc(100% - 40px),${maxWidth});max-width:${maxWidth};`
  const cover = page.includeDocumentTitle && title
    ? `<header class="hm-html-cover"><h1>${escapeHtml(title)}</h1></header>`
    : ''
  const toc = placeToc(payload.headings, page)
  const css = `
    :root{color-scheme:${page.theme === 'night' ? 'dark' : 'light'};--bg:${theme.bg};--page:${theme.page};--text:${theme.text};--muted:${theme.muted};--line:${theme.line};--soft:${theme.soft};--accent:${theme.accent};--code:${theme.code};--content-width:${maxWidth};--font-size:${page.fontSizePx}px;--line-height:${page.lineHeight}}
    *{box-sizing:border-box}html{scroll-behavior:smooth;background:var(--bg)}body{margin:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans SC","PingFang SC",sans-serif;font-size:var(--font-size);line-height:var(--line-height);letter-spacing:0}
    .hm-html-shell{${shellWidth}margin:32px auto;min-height:calc(100vh - 64px);padding:clamp(30px,6vw,72px);background:var(--page);box-shadow:0 10px 34px rgba(20,24,22,.08)}
    .hm-html-cover{padding-bottom:2rem;margin-bottom:2.5rem;border-bottom:1px solid var(--line)}.hm-html-cover h1{margin:0;font-size:2.4em;line-height:1.18}
    .doc{overflow-wrap:anywhere}.doc>*:first-child{margin-top:0}.doc>*:last-child{margin-bottom:0}
    h1,h2,h3,h4,h5,h6{line-height:1.3;margin:1.8em 0 .65em;font-weight:650;letter-spacing:0;scroll-margin-top:24px}h1{font-size:2em}h2{font-size:1.6em;border-bottom:1px solid var(--line);padding-bottom:.3em}h3{font-size:1.3em}h4{font-size:1.12em}h5,h6{font-size:1em}
    p{margin:.75em 0}a{color:var(--accent);text-decoration-thickness:1px;text-underline-offset:.18em}hr{border:0;border-top:1px solid var(--line);margin:2.2em 0}blockquote{margin:1.1em 0;padding:.2em 1em;border-inline-start:3px solid var(--accent);color:var(--muted);background:var(--soft)}
    ul,ol{padding-inline-start:1.6em}li{margin:.22em 0}li>p{margin:.15em 0}input[type="checkbox"]{accent-color:var(--accent)}li:has(>input[type="checkbox"]){display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;column-gap:.55em;list-style:none}li>input[type="checkbox"]{margin:.55em 0 0;opacity:1}li>input[type="checkbox"]+p,li:has(>input[type="checkbox"])>:not(input) p{margin:.15em 0}
    code{font-family:"SFMono-Regular",Consolas,"Liberation Mono",monospace;font-size:.9em;background:var(--code);border:1px solid var(--line);border-radius:4px;padding:.12em .34em}pre{overflow:auto;margin:1.2em 0;padding:1em 1.1em;background:var(--code);border:1px solid var(--line);border-radius:6px;line-height:1.55}pre code{padding:0;border:0;background:transparent;font-size:.88em;white-space:pre}
    table{border-collapse:collapse;width:max-content;max-width:100%;margin:1.25em 0;background:var(--page)}th,td{border:1px solid var(--line);padding:.42em .68em;text-align:start;vertical-align:top}pre,math{direction:ltr;text-align:left}th{background:var(--soft);font-weight:650}td p,th p{margin:0}td p:empty::after,th p:empty::after{content:"\\200B"}
    img,svg{display:block;max-width:100%;height:auto;margin:1.4em auto}figure{margin:1.5em 0;overflow:auto;text-align:center}figure[data-hm-pdf-align="left"]{text-align:left}figure[data-hm-pdf-align="right"]{text-align:right}figure[data-hm-pdf-align="left"]>img{margin-left:0}figure[data-hm-pdf-align="right"]>img{margin-right:0}:is(p,h1,h2,h3,h4,h5,h6)[align="left"]{text-align:left}:is(p,h1,h2,h3,h4,h5,h6)[align="center"]{text-align:center}:is(p,h1,h2,h3,h4,h5,h6)[align="right"]{text-align:right}figcaption{margin-top:-.6em;color:var(--muted);font-size:.9em;line-height:1.5}.hm-code-line{display:block;min-height:1.55em;white-space:pre-wrap}.hm-code-line-num{display:inline-block;width:2.6em;margin-right:1em;padding-right:.9em;border-right:1px solid var(--line);color:var(--muted);text-align:right;font-size:.86em;vertical-align:top;user-select:none;-webkit-user-select:none}.hm-code-line-text{white-space:pre-wrap}math[display="block"]{display:block;display:block math;text-align:center;max-width:100%;overflow-x:auto;overflow-y:hidden;margin:1.4em auto;padding:.2em 0}
    .hm-frontmatter-export{margin:0 0 2em;padding:.7em 1em;border:1px solid var(--line);border-radius:6px;background:var(--soft);font-size:.88em;line-height:1.55}.hm-frontmatter-export dl{display:grid;grid-template-columns:max-content minmax(0,1fr);column-gap:1.2em;row-gap:.3em;margin:0}.hm-frontmatter-export dt{color:var(--muted);font-family:"SFMono-Regular",Consolas,"Liberation Mono",monospace;font-size:.92em}.hm-frontmatter-export dd{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}.hm-frontmatter-export pre{margin:0;padding:0;border:0;background:transparent;white-space:pre-wrap}
    .hm-html-toc{margin:0 0 2.5rem;padding:1rem 1.25rem;border:1px solid var(--line);background:var(--soft);font-size:.92em;line-height:1.5}.hm-html-toc h2{margin:0 0 .5rem;padding:0;border:0;font-size:1.1em}.hm-html-toc ol{list-style:none;margin:0;padding-left:0}.hm-html-toc ol ol{padding-left:1.2em}.hm-html-toc li{margin:.15em 0}.hm-html-toc a{color:var(--text);text-decoration:none}.hm-html-toc a:hover{color:var(--accent);text-decoration:underline}
    @media(max-width:720px){.hm-html-shell{width:100%;max-width:none;margin:0;min-height:100vh;padding:24px 20px;box-shadow:none}.hm-html-cover h1{font-size:2em}}
    @media print{html,body{background:#fff}.hm-html-shell{width:auto;max-width:none;margin:0;padding:0;box-shadow:none}}
  `
  // The user's CSS comes after ours, so it wins at equal specificity.
  const customStyle = page.customCss ? `<style>${escapeStyleText(page.customCss)}</style>` : ''
  // `#write` / `.markdown-body` are Typora's hooks: its snippets
  // (`#write { direction: rtl; }`) work unchanged.
  const main = `<main class="hm-html-shell">${cover}${toc.top}<article id="write" class="doc markdown-body">${page.includeFrontmatter ? payload.html || '' : withoutFrontmatter(payload.html)}</article></main>`
  const head = documentHead({ payload, page, title, side: toc.side })
  if (!toc.side) return `${head}<style>${css}</style>${customStyle}</head><body>${main}</body></html>`
  return `${head}<style>${css}${SIDE_TOC_CSS}${SIDE_TOC_PAGE_CSS}</style>${customStyle}</head><body class="typora-export-show-outline"><div class="typora-export-content">${toc.side}${main}</div>${sideTocScript(toc.side)}</body></html>`
}

// ---------------------------------------------------------------------------
// The 'current' style (#198 step 2): the editor's Typora theme, laid out as
// Typora exports — body.typora-export > .typora-export-content > #write —
// so the theme's selectors match. Our own CSS is only what the document
// needs to stand up (page, widths, tables, code rows, task boxes, formulas,
// the YAML table, contents) with zero specificity (`:where`): any theme rule
// wins. Its page and text colours are Typora's (`--bg-color` / `--text-color`,
// else white and #333). Order: ours, the theme, the custom CSS.
const MONO = 'var(--monospace,"SFMono-Regular",Consolas,"Liberation Mono",Menlo,monospace)'
export const THEMED_BASE_CSS = [
  ':where(*),:where(*)::before,:where(*)::after{box-sizing:border-box}',
  ':where(html){background-color:var(--bg-color,#fff);color:var(--text-color,#333);font-family:"Helvetica Neue",Helvetica,Arial,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;line-height:1.6;-webkit-text-size-adjust:100%}',
  // Covers the window, so a theme painting only <body> paints all of it.
  ':where(body){margin:0;min-height:100vh;background:inherit}',
  ':where(#write){max-width:860px;margin:0 auto;padding:30px 30px 100px;overflow-wrap:break-word}',
  ':where(.hm-html-cover){margin:0 0 2em}',
  ':where(.hm-html-cover h1){margin:0}',
  ':where(img){max-width:100%;height:auto}',
  ':where(figure){margin:1.2em 0;overflow:auto;text-align:center}',
  ':where(figure[data-hm-pdf-align="left"]){text-align:left}',
  ':where(figure[data-hm-pdf-align="right"]){text-align:right}',
  // Aligned paragraphs / headings: the user's choice, above a theme's `#write p`.
  '#write :is(p,h1,h2,h3,h4,h5,h6)[align="left"]{text-align:left}',
  '#write :is(p,h1,h2,h3,h4,h5,h6)[align="center"]{text-align:center}',
  '#write :is(p,h1,h2,h3,h4,h5,h6)[align="right"]{text-align:right}',
  ':where(figcaption){margin-top:.3em;font-size:.9em;opacity:.75}',
  ':where(table){border-collapse:collapse;border-spacing:0;max-width:100%}',
  ':where(th,td){padding:.4em .7em;border:1px solid rgba(127,127,127,.35);text-align:start;vertical-align:top}',
  // Text from right to left (#218): code and formulas are not.
  ':where(pre,math){direction:ltr;text-align:left}',
  ':where(td p,th p){margin:0}',
  ':where(td p:empty,th p:empty)::after{content:"\\200B"}',
  `:where(code,kbd,samp,pre){font-family:${MONO}}`,
  ':where(pre){overflow:auto}',
  ':where(.md-fences){display:block;margin:1em 0;padding:.7em 1em;border-radius:4px;background:rgba(127,127,127,.08);font-size:.9em;line-height:1.55;white-space:pre}',
  ':where(.hm-code-line){display:block;min-height:1.55em;min-height:1lh;white-space:pre-wrap}',
  ':where(.hm-code-line-num){display:inline-block;width:2.6em;margin-right:1em;padding-right:.9em;border-right:1px solid rgba(127,127,127,.35);opacity:.6;text-align:right;font-size:.86em;vertical-align:top;user-select:none;-webkit-user-select:none}',
  ':where(.hm-code-line-text){white-space:pre-wrap}',
  // Typora's task items: no bullet, the box in the gutter beside the first line.
  ':where(.md-task-list-item){position:relative;list-style-type:none}',
  ':where(.md-task-list-item>input){position:absolute;top:0;left:0;margin:calc(1em - 10px) 0 0 -1.2em}',
  ':where(.md-task-list-item>p:first-of-type){margin-top:0}',
  ':where(math[display="block"]){display:block;display:block math;text-align:center;max-width:100%;overflow-x:auto;overflow-y:hidden;margin:1em auto;padding:.2em 0}',
  ':where(.hm-frontmatter-export){margin:0 0 2em;padding:.7em 1em;border:1px solid rgba(127,127,127,.35);border-radius:6px;font-size:.88em;line-height:1.55}',
  ':where(.hm-frontmatter-export dl){display:grid;grid-template-columns:max-content minmax(0,1fr);column-gap:1.2em;row-gap:.3em;margin:0}',
  `:where(.hm-frontmatter-export dt){opacity:.7;font-family:${MONO};font-size:.92em}`,
  ':where(.hm-frontmatter-export dd){margin:0;overflow-wrap:anywhere;white-space:pre-wrap}',
  ':where(.hm-frontmatter-export pre){margin:0;padding:0;border:0;background:transparent;white-space:pre-wrap}',
  ':where(.hm-html-toc){margin:0 0 2.5em}',
  ':where(.hm-html-toc ol){list-style:none;margin:.25em 0;padding-left:0}',
  ':where(.hm-html-toc ol ol){padding-left:1.2em}',
  ':where(.hm-html-toc li){margin:.25em 0}',
  ':where(.hm-html-toc a){text-decoration:none}'
].join('\n')

// The export snapshot keeps the editor's wrappers; a theme styles Typora's
// shapes by element, so the 'current' style rewrites them (the snapshot's own
// output, matched exactly — the other styles and the PDF keep it as is):
//   - list items: the editor's `<ul><div><li><div><div>…` becomes
//     `<ul><li>…` (a task item `<li><input><p>…`), so `ul > li`, `li > p`
//     and `.md-task-list-item > input` match as in Typora;
//   - a fenced block is `pre.md-fences` with the code straight inside — a
//     theme's inline `code { … }` (background, border, colour) never reaches
//     Typora's code blocks, and must not reach ours;
//   - a table cell holds its text, not a <p> (a theme's `p { margin }` would
//     make every row taller). An empty cell keeps one line.
export function typoraExportHtml(html) {
  return String(html || '')
    .replace(/<div>(<li\b)/g, '$1')
    .replace(/(<\/li>)<\/div>/g, '$1')
    .replace(/(<li\b[^>]*>)((?:<input\b[^>]*>)?)<div><div>/g, '$1$2')
    .replace(/<\/div><\/div>(<\/li>)/g, '$1')
    .replace(/<pre class="md-fences"([^>]*)><code>([\s\S]*?)<\/code><\/pre>/g, '<pre class="md-fences"$1>$2</pre>')
    .replace(/(<t[dh]\b[^>]*>)<p>((?:(?!<\/?p\b)[\s\S])*?)<\/p>(<\/t[dh]>)/g, (_match, open, content, close) =>
      `${open}${content || '<br>'}${close}`)
}

function buildThemedHtmlDocument(payload, page, themeCss) {
  const title = String(payload.title || 'HorseMD')
  const cover = page.includeDocumentTitle && title
    ? `<header class="hm-html-cover"><h1>${escapeHtml(title)}</h1></header>`
    : ''
  const toc = placeToc(payload.headings, page)
  const customStyle = page.customCss ? `<style>${escapeStyleText(page.customCss)}</style>` : ''
  const content = typoraExportHtml(page.includeFrontmatter ? payload.html || '' : withoutFrontmatter(payload.html))
  return `${documentHead({ payload, page, title, side: toc.side })}<style>${THEMED_BASE_CSS}${toc.side ? SIDE_TOC_CSS : ''}</style><style>${escapeStyleText(themeCss)}</style>${customStyle}</head><body class="typora-export${toc.side ? ' typora-export-show-outline' : ''}"><div class="typora-export-content">${toc.side}<article id="write" class="doc markdown-body">${cover}${toc.top}${content}</article></div>${sideTocScript(toc.side)}</body></html>`
}
