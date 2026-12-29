import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { buildHtmlDocument, buildHtmlToc, escapeStyleText, HTML_EXPORT_CSP, HTML_EXPORT_SIDE_TOC_CSP, THEMED_BASE_CSS, typoraExportHtml } from '../src/main/html-document.js'
import { SIDE_TOC_CSS, SIDE_TOC_SCRIPT, SIDE_TOC_SCRIPT_HASH } from '../src/shared/export/html-side-toc.js'
import { frontmatterDocumentLanguage } from '../src/shared/export/frontmatter.js'
import {
  createHtmlOptions,
  HTML_CUSTOM_CSS_MAX,
  HTML_THEMES,
  normalizeHtmlDir,
  normalizeHtmlLang,
  normalizeHtmlOptions,
  normalizeHtmlThemeFile
} from '../src/shared/html-options.js'

const options = normalizeHtmlOptions({ theme: 'night', contentWidth: 'wide', fontSizePx: 19, lineHeight: 2, includeDocumentTitle: true, includeToc: true, tocPosition: 'top', tocDepth: 2, tocTitle: '目录' })
assert.equal(options.theme, 'night')
assert.equal(options.fontSizePx, 19)
assert.equal(normalizeHtmlOptions({ fontSizePx: 99 }).fontSizePx, 24)

const headings = [
  { id: 'h1', level: 1, text: '第一章' },
  { id: 'h2', level: 2, text: '细节' },
  { id: 'h3', level: 3, text: '隐藏' }
]
const toc = buildHtmlToc(headings, options)
assert.match(toc, /第一章/)
assert.match(toc, /细节/)
assert.doesNotMatch(toc, /隐藏/)

const html = buildHtmlDocument({ title: '<unsafe>', html: '<h1 id="h1">正文</h1>', headings }, options)
assert.match(html, /&lt;unsafe&gt;/)
assert.match(html, /Content-Security-Policy/)
assert.match(html, /script-src|default-src 'none'/)
assert.doesNotMatch(html, /<script/i)
assert.match(html, /--font-size:19px/)
assert.match(html, /<article id="write" class="doc markdown-body"><h1 id="h1">正文<\/h1><\/article>/)

