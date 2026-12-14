import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { stagePdfImages } from '../src/main/pdf-images.js'

const root = '/tmp/horsemd-test-pdf-images'
const localImage = join(root, 'local image.svg')
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="30"><rect width="80" height="30" fill="#c86b35"/></svg>')

await fs.rm(root, { recursive: true, force: true })
await fs.mkdir(root, { recursive: true })
await fs.writeFile(localImage, svg)

const source = {
  html: '<p>before</p><img src="horsemd-pdf-resource-1"><img src="horsemd-pdf-resource-2"><img src="horsemd-pdf-resource-3">',
  headings: [],
  images: [
    { placeholder: 'horsemd-pdf-resource-1', src: new URL(`file://${localImage.replace(/ /g, '%20')}`).href },
    { placeholder: 'horsemd-pdf-resource-2', src: 'https://example.test/remote.svg?x=1&y=2' },
    { placeholder: 'horsemd-pdf-resource-3', src: 'blob:https://example.test/unavailable' }
  ]
}

const fetchImpl = async (url) => {
  assert.equal(url, 'https://example.test/remote.svg?x=1&y=2')
  return {
    ok: true,
    headers: { get: (name) => name === 'content-length' ? String(svg.length) : 'image/svg+xml' },
    arrayBuffer: async () => svg
  }
}

const result = await stagePdfImages(source, {
  assetsDir: join(root, 'assets'),
  fetchImpl
})

assert.equal(result.stagedImages, 2)
assert.equal(result.unresolvedImages, 1)
assert.equal(result.stagedBytes, svg.length * 2)
assert.ok(result.source.html.includes('src="./image-0001.svg"'))
assert.ok(result.source.html.includes('src="./image-0002.svg"'))
assert.ok(result.source.html.includes('src="blob:https://example.test/unavailable"'))
assert.equal(result.source.images, undefined)
assert.deepEqual(await fs.readFile(join(root, 'assets', 'image-0001.svg')), svg)
assert.deepEqual(await fs.readFile(join(root, 'assets', 'image-0002.svg')), svg)

const limited = await stagePdfImages(source, {
  assetsDir: join(root, 'limited'),
  fetchImpl,
  maximumBytes: 1
})
assert.equal(limited.stagedImages, 0)
assert.equal(limited.unresolvedImages, 3)
assert.ok(limited.source.html.includes('file:'))
assert.ok(limited.source.html.includes('https://example.test/remote.svg?x=1&amp;y=2'))

const totalLimited = await stagePdfImages(source, {
  assetsDir: join(root, 'total-limited'),
  fetchImpl,
  maximumTotalBytes: svg.length
})
assert.equal(totalLimited.stagedImages, 1)
assert.equal(totalLimited.unresolvedImages, 2)
assert.equal(totalLimited.stagedBytes, svg.length)

// Regression: ≥10 images. With a bare `${index + 1}` placeholder,
// `horsemd-pdf-resource-1` is a substring of `-10`…`-19` and `-2` of `-20`, so the
// substring split/join in stagePdfImages silently destroys placeholders 10+ (they fail
// the `html.includes` guard and are skipped — neither staged nor unresolved). With 20
// images only 9 staged and 11 became dead links like `./image-0001.png0`.
// editor-pdf-content.js now emits fixed-width placeholders; this must hold end-to-end.
{
  const COUNT = 20
  const pad = (i) => String(i + 1).padStart(4, '0')
  const manySource = {
    html: Array.from({ length: COUNT }, (_, i) => `<img src="horsemd-pdf-resource-${pad(i)}">`).join(''),
    headings: [],
    images: Array.from({ length: COUNT }, (_, i) => ({
      placeholder: `horsemd-pdf-resource-${pad(i)}`,
      src: new URL(`file://${localImage.replace(/ /g, '%20')}`).href
    }))
  }
  const many = await stagePdfImages(manySource, { assetsDir: join(root, 'many'), fetchImpl })
  assert.equal(many.stagedImages, COUNT, `all ${COUNT} images must stage (placeholder prefix-collision regression)`)
  assert.equal(many.unresolvedImages, 0)
  assert.ok(!many.source.html.includes('horsemd-pdf-resource-'), 'no placeholder token may survive staging')
  assert.ok(!many.source.html.includes('.png0'), 'no corrupted dead-link like ./image-0001.png0 may remain')
  for (let i = 1; i <= COUNT; i += 1) {
    await fs.readFile(join(root, 'many', `image-${String(i).padStart(4, '0')}.svg`))
  }
}

// A server that never answers (2026-12-14: it held the export for ever). The
// picture is given up, its server's next ones get a shorter wait, after three
// in a row the rest are not asked for; one that comes starts the count again.
{
  const asked = []
  const silentFetch = (url, { signal }) => {
    asked.push(new URL(url).pathname)
    if (url.includes('good')) return fetchImpl('https://example.test/remote.svg?x=1&y=2')
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
  }
  const pictures = (paths) => ({
    html: paths.map((_path, index) => `<img src="horsemd-pdf-resource-${String(index).padStart(4, '0')}">`).join(''),
    images: paths.map((path, index) => ({ placeholder: `horsemd-pdf-resource-${String(index).padStart(4, '0')}`, src: `https://host.test/${path}` }))
  })
  const run = (paths, extra) => {
    asked.length = 0
    return stagePdfImages(pictures(paths), { assetsDir: join(root, 'silent'), fetchImpl: silentFetch, stallMs: 80, ...extra })
  }
  const mixed = await run(['good1', 'dead1', 'good2', 'dead2', 'good3', 'dead3', 'good4', 'dead4', 'good5'])
  assert.equal(mixed.stagedImages, 5, 'dead pictures between good ones cost only themselves')
  assert.ok(mixed.source.html.includes('https://host.test/dead1'), 'the HTML export keeps the picture URL')
  const dead = await run(['a', 'b', 'c', 'd', 'e', 'good'], { stalledSrc: 'data:,' })
  assert.deepEqual(asked, ['/a', '/b', '/c'])
  assert.equal(dead.unresolvedImages, 6)
  assert.equal(dead.source.html.split('src="data:,"').length - 1, 6, 'the print page does not ask again')
  // Cancelling does not wait for the limit.
  const controller = new AbortController()
  const started = Date.now()
  const canceled = run(['a', 'b'], { stallMs: 60000, signal: controller.signal })
  setTimeout(() => controller.abort(), 20)
  await assert.rejects(canceled, /canceled/)
  assert.ok(Date.now() - started < 5000)
}

await fs.rm(root, { recursive: true, force: true })
console.log('PASS PDF images: local and remote resources stage beside the temporary print document')
