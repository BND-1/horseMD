// Aligned paragraphs / headings (lib/aligned-block.js): the reading of
// `<p align="center">…</p>`, the writing from editor nodes, and that every
// written block reads back as the block it was (random round trips).
// Run: node scripts/test-aligned-block.mjs
import assert from 'node:assert/strict'
import { Schema } from '@milkdown/kit/prose/model'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { toMarkdown } from 'mdast-util-to-markdown'
import { gfmStrikethroughToMarkdown } from 'mdast-util-gfm-strikethrough'
import {
  alignedBlockHtml,
  convertAlignedBlocks,
  parseAlignedBlockHtml,
  plainAlignedBlocks,
  unspellableInAlignedBlock
} from '../src/renderer/src/lib/aligned-block.js'

let passed = 0
const test = (name, fn) => {
  try {
    fn()
    passed += 1
  } catch (error) {
    console.error(`FAIL ${name}`)
    throw error
  }
}

// --- a schema with the editor's names ---------------------------------------
const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'inline*', group: 'block', attrs: { align: { default: '' } } },
    heading: { content: 'inline*', group: 'block', attrs: { level: { default: 1 }, id: { default: '' }, align: { default: '' } } },
    text: { group: 'inline' },
    hardbreak: { inline: true, group: 'inline', attrs: { isInline: { default: false } } },
    image: { inline: true, group: 'inline', attrs: { src: { default: '' }, alt: { default: '' }, title: { default: '' } } },
    html: { inline: true, group: 'inline', atom: true, attrs: { value: { default: '' } } },
    math_inline: { inline: true, group: 'inline', atom: true, attrs: { value: { default: '' } } },
    footnote_reference: { inline: true, group: 'inline', atom: true, attrs: { label: { default: '1' } } }
  },
  marks: {
    link: { attrs: { href: { default: '' }, title: { default: null } }, inclusive: false },
    html_span: { attrs: { tag: { default: 'u' }, open: { default: '<u>' }, close: { default: '</u>' }, part: { default: 0 } } },
    highlight: { attrs: { color: { default: 'yellow' } } },
    strike_through: {},
    emphasis: { attrs: { marker: { default: '*' } } },
    strong: { attrs: { marker: { default: '*' } } },
    subscript: {},
    superscript: {},
    inlineCode: { excludes: '_' }
  }
})
const { nodes, marks } = schema
const text = (value, ...markList) => schema.text(value, markList)
const p = (align, ...content) => nodes.paragraph.create({ align }, content)
const h = (level, align, ...content) => nodes.heading.create({ level, align }, content)
const soft = () => nodes.hardbreak.create({ isInline: true })
const hard = () => nodes.hardbreak.create({ isInline: false })

// --- reading ----------------------------------------------------------------
const shape = (children) => children.map((node) => {
  if (node.type === 'text') return node.value
  if (node.type === 'break') return node.data?.isInline ? '⏎' : '<br>'
  if (node.type === 'html') return `html:${node.value}`
  if (node.type === 'inlineCode') return `code:${node.value}`
  if (node.type === 'image') return `img:${node.url}|${node.alt}|${node.title ?? ''}`
  const inner = shape(node.children || [])
  if (node.type === 'link') return { link: `${node.url}|${node.title ?? ''}`, inner }
  if (node.type === 'highlight') return { highlight: node.color, inner }
  return { [node.type]: inner }
})
const read = (html) => {
  const block = parseAlignedBlockHtml(html)
  return block && { tag: block.tag, align: block.align, content: shape(block.children) }
}

test('reads the plain shapes', () => {
  assert.deepEqual(read('<p align="center">落款</p>'), { tag: 'p', align: 'center', content: ['落款'] })
  assert.deepEqual(read('<h2 align="right">标题</h2>'), { tag: 'h2', align: 'right', content: ['标题'] })
  assert.deepEqual(read("<p align='left'>a</p>"), { tag: 'p', align: 'left', content: ['a'] })
  assert.deepEqual(read('<p align=center>a</p>\n'), { tag: 'p', align: 'center', content: ['a'] })
  assert.deepEqual(read('<P ALIGN="CENTER">a</P>'), { tag: 'p', align: 'center', content: ['a'] })
  assert.deepEqual(read('<h6 align="center">x</h6>'), { tag: 'h6', align: 'center', content: ['x'] })
})

