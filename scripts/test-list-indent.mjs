// Indent / outdent in lists on random documents (user report 2026-12-12), on a
// schema with Milkdown's content rules. For every random selection and
// direction: the document stays valid, no text is lost, added or reordered,
// the selected text stays selected, what was selected moves exactly one level
// (or stays where it has nowhere to go), and a press back and the undo
// behave. Plus the cases of the report spelled out.
import assert from 'node:assert/strict'
import { Schema } from '@milkdown/prose/model'
import { AllSelection, EditorState, NodeSelection, TextSelection } from '@milkdown/prose/state'
import { history, undo } from '@milkdown/prose/history'
import { listIndentTransaction } from '../src/renderer/src/components/editor-list-indent.js'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*' },
    heading: { group: 'block', content: 'text*' },
    code_block: { group: 'block', content: 'text*', code: true },
    'image-block': { group: 'block', atom: true, attrs: { src: { default: '' } } },
    blockquote: { group: 'block', content: 'block+' },
    bullet_list: { group: 'block', content: 'list_item+', attrs: { spread: { default: false } } },
    ordered_list: { group: 'block', content: 'list_item+', attrs: { order: { default: 1 }, spread: { default: false } } },
    list_item: { content: 'paragraph block*', attrs: { label: { default: '•' }, listType: { default: 'bullet' }, spread: { default: true }, checked: { default: null } } },
    table: { group: 'block', content: 'table_row+', tableRole: 'table' },
    table_row: { content: 'table_cell+', tableRole: 'row' },
    table_cell: { content: 'paragraph', tableRole: 'cell' },
    text: {}
  }
})
const n = schema.nodes
let counter = 0
const text = () => schema.text(`t${counter += 1};`)
const p = (value) => n.paragraph.create(null, value === '' ? null : value ? schema.text(value) : text())
const li = (type, ...children) => n.list_item.create({ listType: type === n.ordered_list ? 'ordered' : 'bullet', label: type === n.ordered_list ? '1.' : '•' }, children.map((c) => (typeof c === 'string' ? p(c) : c)))
const ul = (...items) => n.bullet_list.create(null, items.map((i) => (Array.isArray(i) ? li(n.bullet_list, ...i) : li(n.bullet_list, i))))
const ol = (...items) => n.ordered_list.create(null, items.map((i) => (Array.isArray(i) ? li(n.ordered_list, ...i) : li(n.ordered_list, i))))
const table = () => n.table.create(null, [0, 1].map(() => n.table_row.create(null, [0, 1].map(() => n.table_cell.create(null, p())))))
const doc = (...blocks) => n.doc.create(null, blocks.map((b) => (typeof b === 'string' ? p(b) : b)))

// A readable outline: "- a" / "1. a" / "p" with two spaces a level.
function show(node, depth = 0, lead = '') {
  const pad = '  '.repeat(depth)
  if (node.type === n.bullet_list || node.type === n.ordered_list) {
    return node.children.map((item, i) => {
      assert.equal(item.attrs.listType, node.type === n.ordered_list ? 'ordered' : 'bullet', 'an item is drawn as its list')
      return item.children.map((child, k) => show(child, k ? depth + 1 : depth, k ? '' : node.type === n.ordered_list ? `${node.attrs.order + i}. ` : '- ')).join('')
    }).join('')
  }
  if (node.type === n.blockquote) return node.children.map((child) => show(child, depth, '> ')).join('')
  if (node.type === n.table) return `${pad}${lead}[table]\n`
  if (node.type === n['image-block']) return `${pad}${lead}[image]\n`
  return `${pad}${lead}${node.type === n.code_block ? '`' : ''}${node.textContent}\n`
}
const outline = (d) => d.children.map((child) => show(child)).join('')
const caretIn = (d, value) => {
  let at = null
  d.descendants((node, pos) => { if (node.isTextblock && node.textContent === value) at = pos + 1 + node.content.size })
  assert.notEqual(at, null, value)
  return TextSelection.create(d, at)
}
const range = (d, a, b) => TextSelection.create(d, caretIn(d, a).from, caretIn(d, b).from)
const press = (d, selection, direction) => {
  const state = EditorState.create({ doc: d, selection, plugins: [history()] })
  const tr = listIndentTransaction(state, direction)
  if (!tr) return { state, d, changed: false }
  const next = state.apply(tr)
  next.doc.check()
  return { state: next, d: next.doc, changed: true }
}
const expect = (name, d, selection, direction, wanted) => {
  const result = press(d, selection, direction)
  assert.equal(outline(result.d), wanted ?? outline(d), name)
  if (wanted == null) assert.equal(result.changed, false, name)
  return result.d
}

