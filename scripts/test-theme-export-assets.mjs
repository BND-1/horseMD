// #198: the HTML export's 当前主题 style embeds the files a theme uses.
// loadThemeCss has made every theme url() an absolute file:// URL; the export
// must stand alone, so files inside the themes folder of a font / image type
// become data: URLs (the ?query dropped, an SVG's #fragment kept), and the
// rest become url("") and are counted. Web URLs stay.
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { inlineThemeAssets, THEME_ASSET_MAX_FILE_BYTES } from '../src/main/theme-export-assets.js'
import { loadThemeCss, resolveThemeFile } from '../src/main/theme-css.js'

const base64 = (text) => Buffer.from(text).toString('base64')

// In-memory files under a themes folder; every read is counted.
function fakeFs(root, files) {
  const store = new Map(Object.entries(files).map(([rel, bytes]) => [resolve(root, rel), Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)]))
  const reads = new Map()
  return {
    reads,
    options: {
      realpath: async (path) => path,
      statFile: async (path) => {
        const bytes = store.get(resolve(path))
        if (!bytes) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        return { size: bytes.length, isFile: () => true }
      },
      readFile: async (path) => {
        const key = resolve(path)
        reads.set(key, (reads.get(key) || 0) + 1)
        const bytes = store.get(key)
        if (!bytes) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        return bytes
      }
    }
  }
}

const root = resolve(tmpdir(), 'horsemd-theme-assets-fake', 'themes')
const url = (...parts) => pathToFileURL(join(root, ...parts)).href

// 1. Types, query, hash, repeats, the web.
{
  const fs = fakeFs(root, {
    'vue/fonts/a.woff2': 'WOFF2',
    'vue/fonts/b.ttf': 'TTF',
    'vue/img/bg.png': 'PNG',
    'vue/img/photo.JPG': 'JPG',
    'vue/icons.svg': '<svg/>',
    'vue/data.json': '{}'
  })
  const css = [
    `@font-face { font-family: A; src: url("${url('vue', 'fonts', 'a.woff2')}?t=1727014108932") format("woff2"), url('${url('vue', 'fonts', 'b.ttf')}#iefix') format("truetype"); }`,
    `body { background: url(${url('vue', 'img', 'bg.png')}); }`,
    `h1 { background-image: url("${url('vue', 'img', 'bg.png')}"); }`,
    `h2 { background: url("${url('vue', 'img', 'photo.JPG')}"); }`,
    `.icon { mask: url("${url('vue', 'icons.svg')}#star"); }`,
    `.data { background: url("${url('vue', 'data.json')}"); }`,
    '.web { background: url("https://example.com/x.png"); }',
    '.inline { background: url("data:image/png;base64,AAAA"); }',
    '.ref { filter: url(#shadow); }'
  ].join('\n')
  const result = await inlineThemeAssets(css, root, fs.options)
  assert.match(result.css, new RegExp(`src: url\\("data:font/woff2;base64,${base64('WOFF2')}"\\) format\\("woff2"\\)`), 'woff2 embedded, ?query dropped')
  assert.ok(result.css.includes(`url("data:font/ttf;base64,${base64('TTF')}")`), 'ttf embedded, #fragment of a font dropped')
  assert.ok(!result.css.includes('#iefix'))
  assert.equal(result.css.split(`url("data:image/png;base64,${base64('PNG')}")`).length - 1, 2, 'unquoted and quoted url() to the same picture')
  assert.equal(fs.reads.get(resolve(root, 'vue/img/bg.png')), 1, 'a file used twice is read once')
  assert.ok(result.css.includes(`url("data:image/jpeg;base64,${base64('JPG')}")`), 'extension case does not matter')
  assert.ok(result.css.includes(`url("data:image/svg+xml;base64,${base64('<svg/>')}#star")`), 'an SVG keeps its #fragment')
  assert.ok(result.css.includes('.data { background: url(""); }'), 'another type is not embedded')
  assert.ok(result.css.includes('url("https://example.com/x.png")'), 'web URLs stay')
  assert.ok(result.css.includes('url("data:image/png;base64,AAAA")'), 'data: URLs stay')
  assert.ok(result.css.includes('url(#shadow)'), 'url(#id) stays')
  assert.ok(!result.css.includes('file:'), 'no file:// URL left')
  assert.equal(result.embedded, 5)
  assert.equal(result.skipped, 1)
}