test('reads the formatting tags', () => {
  assert.deepEqual(read('<p align="center">a <strong>b <em>c</em></strong> <del>d</del></p>').content,
    ['a ', { strong: ['b ', { emphasis: ['c'] }] }, ' ', { delete: ['d'] }])
  assert.deepEqual(read('<p align="center"><code>a &lt; b</code></p>').content, ['code:a < b'])
  assert.deepEqual(read('<p align="center"><a href="https://a.cn/?x=1&amp;y=2" title="t">l</a></p>').content,
    [{ link: 'https://a.cn/?x=1&y=2|t', inner: ['l'] }])
  assert.deepEqual(read('<p align="center"><img src="a b.png" alt="A"> x</p>').content, ['img:a b.png|A|', ' x'])
  assert.deepEqual(read('<p align="center"><mark class="hm-hl-red">r</mark></p>').content, [{ highlight: 'red', inner: ['r'] }])
  // Other tags stay inline HTML (the editor merges them into html_span).
  assert.deepEqual(read('<p align="center"><u>u</u><kbd>K</kbd></p>').content, ['html:<u>', 'u', 'html:</u>', 'html:<kbd>', 'K', 'html:</kbd>'])
  assert.deepEqual(read('<p align="center"><strong class="x">b</strong></p>').content, ['html:<strong class="x">', 'b', 'html:</strong>'])
  assert.deepEqual(read('<p align="center">a<!-- c -->b</p>').content, ['a', 'html:<!-- c -->', 'b'])
})

test('reads whitespace like a paragraph', () => {
  assert.deepEqual(read('<p align="center">\n  一行\n  二行\n</p>').content, ['一行', '⏎', '二行'])
  assert.deepEqual(read('<p align="center">a<br>\n  b</p>').content, ['a', '<br>', 'b'])
  assert.deepEqual(read('<p align="center">a<br>b</p>').content, ['a', '<br>', 'b'])
  assert.deepEqual(read('<p align="center">a&#10;b</p>').content, ['a', '⏎', 'b'])
  assert.deepEqual(read('<p align="center">&#x20;a&#x9;</p>').content, [' a\t'])
  assert.deepEqual(read('<p align="center">a &amp; &lt;b&gt; &quot; &copy; &#169; &#xA9; &bogus; &amp</p>').content,
    ['a & <b> " © © © &bogus; &amp'])
  assert.deepEqual(read('<p align="center">a\r\nb</p>').content, ['a', '⏎', 'b'])
  // A heading is one line: a line ending shows as a space.
  assert.deepEqual(read('<h2 align="center">a\n  b&#10;c</h2>').content, ['a', ' ', 'b', ' ', 'c'])
  // Text is literal: no Markdown inside HTML.
  assert.deepEqual(read('<p align="center">**a** $x$ ==h== `c` [l](u)</p>').content, ['**a** $x$ ==h== `c` [l](u)'])
})

test('anything else stays raw HTML', () => {
  for (const html of [
    '<p align="justify">a</p>',
    '<p align="center" style="color:red">a</p>',
    '<p style="text-align:center">a</p>',
    '<p>a</p>',
    '<div align="center">a</div>',
    '<p align="center">a</p>b',
    '<p align="center">a</p>\n<p align="center">b</p>',
    '<p align="center"><div>x</div></p>',
    '<p align="center"><table></table></p>',
    '<p align="center"><strong><em>a</strong></em></p>',
    '<p align="center"><strong>a</p>',
    '<p align="center">a</strong></p>',
    '<p align="center"><strong></strong></p>',
    '<p align="center"><code>a\nb</code></p>',
    '<p align="center"><code></code></p>',
    '<p align="center"><a href="x"><a href="y">n</a></a></p>',
    '<p align="center"></p>',
    '<p align="center">   </p>',
    '<p align="center"><br></p>',
    '<p align="center">&#x20;</p>',
    '<h7 align="center">a</h7>',
    '<p align="center" align="right">a</p>',
    '<p align="center">a</h2>',
    // Only raw HTML, nothing to read: the raw HTML block it was (an image
    // with a width, aligned-image.js keeps only the exact shape).
    '<p align="center"><img src="e.png" width="64"></p>',
    '<p align="center"><u></u></p>',
    '<p align="center"><!-- c --></p>',
    '<p align="center"><code> </code></p>'
  ]) assert.equal(parseAlignedBlockHtml(html), null, html)
})

test('positions on one line, none across lines', () => {
  const block = parseAlignedBlockHtml('<p align="center">a <strong>b</strong></p>', { line: 2, column: 3, offset: 10 })
  assert.deepEqual(block.children[0].position, { start: { line: 2, column: 21, offset: 28 }, end: { line: 2, column: 23, offset: 30 } })
  assert.deepEqual(block.children[1].position.start.offset, 30)
  assert.deepEqual(block.children[1].children[0].position.start.offset, 38)
  const lines = parseAlignedBlockHtml('<p align="center">a\nb</p>', 0)
  assert.equal(lines.children[0].position, undefined)
})

