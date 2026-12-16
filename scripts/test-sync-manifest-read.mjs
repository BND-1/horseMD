// One read of the cloud manifest per run, and no download while it is
// unchanged (src/shared/sync/manifest-cache.js): an automatic check runs every
// few minutes, and it used to download the manifest twice each time.
// The real desktop SyncService, two devices per server:
// - real Apache WebDAV, a real MinIO (when installed), plain and encrypted;
// - a small S3 server that can misbehave: ignores the condition, refuses it
//   (403), sends no dates, or has ETags that only change with the second.
// A 304 must never hide a change: another device's edit, a cleared cloud and
// two writes within one second are all found by the next check.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SyncService } from '../src/main/sync-service.js'
import { adoptSyncWorkspace } from '../src/main/sync-workspaces.js'
import { ManifestCache, isSettled } from '../src/shared/sync/manifest-cache.js'
import { startMinio } from './lib/minio-server.mjs'
import { startApacheDav } from './lib/apache-dav.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const PASSWORD = '正确的马 battery staple'
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(text, 'utf8'),
  decryptString: (buffer) => buffer.toString('utf8')
}

async function makeDevice(root, name) {
  const userData = join(root, `${name}-userData`)
  const folder = join(root, `${name}-笔记`)
  await fs.mkdir(userData, { recursive: true })
  await fs.mkdir(folder, { recursive: true })
  const log = []
  const service = new SyncService({ getUserDataPath: () => userData, safeStorage, request: fetch, traceLog: (entry) => log.push(entry) })
  return { userData, folder, service, log, file: (rel) => join(folder, rel) }
}

// Two devices on one workspace, both synced.
async function pair(root, server, { encrypted = false } = {}) {
  const a = await makeDevice(root, 'A')
  const b = await makeDevice(root, 'B')
  for (let i = 0; i < 30; i += 1) await fs.writeFile(a.file(`笔记 ${i}.md`), `# ${i}\n`)
  const connect = async (device) => {
    await adoptSyncWorkspace(device.userData, device.folder)
    const { type, ...config } = server.connection
    return type === 'webdav' ? device.service.addWebDavConnection(config) : device.service.addS3Connection(config)
  }
  const cloudA = await connect(a)
  await a.service.bindWorkspace(a.folder, cloudA.id, encrypted ? { encryption: { password: PASSWORD } } : {})
  await a.service.run(a.folder, 'push')
  const workspaceId = (await a.service.entryFor(a.folder)).workspaceId
  const cloudB = await connect(b)
  await b.service.joinWorkspace(b.folder, cloudB.id, workspaceId, { password: encrypted ? PASSWORD : '' })
  await b.service.run(b.folder, 'pull')
  assert.equal(await fs.readFile(b.file('笔记 7.md'), 'utf8'), '# 7\n')
  return { a, b, workspaceId }
}

// One automatic run: its result + the requests it sent.
async function check(device) {
  device.log.length = 0
  const result = await device.service.run(device.folder, 'merge', null, { automatic: true })
  const requests = device.log.filter((entry) => entry.kind === 'sync-request')
  const key = (entry) => decodeURIComponent(new URL(entry.url).pathname)
  const manifest = requests.filter((entry) => entry.method === 'GET' && !key(entry).endsWith('/encryption.json') && /manifest\.json$|\/o\/[^/]+$/.test(key(entry)))
  return { result, requests, manifest, bytes: requests.filter((entry) => entry.status === 200).reduce((sum, entry) => sum + (entry.bytesIn || 0), 0) }
}

const EDIT = '# 7\n\n另一台设备改的\n'

