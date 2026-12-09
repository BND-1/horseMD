// 重新打开关闭的标签页 (#197), pure part: lib/closed-tabs.js. An entry is
// plain data (a closed tab must release its editor), untitled tabs without
// text are not kept, the stack holds the 20 most recent closes per window and
// one tab recorded twice (a state updater run again) is one entry.
import assert from 'node:assert/strict'
import { CLOSED_TABS_MAX, closedTabEntry, createClosedTabStack } from '../src/renderer/src/lib/closed-tabs.js'

assert.equal(CLOSED_TABS_MAX, 20)

// A file: no text kept (it is reopened from disk), view kept.
const file = closedTabEntry({ id: 't1_1', path: '/w/a.md', title: 'a.md', sourceMode: true, richForced: false, caretOffset: 12, scrollTop: 340, length: 99, text: 'ignored' })
assert.deepEqual(file, {
  tabId: 't1_1',
  path: '/w/a.md',
  title: 'a.md',
  index: null,
  sourceMode: true,
  richForced: false,
  caretOffset: 12,
  scrollTop: 340,
  length: 99,
  text: '',
  clean: false
})
// Plain data only: survives a structured clone unchanged (no functions, refs, DOM).
assert.deepEqual(structuredClone(file), file)
assert.ok(Object.values(file).every((value) => value === null || ['string', 'number', 'boolean'].includes(typeof value)))

// An untitled document keeps its text; one without text is not recorded.
const untitled = closedTabEntry({ id: 't2_1', title: '未命名', text: '草稿\n第二行', length: 7, caretOffset: 3 })
assert.equal(untitled.path, null)
assert.equal(untitled.text, '草稿\n第二行')
assert.equal(untitled.clean, false, 'untitled text comes back unsaved')
// A never-edited untitled document (the welcome document) comes back clean;
// `clean` means nothing for a file (reopened from disk).
assert.equal(closedTabEntry({ id: 'w', title: '欢迎', text: '# 欢迎', clean: true }).clean, true)
assert.equal(closedTabEntry({ id: 'f', path: '/w/e.md', clean: true }).clean, false)
assert.equal(closedTabEntry({ id: 't3_1', title: '未命名', text: '' }), null)
assert.equal(closedTabEntry({ id: 't3_2', title: '未命名', text: '  \n\n ' }), null)
assert.equal(closedTabEntry({ id: 't3_3', title: '未命名' }), null)

// Bad numbers become null; a zero scroll is "no viewport".
const odd = closedTabEntry({ id: 7, path: '/w/b.md', caretOffset: NaN, scrollTop: 0, length: Infinity })
assert.equal(odd.tabId, '7')
assert.equal(odd.caretOffset, null)
assert.equal(odd.scrollTop, null)
assert.equal(odd.length, null)
assert.equal(closedTabEntry({ id: 't4', path: '/w/c.md', caretOffset: -1 }).caretOffset, null)

// The stack: most recent last, index set at record time, popped newest first.
const stack = createClosedTabStack()
assert.equal(stack.size, 0)
assert.equal(stack.pop(), null)
stack.push(file, 2)
stack.push(untitled, 0)
assert.equal(stack.size, 2)
assert.deepEqual(stack.list().map((entry) => [entry.tabId, entry.index]), [['t1_1', 2], ['t2_1', 0]])
// The same tab again (an updater run twice): one entry, on top.
stack.push(file, 2)
assert.deepEqual(stack.list().map((entry) => entry.tabId), ['t2_1', 't1_1'])
assert.equal(stack.pop().tabId, 't1_1')
assert.equal(stack.pop().tabId, 't2_1')
assert.equal(stack.pop(), null)
// A bad index is kept as "at the end".
stack.push(file, -3)
assert.equal(stack.pop().index, null)
// Recording does not keep the caller's object (later changes do not leak in).
const mutable = closedTabEntry({ id: 't5', path: '/w/d.md' })
stack.push(mutable, 1)
mutable.path = '/elsewhere.md'
assert.equal(stack.pop().path, '/w/d.md')
stack.push(null, 1)
assert.equal(stack.size, 0)

// At most 20: the oldest go first.
for (let i = 0; i < 25; i += 1) stack.push(closedTabEntry({ id: `t${i}`, path: `/w/${i}.md` }), i)
assert.equal(stack.size, CLOSED_TABS_MAX)
const kept = stack.list().map((entry) => entry.tabId)
assert.equal(kept[0], 't5')
assert.equal(kept[kept.length - 1], 't24')
assert.equal(stack.pop().tabId, 't24')

console.log('PASS closed tabs: plain-data entries, untitled without text skipped, newest first, one entry per tab, at most 20')
