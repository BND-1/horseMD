// Editing next to a raw HTML block (editor-html-block.js). `<div>…</div>`, a
// `<table>` or a comment is alone in its paragraph: Markdown has no spelling
// for text beside it. Typing after it (an input method too), Shift+Enter,
// Backspace below, Delete above, bold over everything, a heading shortcut
// each ended in 「检测到富文本与源码不一致」 (0.14.8 and before). Real keys; the
// file and a cold reopen are compared with what the editor showed.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { MOD_MODIFIER, pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const DIV = '<div>块</div>'
const TABLE = '<table>\n<tr><td>格</td></tr>\n</table>'
const COMMENT = '<!-- 注 -->'
const EDITOR = "[...document.querySelectorAll('.ProseMirror')].find((e) => e.offsetParent)"
const H = 'globalThis.__hmSourceReprintHarness'
const root = await mkdtemp(join(tmpdir(), 'horsemd-html-block-'))
const port = 29900 + process.pid % 60
let app
let file
let run = 0

const waitFor = async (fn, label, attempts = 150) => {
  for (let i = 0; i < attempts; i += 1) { const v = await fn(); if (v) return v; await sleep(100) }
  throw new Error(label)
}
const open = async (markdown) => {
  run += 1
  file = join(root, `doc-${run}.md`)
  await writeFile(file, markdown)
  await launch()
}
const launch = async () => {
  app = await launchBuiltElectron({ profileDir: join(root, `profile-${run}-${Date.now()}`), port, appArgs: [file] })
  await app.send('Runtime.enable')
  await waitFor(() => app.evaluate(`Boolean((${EDITOR})?.textContent && ${H})`), 'the document did not open')
  await sleep(500)
}
const close = () => stopBuiltElectron(app, { removeProfile: true })
const state = () => app.evaluate(`(() => {
  const view = ${H}.view(), { doc, selection: s } = view.state
  return {
    doc: doc.toString().replace(/^doc\\(|\\)$/g, ''),
    source: ${H}.liveSource(),
    reads: ${H}.project(doc).ok,
    selected: s.node ? s.node.type.name : null,
    before: s.empty && !s.node ? s.$from.parent.textBetween(0, s.$from.parentOffset, null, '¤') : null,
    block: s.$from.index(0),
    warning: [...document.querySelectorAll('.hm-toast')].map((n) => n.textContent).find((t) => /不一致|未被覆盖|mismatch/i.test(t)) || null
  }
})()`)
// Put the caret at `offset` of the text holding `needle` with a real click,
// or beside the HTML block with real arrow keys from there.
const click = async (needle, offset) => {
  const point = await app.evaluate(`(() => {
    const walk = document.createTreeWalker(${EDITOR}, NodeFilter.SHOW_TEXT)
    let node
    while ((node = walk.nextNode())) if (node.data.includes(${JSON.stringify(needle)})) break
    node.parentElement.scrollIntoView({ block: 'center' })
    const range = document.createRange(), at = node.data.indexOf(${JSON.stringify(needle)}) + ${offset}
    range.setStart(node, at); range.setEnd(node, at)
    const box = range.getBoundingClientRect()
    return { x: box.left + 0.5, y: box.top + box.height / 2 }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
  await sleep(200)
}
const key = async (name, modifiers = 0, code = name) => { await pressKey(app.send, { key: name, code, modifiers }); await sleep(120) }
const afterBlock = async () => { await click('后段', 0); await key('ArrowLeft') }
// Letters a pinyin input method shows while composing, then its word.
const compose = async (letters, word) => {
  for (let i = 1; i <= letters.length; i += 1) {
    await app.send('Input.imeSetComposition', { text: letters.slice(0, i), selectionStart: i, selectionEnd: i })
    await sleep(60)
  }
  await app.send('Input.insertText', { text: word })
}
const SETTLED = 900
const settled = async () => { await sleep(SETTLED); return state() }
const ok = (s, label) => {
  assert.equal(s.warning, null, `${label}: ${s.warning}\n${s.doc}`)
  assert.equal(s.reads, true, `${label}: the document has no Markdown: ${s.doc}`)
}

try {
  for (const [name, html] of [['div', DIV], ['table', TABLE], ['comment', COMMENT]]) {
    const before = `前段\n\n${html}\n\n后段\n`
    const with_ = (middle) => `前段\n\n${html}\n\n${middle}后段\n`
    await open(before)
    const undo = async () => {
      for (let i = 0; i < 12 && (await state()).source !== before; i += 1) { await key('z', MOD_MODIFIER, 'KeyZ'); await sleep(250) }
      const s = await settled()
      assert.equal(s.source, before, `${name}: undo gives the document back: ${s.doc}`)
      ok(s, `${name}: undo`)
    }

    // Typed text goes to a paragraph of its own, letter by letter.
    await afterBlock()
    assert.equal((await state()).before, '¤', `${name}: the caret is right after the block`)
    await typeTextLikeUser(app.send, '新字 ab', { delayMs: 60 })
    let s = await settled()
    ok(s, `${name}: typing after the block`)
    assert.equal(s.source, with_('新字 ab\n\n'), `${name}: typed text`)
    assert.equal(s.before, '新字 ab', `${name}: the caret stays behind the typed text`)
    await undo()

    // An input method: nothing moves while it composes; two words in a row.
    await afterBlock()
    await compose('ni', '你')
    await sleep(60)
    await compose('hao', '好')
    s = await settled()
    ok(s, `${name}: composing after the block`)
    assert.equal(s.source, with_('你好\n\n'), `${name}: composed text`)
    assert.equal(s.before, '你好', `${name}: the caret stays behind the composed text`)
    await undo()

    // A composition ProseMirror gives up without an event (Android).
    await afterBlock()
    await app.send('Input.imeSetComposition', { text: 'abc', selectionStart: 3, selectionEnd: 3 })
    await sleep(400)
    assert.ok((await state()).doc.includes('paragraph(html, "abc")'), `${name}: nothing moves while composing: ${(await state()).doc}`)
    await app.evaluate(`${H}.view().input.composing = false`)
    s = await settled()
    ok(s, `${name}: a composition without an end event`)
    assert.equal(s.source, with_('abc\n\n'), `${name}: its text has its paragraph`)
    await app.send('Input.insertText', { text: '' })
    await undo()

    // The sync asks at once when a composition is over but not looked at yet.
    await afterBlock()
    await app.send('Input.imeSetComposition', { text: 'de', selectionStart: 2, selectionEnd: 2 })
    await sleep(300)
    await app.evaluate(`(() => { ${H}.view().input.composing = false; document.querySelector('.hm-save-fab')?.click() })()`)
    s = await settled()
    ok(s, `${name}: a save right after a composition`)
    assert.equal(s.source, with_('de\n\n'), `${name}: the composed text has its paragraph`)
    await app.send('Input.insertText', { text: '' })
    await undo()

    // One letter / one composed word: one undo takes it and its paragraph back.
    for (const [how, act] of [['typed', () => typeTextLikeUser(app.send, '字')], ['composed', () => compose('zi', '字')]]) {
      await afterBlock()
      await sleep(700)
      await act()
      s = await settled()
      assert.equal(s.source, with_('字\n\n'), `${name}: one ${how} character`)
      await key('z', MOD_MODIFIER, 'KeyZ')
      s = await settled()
      ok(s, `${name}: one undo, ${how}`)
      assert.equal(s.source, before, `${name}: one undo, ${how}: ${s.doc}`)
    }

    // Shift+Enter, then text.
    await afterBlock()
    await key('Enter', 8)
    await typeTextLikeUser(app.send, '行', { delayMs: 60 })
    s = await settled()
    ok(s, `${name}: Shift+Enter`)
    assert.equal(s.source, with_('行\n\n'), `${name}: text after Shift+Enter`)
    await undo()

    // Backspace below: the block is selected, nothing joins; then it goes.
    await click('后段', 0)
    await key('Backspace')
    s = await settled()
    ok(s, `${name}: Backspace below`)
    assert.equal(s.selected, 'html', `${name}: Backspace below selects the block`)
    assert.equal(s.source, before, `${name}: Backspace below changes nothing`)
    // ← from there: the end of the line above (typed letters stay there).
    await key('ArrowLeft')
    assert.equal((await state()).before, '前段', `${name}: ← leaves the block upwards`)
    await click('后段', 0)
    await key('Backspace')
    await key('Backspace')
    s = await settled()
    ok(s, `${name}: second Backspace`)
    assert.ok(!s.source.includes(html) && /^前段\n\n+后段\n$/.test(s.source), `${name}: a second Backspace deletes the block: ${JSON.stringify(s.source)}`)
    await undo()

    // Delete above selects it too; Delete right after it goes on to the text.
    await click('前段', 2)
    await key('Delete')
    s = await settled()
    ok(s, `${name}: Delete above`)
    assert.equal(s.selected, 'html', `${name}: Delete above selects the block`)
    await afterBlock()
    await key('Delete')
    s = await settled()
    ok(s, `${name}: Delete after the block`)
    assert.deepEqual([s.source, s.block, s.before], [before, 2, ''], `${name}: Delete after the block moves on`)

    // A selection deleted from the text above to the text below the block's
    // start / end (Shift+arrows, as a user would).
    await click('后段', 1)
    await key('ArrowLeft', 8)
    await key('ArrowLeft', 8)
    await key('Backspace')
    s = await settled()
    ok(s, `${name}: a selection reaching the block`)
    assert.equal(s.source, `前段\n\n${html}\n\n段\n`, `${name}: only the selected text went`)
    await undo()

    // Bold over everything; a heading shortcut on the block.
    await click('后段', 1)
    await key('a', MOD_MODIFIER, 'KeyA')
    await key('b', MOD_MODIFIER, 'KeyB')
    s = await settled()
    ok(s, `${name}: bold over everything`)
    assert.ok(s.source.startsWith('**前段**\n\n') && s.source.includes(html) && s.source.endsWith('\n\n**后段**\n'), `${name}: the texts are bold: ${JSON.stringify(s.source)}`)
    await undo()
    await afterBlock()
    await app.evaluate(`${H}.view().focus()`)
    await key('2', MOD_MODIFIER | 1, 'Digit2')
    s = await settled()
    ok(s, `${name}: heading shortcut on the block`)
    assert.ok(s.source.includes(html), `${name}: the block is still there: ${JSON.stringify(s.source)}`)
    if (s.source !== before) await undo()

    // Save what was typed, reopen: the same document.
    await afterBlock()
    await typeTextLikeUser(app.send, '尾', { delayMs: 60 })
    s = await settled()
    await app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
    await waitFor(async () => (await readFile(file, 'utf8')) === with_('尾\n\n'), `${name}: saved file: ${JSON.stringify(await readFile(file, 'utf8'))}`)
    ok(await state(), `${name}: save`)
    await close()
    await launch()
    const reopened = await state()
    assert.equal(reopened.doc, s.doc, `${name}: the reopened document is what was shown`)
    await close()
  }

  // Where HTML may stand in a line nothing changes: an inline `<img>` takes
  // text beside it, joins with the paragraph below, and a list / quote holds
  // a block with text after it as two paragraphs.
  await open('<img src="a.png" width="20">\n\n后段\n\n- <div>项</div>\n- 二\n\n> <div>引</div>\n')
  await click('后段', 0)
  await key('Backspace')
  let s = await settled()
  ok(s, 'inline image')
  assert.ok(s.source.startsWith('<img src="a.png" width="20">后段\n\n'), `an inline <img> still joins: ${s.source}`)
  for (const [needle, text] of [['二', '甲'], [null, '乙']]) {
    await app.evaluate(`(() => {
      const view = ${H}.view(); let at = null
      view.state.doc.descendants((node, pos) => { if (node.type.name === 'html' && node.attrs.value.includes(${JSON.stringify(needle ? '项' : '引')})) at = pos + 1 })
      view.dispatch(view.state.tr.setSelection(view.state.selection.constructor.create(view.state.doc, at))); view.focus()
    })()`)
    await sleep(150)
    await typeTextLikeUser(app.send, text, { delayMs: 60 })
    s = await settled()
    ok(s, `block in a ${needle ? 'list item' : 'quote'}`)
  }
  assert.ok(s.source.includes('- <div>项</div>\n\n  甲\n'), `text after a block in a list item: ${s.source}`)
  assert.ok(s.source.includes('> <div>引</div>\n>\n> 乙\n'), `text after a block in a quote: ${s.source}`)
  await close()
  // Every spelling × every way an edit can put something beside it (in the
  // document, a quote, a list item, a table cell), straight on the live
  // editor: the document always has a Markdown form, no text is lost, and
  // what already had one is not touched.
  await open('前段\n\n后段\n')
  const KINDS = [
    DIV, '<div>\n块\n</div>', '<div>\n- a\n# b\n</div>', '<div align="center">', '</div>', TABLE, '<table><tr><td>格</td></tr></table>', COMMENT, '<!-- 注\n\n二 -->', '<pre>a\n\nb</pre>',
    '<img src="a.png" width="50">', '<img src="a.png"\n width="5">', '<img src="a.png"> <img src="b.png">', '<p align="center"><img src="a.png" width="50"></p>', '<kbd>Esc</kbd>', '<span style="color:red">红</span>', '<font color="red">', '<a name="x"></a>', '<a name="x">', '<hr>',
    '<svg width="10"><g/></svg>', '<svg width="10">\n<g/>\n</svg>', '<video src="a.mp4"></video>', '<iframe src="https://a.b"></iframe>', '<details><summary>s</summary>x</details>', '<details>\n<summary>s</summary>', '<ruby>字<rt>zi</rt></ruby>', '<script>a</script>', '<?php x ?>', '<![CDATA[ x ]]>', '<!DOCTYPE html>', '<foo-bar>', '<foo-bar>\nx\n</foo-bar>'
  ]
  const matrix = await app.evaluate(`(() => {
    const h = ${H}, view = h.view(), schema = h.schema(), { heading } = schema.nodes
    const text = (value) => schema.text(value), soft = () => schema.nodes.hardbreak.create({ isInline: true }), hard = () => schema.nodes.hardbreak.create({ isInline: false })
    const mark = (name, attrs) => schema.marks[name].create(attrs)
    const visible = (doc) => doc.textContent.replace(/\\s/g, '')
    // p: { at, end } of the block's paragraph, from / to of its content, kids; d: depth of the container's content.
    const OPS = {
      'text after': (tr, p) => tr.insertText('字', p.to), 'blank + text after': (tr, p) => tr.insertText(' 字', p.to), 'text before': (tr, p) => tr.insertText('字', p.from), 'text both sides': (tr, p) => tr.insertText('字', p.to).insertText('字', p.from),
      'soft break + text': (tr, p) => tr.insert(p.to, [soft(), text('字')]), 'hard break + text': (tr, p) => tr.insert(p.to, [hard(), text('字')]), 'text + soft break': (tr, p) => tr.insert(p.from, [text('字'), soft()]), 'text + hard break': (tr, p) => tr.insert(p.from, [text('字'), hard()]),
      'join below': (tr, p) => tr.join(p.end), 'join above': (tr, p) => tr.join(p.at), 'join both': (tr, p) => tr.join(p.end).join(p.at), 'delete from above': (tr, p) => tr.delete(2 + p.d, p.from), 'delete to below': (tr, p) => tr.delete(p.to, p.end + 2),
      'twice': (tr, p) => tr.insert(p.to, p.kids), 'twice, soft break': (tr, p) => tr.insert(p.to, [soft(), ...p.kids]), 'into a line': (tr, p) => tr.insert(2 + p.d, p.kids), 'into a line, breaks': (tr, p) => tr.insert(2 + p.d, [soft(), ...p.kids, soft()]), 'into bold': (tr, p) => tr.addMark(1 + p.d, 3 + p.d, mark('strong')).insert(2 + p.d, p.kids.map((kid) => kid.mark(mark('strong').addToSet(kid.marks)))),
      'bold all': (tr) => tr.addMark(0, tr.doc.content.size, mark('strong')), 'italic': (tr, p) => tr.addMark(p.from, p.to, mark('emphasis')), 'strike all': (tr) => tr.addMark(0, tr.doc.content.size, mark('strike_through')), 'highlight all': (tr) => tr.addMark(0, tr.doc.content.size, mark('highlight')), 'link': (tr, p) => tr.addMark(p.from, p.to, mark('link', { href: 'x' })), 'inline code': (tr, p) => tr.addMark(1 + p.d, p.end, mark('inlineCode')),
      'heading': (tr, p) => tr.setNodeMarkup(p.at, heading, { level: 2 }), 'heading, text after': (tr, p) => tr.setNodeMarkup(p.at, heading, { level: 2 }).insertText('字', p.to), 'heading, text before': (tr, p) => tr.setNodeMarkup(p.at, heading, { level: 2 }).insertText('字', p.from)
    }
    const load = (markdown) => view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, h.parse(markdown).content).setMeta('addToHistory', false))
    const wrong = []
    let cases = 0
    const check = (label, tr) => {
      // (Compared as strings: a heading's id is the editor's own.)
      const raw = tr.doc, hadForm = h.project(raw).ok
      view.dispatch(tr)
      cases += 1
      const { doc } = view.state, result = h.project(doc)
      if (!result.ok) wrong.push(label + ': no Markdown for ' + doc + ' — ' + result.before + ' / ' + result.after)
      else if (visible(doc) !== visible(raw)) wrong.push(label + ': text lost: ' + doc)
      else if (hadForm && String(doc) !== String(raw) && !/inline code/.test(label)) wrong.push(label + ': moved without need: ' + raw + ' → ' + doc)
    }
    for (const html of ${JSON.stringify(KINDS)}) {
      const kids = h.parse(html + '\\n').child(0).content.content
      for (const [where, first, rest, d] of [['document', '', '', 0], ['quote', '> ', '> ', 1], ['list item', '- ', '  ', 2]]) {
        for (const [name, run] of Object.entries(OPS)) {
          load(('前段\\n\\n' + html + '\\n\\n后段').split('\\n').map((line, i) => (i ? rest : first) + line).join('\\n') + '\\n')
          let box = view.state.doc
          for (let i = 0; i < d; i += 1) box = box.child(0)
          const at = d + box.child(0).nodeSize, size = box.child(1).nodeSize, tr = view.state.tr
          run(tr, { at, end: at + size, from: at + 1, to: at + size - 1, kids, d })
          check(where + ', ' + JSON.stringify(html) + ', ' + name, tr)
        }
      }
      for (const cell of ['甲', '乙']) {
        load('| 甲 | b |\\n| --- | --- |\\n| 乙 | d |\\n')
        let at = null
        view.state.doc.descendants((node, pos) => { if (node.text === cell) at = pos + 1 })
        check('table cell ' + cell + ', ' + JSON.stringify(html), view.state.tr.insert(at, kids))
      }
    }
    return { cases, wrong }
  })()`)
  assert.equal(matrix.cases, KINDS.length * (27 * 3 + 2), 'every case ran')
  assert.deepEqual(matrix.wrong.slice(0, 10), [], `${matrix.wrong.length} of ${matrix.cases} cases`)
  await close()
  console.log('PASS html block editing: text typed / composed after a <div>, <table>, comment gets its own paragraph (one undo), Backspace below and Delete above select the block, bold / heading over it keep it, saved and reopened the same; inline <img> unchanged; list item and quote; ' + matrix.cases + ' spelling × edit cases have a Markdown form')
} catch (error) {
  try { await close() } catch { /* already closed */ }
  throw error
} finally {
  await rm(root, { recursive: true, force: true }).catch(() => {})
}
