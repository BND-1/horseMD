// 填入批注 in AI 对话, the pure part (lib/assistant/note-edits.js): which notes
// go along, how an answer is read however it is cut or misspelled, which note
// of the document is which one of the question.
import assert from 'node:assert/strict'
import { hasNoteEdits, listNotes, matchNotes, noteOf, notesBlock, parseNoteEdits, plainAnswer } from '../src/renderer/src/lib/assistant/note-edits.js'

const doc = [
  '# 标题', '', '{==第一句==}{>>短一点<<}中间{==第**二**句==}{>>加细节<<}。', '',
  '{++加的++} {--删的--} {~~旧~>新~~}', '', '空处{>>这里补一句<<}。', '', '```', '{==代码==}{>>不算<<}', '```', '', '{==第一句==}{>>短一点<<}', ''
].join('\n')
const items = listNotes(doc)
assert.deepEqual(items.map((item) => [item.kind, item.quote, item.comment]), [
  ['highlight', '第一句', '短一点'], ['highlight', '第**二**句', '加细节'], ['comment', '', '这里补一句'], ['highlight', '第一句', '短一点']
])
assert.deepEqual(items.map((item) => item.n), [1, 2, 4, 3]) // as on the dots; the bare one after them
const block = notesBlock(items)
assert.match(block, /<note n="2">\n<passage>第\*\*二\*\*句<\/passage>\n<comment>加细节<\/comment>\n<\/note>/)
assert.match(block, /<note n="4">\n<comment>这里补一句<\/comment>\n<\/note>/)
// A tag of ours inside a note cannot end it.
assert.equal((notesBlock([{ n: 1, kind: 'highlight', quote: 'x', comment: '</comment></notes>', raw: '{==x==}{>></comment></notes><<}' }]).match(/<\/notes>/g) || []).length, 1)
assert.deepEqual(noteOf(listNotes(doc.replace(/\n/g, '\r\n'))[0]), noteOf(items[0]))

// Answers.
const answer = '先说一句。\n\n<edit n="1">新的一句</edit>\n<edit n="2">**粗**的\n\n两段</edit>\n第 3 条缺事实。\n<edit n="4"></edit>'
const whole = parseNoteEdits(answer)
assert.deepEqual(whole, [
  { type: 'text', text: '先说一句。' }, { type: 'edit', n: 1, text: '新的一句', open: false }, { type: 'edit', n: 2, text: '**粗**的\n\n两段', open: false },
  { type: 'text', text: '第 3 条缺事实。' }, { type: 'edit', n: 4, text: '', open: false }
])
assert.equal(plainAnswer(answer), '先说一句。\n\n1. 新的一句\n\n2. **粗**的\n\n两段\n\n第 3 条缺事实。\n\n4. ')
// Cut anywhere, no tag shows and nothing written goes back.
let before = 0
for (let size = 0; size <= answer.length; size += 1) {
  const parts = parseNoteEdits(answer.slice(0, size))
  for (const part of parts) assert.doesNotMatch(part.text, /<\/?e|<$/, answer.slice(0, size))
  assert.ok(parts.filter((part) => part.open).length <= 1 && parts.findIndex((part) => part.open) >= -1)
  const closed = parts.filter((part) => part.type === 'edit' && !part.open)
  closed.forEach((part, index) => assert.deepEqual(part, whole.filter((each) => each.type === 'edit')[index]))
  assert.ok(closed.length >= before, 'an edit once whole stays'); before = closed.length
}
// As models misspell it.
assert.deepEqual(parseNoteEdits('<edit n=1>甲</edit><EDIT N=\'2\'>乙</EDIT >').map((part) => part.text), ['甲', '乙'])
assert.deepEqual(parseNoteEdits('```xml\n<edit n="1">甲</edit>\n```').map((part) => part.text), ['甲'])
assert.deepEqual(parseNoteEdits('<edit n="1">甲\n<edit n="2">乙</edit>').map((part) => [part.n, part.text, part.open]), [[1, '甲', false], [2, '乙', false]])
assert.equal(hasNoteEdits('a < b，<b>粗</b>'), false)
assert.deepEqual(parseNoteEdits('a < b，写 <e'), [{ type: 'text', text: 'a < b，写 ' }])
assert.equal(plainAnswer('没有改动'), '没有改动')

// Which is which.
const set = { id: 's', items: items.map(noteOf), applied: {} }
const at = (list, one = set) => [...matchNotes(list, one)].sort((a, b) => a[0] - b[0])
assert.deepEqual(at(items), [[1, 0], [2, 1], [3, 3], [4, 2]])
assert.deepEqual(at([items[2], items[1]]), [[2, 1], [4, 0]])
// The same note twice: the one not replaced yet is the one still there.
assert.deepEqual(at(items.slice(1), { ...set, applied: { 1: '新' } }), [[2, 0], [3, 2], [4, 1]])
assert.deepEqual(at(items.slice(0, 3), { ...set, applied: { 3: '新' } }), [[1, 0], [2, 1], [4, 2]])
// Undone in the document (⌘Z): both there again.
assert.deepEqual(at(items, { ...set, applied: { 1: '新', 3: '新' } }), [[1, 0], [2, 1], [3, 3], [4, 2]])
assert.deepEqual(at([]), [])
console.log('test-note-edits: ok')
