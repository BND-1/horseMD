// #194: the file tree lists Markdown only, so a folder of pasted images
// (`assets`, Typora's `<name>.assets`, the folder set under 插入图片时) showed
// up and opened empty. Such folders are left out unless they hold Markdown or
// hidden files are shown.
import assert from 'node:assert/strict'
import { imageFolderMatcher } from '../src/renderer/src/lib/image-folder.js'
import { withoutImageFolders } from '../src/renderer/src/lib/tree-image-folders.js'

const dir = (path) => ({ type: 'dir', name: path.split('/').pop(), path, children: null })
const file = (path) => ({ type: 'file', name: path.split('/').pop(), path })

// Which folder names / paths count.
{
  const m = imageFolderMatcher({ mode: 'assets', folder: '' })
  for (const name of ['assets', 'Assets', 'ASSETS', '笔记.assets', 'my note.assets', 'a.b.assets']) assert.equal(m(dir(`/w/${name}`)), true, name)
  for (const name of ['assets2', 'my-assets', 'assets.d', 'images', 'img', 'pictures']) assert.equal(m(dir(`/w/${name}`)), false, name)
  assert.equal(m(file('/w/assets')), false, 'a file named assets')
}
{
  const m = imageFolderMatcher({ mode: 'custom', folder: './img/${filename}' })
  assert.equal(m(dir('/w/img')), true, 'first segment of a relative custom folder')
  assert.equal(m(dir('/w/assets')), true, 'assets still counts')
  assert.equal(m(dir('/w/images')), false)
}
{
  const m = imageFolderMatcher({ mode: 'custom', folder: '${filename}-pics' })
  const siblings = [file('/w/笔记.md'), dir('/w/笔记-pics'), dir('/w/旧-pics')]
  assert.equal(m(dir('/w/笔记-pics'), siblings), true, '${filename} in the name, next to 笔记.md')
  assert.equal(m(dir('/w/旧-pics'), siblings), false, 'no 旧.md next to it')
  assert.equal(m(dir('/w/-pics'), siblings), false)
}
{
  // ./${filename} alone: only a folder named like a document next to it,
  // never every folder.
  const m = imageFolderMatcher({ mode: 'custom', folder: './${filename}' })
  const siblings = [file('/w/a.md'), file('/w/notes.txt'), dir('/w/a'), dir('/w/projects'), dir('/w/notes')]
  assert.equal(m(dir('/w/a'), siblings), true)
  assert.equal(m(dir('/w/projects'), siblings), false)
  assert.equal(m(dir('/w/notes'), siblings), false, 'notes.txt is not a document')
}
{
  // 插入图片时 = ./${filename}.assets: *.assets anyway.
  assert.equal(imageFolderMatcher({ mode: 'filename-assets', folder: '' })(dir('/w/x.assets')), true)
}
{
  const m = imageFolderMatcher({ mode: 'custom', folder: '../shared' })
  assert.equal(m(dir('/w/shared')), false, 'a folder outside the document is not guessed')
  assert.equal(imageFolderMatcher({ mode: 'custom', folder: '~/Pictures' })(dir('/Users/me/Pictures')), false, '~ is not expanded here')
}
{
  const m = imageFolderMatcher({ mode: 'custom', folder: '/Users/me/Blog/images/' })
  assert.equal(m(dir('/Users/me/Blog/images')), true, 'absolute folder')
  assert.equal(m(dir('/Users/me/Other/images')), false)
  const w = imageFolderMatcher({ mode: 'custom', folder: 'C:\\Notes\\pics\\${filename}' })
  assert.equal(w(dir('c:\\notes\\pics\\a')), true, 'Windows absolute, ${filename}, any case')
  assert.equal(w(dir('C:\\Notes\\pics')), false)
}
assert.equal(imageFolderMatcher({ mode: 'same', folder: '' })(dir('/w/images')), false)

// The filter.
const tree = {
  '/w': [dir('/w/assets'), dir('/w/a.assets'), dir('/w/kept.assets'), dir('/w/deep.assets'), dir('/w/deeper.assets'), dir('/w/empty'), dir('/w/pictures'), file('/w/a.md')],
  '/w/assets': [],
  '/w/a.assets': [dir('/w/a.assets/thumbs')],
  '/w/a.assets/thumbs': [],
  '/w/kept.assets': [file('/w/kept.assets/readme.md')],
  '/w/deep.assets': [dir('/w/deep.assets/x')],
  '/w/deep.assets/x': [dir('/w/deep.assets/x/y')],
  '/w/deep.assets/x/y': [file('/w/deep.assets/x/y/z.md')],
  '/w/deeper.assets': [dir('/w/deeper.assets/1')],
  '/w/deeper.assets/1': [dir('/w/deeper.assets/1/2')],
  '/w/deeper.assets/1/2': [dir('/w/deeper.assets/1/2/3')],
  '/w/deeper.assets/1/2/3': [file('/w/deeper.assets/1/2/3/far.md')],
  '/w/empty': [],
  '/w/pictures': []
}
const reads = []
const readDir = async (path) => { reads.push(path); return tree[path] || [] }
const matcher = imageFolderMatcher({ mode: 'assets', folder: '' })
const names = (nodes) => nodes.map((n) => n.name)
assert.deepEqual(names(await withoutImageFolders(tree['/w'], readDir, { matcher, showHidden: false })),
  ['kept.assets', 'deep.assets', 'empty', 'pictures', 'a.md'],
  'image folders without Markdown left out; Markdown up to three levels down keeps one; other folders untouched')
assert.ok(!reads.includes('/w/empty') && !reads.includes('/w/pictures'), 'only image folders are looked into')
assert.deepEqual(names(await withoutImageFolders(tree['/w'], readDir, { matcher, showHidden: true })), names(tree['/w']), 'shown with hidden files')
const failing = async () => { throw new Error('EACCES') }
assert.deepEqual(names(await withoutImageFolders([dir('/x/assets')], failing, { matcher, showHidden: false })), ['assets'], 'an unreadable folder stays')
assert.equal(await withoutImageFolders(null, readDir, { matcher }), null)

console.log('PASS tree image folders (#194): assets / *.assets / the configured folder left out unless they hold Markdown or hidden files are shown')
