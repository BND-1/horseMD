// The name of an unsaved document (lib/document-title.js): the tab shows it
// and the save dialog suggests it. Run: node scripts/test-document-title.mjs
import assert from 'node:assert/strict'
import {
  documentTitleFromMarkdown,
  fileNameFromTitle,
  inlineText,
  untitledDocumentName,
  withUntitledTitles,
  TITLE_MAX_CHARS
} from '../src/renderer/src/lib/document-title.js'

let n = 0
function name(md, expected, label = md.slice(0, 40)) {
  n += 1
  assert.equal(untitledDocumentName(md), expected, `#${n} ${JSON.stringify(label)}`)
}

// --- which text names the document -----------------------------------------
name('', '')
name('   \n\n\t\n', '')
name('# 周报', '周报')
name('正文第一段\n\n# 真正的标题\n\n内容', '真正的标题', 'H1 later wins over the first paragraph')
name('## 小节\n\n段落\n\n# 主标题', '主标题', 'an H1 anywhere wins over an H2 first')
name('## 第一节\n\n段落', '第一节', 'no H1: the first line of text, a heading of another level')
name('今天去超市买了很多东西，然后回家做饭。后来又出去散步了。', '今天去超市买了很多东西，然后回家做饭', 'first sentence')
name('Hello world. Second sentence.', 'Hello world')
name('Version 1.2 is out', 'Version 1.2 is out', 'a dot inside a number is not a sentence end')
name('标题\n===\n\n正文', '标题', 'setext H1')
name('小标题\n---\n\n正文\n\n大标题\n===', '大标题', 'setext H2 then setext H1')
name('---\ntitle: "从前言里取"\ndate: 2026-12-16\n---\n\n# 正文标题', '从前言里取', 'front matter title first')
name('---\ndate: 2026-12-16\n---\n\n# 正文标题', '正文标题', 'front matter without a title is skipped')
name('```js\n# not a heading\nconst a = 1\n```\n\n第二段', '第二段', 'fenced code is not text')
name('~~~\n# x\n~~~\n# 真标题', '真标题')
name('$$\nE = mc^2\n$$\n\n公式下面的话', '公式下面的话', 'math block skipped')
name('<!-- 注释\n# 也是注释 -->\n\n# 标题', '标题', 'HTML comment skipped')
name('<div align="center">\n<img src="logo.png">\n<h1>项目名</h1>\n</div>\n\n简介', '项目名', 'README HTML heading')
name('<h1 align="center">居中的标题</h1>\n\n正文', '居中的标题', 'aligned H1 (段落对齐)')
name('<p align="center">居中的一段话</p>', '居中的一段话')
name('| a | b |\n| --- | --- |\n| 1 | 2 |\n\n表格后面的话', '表格后面的话', 'tables are skipped')
name('a | b\n--|--\n1 | 2\n\n后面', '后面', 'table without a leading pipe')
name('- [ ] 买牛奶\n- [x] 交房租', '买牛奶', 'task item')
name('1. 第一步：打开设置\n2. 第二步', '第一步：打开设置')
name('> 引用的一句话\n\n正文', '引用的一句话')
name('![封面](cover.png)\n\n图下面的文字', '图下面的文字', 'an image alone is not text')
name('[TOC]\n\n# 目录后的标题', '目录后的标题')
name('***\n\n分隔线下面', '分隔线下面')
name('[ref]: https://example.com\n\n定义后面', '定义后面')
name('    缩进的代码\n\n正文', '正文', 'indented code after the start')
name('\uFEFF# 带 BOM', '带 BOM')
name('# 标题 #\n', '标题', 'closing hashes')
name('#话题 不是标题\n\n# 标题', '标题', '#tag without a space is a paragraph, H1 still wins')
name('#话题 不是标题', '#话题 不是标题')
name('# \n\n# 有字的标题', '有字的标题', 'an empty H1 is skipped')
name('Line one\r\nLine two\r\n\r\n# CRLF 标题\r\n', 'CRLF 标题')

