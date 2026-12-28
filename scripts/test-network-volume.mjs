// Files on a network share (network-volume.js): which paths count, the
// poller that looks a file up again before every stat, and the IPC handlers
// that use it (watch:file, fs:readFile, fs:writeFile). The real effect
// (macOS SMB client, Air ⇄ mini) is measured by hand; see CLAUDE.md.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  createNetworkVolumes,
  isNetworkMountType,
  lookUpAgain,
  mountFor,
  parseMacMounts,
  watchNetworkFile
} from '../src/main/network-volume.js'
import { registerWatcherIpc } from '../src/main/watchers.js'
import { registerFileSystemIpc } from '../src/main/filesystem.js'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const waitFor = async (check, label, ms = 3000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return
    await sleep(10)
  }
  assert.fail(`timed out: ${label}`)
}

// --- mount table -----------------------------------------------------------
const MOUNT_OUTPUT = [
  '/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)',
  'devfs on /dev (devfs, local, nobrowse)',
  '/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled, nobrowse, protect, root data)',
  'map auto_home on /System/Volumes/Data/home (autofs, automounted, nobrowse)',
  '//user@mac-mini.local/vibe_the_wrold on /Volumes/vibe_the_wrold (smbfs, nodev, nosuid, mounted by user)',
  '//user@mac-mini.local/My%20Docs on /Volumes/My Docs (smbfs, nodev, nosuid, mounted by user)',
  'server:/export on /Volumes/nfs share (nfs, nodev, nosuid, mounted by user)',
  '/dev/disk5s1 on /Volumes/USB (msdos, local, nodev, nosuid, noowners)'
].join('\n')
const mounts = parseMacMounts(MOUNT_OUTPUT)
assert.equal(mounts.length, 8)
assert.deepEqual(mounts[4], { device: '//user@mac-mini.local/vibe_the_wrold', mountPoint: '/Volumes/vibe_the_wrold', type: 'smbfs' })
assert.deepEqual(mounts[5], { device: '//user@mac-mini.local/My%20Docs', mountPoint: '/Volumes/My Docs', type: 'smbfs' }, 'mount points may hold blanks')
assert.equal(mountFor('/Volumes/vibe_the_wrold/a/b.md', mounts).type, 'smbfs')
assert.equal(mountFor('/Volumes/vibe_the_wrold-1/b.md', mounts).mountPoint, '/', 'a sibling with a longer name is not inside')
assert.equal(mountFor('/Volumes/My Docs/x.md', mounts).type, 'smbfs')
assert.equal(mountFor('/Volumes/USB/x.md', mounts).type, 'msdos')
assert.equal(mountFor('/Users/me/x.md', mounts).type, 'apfs')
assert.equal(isNetworkMountType('smbfs'), true)
assert.equal(isNetworkMountType('NFS'), true)
assert.equal(isNetworkMountType('apfs'), false)
assert.equal(isNetworkMountType('autofs'), false)

// --- which paths are on a share; mount table cached ------------------------
{
  let reads = 0
  let clock = 0
  const lookedUp = []
  const volumes = createNetworkVolumes({
    platform: 'darwin',
    readMounts: async () => { reads += 1; return mounts },
    now: () => clock,
    ttlMs: 1000,
    lookUp: async (path) => { lookedUp.push(path) }
  })
  assert.equal(await volumes.isNetworkPath('/Volumes/vibe_the_wrold/a.md'), true)
  assert.equal(await volumes.isNetworkPath('/Volumes/nfs share/a.md'), true)
  assert.equal(await volumes.isNetworkPath('/Users/me/a.md'), false)
  assert.equal(await volumes.isNetworkPath('/Volumes/USB/a.md'), false)
  assert.equal(await volumes.isNetworkPath('relative/a.md'), false)
  assert.equal(reads, 1, 'the mount table is read once while fresh')
  clock = 1500
  await volumes.isNetworkPath('/Users/me/a.md')
  assert.equal(reads, 2, 'and again once it is old (a share mounted again)')
  assert.equal(await volumes.refresh('/Users/me/a.md'), false)
  assert.equal(await volumes.refresh('/Volumes/vibe_the_wrold/a.md'), true)
  assert.deepEqual(lookedUp, ['/Volumes/vibe_the_wrold/a.md'], 'only a file on a share is looked up again')

  const elsewhere = createNetworkVolumes({ platform: 'linux', readMounts: async () => { throw new Error('not read') } })
  assert.equal(await elsewhere.isNetworkPath('/Volumes/vibe_the_wrold/a.md'), false, 'other systems unchanged')
  const broken = createNetworkVolumes({ platform: 'darwin', readMounts: async () => { throw new Error('mount failed') } })
  assert.equal(await broken.isNetworkPath('/Volumes/vibe_the_wrold/a.md'), false, 'no mount table: treated as local')

  // Tests (HORSEMD_TEST_NETWORK_PATHS): listed folders count on any system.
  const faked = createNetworkVolumes({ platform: 'linux', readMounts: async () => [], testFolders: ['/tmp/net/', 'C:\\share'] })
  assert.equal(await faked.isNetworkPath('/tmp/net'), true)
  assert.equal(await faked.isNetworkPath('/tmp/net/sub/a.md'), true)
  assert.equal(await faked.isNetworkPath('/tmp/network/a.md'), false, 'a sibling with the same start is not inside')
  assert.equal(await faked.isNetworkPath('C:\\share\\a.md'), true)
}