// --- the report -------------------------------------------------------------
const reported = doc(ul('perf', 'features:'), ol('cpu', 'trace', 'stat'))
expect('the first numbered item goes into the bullet above', reported, caretIn(reported, 'cpu'), 'in', '- perf\n- features:\n  1. cpu\n1. trace\n2. stat\n')
const nested = expect('the whole numbered list, selected', reported, range(reported, 'cpu', 'stat'), 'in', '- perf\n- features:\n  1. cpu\n  2. trace\n  3. stat\n')
expect('and back out', nested, range(nested, 'cpu', 'stat'), 'out', '- perf\n- features:\n- cpu\n- trace\n- stat\n')
const reverse = doc(ol('one', 'two'), ul('a', 'b'))
expect('bullets into a numbered item', reverse, range(reverse, 'a', 'b'), 'in', '1. one\n2. two\n  - a\n  - b\n')
const joined = doc(ul(['a', ol('x', 'y')], 'b'))
expect('into the list already there, of its kind', joined, caretIn(joined, 'b'), 'in', '- a\n  1. x\n  2. y\n  3. b\n')
const gap = doc(ul('a'), p(''), ol('x'))
expect('an empty line in between is nothing in Markdown', gap, caretIn(gap, 'x'), 'in', '- a\n  1. x\n')
const first = doc('p', ul('a', 'b'))
expect('the first item of a list under text has nowhere to go', first, caretIn(first, 'a'), 'in', null)
expect('two levels at once do not exist', doc(ul(['a', ul('b')])), caretIn(doc(ul(['a', ul('b')])), 'b'), 'in', null)

for (const [label, make, select] of [
  ['paragraph', () => p('X'), (d) => caretIn(d, 'X')],
  ['heading', () => n.heading.create(null, schema.text('X')), (d) => caretIn(d, 'X')],
  ['code', () => n.code_block.create(null, schema.text('X')), (d) => caretIn(d, 'X')],
  ['image', () => n['image-block'].create(), (d, pos) => NodeSelection.create(d, pos)],
  ['table', () => n.table.create(null, n.table_row.create(null, n.table_cell.create(null, p('X')))), (d) => caretIn(d, 'X')]
]) {
  const mark = { paragraph: 'X', heading: 'X', code: '`X', image: '[image]', table: '[table]' }[label]
  const d = doc(ul('a', 'b'), make(), 'end')
  const inside = expect(`${label} after a list goes into its last item`, d, select(d, d.firstChild.nodeSize), 'in', `- a\n- b\n  ${mark}\nend\n`)
  const at = inside.firstChild.nodeSize - 2 - inside.firstChild.lastChild.lastChild.nodeSize
  expect(`${label} leaves the item again, the item stays`, inside, select(inside, at), 'out', `- a\n- b\n${mark}\nend\n`)
}
const rest = doc(ol('one', ['two', 'para', 'more'], 'three'))
expect('a block leaves with the blocks after it; the numbers go on', rest, caretIn(rest, 'para'), 'out', '1. one\n2. two\npara\nmore\n3. three\n')
const followers = doc(ul(['a', ol('x', 'y', 'z'), 'tail'], 'b'))
expect('what follows an outdented item stays below it', followers, caretIn(followers, 'x'), 'out', '- a\n- x\n  1. y\n  2. z\n  tail\n- b\n')
const mixed = doc(ul('a', 'b'), 'para')
expect('items and the block after them', mixed, range(mixed, 'b', 'para'), 'in', '- a\n  - b\n  para\n')
const quote = doc(n.blockquote.create(null, [p('q'), p('r')]))
expect('out of a quote', quote, caretIn(quote, 'r'), 'out', '> q\nr\n')
const plain = doc('a', 'b')
expect('plain paragraphs have no indentation', plain, caretIn(plain, 'b'), 'in', null)
expect('', plain, caretIn(plain, 'b'), 'out', null)

