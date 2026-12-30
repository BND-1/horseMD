// `[[笔记]]` beyond the workspace's list (src/main/note-folder.js): the vault a
// document is in, and the file a name means when the document is open by itself,
// the workspace holds only a part of the vault, or there is no vault at all.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { findNote, isInside, listVault, vaultOf } from '../src/main/note-folder.js'

const root = await realpath(await mkdtemp(join(tmpdir(), 'hm-notes-')))
const at = (path) => join(root, ...path.split('/'))
const put = async (...paths) => { for (const path of paths) { await mkdir(dirname(at(path)), { recursive: true }); await writeFile(at(path), '# x\n') } }
const markdownPattern = /\.(md|markdown|mdx)$/i
const find = (doc, target, options = {}) => findNote(doc && at(doc), target, { markdownPattern, home: root, ...options, roots: (options.roots || []).map(at) })
const is = async (doc, target, path, options) => assert.equal(await find(doc, target, options), path && at(path), `${target} from ${doc} ${JSON.stringify(options || {})}`)
try {
  // The user's two files.
  const DOC = 'wiki_daily/projects/company/专利评审.md'
  const EVENT = 'wiki_daily/events/专利/2026-06-04-专利评审.md'
  await put(DOC, EVENT, 'wiki_daily/projects/company/会议.md', 'wiki_daily/events/会议.md', 'wiki_daily/附件/合同.pdf', 'other/只在这里.md', 'wiki_daily/node_modules/a/藏着.md')
  const link = async (...cases) => { for (const roots of cases) for (const name of ['2026-06-04-专利评审', '专利/2026-06-04-专利评审']) await is(DOC, name, EVENT, { roots }) }
  await link([], ['wiki_daily'], ['other'], ['wiki_daily/projects', 'wiki_daily/events'])
  await mkdir(at('wiki_daily/.obsidian'))
  await link([], ['wiki_daily/projects'], ['wiki_daily'], ['other'])
  // In a workspace folder without a vault nothing outside it is opened …
  await rm(at('wiki_daily/.obsidian'), { recursive: true, force: true })
  await put('scoped/sub/a.md', 'scoped/b.md')
  await is('scoped/sub/a.md', '没有这个', null, { roots: ['scoped/sub'] })
  await is('scoped/sub/a.md', 'b', null, { roots: ['scoped/sub'] })
  // … in a vault all of the vault is looked through.
  await mkdir(at('scoped/.obsidian'))
  await is('scoped/sub/a.md', 'b', 'scoped/b.md', { roots: ['scoped/sub'] })
  await is(DOC, '会议', 'wiki_daily/projects/company/会议.md')
  await is(DOC, '../../events/会议', 'wiki_daily/events/会议.md')
  await is(DOC, '合同.pdf', 'wiki_daily/附件/合同.pdf')
  await is(DOC, '合同', null)
  await is(DOC, '藏着', null)
  await is(DOC, '只在这里', null)
  await is(DOC, '只在这里', 'other/只在这里.md', { roots: ['other'] })
  await is(null, '只在这里', 'other/只在这里.md', { roots: ['other'] })
  // Never the folder that holds everything of a person.
  await is('wiki_daily/projects/company/专利评审.md', '只在这里', null, { home: at('') })

  assert.equal(await vaultOf(at(DOC)), null)
  assert.equal(await listVault(at(DOC), { markdownPattern }), null)
  await mkdir(at('wiki_daily/projects/.horsemd'), { recursive: true })
  assert.equal(await vaultOf(at(DOC)), at('wiki_daily/projects'))
  await mkdir(at('wiki_daily/.obsidian'))
  assert.equal(await vaultOf(at(DOC)), at('wiki_daily'), 'the vault wins over a synced folder in it')
  const all = await listVault(at(DOC), { roots: [at('wiki_daily/projects')], markdownPattern })
  assert.deepEqual([all.root, all.covered, all.complete, all.files.map((file) => file.name).sort()], [at('wiki_daily'), false, true, ['2026-06-04-专利评审.md', '专利评审.md', '会议.md', '会议.md'].sort()])
  assert.equal((await listVault(at(DOC), { roots: [at('wiki_daily')], markdownPattern })).covered, true)
  const share = await listVault(at(DOC), { markdownPattern, isNetworkPath: async () => true })
  assert.deepEqual([share.complete, share.files.length], [false, 0], 'a share is not read through')
  assert.equal((await listVault(at(DOC), { markdownPattern, limit: 2 })).complete, false)
  // More files than the workspace's list takes.
  await mkdir(at('wiki_daily/many'))
  await Promise.all(Array.from({ length: 5200 }, (_, i) => writeFile(at(`wiki_daily/many/n${i}.md`), '')))
  await put('wiki_daily/z/最后.md')
  await is(DOC, '最后', 'wiki_daily/z/最后.md')
  assert.equal((await listVault(at(DOC), { markdownPattern })).files.length, 5205)

  assert.ok(isInside(at('a/b'), at('a')) && isInside(at('a'), at('a')) && !isInside(at('ab'), at('a')) && isInside(at('a/..b'), at('a')))
  for (const bad of [null, '', 'relative.md', 5]) assert.equal(await listVault(bad, { markdownPattern }), null)
  assert.equal(await findNote(at(DOC), '', { markdownPattern }), null)
  console.log('PASS note folder: the vault around a document, one name found across its folders, nothing from outside, shares and large vaults')
} finally {
  await rm(root, { recursive: true, force: true })
}