// --- lookUpAgain never throws ----------------------------------------------
{
  const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-netvol-'))
  try {
    await fs.writeFile(join(root, 'a.md'), 'x')
    await lookUpAgain(join(root, 'a.md'))
    await lookUpAgain(join(root, 'gone', 'a.md'))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

// --- the poller --------------------------------------------------------------
{
  // A fake file: `state` is what the server has; every stat must follow a look-up.
  let state = { size: 3, mtimeMs: 1, ino: 10 }
  let error = null
  const calls = []
  const poller = watchNetworkFile('/Volumes/s/doc.md', {
    interval: 40,
    stableMs: 15,
    lookUp: async (path) => { calls.push(`lookUp ${path}`) },
    stat: async () => {
      calls.push('stat')
      if (error) throw error
      return { ...state }
    }
  })
  const events = []
  for (const name of ['change', 'add', 'unlink']) poller.on(name, () => events.push(name))
  await sleep(150)
  assert.deepEqual(events, [], 'nothing at start (ignoreInitial)')
  for (let i = 0; i < calls.length; i += 2) {
    assert.equal(calls[i], 'lookUp /Volumes/s/doc.md', 'every stat comes after a fresh look-up')
    assert.equal(calls[i + 1], 'stat')
  }

  state = { size: 9, mtimeMs: 2, ino: 11 } // replaced by a rename
  await waitFor(() => events.length === 1, 'change after a replace')
  assert.deepEqual(events, ['change'])

  error = Object.assign(new Error('share asleep'), { code: 'EIO' })
  await sleep(150)
  assert.deepEqual(events, ['change'], 'a share that does not answer is not a deleted file')
  error = null
  await sleep(150)
  assert.deepEqual(events, ['change'], 'and nothing when it answers again unchanged')

  error = Object.assign(new Error('gone'), { code: 'ENOENT' })
  await waitFor(() => events.length === 2, 'unlink')
  error = null
  state = { size: 4, mtimeMs: 3, ino: 12 }
  await waitFor(() => events.length === 3, 'add')
  assert.deepEqual(events, ['change', 'unlink', 'add'])

  // A writer still at it: reported once it holds still.
  let grow = 0
  const before = events.length
  const growing = setInterval(() => { grow += 1; state = { size: 100 + grow, mtimeMs: 10 + grow, ino: 12 } }, 5)
  await sleep(200)
  clearInterval(growing)
  await waitFor(() => events.length > before, 'change after the writer stopped')
  assert.equal(events.slice(before).every((name) => name === 'change'), true)
  const settled = events.length
  await sleep(150)
  assert.equal(events.length, settled, 'one state, one report')

  await poller.close()
  const after = calls.length
  state = { size: 1, mtimeMs: 99, ino: 99 }
  await sleep(150)
  assert.equal(calls.length, after, 'closed: no more polling')
}

// --- watch:file uses it for files on a share --------------------------------
{
  const handlers = new Map()
  const ipcMain = { handle: (channel, handler) => handlers.set(channel, handler) }
  const sent = []
  const chokidarWatched = []
  const networkWatched = []
  const lookedUp = []
  let release
  const gate = new Promise((resolve) => { release = resolve })
  registerWatcherIpc(ipcMain, {
    sendToRenderer: (channel, payload) => sent.push({ channel, payload }),
    watcherFactory: {
      watch(path) {
        const watcher = new EventEmitter()
        watcher.close = async () => {}
        chokidarWatched.push(path)
        return watcher
      }
    },
    isNetworkPath: async (path) => {
      if (path.includes('slow')) await gate
      return path.includes('/share/')
    },
    networkFileWatcher: (path) => {
      const watcher = new EventEmitter()
      watcher.closed = false
      watcher.close = async () => { watcher.closed = true }
      networkWatched.push({ path, watcher })
      return watcher
    },
    lookUp: async (path) => { lookedUp.push(path) }
  })
  const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-netvol-'))
  try {
    const shareFile = join(root, 'share', 'doc.md')
    await fs.mkdir(join(root, 'share'))
    await fs.writeFile(shareFile, 'x')
    const localFile = join(root, 'local.md')
    await fs.writeFile(localFile, 'x')

    await Promise.all([handlers.get('watch:file')(null, shareFile), handlers.get('watch:file')(null, shareFile)])
    assert.equal(networkWatched.length, 1, 'two calls at once share one watcher')
    await handlers.get('watch:file')(null, localFile)
    assert.deepEqual(chokidarWatched, [localFile], 'a local file keeps chokidar')

    networkWatched[0].watcher.emit('change', shareFile)
    await waitFor(() => sent.length === 1, 'file:changed')
    assert.equal(sent[0].channel, 'file:changed')
    assert.equal(sent[0].payload.path, shareFile)
    assert.equal(sent[0].payload.mtimeMs > 0, true)
    assert.deepEqual(lookedUp, [shareFile], 'the mtime sent is read after a fresh look-up')

    await handlers.get('watch:unfile')(null, shareFile)
    assert.equal(networkWatched[0].watcher.closed, true)

    // Unwatched while still asking whether it is on a share: no watcher left.
    const slowFile = join(root, 'share', 'slow.md')
    const pending = handlers.get('watch:file')(null, slowFile)
    await handlers.get('watch:unfile')(null, slowFile)
    release()
    await pending
    assert.equal(networkWatched.length, 1, 'no watcher for a file closed meanwhile')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

// --- fs:readFile / fs:writeFile look the file up again first ----------------
{
  const handlers = new Map()
  const order = []
  registerFileSystemIpc({ handle: (channel, handler) => handlers.set(channel, handler) }, {
    shell: {},
    markdownPattern: /\.md$/i,
    network: { refresh: async (path) => { order.push(`refresh ${path}`); return true } }
  })
  const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-netvol-'))
  try {
    const file = join(root, 'doc.md')
    await fs.writeFile(file, 'one')
    const read = await handlers.get('fs:readFile')(null, file)
    assert.equal(read.content, 'one')
    assert.deepEqual(order, [`refresh ${file}`])

    // Auto-save with the mtime it knows; the file changed meanwhile → refused.
    await sleep(20)
    await fs.writeFile(file, 'changed elsewhere')
    const refused = await handlers.get('fs:writeFile')(null, file, 'mine', { expectedMtimeMs: read.mtimeMs })
    assert.equal(refused.conflict, 'modified')
    assert.equal(await fs.readFile(file, 'utf8'), 'changed elsewhere')
    assert.deepEqual(order, [`refresh ${file}`, `refresh ${file}`], 'the conflict check runs after a fresh look-up')

    const saved = await handlers.get('fs:writeFile')(null, file, 'mine')
    assert.equal(saved.mtimeMs > 0, true)
    assert.equal(await fs.readFile(file, 'utf8'), 'mine')

    // The tree's re-read of a folder on a share: a folder that cannot be read
    // is an error with { strict: true } (the tree keeps what it shows), an
    // empty folder without it (as before).
    const gone = join(root, 'gone')
    assert.deepEqual(await handlers.get('fs:readDir')(null, gone), [])
    await assert.rejects(handlers.get('fs:readDir')(null, gone, { strict: true }), /ENOENT/)
    const listed = await handlers.get('fs:readDir')(null, root, { strict: true })
    assert.deepEqual(listed.map((node) => node.name), ['doc.md'])
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}

// --- fs:networkPaths: which folders are on a share -----------------------------
{
  const handlers = new Map()
  registerFileSystemIpc({ handle: (channel, handler) => handlers.set(channel, handler) }, {
    shell: {},
    markdownPattern: /\.md$/i,
    network: { isNetworkPath: async (path) => { if (path === '/broken') throw new Error('x'); return path.startsWith('/Volumes/') } }
  })
  const ask = handlers.get('fs:networkPaths')
  assert.deepEqual(await ask(null, ['/Volumes/share/notes', '/Users/me/notes', '/broken']), [true, false, false])
  assert.deepEqual(await ask(null, 'not a list'), [])
  const noCheck = new Map()
  registerFileSystemIpc({ handle: (channel, handler) => noCheck.set(channel, handler) }, { shell: {}, markdownPattern: /\.md$/i, network: {} })
  assert.deepEqual(await noCheck.get('fs:networkPaths')(null, ['/Volumes/a']), [false], 'no check available: local')
}

console.log('PASS network volume: mount table, poller with fresh look-ups, watch:file / readFile / writeFile / readDir / networkPaths on a share')