// #205: the contents in a sidebar (Typora), the default place.
{
  assert.equal(normalizeHtmlOptions({}).tocPosition, 'side')
  assert.equal(normalizeHtmlOptions({ tocPosition: 'top' }).tocPosition, 'top')
  assert.equal(normalizeHtmlOptions({ tocPosition: 'bottom' }).tocPosition, 'side')

  // The one script: allowed by its hash, in the export and (for the preview
  // frame, which inherits it) in the app's own CSP.
  const hash = `sha256-${createHash('sha256').update(SIDE_TOC_SCRIPT).digest('base64')}`
  assert.equal(SIDE_TOC_SCRIPT_HASH, hash, `html-side-toc.js: SIDE_TOC_SCRIPT_HASH must be ${hash}`)
  const index = await readFile(new URL('../src/renderer/index.html', import.meta.url), 'utf8')
  assert.equal(/script-src ([^;"]*)/.exec(index)?.[1], `'self' '${hash}'`, `src/renderer/index.html: script-src must be 'self' '${hash}'`)
  assert.equal(HTML_EXPORT_SIDE_TOC_CSP, `${HTML_EXPORT_CSP}; script-src '${hash}'`)
  assert.doesNotMatch(SIDE_TOC_SCRIPT, /<\/script|<!--/i, 'the script cannot end its element')

  const source = {
    title: 'Doc',
    html: '<h1 id="a">甲</h1><h3 id="b">乙 &amp; "丙"</h3><h2 id="c">丁</h2><h4 id="d">戊</h4>',
    headings: [{ id: 'a', level: 1, text: '甲' }, { id: 'b"><script>x</script>', level: 3, text: '乙 & "丙" <i>' }, { id: 'c', level: 2, text: '丁' }, { id: 'd', level: 4, text: '戊' }]
  }
  const csp = (doc) => /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(doc)?.[1]
  const scripts = (doc) => [...doc.replace(/<style>[\s\S]*?<\/style>/g, '').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1])
  const check = (doc, label) => {
    assert.equal(csp(doc), HTML_EXPORT_SIDE_TOC_CSP, label)
    assert.deepEqual(scripts(doc), [SIDE_TOC_SCRIPT], `${label}: our script and no other`)
    assert.match(doc, /<body class="(?:typora-export )?typora-export-show-outline"><div class="typora-export-content"><nav class="typora-export-sidebar" aria-label="目录"><div class="outline-content"><ul><li class="outline-item-wrapper outline-h1">/, label)
    assert.ok(doc.includes('<a class="outline-label" href="#b&quot;&gt;&lt;script&gt;x&lt;/script&gt;" data-text="乙 &amp; &quot;丙&quot; &lt;i&gt;"><bdi>乙 &amp; &quot;丙&quot; &lt;i&gt;</bdi></a>'), `${label}: id and text escaped`)
    assert.equal((doc.match(/class="outline-label"/g) || []).length, 3, `${label}: H1–H3 by default`)
    assert.doesNotMatch(doc, /<nav class="hm-html-toc"/, `${label}: not twice`)
    assert.ok(doc.includes(SIDE_TOC_CSS), label)
  }
  for (const theme of HTML_THEMES) check(buildHtmlDocument(source, { theme, includeToc: true, tocTitle: '目录' }), theme)
  const themed = buildHtmlDocument(source, { theme: 'current', customTheme: 'x.css', includeToc: true, tocTitle: '目录', includeDocumentTitle: true }, { themeCss: 'ul { margin: 9px; }' })
  check(themed, 'current theme')
  assert.ok(themed.indexOf('typora-export-sidebar" aria') < themed.indexOf('<article id="write"'), 'beside #write, not inside it')
  assert.ok(themed.indexOf(SIDE_TOC_CSS) < themed.indexOf('ul { margin: 9px; }'), 'a theme may restyle the sidebar')

  // Everything else stays without a script, under the strict policy.
  const plain = [
    buildHtmlDocument(source, {}),
    buildHtmlDocument(source, { includeToc: true, tocPosition: 'top' }),
    buildHtmlDocument({ html: '<p>x</p>', headings: [] }, { includeToc: true }),
    buildHtmlDocument({ html: '<h4 id="d">戊</h4>', headings: [{ id: 'd', level: 4, text: '戊' }] }, { includeToc: true })
  ]
  for (const doc of plain) {
    assert.deepEqual(scripts(doc), [])
    assert.equal(csp(doc), HTML_EXPORT_CSP)
    assert.doesNotMatch(doc, /typora-export-/)
  }
}

// #198: custom CSS, CSP, Typora hooks, lang / dir.
{
  const styles = (doc) => [...doc.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1])
  const csp = (doc) => /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(doc)?.[1]
  const plain = buildHtmlDocument({ html: '<p>x</p>' }, {})
  assert.equal(styles(plain).length, 1, 'no custom CSS → one style element')
  assert.equal(normalizeHtmlOptions({ customCss: '   \n ' }).customCss, '')
  assert.equal(normalizeHtmlOptions({ customCss: 42 }).customCss, '')
  assert.equal(normalizeHtmlOptions({ customCss: 'a'.repeat(HTML_CUSTOM_CSS_MAX + 10) }).customCss.length, HTML_CUSTOM_CSS_MAX)
  assert.equal(
    csp(plain),
    "default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline' https:; font-src data: https:; base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'"
  )
  assert.equal(csp(plain), HTML_EXPORT_CSP)
  assert.doesNotMatch(csp(plain), /script-src[^;]*(?:https|unsafe)/)

  const rtl = buildHtmlDocument({ html: '<p>x</p>' }, { customCss: '  #write { direction: rtl; }  ' })
  const [builtIn, custom] = styles(rtl)
  assert.match(builtIn, /--font-size:17px/, 'the built-in style comes first')
  assert.equal(custom, '#write { direction: rtl; }', 'the custom CSS comes second, trimmed')
  assert.ok(rtl.indexOf(custom) > rtl.indexOf('--font-size:17px'))
  assert.ok(rtl.indexOf(custom) < rtl.indexOf('</head>'))

  // `</style` (any case) cannot end the element: no extra element, no script.
  const hostile = '#write::after { content: "</style><script>alert(1)</script>" }\np { color: red } </STYLE ><img src=x onerror=alert(2)>'
  const escaped = buildHtmlDocument({ html: '<p>x</p>' }, { customCss: hostile })
  assert.equal((escaped.match(/<style>/g) || []).length, 2)
  assert.equal((escaped.match(/<\/style>/gi) || []).length, 2, 'only our two closing tags')
  assert.doesNotMatch(escaped, /<\/style><script>/i)
  assert.doesNotMatch(escaped.replace(/<style>[\s\S]*?<\/style>/g, ''), /<script|<img/i, 'nothing leaks out of the style element')
  assert.equal(escapeStyleText('a</style>b</STYLE c'), 'a<\\/style>b<\\/STYLE c')
  assert.equal(styles(escaped)[1], escapeStyleText(hostile.trim()))

  // lang / dir: front matter (Pandoc metadata) wins, else the interface language.
  assert.match(plain, /<html lang="zh-CN">/, 'default lang as before')
  assert.match(buildHtmlDocument({ html: '<p>x</p>' }, { lang: 'en' }), /<html lang="en">/)
  assert.match(buildHtmlDocument({ html: '<p>x</p>' }, createHtmlOptions('Contents', 'en')), /<html lang="en">/)
  assert.match(buildHtmlDocument({ html: '<p>x</p>' }, { lang: 'en" onload="x' }), /<html lang="zh-CN">/, 'a bad interface lang falls back')
  const arabic = buildHtmlDocument({ html: '<p>x</p>', frontmatter: 'title: Test\nlang: ar\ndir: rtl\n' }, { lang: 'en' })
  assert.match(arabic, /<html lang="ar" dir="rtl">/)
  assert.match(
    buildHtmlDocument({ html: '<p>x</p>', frontmatter: 'lang: "he-IL"  # Hebrew\r\ndir: \'RTL\'' }, {}),
    /<html lang="he-IL" dir="rtl">/,
    'quotes, comments, CRLF and case'
  )
  assert.match(buildHtmlDocument({ html: '<p>x</p>', frontmatter: 'lang: zh_TW' }, {}), /<html lang="zh-TW">/)
  assert.match(
    buildHtmlDocument({ html: '<p>x</p>', frontmatter: 'dir: sideways\nlang: <b>' }, { lang: 'en' }),
    /<html lang="en">/,
    'invalid dir / lang are ignored'
  )
  assert.match(
    buildHtmlDocument({ html: '<p>x</p>', frontmatter: 'meta:\n  lang: ar\n  dir: rtl' }, { lang: 'en' }),
    /<html lang="en">/,
    'only top-level keys count'
  )
  assert.match(
    buildHtmlDocument({ html: '<p>x</p>', frontmatter: 'lang: ar\ndir: rtl' }, { lang: 'en', includeFrontmatter: false }),
    /<html lang="ar" dir="rtl">/,
    'metadata applies when the YAML table is left out'
  )
  assert.deepEqual(frontmatterDocumentLanguage('lang: fa\ndir: auto\nlang: en'), { lang: 'fa', dir: 'auto' })
  assert.deepEqual(frontmatterDocumentLanguage(undefined), { lang: '', dir: '' })
  assert.equal(normalizeHtmlLang('en-US'), 'en-US')
  assert.equal(normalizeHtmlLang('x'), '')
  assert.equal(normalizeHtmlDir('LTR'), 'ltr')
  assert.equal(normalizeHtmlDir('up'), '')
}

{
  const fm = '<section class="hm-frontmatter-export" data-hm-pdf-preserve=""><dl><dt>name</dt><dd>council</dd></dl></section><p>body</p>'
  assert.equal(normalizeHtmlOptions({}).includeFrontmatter, true)
  assert.match(buildHtmlDocument({ html: fm }, {}), /hm-frontmatter-export[\s\S]*council[\s\S]*body/)
  const off = buildHtmlDocument({ html: fm }, { includeFrontmatter: false })
  assert.ok(!off.includes('council') && off.includes('<p>body</p>'))
}

// #198 step 2: 当前主题 — the editor's custom (Typora) theme as the style.
{
  const styles = (doc) => [...doc.slice(0, doc.indexOf('</head>')).matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1])

  // Options: 'current' needs a theme file, and only it carries one.
  assert.equal(normalizeHtmlOptions({ theme: 'current' }).theme, 'clean', 'no theme file → clean')
  assert.equal(normalizeHtmlOptions({ theme: 'current' }).customTheme, '')
  assert.equal(normalizeHtmlOptions({ theme: 'current', customTheme: 'night.css' }).theme, 'current')
  assert.equal(normalizeHtmlOptions({ theme: 'current', customTheme: ' vue/vue.css ' }).customTheme, 'vue/vue.css')
  assert.equal(normalizeHtmlOptions({ theme: 'paper', customTheme: 'night.css' }).customTheme, '', 'another style carries no theme file')
  assert.equal(normalizeHtmlOptions({ theme: 'nonsense', customTheme: 'night.css' }).theme, 'clean')
  for (const bad of ['../x.css', 'a/../../x.css', '/etc/x.css', '\\x.css', 'C:\\x.css', 'x.txt', '', '   ', 42, null]) {
    assert.equal(normalizeHtmlThemeFile(bad), '', `theme file ${JSON.stringify(bad)} refused`)
    assert.equal(normalizeHtmlOptions({ theme: 'current', customTheme: bad }).theme, 'clean')
  }
  assert.equal(normalizeHtmlOptions({}).customTheme, '')

  // What the export snapshot gives (editor-pdf-content.js): list items in the
  // editor's wrappers, a task item with Typora's classes, a fenced block, cells.
  const snapshot = [
    '<ul><div><li><div><div><p>一</p><ul><div><li class="md-task-list-item task-list-item task-list-done checked"><input type="checkbox" disabled="" checked=""><div><div><p>完成</p></div></div></li></div></ul></div></div></li></div><div><li><div><div><p>二</p></div></div></li></div></ul>',
    '<pre class="md-fences"><code><span class="hm-code-line"><span class="hm-code-line-num">1</span><span class="hm-code-line-text">const a = 1</span></span></code></pre>',
    '<table><thead><tr><th><p>头</p></th><th><p></p></th></tr></thead><tbody><tr><td><p><strong>粗</strong> 体</p></td><td><p>a</p><p>b</p></td></tr></tbody></table>'
  ].join('')
  const source = {
    title: 'Doc <T>',
    html: `<h1 id="h1">正文</h1>${snapshot}`,
    headings: [{ id: 'h1', level: 1, text: '正文' }],
    frontmatter: 'lang: ar\ndir: rtl\n'
  }
  const themeCss = 'body { background: #202124; color: #ddd; }\n#write { max-width: 700px; }\n.x::after { content: "</style><script>alert(1)</script>" }'
  const options = { theme: 'current', customTheme: 'night.css', customCss: '#write { direction: rtl; }', includeDocumentTitle: true, includeToc: true, tocPosition: 'top', tocTitle: '目录', fontSizePx: 22, contentWidth: 'wide' }
  const doc = buildHtmlDocument(source, options, { themeCss })

  // Typora's export structure, cover and contents inside #write.
  assert.match(doc, /<body class="typora-export"><div class="typora-export-content"><article id="write" class="doc markdown-body"><header class="hm-html-cover"><h1>Doc &lt;T&gt;<\/h1><\/header><nav class="hm-html-toc"><h2>目录<\/h2>/)
  assert.ok(doc.endsWith('</article></div></body></html>'))
  assert.doesNotMatch(doc, /hm-html-shell/, 'no page card of our own')
  assert.match(doc, /<html lang="ar" dir="rtl">/, 'front matter lang / dir as in the other styles')
  assert.equal(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(doc)?.[1], HTML_EXPORT_CSP)

  // Ours, the theme, the custom CSS — in that order.
  const [base, theme, custom, ...rest] = styles(doc)
  assert.equal(rest.length, 0)
  assert.equal(base, THEMED_BASE_CSS)
  assert.equal(theme, escapeStyleText(themeCss))
  assert.equal(custom, '#write { direction: rtl; }')
  assert.equal(styles(buildHtmlDocument(source, { ...options, customCss: '' }, { themeCss })).length, 2, 'no custom CSS → ours + the theme')

  // `</style` in the theme cannot end its element.
  assert.equal((doc.match(/<\/style>/gi) || []).length, 3)
  assert.doesNotMatch(doc.replace(/<style>[\s\S]*?<\/style>/g, ''), /<script/i)

  // Our CSS: zero specificity, nothing the theme must fight. Every selector is
  // :where(…) groups, combinators and at most a pseudo-element.
  const withoutWhere = (selector) => {
    let out = ''
    for (let index = 0; index < selector.length;) {
      if (!selector.startsWith(':where(', index)) { out += selector[index]; index += 1; continue }
      let depth = 0
      let end = index + ':where'.length
      for (; end < selector.length; end += 1) {
        if (selector[end] === '(') depth += 1
        else if (selector[end] === ')' && --depth === 0) break
      }
      index = end + 1
    }
    return out
  }
  const splitList = (list) => {
    const parts = []
    let depth = 0
    let start = 0
    for (let index = 0; index < list.length; index += 1) {
      if (list[index] === '(') depth += 1
      else if (list[index] === ')') depth -= 1
      else if (list[index] === ',' && depth === 0) { parts.push(list.slice(start, index)); start = index + 1 }
    }
    return [...parts, list.slice(start)]
  }
  const rules = THEMED_BASE_CSS.split('\n').filter(Boolean)
  assert.ok(rules.length > 20)
  // The one exception: an alignment the user set (段落对齐, 2026-12-15)
  // beats a theme's `#write p { text-align: justify }`.
  const alignRules = rules.filter((rule) => /^#write :is\(p,h1,h2,h3,h4,h5,h6\)\[align="(?:left|center|right)"\]\{text-align:(?:left|center|right)\}$/.test(rule))
  assert.equal(alignRules.length, 3, 'aligned paragraphs: three rules')
  for (const rule of rules.filter((one) => !alignRules.includes(one))) {
    assert.ok(!rule.startsWith('@'), `no at-rule in the base: ${rule}`)
    for (const selector of splitList(rule.slice(0, rule.indexOf('{')))) {
      assert.ok(selector.trim().startsWith(':where('), `selector inside :where: ${selector}`)
      assert.equal(withoutWhere(selector).replace(/::(?:before|after)\b/g, '').replace(/[\s>]/g, ''), '', `zero specificity: ${selector}`)
    }
  }
  assert.doesNotMatch(base, /color-scheme/, 'the theme decides light or dark')
  assert.doesNotMatch(base, /var\(--(?:page|accent|line|soft|muted|code|font-size|line-height|content-width)\b/, 'none of our style variables')
  assert.doesNotMatch(doc, /--font-size:22px|1040px/, 'font size and width are the theme\'s')
  assert.match(base, /:where\(html\)\{background-color:var\(--bg-color,#fff\);color:var\(--text-color,#333\)/, 'Typora\'s white page + #333')
  assert.match(base, /:where\(#write\)\{max-width:860px;margin:0 auto;padding:30px 30px 100px/)

  // Typora's shapes: plain list items, a task item `li > input + p`, code
  // straight in pre.md-fences, cell text without <p>.
  const article = doc.slice(doc.indexOf('<article'), doc.indexOf('</article>'))
  assert.ok(article.includes('<ul><li><p>一</p><ul><li class="md-task-list-item task-list-item task-list-done checked"><input type="checkbox" disabled="" checked=""><p>完成</p></li></ul></li><li><p>二</p></li></ul>'), 'list items unwrapped')
  assert.ok(article.includes('<pre class="md-fences"><span class="hm-code-line"><span class="hm-code-line-num">1</span><span class="hm-code-line-text">const a = 1</span></span></pre>'), 'no <code> in a fenced block')
  assert.ok(article.includes('<th>头</th><th><br></th>'), 'header cells: text; an empty cell keeps a line')
  assert.ok(article.includes('<td><strong>粗</strong> 体</td>'))
  assert.ok(article.includes('<td><p>a</p><p>b</p></td>'), 'a cell with two paragraphs is left as it is')
  assert.equal(typoraExportHtml('<td style="text-align: center;"><p>b</p></td>'), '<td style="text-align: center;">b</td>', 'a cell keeps the side of its column')
  assert.equal(typoraExportHtml('<li><div><div><div>raw</div></div></div></li>'), '<li><div>raw</div></li>', 'a raw HTML block first in an item keeps its own div')
  assert.equal(typoraExportHtml('<pre><code>x</code></pre>'), '<pre><code>x</code></pre>', 'only our fenced blocks')

  // YAML table left out, as in the other styles.
  const fm = '<section class="hm-frontmatter-export"><dl><dt>name</dt><dd>council</dd></dl></section><p>body</p>'
  assert.ok(buildHtmlDocument({ html: fm }, options, { themeCss }).includes('council'))
  assert.ok(!buildHtmlDocument({ html: fm }, { ...options, includeFrontmatter: false }, { themeCss }).includes('council'))

  // No theme CSS (a phone, a theme that could not be read): exactly clean.
  const clean = buildHtmlDocument(source, { ...options, theme: 'clean' })
  assert.equal(buildHtmlDocument(source, options), clean)
  assert.equal(buildHtmlDocument(source, options, {}), clean)
  assert.equal(buildHtmlDocument(source, options, { themeCss: ' \n ' }), clean)
  assert.equal(buildHtmlDocument(source, { theme: 'current' }, { themeCss }), buildHtmlDocument(source, {}), 'no theme file → clean, theme CSS ignored')
  assert.ok(clean.includes(snapshot), 'the clean style keeps the snapshot as it is')
  assert.match(clean, /<body><main class="hm-html-shell">/)
  // The built-in styles never look at a theme CSS argument.
  for (const name of HTML_THEMES) {
    assert.equal(buildHtmlDocument(source, { ...options, theme: name }, { themeCss }), buildHtmlDocument(source, { ...options, theme: name }), `${name} unchanged`)
  }
}

console.log('html document tests passed')

