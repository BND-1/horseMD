// Where inserted images go (Typora: Preferences › Image › When Insert…):
// main/image-folder.js resolves the folder the renderer sends
// (lib/image-folder.js: settings or the document's typora-copy-images-to).
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expandImageFolder, imageDirFor, linkForFile, markdownDestination } from '../src/main/image-folder.js'
import { importPastedImages } from '../src/main/pasted-images.js'
import {
  frontmatterImageFolder, frontmatterYaml, imageFolderFor, setImageSavePrefs, settingsImageFolder
} from '../src/renderer/src/lib/image-folder.js'

const doc = resolve('/notes/sub/my note.md')

// expand / resolve
assert.equal(expandImageFolder(undefined, doc), './assets')
assert.equal(expandImageFolder('  ', doc), './assets')
assert.equal(expandImageFolder('./${filename}.assets', doc), './my note.assets')
assert.equal(expandImageFolder('~/pics/${filename}', doc, '/home/u'), '/home/u/pics/my note')
assert.equal(imageDirFor(doc, './assets'), resolve('/notes/sub/assets'))
assert.equal(imageDirFor(doc, './'), resolve('/notes/sub'))
assert.equal(imageDirFor(doc, '../images'), resolve('/notes/images'))
assert.equal(imageDirFor(doc, './${filename}.assets'), resolve('/notes/sub/my note.assets'))
assert.equal(imageDirFor(doc, resolve('/elsewhere/img')), resolve('/elsewhere/img'))

// links: relative with `/`, `<…>` only when written as raw text
assert.equal(linkForFile(doc, resolve('/notes/sub/assets/a.png')), 'assets/a.png')
assert.equal(linkForFile(doc, resolve('/notes/sub/a.png')), 'a.png')
assert.equal(linkForFile(doc, resolve('/notes/images/a.png')), '../images/a.png')
assert.equal(linkForFile(doc, resolve('/notes/sub/my note.assets/a b.png')), 'my note.assets/a b.png')
assert.equal(markdownDestination('assets/a.png'), 'assets/a.png')
assert.equal(markdownDestination('my note.assets/a b.png'), '<my note.assets/a b.png>')
assert.equal(markdownDestination('x(1).png'), '<x(1).png>')

// renderer: settings + front matter
setImageSavePrefs('assets', '')
assert.equal(settingsImageFolder(), './assets')
setImageSavePrefs('filename-assets', '')
assert.equal(settingsImageFolder(), './${filename}.assets')
setImageSavePrefs('same', '')
assert.equal(settingsImageFolder(), './')
setImageSavePrefs('custom', '   ')
assert.equal(settingsImageFolder(), './assets', 'custom with nothing filled in = ./assets')
setImageSavePrefs('custom', ' ../shared/${filename} ')
assert.equal(settingsImageFolder(), '../shared/${filename}')
setImageSavePrefs('bogus', 'x')
assert.equal(settingsImageFolder(), './assets')

assert.equal(frontmatterYaml('---\ntitle: a\ntypora-copy-images-to: ./pics\n---\n\n# x'), 'title: a\ntypora-copy-images-to: ./pics')
assert.equal(frontmatterYaml('﻿---\r\nk: v\r\n...\r\nbody'), 'k: v')
assert.equal(frontmatterYaml('# no front matter\n---\nk: v\n---'), '')
assert.equal(frontmatterImageFolder('typora-copy-images-to: ./pics'), './pics')
assert.equal(frontmatterImageFolder('typora-copy-images-to: "../my pics" # note'), '../my pics')
assert.equal(frontmatterImageFolder("typora-copy-images-to: '${filename}.assets'"), '${filename}.assets')
assert.equal(frontmatterImageFolder('typora-copy-images-to: upload'), null, 'upload is the image host, not a folder')
assert.equal(frontmatterImageFolder('typora-copy-images-to: ipic'), null)
assert.equal(frontmatterImageFolder('typora-copy-images-to:'), null)
assert.equal(frontmatterImageFolder('title: x'), null)

setImageSavePrefs('same', '')
assert.equal(imageFolderFor({ markdown: '---\ntypora-copy-images-to: ./pics\n---\n# x' }), './pics', 'front matter wins')
assert.equal(imageFolderFor({ markdown: '# x' }), './')
assert.equal(imageFolderFor({ yaml: 'typora-copy-images-to: img' }), 'img')
assert.equal(imageFolderFor({ yaml: '' }), './')
assert.equal(imageFolderFor(), './')

// importPastedImages copies into the target's folder
const root = await mkdtemp(join(tmpdir(), 'horsemd-image-folder-'))
await mkdir(join(root, 'A', 'assets'), { recursive: true })
await mkdir(join(root, 'B'), { recursive: true })
await writeFile(join(root, 'A', 'assets', 'p.png'), 'PNG')
const source = join(root, 'A', 'a.md')
const target = join(root, 'B', 'b doc.md')
const viaFilename = await importPastedImages({ sourceDocPath: source, targetDocPath: target, urls: ['assets/p.png'], folder: './${filename}.assets' })
assert.deepEqual(viaFilename, { 'assets/p.png': 'b doc.assets/p.png' })
assert.equal(await readFile(join(root, 'B', 'b doc.assets', 'p.png'), 'utf8'), 'PNG')
const viaShared = await importPastedImages({ sourceDocPath: source, targetDocPath: target, urls: ['assets/p.png'], folder: '../shared' })
assert.deepEqual(viaShared, { 'assets/p.png': '../shared/p.png' })
const viaDefault = await importPastedImages({ sourceDocPath: source, targetDocPath: target, urls: ['assets/p.png'] })
assert.deepEqual(viaDefault, { 'assets/p.png': 'assets/p.png' })
assert.deepEqual((await readdir(join(root, 'B'))).sort(), ['assets', 'b doc.assets'])

console.log('PASS image folder: expand / resolve / links / settings / front matter / paste between documents')
