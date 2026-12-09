import assert from 'node:assert/strict'
import { buildHtmlDocument, buildHtmlToc, escapeStyleText, HTML_EXPORT_CSP } from '../src/main/html-document.js'
import { frontmatterDocumentLanguage } from '../src/shared/export/frontmatter.js'
import {
  createHtmlOptions,
  HTML_CUSTOM_CSS_MAX,
  normalizeHtmlDir,
  normalizeHtmlLang,
  normalizeHtmlOptions
} from '../src/shared/html-options.js'

const options = normalizeHtmlOptions({ theme: 'night', contentWidth: 'wide', fontSizePx: 19, lineHeight: 2, includeDocumentTitle: true, includeToc: true, tocDepth: 2, tocTitle: '目录' })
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

console.log('html document tests passed')

