// The file tree's order: by name with numbers as numbers, and the order a
// person gives a folder by hand (src/renderer/src/lib/tree-order.js).
import assert from 'node:assert/strict'
import { compareTreeNodes } from '../src/shared/natural-compare.js'

const store = new Map()
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) }
const { orderNodes, placeBefore, treeOrder } = await import('../src/renderer/src/lib/tree-order.js')

const nodes = (...names) => names.map((name) => ({ name: name.replace(/\/$/, ''), type: name.endsWith('/') ? 'dir' : 'file' })).sort(compareTreeNodes)
const shown = (list, order) => orderNodes(list, order).map((n) => n.name).join(' ')

// By name.
assert.equal(shown(nodes('v11.md', 'v4.md', 'v5.md', '第10集/', '第9集/', '第01集/', 'B.md', 'a.md')), '第01集 第9集 第10集 a.md B.md v4.md v5.md v11.md')
// By hand: files and folders in any order.
const abc = nodes('a.md', 'b.md', 'c.md', 'd/')
assert.equal(shown(abc, ['c.md', 'd', 'a.md', 'b.md']), 'c.md d a.md b.md')
assert.equal(orderNodes(abc, null), abc, 'no order: the very same list')
assert.equal(shown(abc, ['gone.md']), 'd a.md b.md c.md', 'nothing left of the order: by name')
assert.equal(shown(abc, ['gone.md', 'c.md', 'a.md', 'b.md', 'd']), 'c.md a.md b.md d', 'a deleted entry')
// Entries the order does not know go next to their neighbour by name.
assert.equal(shown(nodes('1.md', '2.md', '3.md', '4.md', '5.md'), ['3.md', '1.md', '2.md']), '3.md 4.md 5.md 1.md 2.md')
assert.equal(shown(nodes('8.md', '9.md', '10.md', '11.md', '12.md', '8b.md'), ['10.md', '9.md', '8.md']), '12.md 11.md 10.md 9.md 8b.md 8.md', 'newest on top stays so')
assert.equal(shown(nodes('0.md', '1.md', 'x/'), ['1.md']), 'x 0.md 1.md')
assert.equal(shown(nodes('大纲.md', '第09集/', '第10集/', '第11集/'), ['大纲.md', '第09集', '第10集']), '大纲.md 第09集 第10集 第11集')
// Every order, every subset of it: nothing lost, nothing twice, known ones keep their order.
let seed = 7
const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
for (let round = 0; round < 3000; round += 1) {
  const all = nodes(...Array.from({ length: 1 + random(9) }, (_, i) => `${i * (1 + random(3))}-${i}${random(3) ? '.md' : '/'}`))
  const order = all.map((n) => n.name).sort(() => random(3) - 1).slice(random(all.length + 1))
  const result = orderNodes(all, order)
  assert.deepEqual(result.map((n) => n.name).sort(), all.map((n) => n.name).sort())
  assert.deepEqual(result.map((n) => n.name).filter((name) => order.includes(name)), order)
}
assert.deepEqual(placeBefore(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b'])
assert.deepEqual(placeBefore(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a'])
assert.deepEqual(placeBefore(['a', 'b'], 'new', 'b'), ['a', 'new', 'b'])

// Kept per folder; follows a rename and a move.
let told = 0
const off = treeOrder.subscribe(() => { told += 1 })
treeOrder.set('/w/x', ['b.md', 'sub', 'a.md'])
treeOrder.set('/w/x/sub', ['2.md', '1.md'])
treeOrder.moved('/w/x/b.md', '/w/x/neu.md')
assert.deepEqual(treeOrder.of('/w/x'), ['neu.md', 'sub', 'a.md'])
treeOrder.moved('/w/x/sub', '/w/x/part')
assert.deepEqual(treeOrder.of('/w/x'), ['neu.md', 'part', 'a.md'])
assert.deepEqual(treeOrder.of('/w/x/part'), ['2.md', '1.md'])
assert.equal(treeOrder.of('/w/x/sub'), null)
treeOrder.moved('/w/x/part', '/w/y/part')
assert.deepEqual(treeOrder.of('/w/x'), ['neu.md', 'a.md'])
assert.deepEqual(treeOrder.of('/w/y/part'), ['2.md', '1.md'])
treeOrder.moved('C:\\w\\q', 'C:\\w\\r')
const before = told
treeOrder.moved('/elsewhere/a.md', '/elsewhere/b.md')
assert.equal(told, before, 'nothing of ours moved: nobody is told')
assert.deepEqual(JSON.parse(store.get('horsemd.treeOrder.v1')), { '/w/x': ['neu.md', 'a.md'], '/w/y/part': ['2.md', '1.md'] })
treeOrder.clear('/w/x/')
assert.equal(treeOrder.of('/w/x'), null)
off()
console.log('PASS tree order: numbers as numbers, by hand, unknown entries beside their neighbour, renames and moves')