// --- Markdown and HTML come out ---------------------------------------------
name('# **重点** 和 *斜体* 和 `代码`', '重点 和 斜体 和 代码')
name('# [链接文字](https://example.com "t") 之后', '链接文字 之后')
name('# ==高亮== ~~删除线~~ <u>下划线</u>', '高亮 删除线 下划线')
name('# 公式 $E=mc^2$', '公式 E=mc^2')
name('# 脚注[^1]\n\n[^1]: 内容', '脚注')
name('# {++新增++}{--删掉--}{~~旧~>新~~}{>>批注<<}{==高亮==}', '新增新高亮', 'CriticMarkup keeps the text a reader sees')
name('# a &amp; b &lt;c&gt; &#x4E2D;', 'a & b c 中', 'entities decoded; <> removed from file names')
name('# snake_case_name 保留', 'snake_case_name 保留')
name('# 2 * 3 * 4', '2 3 4', 'lone asterisks are not emphasis, but * is not a file name character')
assert.equal(inlineText('\\*不是斜体\\*'), '*不是斜体*')

// --- file-name rules ---------------------------------------------------------
name('# A/B 测试', 'A-B 测试')
name('# 16:9 封面', '16-9 封面')
name('# 左 / 右', '左 - 右')
name('# 为什么?', '为什么')
name('# 说"你好"', '说你好')
name('# a|b<c>d*e', 'a-bde', 'a tag is removed, | becomes -')
name('# .hidden', 'hidden', 'no leading dot (a hidden file on macOS / Linux)')
name('# 结尾的点...', '结尾的点', 'no trailing dot (Windows)')
name('# 标题，', '标题')
name('# CON', 'CON_', 'Windows device name')
name('# nul.txt', 'nul.txt_')
name('# \u202Eevil', 'evil', 'right-to-left override removed')
name('# tab\there', 'tab here')

// --- length ---------------------------------------------------------------
const long = '一'.repeat(100)
assert.equal(untitledDocumentName(`# ${long}`).length, TITLE_MAX_CHARS)
const words = 'Understanding the fundamentals of distributed systems design in practice'
const cut = untitledDocumentName(`# ${words}`)
assert.ok(cut.length <= TITLE_MAX_CHARS, cut)
assert.ok(words.startsWith(cut) && words[cut.length] === ' ', `cut at a word boundary: ${cut}`)
const emoji = '👨\u200D👩\u200D👧\u200D👦'.repeat(30)
const emojiName = untitledDocumentName(`# ${emoji}`)
assert.ok(new TextEncoder().encode(emojiName).length <= 200, 'at most 200 bytes')
assert.ok(emojiName.length > 0 && emoji.startsWith(emojiName), 'whole graphemes only')
assert.equal(fileNameFromTitle('---'), '')
assert.equal(fileNameFromTitle('..'), '')

// --- speed: runs on every edit of an unsaved tab ---------------------------
const big = ('段落文字，没有标题。\n\n'.repeat(20000)) + '# 很后面的标题'
const t0 = performance.now()
documentTitleFromMarkdown(big)
const ms = performance.now() - t0
assert.ok(ms < 60, `400 KB document named in ${ms.toFixed(1)} ms`)

// --- tabs ---------------------------------------------------------------------
const tabs = [
  { id: 1, kind: 'doc', path: null, title: '未命名', content: '# 新文档' },
  { id: 2, kind: 'doc', path: '/a/b.md', title: 'b.md', content: '# 不改' },
  { id: 3, kind: 'settings', path: null, title: '设置', content: '' },
  { id: 4, kind: 'doc', path: null, title: '欢迎使用 HorseMD.md', content: '# Welcome', savedContent: '# Welcome' },
  { id: 5, kind: 'doc', path: null, title: '未命名', content: '' }
]
const named = withUntitledTitles(tabs, '未命名')
assert.deepEqual(named.map((t) => t.title), ['新文档', 'b.md', '设置', '欢迎使用 HorseMD.md', '未命名'])
assert.equal(withUntitledTitles(named, '未命名'), named, 'unchanged tabs: the same array')
assert.equal(withUntitledTitles([{ ...named[0], content: '' }], 'Untitled')[0].title, 'Untitled')
assert.equal(withUntitledTitles([{ ...tabs[3], content: '# Welcome\n\n# 改成我的' }], '未命名')[0].title, 'Welcome', 'an edited welcome document is the user\'s')

console.log(`document-title: ${n} names + rules ok (400 KB in ${ms.toFixed(1)} ms)`)