// 2. Outside the folder, missing, too large, total cap, odd URLs.
{
  const big = Buffer.alloc(THEME_ASSET_MAX_FILE_BYTES + 1, 1)
  const outsideFile = resolve(root, '..', 'secret.png')
  const fs = fakeFs(root, {
    'big.woff2': big,
    'one.png': Buffer.alloc(6, 1),
    'two.png': Buffer.alloc(6, 2),
    'three.png': Buffer.alloc(6, 3)
  })
  // The outside file exists in the fake store too: only the folder rule stops it.
  const options = {
    ...fs.options,
    statFile: async (path) => resolve(path) === outsideFile ? { size: 3, isFile: () => true } : fs.options.statFile(path),
    readFile: async (path) => resolve(path) === outsideFile ? Buffer.from('SECRET') : fs.options.readFile(path),
    maxTotalBytes: 12
  }
  const css = [
    `.a { background: url("${pathToFileURL(outsideFile).href}"); }`,
    `.b { background: url("${url('missing.png')}"); }`,
    `.c { src: url("${url('big.woff2')}"); }`,
    `.d { background: url("${url('one.png')}"); }`,
    `.e { background: url("${url('two.png')}"); }`,
    `.f { background: url("${url('three.png')}"); }`,
    '.g { background: url("file://"); }'
  ].join('\n')
  const result = await inlineThemeAssets(css, root, options)
  assert.ok(result.css.includes('.a { background: url(""); }'), 'a file outside the themes folder is not embedded')
  assert.ok(!result.css.includes(base64('SECRET')))
  assert.ok(result.css.includes('.b { background: url(""); }'), 'missing')
  assert.ok(result.css.includes('.c { src: url(""); }'), 'larger than the per-file cap')
  assert.ok(!fs.reads.has(resolve(root, 'big.woff2')), 'a file over the cap is not even read')
  assert.ok(result.css.includes(`.d { background: url("data:image/png;base64,${Buffer.alloc(6, 1).toString('base64')}"); }`))
  assert.ok(result.css.includes(`.e { background: url("data:image/png;base64,${Buffer.alloc(6, 2).toString('base64')}"); }`))
  assert.ok(result.css.includes('.f { background: url(""); }'), 'past the total cap')
  assert.ok(result.css.includes('.g { background: url(""); }'), 'a broken file URL')
  assert.equal(result.embedded, 2)
  assert.equal(result.skipped, 5)
  assert.ok(!result.css.includes('file:'))
}

// 3. @import of a file: URL goes (a stylesheet is never embedded); web
//    imports stay first.
{
  const fs = fakeFs(root, {})
  const css = [
    '@import url("https://fonts.example.com/a.css");',
    `@import url("${url('x.css')}") screen;`,
    `@import '${url('y.css')}';`,
    'p { color: red; }'
  ].join('\n')
  const result = await inlineThemeAssets(css, root, fs.options)
  assert.ok(result.css.startsWith('@import url("https://fonts.example.com/a.css");'))
  assert.ok(!result.css.includes('file:'))
  assert.ok(!/@import\s+url\(""\)/.test(result.css), 'never an @import of the page itself')
  assert.ok(result.css.includes('p { color: red; }'))
  assert.equal(result.skipped, 2)
  assert.equal(result.embedded, 0)
}

// 4. Real files: loadThemeCss + inlining, a symlink that leaves the folder,
//    resolveThemeFile.
{
  const dir = await mkdtemp(join(tmpdir(), 'horsemd-theme-assets-'))
  try {
    const themes = join(dir, 'themes')
    await mkdir(join(themes, 'night', 'fonts'), { recursive: true })
    await mkdir(join(themes, 'night', 'img'), { recursive: true })
    await writeFile(join(dir, 'outside.png'), 'OUTSIDE')
    await writeFile(join(themes, 'night', 'fonts', 'n.woff2'), 'FONT')
    await writeFile(join(themes, 'night', 'img', 'bg.png'), 'BG')
    let linked = false
    if (process.platform !== 'win32') {
      await symlink(join(dir, 'outside.png'), join(themes, 'night', 'img', 'link.png'))
      linked = true
    }
    await writeFile(join(themes, 'night.css'), [
      '@import "night/base.css";',
      "@font-face { font-family: N; src: url('night/fonts/n.woff2?v=2') format('woff2'); }",
      'body { background: #1f2023 url("night/img/bg.png") repeat; }',
      linked ? '.x { background: url(night/img/link.png); }' : ''
    ].join('\n'))
    await writeFile(join(themes, 'night', 'base.css'), 'h1 { background: url("img/bg.png"); }')
    const { root: themeRoot, full } = resolveThemeFile(themes, 'night.css')
    const loaded = await loadThemeCss(full, themeRoot)
    assert.ok(loaded.includes('file:'), 'loadThemeCss writes absolute file URLs')
    const result = await inlineThemeAssets(loaded, themeRoot)
    assert.ok(!result.css.includes('file:'))
    assert.ok(result.css.includes(`url("data:font/woff2;base64,${base64('FONT')}")`))
    assert.equal(result.css.split(`url("data:image/png;base64,${base64('BG')}")`).length - 1, 2, 'theme file and its @import')
    assert.ok(!result.css.includes(base64('OUTSIDE')), 'a symlink out of the folder is not followed')
    assert.equal(result.embedded, 2)
    assert.equal(result.skipped, linked ? 1 : 0)

    assert.throws(() => resolveThemeFile(themes, '../outside.css'))
    assert.throws(() => resolveThemeFile(themes, '/etc/passwd.css'))
    assert.throws(() => resolveThemeFile(themes, 'night.txt'))
    assert.throws(() => resolveThemeFile(themes, ''))
    assert.throws(() => resolveThemeFile(themes, null))
    assert.equal(resolveThemeFile(themes, 'night/base.css').full, resolve(themes, 'night', 'base.css'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

console.log('theme export assets tests passed')
