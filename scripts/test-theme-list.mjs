// #195: Settings › 外观 listed a theme's support CSS as a theme of its own —
// typora-vue-theme dropped in whole gave `fonts.css` (vue.css's
// `@import 'vue/fonts.css'`), and Typora's base.user.css / <theme>.user.css
// showed up too. Typora lists only top-level `*.css` minus `*.user.css`;
// HorseMD also scans subfolders, so imported files and a theme's resource
// folder (`name/` next to `name.css`) are left out.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listThemeFiles, themeEntries } from '../src/main/theme-list.js'
import { localImportRefs } from '../src/main/theme-css.js'

// localImportRefs: the forms @import takes; remote / data refs are not local.
assert.deepEqual(localImportRefs(`@import 'vue/fonts.css';\n@import url("a b/x.css") screen;\n@import url(y.css);\n@import "https://fonts.googleapis.com/css?family=x";\n/* @import 'commented.css'; */\n@import url(data:text/css,a{});`),
  ['vue/fonts.css', 'a b/x.css', 'y.css'])
assert.deepEqual(localImportRefs(`@import "sub%20dir/z.css";`), ['sub dir/z.css'])

// themeEntries (pure).
const f = (file) => ({ file, name: file.split('/').pop().replace(/\.css$/i, ''), dir: file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '' })
const names = (list) => list.map((x) => x.file).sort()
assert.deepEqual(names(themeEntries([f('vue.css'), f('vue-dark.css'), f('vue/fonts.css')], (file) => file === 'vue.css' ? ['vue/fonts.css'] : [])),
  ['vue-dark.css', 'vue.css'], 'imported + resource folder')
assert.deepEqual(names(themeEntries([f('base.user.css'), f('vue.user.css'), f('Vue.USER.CSS'), f('vue.css')])), ['vue.css'], '*.user.css')
assert.deepEqual(names(themeEntries([f('night.css'), f('night/extra.css')])), ['night.css'], 'resource folder without an import')
assert.deepEqual(names(themeEntries([f('pack/a.css'), f('pack/shared/base.css')], (file) => file === 'pack/a.css' ? ['./shared/base.css?v=2'] : [])),
  ['pack/a.css'], 'import inside a dropped folder, ./ and ?query')
assert.deepEqual(names(themeEntries([f('pack/a.css'), f('other.css')], (file) => file === 'pack/a.css' ? ['../other.css'] : [])),
  ['other.css', 'pack/a.css'], 'top-level files stay themes even when imported (Typora)')
assert.deepEqual(names(themeEntries([f('github.css'), f('my-github.css')], (file) => file === 'my-github.css' ? ['github.css'] : [])),
  ['github.css', 'my-github.css'], 'a theme another theme builds on')
assert.deepEqual(names(themeEntries([f('typora-vue-theme/vue.css'), f('typora-vue-theme/vue-dark.css'), f('typora-vue-theme/vue/fonts.css')], (file) => /vue(-dark)?\.css$/.test(file) && !file.endsWith('fonts.css') ? ['vue/fonts.css'] : [])),
  ['typora-vue-theme/vue-dark.css', 'typora-vue-theme/vue.css'], 'whole theme folder dropped in')
assert.deepEqual(names(themeEntries([f('Morandi.css'), f('a/b/c.css')])), ['Morandi.css', 'a/b/c.css'], 'ordinary themes stay')

// listThemeFiles on a real folder: typora-vue-theme as released (vue.css and
// vue-dark.css both import vue/fonts.css), plus Typora's user CSS.
const root = await mkdtemp(join(tmpdir(), 'horsemd-theme-list-'))
try {
  await mkdir(join(root, 'vue'), { recursive: true })
  await mkdir(join(root, 'dropped', 'vue'), { recursive: true })
  await writeFile(join(root, 'vue.css'), "@import 'vue/fonts.css';\n#write { color: #2c3e50 }\n")
  await writeFile(join(root, 'vue-dark.css'), "@import 'vue/fonts.css';\n#write { color: #eee }\n")
  await writeFile(join(root, 'vue', 'fonts.css'), "@font-face { font-family: 'Roboto'; src: url('roboto.woff2') }\n")
  await writeFile(join(root, 'base.user.css'), '#write { max-width: 900px }\n')
  await writeFile(join(root, 'vue.user.css'), 'h1 { color: red }\n')
  await writeFile(join(root, 'dropped', 'vue.css'), "@import url('vue/fonts.css');\n")
  await writeFile(join(root, 'dropped', 'vue', 'fonts.css'), '@font-face { font-family: x }\n')
  await writeFile(join(root, 'Morandi.css'), 'body { background: #eee }\n')
  const listed = (await listThemeFiles(root)).map((x) => x.file)
  assert.deepEqual(listed, ['Morandi.css', 'dropped/vue.css', 'vue.css', 'vue-dark.css'])
} finally {
  await rm(root, { recursive: true, force: true })
}

console.log('PASS theme list (#195): fonts.css imported by a theme, a theme\'s resource folder and *.user.css are not themes; whole dropped folders still list their themes')
