// Which share an address belongs to, and where that share is now
// (src/main/share-places.js; user report 2026-12-28: /Volumes/x-1 after a
// dropped connection, /Volumes/x after a restart — the workspace kept the
// old address). A made-up mount table and disk; the real one is macOS's.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseMacMounts } from '../src/main/network-volume.js'
import { createSharePlaces, sameShare, shareOf } from '../src/main/share-places.js'
import { movedPath, oncePerPath } from '../src/renderer/src/lib/moved-path.js'

const dir = await mkdtemp(join(tmpdir(), 'horsemd-places-'))
let n = 0
const world = (file = join(dir, `shares-${n += 1}.json`)) => {
  // mounts: { point: { device, born, dirs } }
  const state = { mounts: {}, extra: new Set(), silent: false, moved: [] }
  const options = {
    file: () => file,
    platform: 'darwin',
    lookMs: 40,
    onMoved: (from, to) => { state.moved.push([from, to]) },
    readMounts: async () => parseMacMounts(['/dev/disk3s1 on / (apfs, local)',
      ...Object.entries(state.mounts).map(([point, m]) => `${m.device} on ${point} (${m.type || 'smbfs'}, nodev, nosuid, mounted by me)`)].join('\n')),
    stat: (path) => {
      if (state.silent) return new Promise(() => {})
      const point = Object.keys(state.mounts).find((p) => path === p || path.startsWith(p + '/'))
      const m = state.mounts[point]
      const there = m ? path === point || (m.dirs || []).includes(path.slice(point.length + 1)) : state.extra.has(path)
      return there ? Promise.resolve({ birthtimeMs: (m?.born || 0) * 1000 }) : Promise.reject(Object.assign(new Error('gone'), { code: 'ENOENT' }))
    }
  }
  return { state, file, places: createSharePlaces(options), restart: () => createSharePlaces(options) }
}
const MINI = { device: '//com.apple.idms.appleid.prd.000-1@mac-mini.local/work', born: 1000, dirs: ['notes', 'a.md'] }
const W = '/Volumes/work'
const W1 = '/Volumes/work-1'

// --- the device column ------------------------------------------------------
assert.deepEqual(shareOf({ type: 'smbfs', device: '//me@Mac-Mini.local/My%20Docs' }),
  { type: 'smbfs', host: 'mac-mini.local', name: 'My Docs', url: 'smb://me@Mac-Mini.local/My%20Docs' })
assert.equal(shareOf({ type: 'smbfs', device: MINI.device }).url, 'smb://mac-mini.local/work', 'no made-up login in the address')
assert.equal(shareOf({ type: 'smbfs', device: '//me:secret@h/x' }).url, 'smb://me@h/x', 'never a password')
assert.equal(shareOf({ type: 'nfs', device: 'server:/export' }).url, 'nfs://server/export')
assert.equal(shareOf({ type: 'apfs', device: '/dev/disk1' }), null)
assert.ok(sameShare({ name: 'Work', host: 'a', born: 5 }, { name: 'work', host: '100.90.1.1', born: 5 }), 'by IP address')
assert.ok(!sameShare({ name: 'work', host: 'a', born: 5 }, { name: 'work', host: 'b', born: 6 }))
assert.ok(!sameShare({ name: 'work', host: 'a', born: 0 }, { name: 'work', host: 'b', born: 0 }), 'nothing says they are one')