// --- random documents -------------------------------------------------------
let seed = Number(process.env.SEED) || 20261212
const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }
const pick = (list) => list[Math.floor(rand() * list.length)]
const randomList = (depth) => {
  const type = pick([n.bullet_list, n.ordered_list])
  return type.create(type === n.ordered_list ? { order: pick([1, 1, 1, 4]) } : null, Array.from({ length: 1 + Math.floor(rand() * 4) }, () => li(type, p(), ...randomBlocks(depth + 1, Math.floor(rand() * 3)))))
}
const randomBlocks = (depth, count) => Array.from({ length: count }, () => {
  const roll = rand()
  if (roll < 0.45 && depth < 4) return randomList(depth)
  if (roll < 0.52 && depth < 3) return n.blockquote.create(null, randomBlocks(depth + 1, 1 + Math.floor(rand() * 2)))
  if (roll < 0.58) return table()
  if (roll < 0.64) return n['image-block'].create({ src: String(counter += 1) })
  if (roll < 0.7) return p('')
  if (roll < 0.76) return n.heading.create(null, text())
  return p()
})
const leaves = (d) => {
  const list = []
  d.descendants((node) => { if (node.isTextblock && node.content.size) list.push(node.textContent); if (node.type === n['image-block']) list.push(`img${node.attrs.src}`) })
  return list
}
const levels = (d) => {
  const map = new Map()
  d.descendants((node, pos) => {
    if (!node.isTextblock || !node.content.size) return
    const $pos = d.resolve(pos)
    let level = 0
    for (let k = $pos.depth; k > 0; k -= 1) if ([n.list_item, n.blockquote].includes($pos.node(k).type)) level += 1
    map.set(node.textContent, level)
  })
  return map
}
const ROUNDS = Number(process.env.ROUNDS) || 20000
let moved = 0
for (let round = 0; round < ROUNDS; round += 1) {
  const d = doc(...randomBlocks(0, 1 + Math.floor(rand() * 4)), p())
  const label = `round ${round}`
  let selection
  const roll = rand()
  if (roll < 0.03) selection = new AllSelection(d)
  else if (roll < 0.15) {
    const spots = []
    d.descendants((node, pos) => { if (node.type === n['image-block'] || node.type === n.list_item) spots.push(pos) })
    if (spots.length) selection = NodeSelection.create(d, pick(spots))
  }
  if (!selection) {
    const at = () => TextSelection.near(d.resolve(Math.floor(rand() * d.content.size))).from
    const a = at()
    selection = TextSelection.between(d.resolve(a), d.resolve(roll < 0.6 ? a : at()))
  }
  const direction = pick(['in', 'out'])
  let result
  try { result = press(d, selection, direction) } catch (error) { throw new Error(`${label} ${direction}\n${outline(d)}\n${error.stack}`) }
  if (!result.changed) continue
  moved += 1
  const about = `${label} ${direction}\n${outline(d)}---\n${outline(result.d)}`
  assert.deepEqual(leaves(result.d), leaves(d), `${about}: the text and its order`)
  const read = (state, s) => state.textBetween(s.from, s.to, '|', '|').replace(/\|+/g, '|').replace(/^\||\|$/g, '')
  // A selected top-level item is no node any more once it is outdented.
  const gone = selection instanceof AllSelection || selection.node?.type === n.list_item
  if (!gone) assert.equal(read(result.d, result.state.selection), read(d, selection), `${about}: the selection`)
  const before = levels(d)
  const after = levels(result.d)
  for (const [value, level] of after) {
    const change = level - before.get(value)
    // In: nothing moves more than one level. Out: what follows an outdented
    // item in its parent keeps its level (as its child).
    assert.ok(direction === 'in' ? change === 0 || change === 1 : change === 0 || change === -1, `${about}: ${value} moved ${change}`)
  }
  const caret = selection.empty && selection.$from.parent.textContent
  if (caret && !selection.$from.node(-1).type.spec.tableRole) assert.equal(after.get(caret) - before.get(caret), direction === 'in' ? 1 : -1, `${about}: the caret's block moves one level`)
  let back = null
  undo(result.state, (tr) => { back = result.state.apply(tr) })
  assert.ok(back?.doc.eq(d), `${about}: one undo`)
}
assert.ok(moved > ROUNDS / 3, `enough of them moved (${moved})`)

// --- a long list ------------------------------------------------------------
const long = doc(ul('a'), n.ordered_list.create(null, Array.from({ length: 3000 }, () => li(n.ordered_list, p()))))
const started = performance.now()
const all = press(long, TextSelection.create(long, long.firstChild.nodeSize + 3, long.content.size - 3), 'in')
const ms = performance.now() - started
assert.equal(all.d.childCount, 1)
console.log(`PASS list indent: the report's cases, ${moved} random moves of ${ROUNDS}, 3000 items in ${Math.round(ms)} ms`)
