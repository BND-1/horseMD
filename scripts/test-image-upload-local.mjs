// #196: images already in a document go to the image host (Typora: Upload
// Image / Upload All Local Images). Pure parts: which srcs are local, the
// <img src> spans of raw HTML (renderer), and how main finds the file.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { htmlImageSources, isLocalImageSrc } from '../src/renderer/src/components/editor-image-upload.js'
import { candidatePaths, isRemoteImageSrc, readLocalImage } from '../src/main/image-upload-local.js'

// Which srcs are local.
for (const src of ['assets/a.png', './a b.png', '../x/y.jpg', '/Users/me/a.png', 'C:\\pics\\a.png', 'file:///tmp/a.png', 'data:image/png;base64,AAAA', '图片/图 1.png', 'a.png?v=2'])
  assert.equal(isLocalImageSrc(src), true, src)
for (const src of ['https://x.test/a.png', 'http://127.0.0.1/a.png', '//cdn.test/a.png', 'blob:abc', 'data:text/plain,hi', '', '  ', 'ftp://x/a.png'])
  assert.equal(isLocalImageSrc(src), false, JSON.stringify(src))
for (const src of ['https://x.test/a.png', '//cdn.test/a.png']) assert.equal(isRemoteImageSrc(src), true)
for (const src of ['file:///a.png', 'assets/a.png', 'C:\\a.png']) assert.equal(isRemoteImageSrc(src), false)

// <img src> in raw HTML: offsets of the value as written, entities decoded.
{
  const html = `<p align="right"><img src="assets/a.png" alt="x"></p><img width=3 src='b c.png'><IMG SRC=c.png><img data-src="no.png" src="d&amp;e.png">`
  const imgs = htmlImageSources(html)
  assert.deepEqual(imgs.map((i) => i.src), ['assets/a.png', 'b c.png', 'c.png', 'd&e.png'])
  for (const i of imgs) assert.equal(html.slice(i.start, i.end), i.raw)
  assert.deepEqual(htmlImageSources('<svg><image href="x.png"/></svg>'), [])
}

// candidatePaths: relative to the document, decoded, query dropped; absolute
// as is (expected paths built with this OS's path rules).
{
  const doc = join(tmpdir(), '日记', 'a.md')
  const near = (rel) => resolve(dirname(doc), rel)
  assert.deepEqual(candidatePaths('assets/a.png', doc), [near('assets/a.png')])
  assert.ok(candidatePaths('a%20b.png', doc).includes(near('a b.png')))
  assert.ok(candidatePaths('a.png?v=2#x', doc).includes(near('a.png')))
  assert.deepEqual(candidatePaths('assets/a.png', ''), [], 'relative without a document')
  assert.deepEqual(candidatePaths('/abs/a.png', ''), ['/abs/a.png'])
  assert.deepEqual(candidatePaths('C:\\pics\\a.png', ''), ['C:\\pics\\a.png'], 'a Windows path is absolute')
  const own = join(tmpdir(), '图 1.png')
  assert.deepEqual(candidatePaths(pathToFileURL(own).href, ''), [fileURLToPath(pathToFileURL(own))])
}

// readLocalImage on real files.
const root = await mkdtemp(join(tmpdir(), 'horsemd-upload-local-'))
try {
  await mkdir(join(root, 'assets'))
  await writeFile(join(root, 'assets', '图 1.png'), Buffer.from([1, 2, 3]))
  await writeFile(join(root, 'notes.txt'), 'hi')
  const doc = join(root, 'a.md')
  let r = await readLocalImage({ src: 'assets/图 1.png', docPath: doc })
  assert.equal(r.ok, true); assert.equal(r.name, '图 1.png'); assert.deepEqual([...r.bytes], [1, 2, 3])
  r = await readLocalImage({ src: 'assets/%E5%9B%BE%201.png', docPath: doc })
  assert.equal(r.ok, true, 'URL-encoded path')
  r = await readLocalImage({ src: pathToFileURL(join(root, 'assets', '图 1.png')).href, docPath: '' })
  assert.equal(r.ok, true, 'file: URL without a document')
  assert.equal((await readLocalImage({ src: 'assets/none.png', docPath: doc })).error, 'missing')
  assert.equal((await readLocalImage({ src: 'notes.txt', docPath: doc })).error, 'not-image', 'only image files are read')
  assert.equal((await readLocalImage({ src: 'assets/图 1.png', docPath: '' })).error, 'no-document')
  assert.equal((await readLocalImage({ src: 'https://x.test/a.png', docPath: doc })).error, 'remote')
  r = await readLocalImage({ src: 'data:image/png;base64,AQID', docPath: '' })
  assert.equal(r.ok, true); assert.equal(r.name, 'image.png'); assert.deepEqual([...r.bytes], [1, 2, 3])
  assert.equal((await readLocalImage({ src: 'data:text/html,<b>x</b>', docPath: '' })).error, 'not-image')
} finally {
  await rm(root, { recursive: true, force: true })
}

console.log('PASS image upload local (#196): local srcs, <img src> spans, files found relative / absolute / file: / data:, image files only')
