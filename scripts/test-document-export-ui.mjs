import assert from 'node:assert/strict'
import { chmod, copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { typeTextLikeUser } from './lib/human-input.mjs'

const PROFILE = '/tmp/horsemd-document-export-ui'
const BIN = '/tmp/horsemd-document-export-bin'
// Saved HTML + the front matter document (#198).
const OUT = '/tmp/horsemd-document-export-out'
const RTL_CSS = '#write { direction: rtl; }'
// The main process, for the save dialog (answered with a path in OUT).
const INSPECT_PORT = 9520 + Math.floor(Math.random() * 40)
async function mainEval(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${INSPECT_PORT}/json/list`)).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve) => ws.addEventListener('open', resolve, { once: true }))
  const reply = await new Promise((resolve) => {
    ws.addEventListener('message', (message) => { const data = JSON.parse(message.data); if (data.id === 1) resolve(data) })
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  })
  ws.close()
  return reply.result?.result?.value
}

// The preview iframe is sandboxed (opaque origin: its document cannot be read
// from here), so its exact srcdoc is drawn once more in a same-origin probe
// frame and the article's computed direction read there.
const PREVIEW_DIRECTION = `new Promise((resolve) => {
  const src = document.querySelector('.hm-html-preview iframe')?.srcdoc || ''
  if (!src) { resolve('no-preview'); return }
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0'
  const timer = setTimeout(() => { frame.remove(); resolve('timeout') }, 10000)
  frame.addEventListener('load', () => {
    clearTimeout(timer)
    const article = frame.contentDocument?.getElementById('write')
    const value = article ? frame.contentWindow.getComputedStyle(article).direction : 'missing'
    frame.remove()
    resolve(value)
  }, { once: true })
  frame.srcdoc = src
  document.body.appendChild(frame)
})`

// 当前主题 (#198 step 2): a Typora-style theme in <profile>/themes with a
// local font and a background picture in a subfolder, a dark page and an
// @import-ed rule.
const THEMES = join(PROFILE, 'themes')
const THEME_FILE = 'hm-export-night.css'
const THEME_NAME = 'hm-export-night'
const THEME_CSS = [
  '@import "hm-export-night/base.css";',
  "@font-face { font-family: 'HM Export Night'; src: url('hm-export-night/fonts/night.woff2?v=3') format('woff2'); }",
  ':root { --bg-color: #202124; }',
  "body { background-color: #202124; color: #e8eaed; font-family: 'HM Export Night', sans-serif; }",
  '#write { max-width: 720px; background: url("hm-export-night/img/paper.png") repeat; }',
  '.md-fences { background: rgb(40, 44, 52); }',
  '.md-task-list-item > input { margin-left: -1.3em; }'
].join('\n')
// 1×1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
async function writeTheme() {
  await mkdir(join(THEMES, THEME_NAME, 'fonts'), { recursive: true })
  await mkdir(join(THEMES, THEME_NAME, 'img'), { recursive: true })
  await writeFile(join(THEMES, THEME_FILE), THEME_CSS, 'utf8')
  await writeFile(join(THEMES, THEME_NAME, 'base.css'), 'h1 { color: rgb(200, 10, 10); }', 'utf8')
  await copyFile('node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2', join(THEMES, THEME_NAME, 'fonts', 'night.woff2'))
  await writeFile(join(THEMES, THEME_NAME, 'img', 'paper.png'), PNG)
}

// The themed preview drawn in a same-origin probe frame (as PREVIEW_DIRECTION):
// what the theme did to the page, and whether its embedded font loaded.
const PREVIEW_THEMED = `new Promise((resolve) => {
  const src = document.querySelector('.hm-html-preview iframe')?.srcdoc || ''
  if (!src) { resolve('no-preview'); return }
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1000px;height:700px;border:0'
  const timer = setTimeout(() => { frame.remove(); resolve('timeout') }, 10000)
  frame.addEventListener('load', async () => {
    clearTimeout(timer)
    const doc = frame.contentDocument
    const view = frame.contentWindow
    const write = doc.getElementById('write')
    let fontLoaded = false
    try {
      await doc.fonts.load("16px 'HM Export Night'")
      fontLoaded = [...doc.fonts].some((face) => face.family.replace(/["']/g, '') === 'HM Export Night' && face.status === 'loaded')
    } catch {}
    const fence = doc.querySelector('pre.md-fences')
    const heading = doc.querySelector('#write h1')
    const result = {
      bodyClass: doc.body.className,
      bodyBg: view.getComputedStyle(doc.body).backgroundColor,
      writeMaxWidth: write ? view.getComputedStyle(write).maxWidth : null,
      writeBg: write ? view.getComputedStyle(write).backgroundImage.slice(0, 32) : null,
      direction: write ? view.getComputedStyle(write).direction : null,
      headingColor: heading ? view.getComputedStyle(heading).color : null,
      fenceBg: fence ? view.getComputedStyle(fence).backgroundColor : null,
      fenceHasCode: !!fence?.querySelector('code'),
      taskItems: doc.querySelectorAll('li.md-task-list-item.task-list-item').length,
      doneItems: doc.querySelectorAll('li.task-list-done.checked').length,
      fontLoaded
    }
    frame.remove()
    resolve(result)
  }, { once: true })
  frame.srcdoc = src
  document.body.appendChild(frame)
})`

const waitFor = async (evaluate, expression, message, attempts = 100) => {
  for (let index = 0; index < attempts; index += 1) {
    if (await evaluate(expression)) return
    await sleep(150)
  }
  throw new Error(message)
}

async function main() {
  await rm(BIN, { recursive: true, force: true })
  await mkdir(BIN, { recursive: true })
  await rm(OUT, { recursive: true, force: true })
  await mkdir(OUT, { recursive: true })
  const fakePandoc = join(BIN, 'pandoc')
  await writeFile(fakePandoc, '#!/bin/sh\nprintf "pandoc 9.9.9-test\\n"\n', 'utf8')
  await chmod(fakePandoc, 0o755)

  // The theme is in the profile before the app starts (not chosen yet).
  await rm(PROFILE, { recursive: true, force: true })
  await writeTheme()

  const app = await launchBuiltElectron({
    profileDir: PROFILE,
    cleanProfile: false,
    port: 9479,
    appArgs: [join(process.cwd(), 'scripts/fixtures/document-export-rich.md'), `--inspect=${INSPECT_PORT}`],
    env: { ...process.env, PATH: `${BIN}:${process.env.PATH || ''}` }
  })
  try {
    await waitFor(app.evaluate, `!![...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)`, 'Editor did not become ready')
    const detected = await app.evaluate(`window.api.detectPandoc()`)
    assert.equal(detected.available, true)
    assert.equal(detected.version, '9.9.9-test')
    assert.match(detected.path, /horsemd-document-export-bin/)

    const openHtmlStudio = async () => {
      await app.evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((node) => /command palette|命令面板/i.test(node.title || node.getAttribute('aria-label') || ''))
        button?.click()
        return !!button
      })()`)
      await waitFor(app.evaluate, `!!document.querySelector('.palette')`, 'Command palette did not open')
      await app.evaluate(`([...document.querySelectorAll('.palette-item')].find((node) => /HTML/i.test(node.textContent || ''))?.click(), true)`)
      await waitFor(app.evaluate, `!!document.querySelector('.hm-html-studio')`, 'HTML Studio did not open')
      await waitFor(app.evaluate, `document.querySelector('.hm-html-preview')?.dataset.previewStatus === 'ready'`, 'HTML preview did not become ready')
    }
    const previewSrc = () => app.evaluate(`document.querySelector('.hm-html-preview iframe')?.srcdoc || ''`)
    const previewHas = (text, message) => waitFor(app.evaluate, `document.querySelector('.hm-html-preview')?.dataset.previewStatus === 'ready' && (document.querySelector('.hm-html-preview iframe')?.srcdoc || '').includes(${JSON.stringify(text)})`, message)
    await openHtmlStudio()

    const initial = await app.evaluate(`(() => {
      const preview = document.querySelector('.hm-html-preview')
      const frame = document.querySelector('.hm-html-preview iframe')
      return {
        token: preview?.dataset.previewToken || '',
        src: frame?.srcdoc || '',
        themeOptions: [...document.querySelectorAll('.hm-html-settings select')][0]?.options.length || 0,
        widthOptions: [...document.querySelectorAll('.hm-html-settings select')][1]?.options.length || 0,
        saveDisabled: document.querySelector('.hm-html-studio .hm-pdf-studio-footer .primary')?.disabled
      }
    })()`)
    assert.ok(initial.token)
    assert.equal(initial.themeOptions, 4)
    assert.equal(initial.widthOptions, 4)
    assert.equal(initial.saveDisabled, false)
    assert.match(initial.src, /Content-Security-Policy/)
    assert.doesNotMatch(initial.src, /<script/i)
    assert.match(initial.src, /<table/)
    assert.match(initial.src, /type="checkbox"/)
    assert.match(initial.src, /<math/)
    assert.match(initial.src, /<svg/)
    assert.match(initial.src, /data:image\/svg\+xml;base64/)
    assert.doesNotMatch(initial.src, /milkdown-code-block|language-picker|preview-panel/)
    // A new install starts with 简洁 (#198 step 2: then the last choice).
    assert.equal(await app.evaluate(`document.querySelector('.hm-html-settings select')?.value`), 'clean', 'default style is clean')

    await app.evaluate(`(() => {
      const selects = [...document.querySelectorAll('.hm-html-settings select')]
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
      setter.call(selects[0], 'night')
      selects[0].dispatchEvent(new Event('change', { bubbles: true }))
      const switches = [...document.querySelectorAll('.hm-html-settings .hm-pdf-switch')]
      switches.forEach((button) => button.click())
      return true
    })()`)
    await waitFor(app.evaluate, `document.querySelector('.hm-html-preview')?.dataset.previewStatus === 'ready' && document.querySelector('.hm-html-preview')?.dataset.previewToken !== ${JSON.stringify(initial.token)}`, 'Changed HTML preview did not settle')
    const changed = await app.evaluate(`document.querySelector('.hm-html-preview iframe')?.srcdoc || ''`)
    assert.match(changed, /color-scheme:dark/)
    assert.match(changed, /hm-html-cover/)
    assert.match(changed, /<nav class="typora-export-sidebar"/, 'contents in the sidebar (test:html-side-toc-ui)')

    // Custom CSS (#198): typed into the last section, applied after the
    // built-in style, kept for the next export, saved with the file.
    assert.match(changed, /<article id="write" class="doc markdown-body">/)
    assert.match(changed, /<html lang="(?:zh-CN|en)">/, 'no front matter: the interface language, no dir')
    assert.match(changed, /style-src 'unsafe-inline' https:; font-src data: https:/)
    // Only <head> counts: a Mermaid SVG in the body carries its own <style>.
    const headOf = (html) => html.slice(0, html.indexOf('</head>'))
    assert.equal((headOf(changed).match(/<style>/g) || []).length, 1, 'no custom CSS yet')
    assert.equal(await app.evaluate(PREVIEW_DIRECTION), 'ltr')
    const cssSection = await app.evaluate(`(() => {
      const sections = [...document.querySelectorAll('.hm-html-settings > section')]
      const area = document.querySelector('.hm-html-settings textarea.hm-html-css-input')
      return { last: sections.at(-1)?.contains(area) || false, value: area?.value ?? null, clear: !!document.querySelector('.hm-html-css-clear') }
    })()`)
    assert.deepEqual(cssSection, { last: true, value: '', clear: false })
    assert.equal(await app.evaluate(`(document.querySelector('.hm-html-css-input').focus(), document.activeElement?.classList.contains('hm-html-css-input'))`), true)
    await typeTextLikeUser(app.send, RTL_CSS)
    await previewHas(RTL_CSS, 'Custom CSS did not reach the preview')
    const styled = await previewSrc()
    const styles = [...headOf(styled).matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1])
    assert.equal(styles.length, 2, 'built-in style + custom style')
    assert.match(styles[0], /color-scheme:dark/)
    assert.equal(styles[1], RTL_CSS)
    assert.equal(await app.evaluate(PREVIEW_DIRECTION), 'rtl', 'the preview article is right-to-left')
    assert.equal(await app.evaluate(`!!document.querySelector('.hm-html-css-clear')`), true, 'clear button once there is CSS')

    // Closed and reopened (another export): the CSS is still there.
    await app.evaluate(`document.querySelector('.hm-pdf-close')?.click()`)
    await waitFor(app.evaluate, `!document.querySelector('.hm-html-studio')`, 'HTML Studio did not close')
    await waitFor(app.evaluate, `JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}').htmlExportCustomCss === ${JSON.stringify(RTL_CSS)}`, 'Custom CSS was not stored as a setting')
    await openHtmlStudio()
    assert.equal(await app.evaluate(`document.querySelector('.hm-html-css-input')?.value`), RTL_CSS)
    await previewHas(RTL_CSS, 'Reopened preview lost the custom CSS')
    assert.equal(await app.evaluate(PREVIEW_DIRECTION), 'rtl')

    // Saved: the file holds the same CSS.
    await mainEval(`(() => { const { dialog, shell } = require('electron'); const path = require('path'); dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: path.join(${JSON.stringify(OUT)}, path.basename((o || _w).defaultPath)) }); shell.openPath = async () => ''; return 1 })()`)
    await waitFor(app.evaluate, `Boolean(document.querySelector('.hm-html-studio footer button.primary:not(:disabled)'))`, 'HTML export button stayed disabled')
    await app.evaluate(`document.querySelector('.hm-html-studio footer button.primary').click()`)
    await waitFor(app.evaluate, `!document.querySelector('.hm-html-studio')`, 'HTML Studio did not close after saving')
    const saved = await readFile(join(OUT, 'document-export-rich.html'), 'utf8')
    assert.ok(saved.includes(`<style>${RTL_CSS}</style></head>`), 'saved file: the custom style right after the built-in one')
    assert.match(saved, /<article id="write" class="doc markdown-body">/)
    // The export snapshot carries Typora's class hooks in every style.
    assert.match(saved, /<pre class="md-fences">/)
    assert.match(saved, /<li class="md-task-list-item task-list-item task-list-done checked">/)

    // 当前主题 (#198 step 2): the editor's custom theme as the export style.
    const themeSelect = `document.querySelector('.hm-html-settings select')`
    const chooseStyle = (value) => app.evaluate(`(() => {
      const select = ${themeSelect}
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(value)})
      select.dispatchEvent(new Event('change', { bubbles: true }))
      return select.value
    })()`)
    const styleState = () => app.evaluate(`(() => {
      const select = ${themeSelect}
      return {
        value: select?.value,
        options: [...(select?.options || [])].map((option) => ({ value: option.value, text: option.textContent })),
        ranges: document.querySelectorAll('.hm-html-settings input[type="range"]').length,
        selects: document.querySelectorAll('.hm-html-settings section:first-of-type select').length,
        note: document.querySelector('.hm-html-theme-note')?.textContent || '',
        warnings: [...document.querySelectorAll('.hm-html-preview-warning [data-warning]')].map((node) => node.dataset.warning)
      }
    })()`)
    const storedStyle = () => app.evaluate(`JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}').htmlExportTheme`)
    const themeMenu = async () => {
      await app.evaluate(`[...document.querySelectorAll('.status-btn')].find((node) => node.offsetParent && /主题|Theme/i.test(node.title || node.textContent || ''))?.click()`)
      await waitFor(app.evaluate, `!!document.querySelector('.theme-menu .block-menu-item')`, 'Theme menu did not open')
    }
    await themeMenu()
    await waitFor(app.evaluate, `[...document.querySelectorAll('.theme-menu .block-menu-item')].some((node) => node.title === ${JSON.stringify(THEME_FILE)})`, 'Custom theme not listed')
    await app.evaluate(`[...document.querySelectorAll('.theme-menu .block-menu-item')].find((node) => node.title === ${JSON.stringify(THEME_FILE)}).click()`)
    await waitFor(app.evaluate, `document.body.classList.contains('hm-has-custom-theme')`, 'Custom theme did not apply in the editor')

    await openHtmlStudio()
    let style = await styleState()
    assert.equal(style.options.length, 5, 'the four styles + the current theme')
    assert.equal(style.options.at(-1).value, 'current')
    assert.match(style.options.at(-1).text, new RegExp(`(?:当前主题：|Current theme: )${THEME_NAME}$`))
    // Night was chosen above: the style is remembered (only the style).
    assert.equal(style.value, 'night', 'the last style is remembered')
    assert.equal(style.ranges, 2)
    assert.match(await previewSrc(), /class="hm-html-shell"/)

    const cleanToken = await app.evaluate(`document.querySelector('.hm-html-preview')?.dataset.previewToken`)
    assert.equal(await chooseStyle('current'), 'current')
    await waitFor(app.evaluate, `document.querySelector('.hm-html-preview')?.dataset.previewStatus === 'ready' && document.querySelector('.hm-html-preview')?.dataset.previewToken !== ${JSON.stringify(cleanToken)} && (document.querySelector('.hm-html-preview iframe')?.srcdoc || '').includes('typora-export')`, 'Current-theme preview did not settle')
    style = await styleState()
    assert.equal(style.value, 'current')
    assert.equal(style.ranges, 0, 'no font size / line height')
    assert.equal(style.selects, 1, 'no width select')
    assert.match(style.note, /字号、行高和宽度由主题决定|font size, line height and width/)
    assert.deepEqual(style.warnings, [])
    await waitFor(app.evaluate, `JSON.parse(localStorage.getItem('horsemd.settings.v1') || '{}').htmlExportTheme === 'current'`, 'The chosen style was not remembered')

    const themed = await previewSrc()
    assert.match(themed, /<body class="typora-export"><div class="typora-export-content"><article id="write" class="doc markdown-body">/)
    assert.match(themed, /<pre class="md-fences">/)
    assert.doesNotMatch(themed, /<pre class="md-fences"><code>/, 'code straight in the fenced block')
    assert.doesNotMatch(themed, /file:\/\//, 'no file:// URL left in the export')
    const themedStyles = [...headOf(themed).matchAll(/<style>([\s\S]*?)<\/style>/g)].map((match) => match[1])
    assert.equal(themedStyles.length, 3, 'ours, the theme, the custom CSS')
    assert.match(themedStyles[0], /^:where\(/)
    assert.match(themedStyles[1], /h1 \{ color: rgb\(200, 10, 10\); \}/, 'the @import-ed rule is inlined')
    assert.match(themedStyles[1], /url\("data:font\/woff2;base64,[A-Za-z0-9+/=]+"\) format\('woff2'\)/, 'the font is embedded, its ?query dropped')
    assert.match(themedStyles[1], /url\("data:image\/png;base64,[A-Za-z0-9+/=]+"\) repeat/, 'the picture is embedded')
    assert.equal(themedStyles[2], RTL_CSS, 'the custom CSS comes last')
    const look = await app.evaluate(PREVIEW_THEMED)
    assert.equal(look.bodyClass, 'typora-export')
    assert.equal(look.bodyBg, 'rgb(32, 33, 36)', 'the theme paints the page')
    assert.equal(look.writeMaxWidth, '720px', 'the theme sets the width')
    assert.match(look.writeBg, /^url\("data:image\/png;base64,/)
    assert.equal(look.headingColor, 'rgb(200, 10, 10)')
    assert.equal(look.fenceBg, 'rgb(40, 44, 52)', 'a theme .md-fences rule reaches the code block')
    assert.equal(look.fenceHasCode, false)
    assert.equal(look.taskItems, 2)
    assert.equal(look.doneItems, 1)
    assert.equal(look.direction, 'rtl', 'the custom CSS still wins')
    assert.equal(look.fontLoaded, true, 'the embedded font loads in the preview')

    // Closed and reopened: the style is remembered (the font size etc. are not
    // stored at all).
    await app.evaluate(`document.querySelector('.hm-pdf-close')?.click()`)
    await waitFor(app.evaluate, `!document.querySelector('.hm-html-studio')`, 'HTML Studio did not close')
    await openHtmlStudio()
    style = await styleState()
    assert.equal(style.value, 'current', 'current theme remembered')
    assert.equal(style.ranges, 0)
    assert.match(await previewSrc(), /class="typora-export"/)

    // The theme file cannot be read: clean style + a warning, the export
    // still works.
    await app.evaluate(`document.querySelector('.hm-pdf-close')?.click()`)
    await waitFor(app.evaluate, `!document.querySelector('.hm-html-studio')`, 'HTML Studio did not close')
    await rename(join(THEMES, THEME_FILE), join(THEMES, `${THEME_FILE}.bak`))
    try {
      await openHtmlStudio()
      const missing = await previewSrc()
      assert.match(missing, /class="hm-html-shell"/, 'unreadable theme → clean')
      assert.doesNotMatch(missing, /typora-export/)
      style = await styleState()
      assert.deepEqual(style.warnings, ['theme-missing'])
      assert.equal(await app.evaluate(`document.querySelector('.hm-html-studio footer button.primary')?.disabled`), false)
      await app.evaluate(`document.querySelector('.hm-pdf-close')?.click()`)
      await waitFor(app.evaluate, `!document.querySelector('.hm-html-studio')`, 'HTML Studio did not close')
    } finally {
      await rename(join(THEMES, `${THEME_FILE}.bak`), join(THEMES, THEME_FILE))
    }

    // Custom theme turned off: no 当前主题 option, clean is used, and the
    // remembered choice is kept for when a theme is back.
    await themeMenu()
    await app.evaluate(`[...document.querySelectorAll('.theme-menu .block-menu-item')].find((node) => node.querySelector('.theme-swatch') && !node.querySelector('.theme-swatch-custom')).click()`)
    await waitFor(app.evaluate, `!document.body.classList.contains('hm-has-custom-theme')`, 'Custom theme did not turn off')
    await openHtmlStudio()
    style = await styleState()
    assert.equal(style.options.length, 4)
    assert.ok(!style.options.some((option) => option.value === 'current'))
    assert.equal(style.value, 'clean')
    assert.equal(style.ranges, 2)
    const plain = await previewSrc()
    assert.match(plain, /class="hm-html-shell"/)
    assert.doesNotMatch(plain, /typora-export/)
    assert.equal(await storedStyle(), 'current', 'the stored choice is not overwritten')
    await app.evaluate(`document.querySelector('.hm-pdf-close')?.click()`)
    await waitFor(app.evaluate, `!document.querySelector('.hm-html-studio')`, 'HTML Studio did not close')

    // Front matter lang / dir (Pandoc metadata) → <html lang dir>.
    const rtlDoc = join(OUT, 'frontmatter-rtl.md')
    await writeFile(rtlDoc, '---\ntitle: RTL\nlang: ar\ndir: rtl\n---\n\n# مرحبا\n\nنص عربي.\n', 'utf8')
    await app.evaluate(`window.dispatchEvent(new CustomEvent('hm:open-document', { detail: { path: ${JSON.stringify(rtlDoc)} } }))`)
    await waitFor(app.evaluate, `document.querySelector('.tab.active')?.textContent.includes('frontmatter-rtl')`, 'Front matter document did not open')
    await waitFor(app.evaluate, `Boolean([...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)?.textContent.includes('مرحبا'))`, 'Front matter document editor did not become ready')
    await openHtmlStudio()
    assert.match(await previewSrc(), /<html lang="ar" dir="rtl">/)
    await app.evaluate(`document.querySelector('.hm-pdf-close')?.click()`)
    await waitFor(app.evaluate, `!document.querySelector('.hm-html-studio')`, 'HTML Studio did not close')
    await app.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) => /设置|Settings/.test(node.title || node.textContent || ''))
      button?.click()
      return !!button
    })()`)
    await waitFor(app.evaluate, `!!document.querySelector('.settings-page')`, 'Settings did not open')
    await app.evaluate(`([...document.querySelectorAll('.settings-nav-item')].find((node) => /文件与图片|Files/i.test(node.textContent || ''))?.click(), true)`)
    await waitFor(app.evaluate, `/9\.9\.9-test/.test(document.querySelector('.hm-pandoc-tool-state')?.textContent || '')`, 'Pandoc settings did not show detected version')
    const toolState = await app.evaluate(`({
      status: document.querySelector('.hm-pandoc-tool-state')?.className || '',
      actions: document.querySelectorAll('.hm-pandoc-tool-actions button').length,
      text: document.querySelector('.hm-pandoc-tool-state')?.textContent || ''
    })`)
    assert.match(toolState.status, /available/)
    assert.equal(toolState.actions, 3)
    assert.match(toolState.text, /9\.9\.9-test/)

    console.log('document export UI tests passed')
  } finally {
    await stopBuiltElectron(app, { removeProfile: true })
    await rm(BIN, { recursive: true, force: true })
    await rm(OUT, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error.stack || error)
  process.exit(1)
})