// --- writing ----------------------------------------------------------------
test('writes the shapes', () => {
  assert.equal(alignedBlockHtml(p('center', text('落款 '), text('杨sir', marks.strong.create()))), '<p align="center">落款 <strong>杨sir</strong></p>')
  assert.equal(alignedBlockHtml(h(2, 'right', text('标题'))), '<h2 align="right">标题</h2>')
  assert.equal(alignedBlockHtml(p('left', text('a'))), '<p align="left">a</p>')
  assert.equal(alignedBlockHtml(p('', text('a'))), null)
  assert.equal(alignedBlockHtml(p('center')), null)
  assert.equal(alignedBlockHtml(p('center', text('  '), soft(), text(' '))), null)
  assert.equal(alignedBlockHtml(p('center', text('a<b>&"c'))), '<p align="center">a&lt;b&gt;&amp;"c</p>')
  assert.equal(alignedBlockHtml(p('center', text('a'), soft(), text('b'), hard(), text('c'))), '<p align="center">a\nb<br>\nc</p>')
  // A line ending right after another would be a blank line: it would end the HTML block.
  assert.equal(alignedBlockHtml(p('center', text('a'), soft(), soft(), text('b'))), '<p align="center">a\n&#10;b</p>')
  assert.equal(alignedBlockHtml(p('center', text('a'), hard(), soft(), text('b'))), '<p align="center">a<br>\n&#10;b</p>')
  // Blanks a reading drops are spelled.
  assert.equal(alignedBlockHtml(p('center', text(' a '), soft(), text(' b\t'))), '<p align="center">&#x20;a&#x20;\n&#x20;b&#x9;</p>')
  // Edge breaks are not written.
  assert.equal(alignedBlockHtml(p('center', soft(), text('a'), hard())), '<p align="center">a</p>')
  // Code innermost, the longer run outside.
  const bold = marks.strong.create()
  const code = marks.inlineCode.create()
  assert.equal(alignedBlockHtml(p('center', text('a', bold), text('<c>', bold, code), text('d', bold))),
    '<p align="center"><strong>a<code>&lt;c&gt;</code>d</strong></p>')
  const em = marks.emphasis.create()
  assert.equal(alignedBlockHtml(p('center', text('a', bold, em), text('b', em))), '<p align="center"><em><strong>a</strong>b</em></p>')
  const link = marks.link.create({ href: 'https://a.cn/?a=1&b="2"', title: 'T' })
  assert.equal(alignedBlockHtml(p('center', text('l', link))), '<p align="center"><a href="https://a.cn/?a=1&amp;b=&quot;2&quot;" title="T">l</a></p>')
  assert.equal(alignedBlockHtml(p('center', nodes.image.create({ src: 'a.png', alt: 'A "q"', title: '' }), text(' x'))),
    '<p align="center"><img src="a.png" alt="A &quot;q&quot;"> x</p>')
  assert.equal(alignedBlockHtml(p('center', text('k', marks.html_span.create({ tag: 'kbd', open: '<kbd>', close: '</kbd>', part: 0 })),
    text('v', marks.html_span.create({ tag: 'kbd', open: '<kbd>', close: '</kbd>', part: 1 })))), '<p align="center"><kbd>k</kbd><kbd>v</kbd></p>')
  assert.equal(alignedBlockHtml(p('center', text('h', marks.highlight.create({ color: 'blue' })))), '<p align="center"><mark class="hm-hl-blue">h</mark></p>')
  assert.equal(alignedBlockHtml(p('center', nodes.html.create({ value: '<span>s</span>' }))), '<p align="center"><span>s</span></p>')
})