async function normal(tag, root, server, options) {
  const { a, b } = await pair(root, server, options)
  await sleep(2200) // the manifest is older than 2 s from here on
  const first = await check(b)
  assert.equal(first.result.idle, true, `${tag} first check`)
  // One read. In full, unless the pull above already kept it: that pull reads
  // a manifest older than 2 s when setting up took long (encrypted: two
  // password derivations; seen on a busy mini, 2026-12-15).
  assert.equal(first.manifest.length, 1, `${tag} one read the first time`)
  assert.ok([200, 304].includes(first.manifest[0].status), `${tag} the first read: ${first.manifest[0].status}`)
  const second = await check(b)
  assert.equal(second.result.idle, true, `${tag} second check`)
  assert.deepEqual(second.manifest.map((entry) => [entry.status, entry.bytesIn]), [[304, 0]], `${tag} unchanged: one read, nothing downloaded`)
  assert.equal(second.requests.length, 2, `${tag} an idle check: the key file probe and the manifest: ${JSON.stringify(second.requests)}`)

  // Another device's edit is found by the very next check.
  await fs.writeFile(a.file('笔记 7.md'), EDIT)
  assert.equal((await check(a)).result.summary.upload, 1)
  const edited = await check(b)
  assert.equal(edited.result.summary.download, 1, `${tag} the other device's edit`)
  assert.equal(await fs.readFile(b.file('笔记 7.md'), 'utf8'), EDIT)
  // (Encrypted, the downloaded note has an opaque name like the manifest's.)
  assert.equal(edited.manifest.filter((entry) => entry.status === 200).length, options?.encrypted ? 2 : 1, `${tag} read once in a run that transfers`)
  // ... and deletions, right after a check that answered 304.
  await sleep(2200)
  await check(b)
  assert.equal((await check(b)).manifest[0].status, 304)
  await fs.rm(a.file('笔记 8.md'))
  await check(a)
  assert.equal((await check(b)).result.summary.delete, 1, `${tag} the other device's deletion`)
  await assert.rejects(fs.access(b.file('笔记 8.md')))

  // This device's own upload, then idle again (both directions still right).
  await fs.writeFile(b.file('B 写的.md'), '# B\n')
  assert.equal((await check(b)).result.summary.upload, 1)
  assert.equal((await check(b)).result.idle, true)
  assert.equal((await check(a)).result.summary.download, 1)
  assert.equal(await fs.readFile(a.file('B 写的.md'), 'utf8'), '# B\n')

  // The cloud cleared: never "unchanged".
  await sleep(2200)
  await check(b)
  assert.equal((await check(b)).manifest[0].status, 304)
  for (const name of await server.names()) await server.remove(name)
  const cleared = await check(b)
  assert.equal(cleared.result.needsConfirmation, true, `${tag} a cleared cloud stops the run`)
  assert.equal(cleared.result.reason, options?.encrypted ? 'e2ee-key-missing' : 'remote-reset')
  console.log(`  ✓ ${tag} idle check ${first.bytes} → ${second.bytes} bytes downloaded, ${second.requests.length} requests; edits, deletions and a cleared cloud found at once`)
}

// S3 over HTTP with a fixed clock for the ETag of `second` mode.
async function startOddS3() {
  const objects = new Map() // key → { bytes, at, etag }
  const mode = { condition: 'honour', dates: true, etag: 'md5' }
  let onPut = null
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const url = new URL(req.url, 'http://x')
    const key = decodeURIComponent(url.pathname).split('/').filter(Boolean).slice(1).join('/')
    const reply = (status, headers = {}, value = '') => res.writeHead(status, headers).end(value)
    const old = objects.get(key)
    if (!mode.dates) res.sendDate = false
    if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix') || ''
      const folders = new Set([...objects.keys()].filter((name) => name.startsWith(prefix) && name.slice(prefix.length).includes('/')).map((name) => prefix + name.slice(prefix.length).split('/')[0] + '/'))
      return reply(200, { 'content-type': 'application/xml' }, `<ListBucketResult><IsTruncated>false</IsTruncated>${[...folders].map((name) => `<CommonPrefixes><Prefix>${name}</Prefix></CommonPrefixes>`).join('')}</ListBucketResult>`)
    }
    if (req.method === 'GET') {
      const condition = req.headers['if-none-match']
      if (condition && mode.condition === 'refuse') return reply(403, { 'content-type': 'application/xml' }, '<Error><Code>SignatureDoesNotMatch</Code></Error>')
      if (!old) return reply(404, { 'content-type': 'application/xml' }, '<Error><Code>NoSuchKey</Code></Error>')
      if (condition === `"${old.etag}"` && mode.condition === 'honour') return reply(304, { etag: condition })
      return reply(200, { etag: `"${old.etag}"`, ...(mode.dates ? { 'last-modified': new Date(old.at).toUTCString() } : {}) }, old.bytes)
    }
    if (req.method === 'PUT') {
      if (req.headers['if-none-match'] === '*' && old) return reply(412)
      if (req.headers['if-match'] && req.headers['if-match'] !== `"${old?.etag}"`) return reply(412)
      const at = Date.now()
      const etag = mode.etag === 'second' ? `${Math.floor(at / 1000).toString(16)}-${body.length.toString(16)}` : createHash('md5').update(body).digest('hex')
      objects.set(key, { bytes: body, at, etag })
      await onPut?.(key)
      return reply(200, { etag: `"${etag}"` })
    }
    if (req.method === 'DELETE') { objects.delete(key); return reply(204) }
    return reply(405)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    mode, objects,
    set onPut(value) { onPut = value },
    connection: { type: 's3', name: 'odd', endpoint: `http://127.0.0.1:${server.address().port}`, bucket: 'notes', region: 'us-east-1', accessKeyId: 'k', secretAccessKey: 's', allowInsecure: true },
    names: async () => [...objects.keys()],
    remove: async (key) => { objects.delete(key) },
    stop: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() })
  }
}