// --- the report: there → not connected → at another address -----------------
{
  const w = world()
  w.state.mounts[W1] = MINI
  const query = { roots: [W1, `${W1}/notes`], files: [`${W1}/a.md`] }
  assert.deepEqual(await w.places.check(query), { moved: [], away: [], canConnect: [], shares: true })
  delete w.state.mounts[W1]
  const all = [...query.roots, ...query.files]
  assert.deepEqual(await w.places.check(query), { moved: [], away: all, canConnect: all, shares: true })
  assert.equal(await w.places.urlFor(`${W1}/notes`), 'smb://mac-mini.local/work')
  assert.equal(await w.places.fileAway(`${W1}/a.md`), true)
  // An empty folder left behind at the old place is not the share.
  w.state.extra.add(W1)
  assert.deepEqual((await w.places.check(query)).away, all)
  assert.equal(await w.places.fileAway(`${W1}/a.md`), true)
  w.state.extra.clear()
  // Another start of the app; the share by its IP address now.
  w.state.mounts[W] = { ...MINI, device: '//me@100.90.1.2/work' }
  const later = w.restart()
  // Two questions at the same moment get the same answer.
  const answers = await Promise.all([later.check(query), later.check(query)])
  for (const answer of answers) assert.deepEqual(answer, { moved: [{ from: W1, to: W }], away: [], canConnect: [], shares: true })
  assert.deepEqual(w.state.moved[0], [W1, W])
  // … and back again.
  delete w.state.mounts[W]
  w.state.mounts[W1] = MINI
  assert.deepEqual((await later.check({ roots: [W] })).moved, [{ from: W, to: W1 }])
  assert.doesNotMatch(await readFile(w.file, 'utf8'), /appleid/)
}
// --- an address saved before shares were remembered ------------------------
{
  const w = world()
  w.state.mounts[W] = MINI
  assert.deepEqual((await w.places.check({ roots: [W1] })).moved, [{ from: W1, to: W }])
  assert.deepEqual((await world().places.check({ roots: [W1] })).away, [W1])
  assert.deepEqual((await w.places.check({ roots: ['/Volumes/other'] })).away, ['/Volumes/other'])
}
// --- two servers, one share name -------------------------------------------
{
  const w = world()
  const B = { device: '//me@nas.local/work', born: 2000, dirs: ['notes'] }
  w.state.mounts = { [W]: MINI, [W1]: B }
  await w.places.check({ roots: [W, W1] })
  // B's place is free; A must never be taken for it.
  w.state.mounts = { [W]: MINI }
  assert.deepEqual(await w.places.check({ roots: [W, W1] }), { moved: [], away: [W1], canConnect: [W1], shares: true })
  // B alone, at A's old place: A is away, B moved.
  w.state.mounts = { [W]: B }
  const answer = await w.places.check({ roots: [W, W1] })
  assert.deepEqual(answer.away, [W])
  assert.deepEqual(answer.moved, [{ from: W1, to: W }])
  // They changed places: nothing is moved halfway.
  const x = world()
  x.state.mounts = { [W]: MINI, [W1]: B }
  await x.places.check({ roots: [W, W1] })
  x.state.mounts = { [W]: B, [W1]: MINI }
  assert.deepEqual((await x.places.check({ roots: [W, W1] })).moved, [])
}
// --- ordinary folders, a disk, a server without an answer ------------------
{
  const w = world()
  w.state.extra.add('/Users/me/notes')
  assert.deepEqual(await w.places.check({ roots: ['/Users/me/notes', '/Users/me/gone'], files: ['/Users/me/gone.md'] }),
    { moved: [], away: ['/Users/me/gone'], canConnect: [], shares: false }, 'a deleted file is not "away"')
  w.state.mounts = { '/Volumes/USB': { device: '/dev/disk5s1', type: 'msdos', dirs: [] } }
  assert.deepEqual((await w.places.check({ roots: ['/Volumes/USB'] })).away, [])
  w.state.mounts = {}
  assert.deepEqual((await w.places.check({ roots: ['/Volumes/USB'], files: ['/Volumes/USB/a.md'] })).away, ['/Volumes/USB', '/Volumes/USB/a.md'])
  w.state.mounts = { [W]: MINI }
  await w.places.check({ roots: [W] })
  w.state.silent = true
  assert.deepEqual((await w.places.check({ roots: [W] })).away, [], 'no answer says nothing')
}
// --- Windows / Linux: only whether it is there -----------------------------
{
  const places = createSharePlaces({ file: () => join(dir, 'win.json'), platform: 'win32', stat: async (path) => { if (/gone/.test(path)) throw Object.assign(new Error(), { code: 'ENOENT' }) } })
  assert.deepEqual(await places.check({ roots: ['D:\\notes', 'Z:\\gone'], files: [] }), { moved: [], away: ['Z:\\gone'], canConnect: [], shares: false })
}
assert.equal(movedPath('/Volumes/work-1/a/b.md', W1, W), '/Volumes/work/a/b.md')
assert.equal(movedPath('/Volumes/work-10/b.md', W1, W), '/Volumes/work-10/b.md')
assert.equal(movedPath(null, W1, W), null)
assert.equal(oncePerPath([{ path: '/a' }, { path: '/a' }, { path: null }, { path: null }]).length, 3)
await rm(dir, { recursive: true, force: true })
console.log('PASS share places')