test('what HTML cannot hold is reported, not written', () => {
  assert.equal(unspellableInAlignedBlock(p('center', text('a'), nodes.math_inline.create({ value: 'x' }))), 'math_inline')
  assert.equal(unspellableInAlignedBlock(p('center', text('a'), nodes.footnote_reference.create())), 'footnote_reference')
  assert.equal(unspellableInAlignedBlock(p('center', nodes.html.create({ value: '<div>\n\nx</div>' }))), 'html')
  assert.equal(unspellableInAlignedBlock(p('center', text('a\nb'))), 'newline')
  assert.equal(unspellableInAlignedBlock(p('center', text('a', marks.strong.create()))), null)
  // Only raw HTML with nothing to read: it stays a raw HTML block.
  assert.equal(unspellableInAlignedBlock(p('center', nodes.html.create({ value: '<img src="e.png" width="64">' }))), 'html')
  assert.equal(unspellableInAlignedBlock(p('center', nodes.html.create({ value: '<img src="e.png" width="64">' }), text(' x'))), null)
  assert.equal(unspellableInAlignedBlock(p('center', nodes.html.create({ value: '<span>s</span>' }))), null)
  assert.equal(alignedBlockHtml(p('center', text('a'), nodes.math_inline.create({ value: 'x' }))), null)
})

// --- random round trips -----------------------------------------------------
// The editor's runs: [{ text, marks }] / break kinds / images, adjacent equal
// marks merged, edge breaks and blank edge lines dropped (as written).
const MARKS = ['strong', 'emphasis', 'strike_through', 'inlineCode', 'link', 'highlight', 'subscript', 'superscript']
const markKey = (mark) => {
  if (mark.type.name === 'link') return `link(${mark.attrs.href}|${mark.attrs.title ?? ''})`
  if (mark.type.name === 'highlight') return `highlight(${mark.attrs.color})`
  return mark.type.name
}
const pmRuns = (block) => {
  const out = []
  block.forEach((node) => {
    if (node.isText) {
      const key = node.marks.map(markKey).sort().join(',')
      const last = out[out.length - 1]
      if (last?.text != null && last.marks === key) last.text += node.text
      else out.push({ text: node.text, marks: key })
    } else if (node.type.name === 'hardbreak') out.push({ br: node.attrs.isInline ? 'soft' : 'hard' })
    else if (node.type.name === 'image') out.push({ img: `${node.attrs.src}|${node.attrs.alt}|${node.attrs.title || ''}`, marks: node.marks.map(markKey).sort().join(',') })
  })
  return out
}
const MDAST_MARK = { strong: 'strong', emphasis: 'emphasis', delete: 'strike_through' }
const mdRuns = (children, active = [], out = []) => {
  for (const node of children) {
    const key = active.slice().sort().join(',')
    if (node.type === 'text') {
      const last = out[out.length - 1]
      if (last?.text != null && last.marks === key) last.text += node.value
      else out.push({ text: node.value, marks: key })
    } else if (node.type === 'inlineCode') {
      const codeKey = [...active, 'inlineCode'].sort().join(',')
      const last = out[out.length - 1]
      if (last?.text != null && last.marks === codeKey) last.text += node.value
      else out.push({ text: node.value, marks: codeKey })
    } else if (node.type === 'break') out.push({ br: node.data?.isInline ? 'soft' : 'hard' })
    else if (node.type === 'image') out.push({ img: `${node.url}|${node.alt}|${node.title || ''}`, marks: key })
    else if (node.type === 'html') {
      // <sub> / <sup> (the editor's conversion makes them marks).
      const tag = /^<(\/?)(sub|sup)>$/.exec(node.value)
      if (!tag) throw new Error(`unexpected html ${node.value}`)
      const name = tag[2] === 'sub' ? 'subscript' : 'superscript'
      if (tag[1]) active.splice(active.lastIndexOf(name), 1)
      else active.push(name)
    } else if (node.type === 'link') mdRuns(node.children, [...active, `link(${node.url}|${node.title ?? ''})`], out)
    else if (node.type === 'highlight') mdRuns(node.children, [...active, `highlight(${node.color})`], out)
    else mdRuns(node.children, [...active, MDAST_MARK[node.type]], out)
  }
  return out
}
const trimRuns = (runs) => {
  // What the writer drops: lines of only breaks / blanks at the edges.
  const blank = (run) => run.text != null && /^[ \t]*$/.test(run.text) && !run.marks.includes('inlineCode')
  let start = 0
  for (;;) {
    let at = start
    while (at < runs.length && blank(runs[at])) at += 1
    if (at < runs.length && runs[at].br) { start = at + 1; continue }
    if (at === runs.length) start = at
    break
  }
  let end = runs.length
  while (end > start && (runs[end - 1].br || blank(runs[end - 1]))) end -= 1
  return runs.slice(start, end)
}