async function odd(root) {
  const server = await startOddS3()
  try {
    const { a, b, workspaceId } = await pair(root, server)
    const settled = async () => { await sleep(2200); await check(b); return check(b) }
    assert.deepEqual((await settled()).manifest.map((entry) => entry.status), [304])

    // Ignores the condition: the full answer is used, still one read.
    server.mode.condition = 'ignore'
    const ignored = await check(b)
    assert.equal(ignored.result.idle, true)
    assert.deepEqual(ignored.manifest.map((entry) => entry.status), [200])
    // Refuses it: read again without, no error for the user.
    server.mode.condition = 'refuse'
    const refused = await check(b)
    assert.equal(refused.result.idle, true)
    assert.deepEqual(refused.manifest.map((entry) => entry.status), [403, 200])
    // No dates: nothing is kept, every check reads in full.
    server.mode.condition = 'honour'
    server.mode.dates = false
    b.service.manifests.clear()
    await check(b)
    assert.deepEqual((await check(b)).manifest.map((entry) => entry.status), [200])
    server.mode.dates = true

    // ETag = second + size (Apache-like servers): the manifest is written
    // twice within one second with the same size, and this device reads it
    // in between. The second write has the revision already seen.
    server.mode.etag = 'second'
    const manifestKey = [...server.objects.keys()].find((key) => key.endsWith('manifest.json'))
    let twins = null
    for (let attempt = 0; attempt < 5 && !twins; attempt += 1) {
      while (Date.now() % 1000 > 100) await sleep(10)
      await fs.writeFile(a.file('笔记 1.md'), `# 1 a${attempt}\n`)
      await check(a)
      const one = server.objects.get(manifestKey).etag
      await check(b)
      await fs.writeFile(a.file('笔记 1.md'), `# 1 b${attempt}\n`)
      await check(a)
      if (server.objects.get(manifestKey).etag === one) twins = `# 1 b${attempt}\n`
      else await check(b)
    }
    assert.ok(twins, 'two manifests with one revision')
    assert.equal((await check(b)).result.summary.download, 1, 'the second write within the second is found')
    assert.equal(await fs.readFile(b.file('笔记 1.md'), 'utf8'), twins)
    server.mode.etag = 'md5'

    // Another device commits while this one uploads: planned again from a
    // fresh manifest, both changes kept.
    await fs.writeFile(a.file('来自 A.md'), '# A\n')
    await fs.writeFile(b.file('来自 B.md'), '# B\n')
    let raced = false
    server.onPut = async (key) => {
      if (raced || !key.endsWith('来自 B.md')) return
      raced = true
      await a.service.run(a.folder, 'merge', null, { automatic: true })
    }
    const merged = await check(b)
    server.onPut = null
    assert.ok(raced)
    assert.equal(merged.result.needsConfirmation, undefined)
    assert.equal(await fs.readFile(b.file('来自 A.md'), 'utf8'), '# A\n')
    await check(a)
    assert.equal(await fs.readFile(a.file('来自 B.md'), 'utf8'), '# B\n')

    // A workspace under the old cloud path is still found, with one full read.
    for (const key of [...server.objects.keys()]) {
      server.objects.set(key.replace(`HorseMD/${workspaceId}/`, `HorseMD/v1/workspaces/${workspaceId}/`), server.objects.get(key))
      server.objects.delete(key)
    }
    await settled()
    const legacy = await check(b)
    assert.equal(legacy.result.idle, true, JSON.stringify(legacy.result))
    assert.deepEqual(legacy.manifest.map((entry) => entry.status), [404, 304])

    // `checking`: an automatic run until it has something to do.
    const seen = []
    const watch = () => seen.push(b.service.status().checking.length)
    await fs.writeFile(b.file('又一篇.md'), '# n\n')
    const running = b.service.run(b.folder, 'merge', watch, { automatic: true })
    assert.deepEqual(b.service.status(), { running: [b.folder], checking: [b.folder] })
    await running
    assert.ok(seen.length && seen.every((count) => count === 0), 'reported as a sync once it transfers')
    assert.deepEqual(b.service.status(), { running: [], checking: [] })
    const manual = b.service.run(b.folder, 'merge')
    assert.deepEqual(b.service.status(), { running: [b.folder], checking: [] })
    await manual
    console.log('  ✓ odd S3 servers: condition ignored / refused, no dates, ETags by the second, a race, the old cloud path')
  } finally {
    await server.stop()
  }
}

