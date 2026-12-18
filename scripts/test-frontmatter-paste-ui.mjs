// YAML front matter pasted into a document (Windows report 2026-12-18:
// `---` + `title: …` pasted at the top of a CRLF file, every save after it
// failed with rich-edit-not-mapped). Two faults:
// - a CRLF file read the front matter's line breaks as `\r\n`, the clipboard
//   gave `\n`: the two never matched (remark-code-line-endings.js);
// - pasted anywhere but the start of the document (or into a document that
//   has front matter already) it became a front matter card in the middle,
//   which has no Markdown: it is read as the file reads it there
//   (editor-md-paste.js frontmatterInContext).
// Each case: no warning, the file saved with the pasted lines, one kind of
// line ending, and a cold reopen shows what the editor showed.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { open, sleep } from './lib/probe-session.mjs'

const yaml = '---\ntitle: redis zmalloc演化分析\ndate: 2024-07-23\ncategories:\n  - dev/db\ntags:\n - redis\n---\n'
const body = '> 引用 **粗**\n\n# 一、阶段\n\n1. **初期**\n   - 甲\n   - 乙\n\n正文段落\n'
const PM = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const blocks = (s) => s.app.evaluate(`(() => { const out = []; ${PM}.pmViewDesc.node.forEach((n) => { if (n.type.name === 'paragraph' && !n.content.size) return; out.push(n.type.name + (n.type.name === 'frontmatter' ? '=' + n.attrs.value : ':' + n.textContent)) }); return JSON.stringify(out) })()`).then(JSON.parse)
const paste = (s, text) => s.app.evaluate(`(() => { const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(text)}); ${PM}.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })) })()`)
const clickAbove = async (s, selector) => {
  const pt = JSON.parse(await s.app.evaluate(`(() => { const r = ${PM}.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + 30), y: Math.round(r.top - 6) }) })()`))
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await s.app.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: 'left', clickCount: 1 })
  await sleep(400)
}
const save = async (s, expect) => {
  await s.app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
  let saved = ''
  for (let i = 0; i < 80 && !saved.includes(expect); i += 1) { await sleep(60); saved = await readFile(s.file, 'utf8') }
  return saved
}
const lineEndings = (label, saved, eol) => {
  if (eol === '\r\n') assert.ok(!/[^\r]\n/.test(saved), `${label}: one kind of line ending ${JSON.stringify(saved)}`)
  else assert.ok(!saved.includes('\r'), `${label}: LF only ${JSON.stringify(saved)}`)
}
const reopened = async (label, saved, port) => {
  const r = await open('fm-paste-reopen', saved, port)
  try { return await blocks(r) } finally { await r.close() }
}

const PLACES = {
  // The report: an empty line above a quote (click in the gap), then paste.
  'top, empty line above a quote': { doc: body, top: true, at: (s) => clickAbove(s, 'blockquote') },
  'top, start of the first paragraph': { doc: '首段文字\n\n' + body, top: true, at: (s) => s.clickText('首段文字', 0) },
  'middle, empty line': { doc: body, top: false, at: async (s) => { await s.clickText('正文段落'); await s.key('Enter'); await sleep(150) } },
  'middle, inside a paragraph': { doc: body, top: false, at: (s) => s.clickText('正文段落', 2) },
  'list item': { doc: body, top: false, at: (s) => s.clickText('乙') },
  'document with front matter already': { doc: '---\na: 1\n---\n\n' + body, top: false, at: (s) => s.clickText('引用', 0) }
}

let port = 9670
for (const eol of ['\n', '\r\n']) {
  const E = eol === '\n' ? 'LF' : 'CRLF'
  for (const [place, { doc, top, at }] of Object.entries(PLACES)) {
    const label = `${place}, ${E}`
    console.log('-', label)
    const s = await open('fm-paste', doc.replaceAll('\n', eol), port++)
    try {
      await at(s)
      await paste(s, yaml.replaceAll('\n', eol))
      await sleep(900)
      const shown = await blocks(s)
      const cards = shown.filter((b) => b.startsWith('frontmatter='))
      if (top) {
        assert.equal(shown[0], 'frontmatter=' + yaml.slice(4, -5), `${label}: a front matter card on top ${JSON.stringify(shown)}`)
      } else {
        assert.ok(cards.length <= 1 && (!cards.length || shown[0] === cards[0]), `${label}: no front matter card below the top ${JSON.stringify(shown)}`)
      }
      // Typing goes on and reaches the source.
      await s.clickText('一、阶段')
      await s.type('后')
      await sleep(900)
      assert.deepEqual(await s.toasts(), [], `${label}: no warning`)
      const saved = await save(s, '一、阶段后')
      assert.ok(saved.includes('一、阶段后'), `${label}: saved ${JSON.stringify(saved)}`)
      lineEndings(label, saved, eol)
      const lf = saved.replaceAll('\r\n', '\n')
      // On top the pasted bytes are the file's; elsewhere (a split paragraph)
      // the blocks may be written in the serializer's spelling (`***`).
      if (top) assert.ok(lf.startsWith(yaml), `${label}: front matter first in the file ${JSON.stringify(lf)}`)
      else for (const line of ['title: redis zmalloc演化分析', 'date: 2024-07-23', 'dev/db', 'redis']) assert.ok(lf.includes(line), `${label}: pasted ${JSON.stringify(line)} saved ${JSON.stringify(lf)}`)
      const after = await blocks(s)
      assert.deepEqual(await reopened(label, saved, port++), after, `${label}: reopened = shown`)
    } finally { await s.close() }
  }
}

// A CRLF file that has front matter: an edit elsewhere keeps its bytes, an
// edit in the YAML card is written with the file's line endings.
for (const eol of ['\n', '\r\n']) {
  const E = eol === '\n' ? 'LF' : 'CRLF'
  const file = (yaml + '\n' + body).replaceAll('\n', eol)
  let s = await open('fm-paste', file, port++)
  try {
    await s.clickText('正文段落')
    await s.type('后')
    await sleep(900)
    assert.deepEqual(await s.toasts(), [], `authored front matter, ${E}: no warning`)
    const saved = await save(s, '正文段落后')
    assert.equal(saved, file.replace('正文段落', '正文段落后'), `authored front matter, ${E}: bytes kept`)
  } finally { await s.close() }

  s = await open('fm-paste', file, port++)
  try {
    await s.app.evaluate(`${PM}.querySelector('.hm-frontmatter-action').click()`)
    await sleep(300)
    await s.app.evaluate(`(() => { const t = ${PM}.querySelector('.hm-frontmatter-input'); t.focus(); t.setSelectionRange(t.value.length, t.value.length) })()`)
    await s.app.send('Input.insertText', { text: '\nauthor: 杨' })
    await sleep(900)
    assert.deepEqual(await s.toasts(), [], `YAML card edited, ${E}: no warning`)
    const saved = await save(s, 'author')
    assert.ok(saved.replaceAll('\r\n', '\n').startsWith(yaml.replace('---\n', '').replace(/---\n$/, '').replace(/^/, '---\n') .replace(/\n$/, '\nauthor: 杨\n---\n')), `YAML card edited, ${E}: ${JSON.stringify(saved)}`)
    lineEndings(`YAML card edited, ${E}`, saved, eol)
    assert.deepEqual(await reopened('card', saved, port++), await blocks(s), `YAML card edited, ${E}: reopened = shown`)
  } finally { await s.close() }
}
console.log('PASS front matter pasted at the top / middle / list / second one, LF + CRLF; authored front matter kept, card edits saved: no warning, reopened = shown')
