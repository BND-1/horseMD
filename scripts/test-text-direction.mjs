// Which way a text goes (#218): the pure rules and the choices per file.
import assert from 'node:assert/strict'

const kept = new Map()
globalThis.localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) }
const { directionOf, directionWeight, fileDirectionOf, frontmatterDirection, hasRtl, markdownDirection, textDirection } =
  await import('../src/renderer/src/lib/text-direction.js')

const block = (text) => directionOf(directionWeight(text))
for (const [text, want] of [
  ['سلام دنیا', 'rtl'], ['שלום עולם', 'rtl'], ['مرحبا بالعالم', 'rtl'], ['ܫܠܡܐ', 'rtl'], ['𐤀𐤁 𐤂', 'rtl'],
  ['Hello world', 'ltr'], ['你好，世界', 'ltr'], ['Привет', 'ltr'],
  ['HorseMD یک ویرایشگر است', 'rtl'], // the first word does not decide
  ['The word سلام means hello', 'ltr'],
  ['这一段中文里有两个词 שלום עולם', 'ltr'], // no spaces: each character counts
  ['', ''], ['123 — ۱۲۳ ...', ''], ['٪ ، ؟', ''], ['https://example.com/a سلام', 'rtl']
]) assert.equal(block(text), want, text)
assert.equal(hasRtl('漢字 abc é ± 😀 𝒳'), false)
assert.equal(fileDirectionOf({ rtl: 9, ltr: 11 }), 'ltr', 'a file goes the way of most of it')
assert.equal(fileDirectionOf({ rtl: 0, ltr: 0 }), 'ltr')

assert.equal(markdownDirection('# سلام\n\nمتن فارسی\n\n```js\nconst a = one + two + three + four + five\n```\n'), 'rtl', 'code does not count')
assert.equal(markdownDirection('Text\n\n`سلام دنیا خوب`'), 'ltr')
for (const eol of ['\n', '\r\n']) {
  assert.equal(markdownDirection(['---', 'title: x', 'dir: rtl', '---', '', 'English'].join(eol)), 'rtl')
  assert.equal(markdownDirection(['---', 'dir: "LTR"', '---', '', 'سلام'].join(eol)), 'ltr')
}
assert.equal(frontmatterDirection('dir: sideways'), '')

let calls = 0
const off = textDirection.subscribe(() => { calls += 1 })
textDirection.set({ path: '/a/b/x.md', tabId: '1' }, 'rtl')
assert.equal(textDirection.of({ path: '/a/b/x.md' }), 'rtl')
assert.equal(textDirection.of({ path: '/a/b/y.md' }), '', 'another file is not touched')
textDirection.moved('/a/b', '/a/c')
assert.equal(textDirection.of({ path: '/a/b/x.md' }), '')
assert.equal(textDirection.of({ path: '/a/c/x.md' }), 'rtl', 'goes along with a renamed folder')
textDirection.set({ path: null, tabId: '7' }, 'ltr')
assert.equal(textDirection.of({ path: null, tabId: '7' }), 'ltr')
assert.ok(!kept.get('horsemd.textDirection.v1').includes('ltr'), 'an unsaved document is not stored')
textDirection.saved({ path: null, tabId: '7' }, '/a/new.md')
assert.equal(textDirection.of({ path: '/a/new.md' }), 'ltr')
textDirection.set({ path: '/a/new.md' }, '')
assert.equal(textDirection.of({ path: '/a/new.md' }), '')
assert.ok(calls >= 5)
off()
console.log('PASS text direction: by the words of a block, by most of a file, front matter, kept per file')