// The cache alone: the hourly full read.
{
  let now = 0
  const asked = []
  const cache = new ManifestCache({ now: () => now })
  const provider = { get: async (_path, { ifNoneMatch = null } = {}) => {
    asked.push(ifNoneMatch)
    return ifNoneMatch ? { notModified: true, revision: ifNoneMatch } : { bytes: Buffer.from('x'), revision: 'r1', settled: true }
  } }
  for (const minutes of [0, 5, 59, 60, 61]) { now = minutes * 60000; assert.equal(String((await cache.read('k', provider, 'p')).bytes), 'x') }
  assert.deepEqual(asked, [null, 'r1', 'r1', null, 'r1'])
  const headers = (date, modified) => new Headers({ ...(date ? { date } : {}), ...(modified ? { 'last-modified': modified } : {}) })
  assert.equal(isSettled(headers('Sun, 13 Dec 2026 10:00:02 GMT', 'Sun, 13 Dec 2026 10:00:00 GMT')), true)
  assert.equal(isSettled(headers('Sun, 13 Dec 2026 10:00:01 GMT', 'Sun, 13 Dec 2026 10:00:00 GMT')), false)
  assert.equal(isSettled(headers('Sun, 13 Dec 2026 10:00:01 GMT')), false)
  assert.equal(isSettled(headers()), false)
}

const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-manifest-read-'))
const dir = async (name) => { const path = join(root, name); await fs.mkdir(path, { recursive: true }); return path }
try {
  await odd(await dir('odd'))
  for (const encrypted of [false, true]) {
    const label = encrypted ? 'encrypted' : 'plain'
    const apache = await startApacheDav(await dir(`dav-${label}`))
    if (apache) try { await normal(`Apache WebDAV, ${label}:`, await dir(`dav-run-${label}`), apache, { encrypted }) } finally { await apache.stop() }
    else console.log('  - Apache not installed: WebDAV skipped')
    const minio = await startMinio(await dir(`minio-${label}`))
    if (minio) try { await normal(`MinIO, ${label}:`, await dir(`minio-run-${label}`), minio, { encrypted }) } finally { await minio.stop() }
    else console.log('  - MinIO not installed: real S3 skipped')
  }
  console.log('PASS sync manifest: read once per run, not downloaded while unchanged, no change ever hidden')
} finally {
  await fs.rm(root, { recursive: true, force: true })
}