let seed = 20261215
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return seed / 2147483648
}
const pick = (list) => list[Math.floor(random() * list.length)]
const PIECES = ['a', 'b', '中文', '杨', ' ', '  ', '\t', '<', '>', '&', '&amp;', '"', "'", '*', '_', '`', '$', '\\', '==', '~', '^', '[', ']', '(', ')', '#', '-', '1.', ' ', '&#10;', '<p>', '</p>', 'x']
const randomText = () => Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(PIECES)).join('')
const randomMark = (name) => {
  if (name === 'link') return marks.link.create({ href: pick(['https://a.cn', 'a b.md', 'x?a=1&b=2', '#h"q']), title: pick([null, 'T', 'a&"b']) })
  if (name === 'highlight') return marks.highlight.create({ color: pick(['yellow', 'red', 'blue']) })
  return marks[name].create()
}
let checkedCases = 0
for (let round = 0; round < 3000; round += 1) {
  const content = []
  const count = 1 + Math.floor(random() * 6)
  for (let i = 0; i < count; i += 1) {
    const roll = random()
    if (roll < 0.12) content.push(random() < 0.5 ? soft() : hard())
    else if (roll < 0.17) content.push(nodes.image.create({ src: pick(['a.png', 'b c.jpg', 'x&y.png']), alt: pick(['', 'A', 'a"b']), title: pick(['', 'T']) }))
    else {
      const chosen = MARKS.filter(() => random() < 0.18)
      // Code holds text only on one line; a link inside a link cannot be.
      const value = randomText()
      if (chosen.includes('inlineCode') && !/\S/.test(value)) continue
      content.push(text(value, ...chosen.map(randomMark)))
    }
  }
  let block
  try {
    // A heading holds no soft line break (editor-one-line-blocks.js).
    block = random() < 0.2
      ? h(1 + Math.floor(random() * 6), pick(['center', 'right', 'left']), ...content.filter((node) => !(node.type.name === 'hardbreak' && node.attrs.isInline)))
      : p(pick(['center', 'right', 'left']), ...content)
  } catch {
    continue
  }
  const html = alignedBlockHtml(block)
  const expected = trimRuns(pmRuns(block))
  if (!html) {
    assert.ok(!expected.some((run) => run.img || (run.text != null && /\S/.test(run.text)) || run.marks?.includes('inlineCode')),
      `nothing written for visible content: ${JSON.stringify(block.toJSON())}`)
    continue
  }
  assert.ok(!/\n[ \t]*\n/.test(html), `blank line in ${JSON.stringify(html)}`)
  const back = parseAlignedBlockHtml(html)
  assert.ok(back, `not read back: ${JSON.stringify(html)}`)
  assert.equal(back.tag, block.type.name === 'heading' ? `h${block.attrs.level}` : 'p')
  assert.equal(back.align, block.attrs.align)
  assert.deepEqual(mdRuns(back.children), expected, `round trip of ${JSON.stringify(html)}`)
  checkedCases += 1
}
assert.ok(checkedCases > 2000, `only ${checkedCases} random cases`)
passed += 1

// --- trees ------------------------------------------------------------------
const parse = (markdown) => unified().use(remarkParse).use(remarkGfm).parse(markdown)
test('converts blocks in every flow container', () => {
  const tree = convertAlignedBlocks(parse('<p align="center">a</p>\n\n> <h2 align="right">b</h2>\n\n- <p align="center">c</p>\n\n  <p align="center">d</p>\n\n[^1]: <p align="center">e</p>\n\nx[^1]\n'))
  const found = []
  const walk = (node) => {
    if (node.data?.hmAlign) found.push(`${node.type}:${node.depth || ''}:${node.data.hmAlign}:${node.children.map((c) => c.value).join('')}`)
    for (const child of node.children || []) walk(child)
  }
  walk(tree)
  assert.deepEqual(found, ['paragraph::center:a', 'heading:2:right:b', 'paragraph::center:c', 'paragraph::center:d', 'paragraph::center:e'])
})

test('Pandoc gets plain Markdown', () => {
  const md = (node) => toMarkdown(node, { extensions: [gfmStrikethroughToMarkdown()], handlers: { highlight: (item, _p, state, info) => state.containerPhrasing(item, info) } })
  const source = '# T\n\n<p align="center">落款 <strong>杨sir</strong><br>\n2026</p>\n\n> <h2 align="right">a <del>b</del></h2>\n\n- <p align="center">x\n  y *z*</p>\n'
  const out = plainAlignedBlocks(source, parse, md)
  assert.equal(out, '# T\n\n落款 **杨sir**\\\n2026\n\n> ## a ~~b~~\n\n- x\n  y \\*z\\*\n')
  assert.equal(plainAlignedBlocks('a\n', parse, md), 'a\n')
})

console.log(`aligned-block: ${passed} groups passed (${checkedCases} random round trips)`)
