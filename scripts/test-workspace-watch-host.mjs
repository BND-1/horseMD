// The folder watcher process's manager (src/main/workspace-watch-host.js)
// with a fake utilityProcess: one process for every folder, started with the
// first watch and stopped with the last; a process that dies is started again
// after a pause growing 1 s, 2 s, 4 s … 30 s (counted over 10 minutes), every
// folder is watched again and each tree refreshed once; events of a dead
// process or a closed folder are dropped.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createWatchHost } from '../src/main/workspace-watch-host.js'

let clock = 0
const timers = []
const schedule = (fn, ms) => { const timer = { fn, at: clock + ms, ms }; timers.push(timer); return timer }
const cancel = (timer) => { const index = timers.indexOf(timer); if (index >= 0) timers.splice(index, 1) }
const runTimers = () => { while (timers.length) { const timer = timers.shift(); clock = Math.max(clock, timer.at); timer.fn() } }

const children = []
const fork = (modulePath) => {
  const child = new EventEmitter()
  child.modulePath = modulePath
  child.pid = 1000 + children.length
  child.sent = []
  child.killed = false
  child.postMessage = (message) => child.sent.push(message)
  child.kill = () => { child.killed = true; child.emit('exit', 0); return true }
  children.push(child)
  return child
}
const traced = []
const host = createWatchHost({ fork, modulePath: '/x/host.cjs', trace: (step, extra) => traced.push({ step, ...extra }), now: () => clock, schedule, cancel })

// 1. Nothing runs before the first watch; one process for two folders.
assert.equal(children.length, 0)
const a = host.watch('/a', ['md'])
const b = host.watch('/b', ['md'], { native: true })
assert.equal(children.length, 1)
assert.equal(children[0].modulePath, '/x/host.cjs')
assert.deepEqual(children[0].sent, [
  { cmd: 'watch', id: 1, dir: '/a', extensions: ['md'], native: undefined },
  { cmd: 'watch', id: 2, dir: '/b', extensions: ['md'], native: true }
])
assert.equal(host.pid, 1000)

// 2. Events reach their folder only.
const seen = []
for (const [name, watcher] of [['a', a], ['b', b]]) {
  for (const event of ['add', 'unlink', 'addDir', 'unlinkDir', 'ready']) watcher.on(event, (value) => seen.push([name, event, value]))
  watcher.on('error', (error) => seen.push([name, 'error', error.message]))
}
children[0].emit('message', { event: 'started', pid: 1000 })
children[0].emit('message', { id: 1, event: 'add', path: '/a/n.md' })
children[0].emit('message', { id: 2, event: 'ready', watched: { directories: 1, entries: 2 } })
children[0].emit('message', { id: 2, event: 'error', message: 'EACCES' })
children[0].emit('message', { id: 9, event: 'add', path: '/gone.md' })
children[0].emit('message', { id: 1, event: 'mode', native: true })
assert.deepEqual(seen, [['a', 'add', '/a/n.md'], ['b', 'ready', { directories: 1, entries: 2 }], ['b', 'error', 'EACCES']])
assert.ok(traced.some((entry) => entry.step === 'watch-host-started' && entry.pid === 1000))
assert.ok(traced.some((entry) => entry.step === 'watch-folder' && entry.native === true))

// 3. It dies (native abort): started again after 1 s, both folders watched
// again, both trees refreshed; the dead one's late events are dropped.
seen.length = 0
children[0].emit('exit', 134)
assert.equal(host.pid, null)
assert.equal(timers.length, 1)
assert.equal(timers[0].ms, 1000)
children[0].emit('message', { id: 1, event: 'add', path: '/a/late.md' })
runTimers()
assert.equal(children.length, 2)
assert.deepEqual(children[1].sent.map((m) => [m.cmd, m.id, m.dir]), [['watch', 1, '/a'], ['watch', 2, '/b']])
assert.deepEqual(seen, [['a', 'addDir', '/a'], ['b', 'addDir', '/b']])
assert.ok(traced.some((entry) => entry.step === 'watch-host-exited' && entry.code === 134 && entry.folders === 2))

// 4. Repeated deaths wait longer, up to 30 s; a watch added while waiting is
// sent once, by the restart.
const delays = []
let cWatch = null
for (let round = 0; round < 7; round += 1) {
  children.at(-1).emit('exit', 134)
  delays.push(timers[0].ms)
  if (round === 0) cWatch = host.watch('/c', ['md'])
  runTimers()
}
assert.deepEqual(delays, [2000, 4000, 8000, 16000, 30000, 30000, 30000])
assert.deepEqual(children[2].sent.map((m) => m.dir), ['/a', '/b', '/c'])
// Deaths more than 10 minutes ago no longer count.
clock += 11 * 60 * 1000
children.at(-1).emit('exit', 134)
assert.equal(timers[0].ms, 1000)
runTimers()

// 5. Closing: an unwatch for one folder, the process stopped with the last,
// no restart after that; a later watch starts a new one.
const live = children.at(-1)
await a.close()
assert.deepEqual(live.sent.at(-1), { cmd: 'unwatch', id: 1 })
await a.close()
assert.equal(live.sent.filter((m) => m.cmd === 'unwatch').length, 1, 'closing twice')
const count = children.length
await b.close()
assert.equal(live.killed, false, "'/c' is still watched")
await cWatch.close()
assert.equal(live.killed, true, 'the last close stops the process')
assert.equal(timers.length, 0, 'a stopped process is not restarted')
assert.equal(children.length, count)
const d = host.watch('/d', ['md'])
assert.equal(children.length, count + 1)
await d.close()
assert.equal(children.at(-1).killed, true, 'the last close stops the process')
assert.equal(timers.length, 0)

console.log('PASS workspace watch host: one process for every folder, events per folder, restart after a death with a growing pause (1 s … 30 s, 10-minute window), folders watched again and trees refreshed, late events dropped, stopped with the last folder')
