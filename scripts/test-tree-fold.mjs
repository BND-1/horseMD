// 全部展开 / 全部折叠 of the file tree (lib/tree-fold.js; user report
// 2026-12-27). What the button does for EVERY state of small trees: a click
// must always change what is shown, and two clicks lead from anything to
// "all open" or "folded". Then the run itself: level by level, shown while the
// rest is read, stopped, folded by the user meanwhile, limited, unreadable.
import assert from 'node:assert/strict'
import { collapsedToRoots, openWholeTree, treeFoldAction } from '../src/renderer/src/lib/tree-fold.js'

const dir = (path) => ({ name: path.split('/').pop(), path, type: 'dir' })
const file = (path) => ({ name: path.split('/').pop(), path, type: 'file' })
const shapes = {
  'one flat root': { roots: ['/A'], map: { '/A': [file('/A/a.md')] } },
  'two roots with subfolders': { roots: ['/A', '/B'], map: { '/A': [dir('/A/s'), file('/A/a.md')], '/A/s': [dir('/A/s/t')], '/A/s/t': [], '/B': [dir('/B/u')], '/B/u': [file('/B/u/x.md')] } },
  'a flat root beside a deep one': { roots: ['/A', '/B'], map: { '/A': [file('/A/a.md')], '/B': [dir('/B/u')], '/B/u': [] } },
  'a root inside a root': { roots: ['/A', '/A/s'], map: { '/A': [dir('/A/s')], '/A/s': [dir('/A/s/t')], '/A/s/t': [] } }
}
const shown = ({ roots, map }, open) => {
  const out = []
  const walk = (path) => { out.push(`${path}${open.has(path) ? '-' : '+'}`); if (open.has(path)) (map[path] || []).forEach((n) => (n.type === 'dir' ? walk(n.path) : out.push(n.path))) }
  roots.forEach(walk)
  return out.join(' ')
}
let states = 0
let oldIdle = 0
for (const [name, shape] of Object.entries(shapes)) {
  const dirs = Object.keys(shape.map)
  const click = async (open) => {
    const action = treeFoldAction(shape.roots, open, shape.map)
    if (action === 'collapse') return { action, open: collapsedToRoots(shape.roots, open) }
    if (action === 'fold-roots') return { action, open: new Set() }
    const next = new Set(open)
    await openWholeTree({ roots: shape.roots, known: (d) => shape.map[d], read: () => [], show: (lists) => Object.keys(lists).forEach((d) => next.add(d)) })
    return { action, open: next }
  }
  for (let bits = 0; bits < 2 ** dirs.length; bits += 1) {
    const open = new Set(dirs.filter((_, i) => bits & (1 << i)))
    const label = `${name}: ${shown(shape, open)}`
    const first = await click(open)
    assert.notEqual(shown(shape, first.open), shown(shape, open), `a click changes nothing: ${label} (${first.action})`)
    const second = await click(first.open)
    assert.notEqual(shown(shape, second.open), shown(shape, first.open), `the second click changes nothing: ${label}`)
    if (first.action === 'expand') assert.equal(first.open.size, dirs.length, `not all open: ${label}`)
    if (first.action === 'collapse') for (const root of shape.roots) assert.ok(!first.open.has(root) || open.has(root), `a folded root opened: ${label}`)
    // The old rule, for the record: how often it offered to expand a tree
    // that had a folder open, or to fold one that was folded.
    if ((open.size <= shape.roots.length) !== (first.action === 'expand')) oldIdle += 1
    states += 1
  }
}
assert.equal(treeFoldAction([], new Set(), {}), null, 'no folder: nothing to do')
assert.equal(treeFoldAction(['/A'], new Set(['/A']), {}), 'expand', 'a root not read yet')
// The reported state: two roots, one folded, a subfolder open in the other.
assert.equal(treeFoldAction(['/A', '/B'], new Set(['/A', '/A/s']), shapes['two roots with subfolders'].map), 'collapse')

// The run. 3 levels of 10 folders; each read takes 5 ms.
const big = { '/R': [] }
for (let i = 0; i < 10; i += 1) { big['/R'].push(dir(`/R/${i}`)); big[`/R/${i}`] = []; for (let j = 0; j < 10; j += 1) { big[`/R/${i}`].push(dir(`/R/${i}/${j}`)); big[`/R/${i}/${j}`] = [file(`/R/${i}/${j}/x.md`)] } }
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const go = async (options = {}) => {
  const open = []
  let busy = 0
  let most = 0
  const result = await openWholeTree({
    roots: ['/R'], known: () => undefined, every: 10,
    read: async (d) => { busy += 1; most = Math.max(most, busy); await wait(5); busy -= 1; return big[d] },
    show: (lists) => open.push(Object.keys(lists)), ...options
  })
  return { ...result, open, most, all: open.flat() }
}
let run = await go()
assert.equal(run.opened, 111)
assert.equal(new Set(run.all).size, 111, 'every folder once')
assert.deepEqual(run.open[0], ['/R'], 'the root shows first')
assert.ok(run.open.length > 4, `shown bit by bit (${run.open.length} times)`)
assert.ok(run.most > 1 && run.most <= 8, `several at a time (${run.most})`)
assert.equal(run.limited, false)
run = await go({ limit: 50 })
assert.deepEqual([run.opened, run.limited, run.all.length], [50, true, 50], 'stops at the limit')
run = await go({ limit: 111 })
assert.equal(run.limited, false, 'exactly the limit is no limit')
run = await go({ skip: (d) => d === '/R/3' })
assert.ok(!run.all.some((d) => d.startsWith('/R/3/')) && run.all.length === 101, 'below a folder the user folded nothing opens')
let stop = false
const early = go({ stopped: () => stop })
await wait(12)
stop = true
const seen = (await early).all.length
assert.ok(seen < 60, `stopped (${seen})`)
run = await go({ read: async (d) => { if (d === '/R/3') throw new Error('away'); return big[d] } })
assert.equal(run.all.length, 101, 'a folder that cannot be read does not end the run')
console.log(`PASS tree-fold: ${states} states, every click changes the tree (the old rule was wrong in ${oldIdle})`)
