// Every floating panel and block control stays readable in every theme (user
// report 2026-12-12: the buttons of the table's menu could hardly be seen on
// a dark theme). Crepe draws its icons with --crepe-color-outline, which was
// mapped to our border colour; #33 had fixed only the selection toolbar.
// In the 6 built-in themes and three custom ones (a dark page over the light
// and over the dark base theme, a light page over the dark one) each panel is
// opened with the real mouse; every icon needs 3:1 and every text 4.5:1
// (WCAG) on what is painted behind it; disabled items and shortcuts 2:1 / 3:1.
// SHOTS=<dir> keeps a picture per theme and panel; LOOKS=dark,… runs some.
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { enableSelectionToolbar, launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'
import { sleep } from './lib/cdp.mjs'
import { startMockAi } from './lib/mock-ai-server.mjs'
import { dragProblems } from './lib/drag-region.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-panel-contrast-'))
const profileDir = join(root, 'profile')
await mkdir(join(profileDir, 'themes'), { recursive: true })
await mkdir(join(root, 'assets'))
await copyFile(new URL('../build/icons/128x128.png', import.meta.url), join(root, 'assets', 'pic.png'))
await writeFile(join(profileDir, 'themes', 'one-dark.css'), ':root { --bg-color: #282c34; --text-color: #abb2bf; }\nhtml, body { background: var(--bg-color); color: var(--text-color); }\n#write { color: var(--text-color); }\ntable tr th { background: #21252b; }\n')
await writeFile(join(profileDir, 'themes', 'paper.css'), 'body { background: #f7f3e8; color: #2f2a22; }\n#write { color: #2f2a22; }\n')
const file = join(root, 'panels.md')
await writeFile(file, [
  '# Panels', '', 'A paragraph with a [link](https://example.com) and selected words.', '',
  '- item', '- [ ] open task', '- [x] done task', '',
  '| a | b |', '| --- | --- |', '| 1 | 2 |', '',
  '```js', ...Array.from({ length: 10 }, (_, i) => `const v${i} = ${i}`), '```', '',
  '```svg', '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><rect width="60" height="30" fill="#888"/></svg>', '```', '',
  '![pic](assets/pic.png)', '', '![]()', '',
  'Review {==marked==}{>>a note<<}, {==more==}{>>another<<}, {++added++}, {--removed--}, {~~old~>new~~}.', '',
  '## Section', '', 'Text under it with $x^2$ inline.', ''
].join('\n'))

const LOOKS = [
  ...['light', 'dark', 'morandi', 'morandi-rose', 'morandi-blue', 'morandi-dark'].map((theme) => ({ theme, label: theme })),
  { theme: 'light', customTheme: 'one-dark.css', label: 'one-dark-on-light' },
  { theme: 'dark', customTheme: 'one-dark.css', label: 'one-dark-on-dark' },
  { theme: 'dark', customTheme: 'paper.css', label: 'paper-on-dark' }
].filter((look) => !process.env.LOOKS || process.env.LOOKS.split(',').includes(look.label))

const editor = "[...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)"
const app = await launchBuiltElectron({ profileDir, port: 28100 + (process.pid % 300), appArgs: [file, root], cleanProfile: false })
const { evaluate, send } = app
const until = async (expression, label, ms = 8000) => {
  const end = Date.now() + ms
  for (;;) {
    const value = await evaluate(expression).catch(() => null)
    if (value) return value
    if (Date.now() > end) throw new Error(label)
    await sleep(60)
  }
}
const move = async (point) => {
  // From somewhere else: a control that follows the pointer needs a real move.
  for (const step of [12, 5, 0]) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x - step, y: point.y - step / 4 })
}
const press = async (point, button = 'left') => {
  await move(point)
  await sleep(40)
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button, clickCount: 1 })
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button, clickCount: 1 })
}
// A point in an element, scrolled into view. fx / fy: where in its box.
const pointOf = (find, fx = 0.5, fy = 0.5) => evaluate(`(async () => {
  const node = ${find}
  if (!node) return null
  node.scrollIntoView({ block: 'center' })
  await new Promise((resolve) => setTimeout(resolve, 140))
  const r = node.getBoundingClientRect()
  return { x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy} }
})()`)
const inEditor = (selector) => `(${editor}).querySelector(${JSON.stringify(selector)})`
const visible = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden')`

const HELPERS = `(() => {
  const context = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })
  // Any CSS colour (color-mix, lab…) as rgba.
  const parse = (value) => { context.clearRect(0, 0, 1, 1); context.fillStyle = '#000'; context.fillStyle = value; context.fillRect(0, 0, 1, 1); const d = context.getImageData(0, 0, 1, 1).data; return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 } }
  const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 })
  const lum = ({ r, g, b }) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const hex = (c) => '#' + [c.r, c.g, c.b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')
  const opacity = (node) => { let a = 1; for (let n = node; n?.nodeType === 1; n = n.parentElement) a *= Number(getComputedStyle(n).opacity); return a }
  // What is painted behind a node: its own and its ancestors' backgrounds.
  const backdrop = (node) => {
    const layers = []
    for (let n = node; n; n = n.parentElement) {
      if (n instanceof SVGElement) continue
      const c = parse(getComputedStyle(n).backgroundColor)
      const a = c.a * opacity(n)
      if (a > 0.01) layers.push({ ...c, a })
      if (a > 0.99) break
    }
    return layers.reverse().reduce((b, c) => over(c, b), { r: 255, g: 255, b: 255, a: 1 })
  }
  // Scrolled out of its own list.
  const clipped = (node, x, y) => {
    for (let n = node; n && n !== document.body; n = n.parentElement) {
      const style = getComputedStyle(n)
      if (style.position === 'fixed') return false
      if (n === node || style.overflowY === 'visible') continue
      const r = n.getBoundingClientRect()
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return true
    }
    return false
  }
  window.__panelContrast = (nodes) => {
    const out = []
    const seen = new Set()
    const check = (node, box, kind, colours, name) => {
      if (box.width < 2 || box.height < 2) return
      const x = box.left + box.width / 2, y = box.top + box.height / 2
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return
      if (clipped(node, x, y)) return
      const behind = backdrop(node)
      const best = Math.max(...colours.map((c) => ratio(over(c, behind), behind)))
      const control = node.closest('button, [role=menuitem], li, input')
      const disabled = Boolean(control?.disabled || control?.getAttribute('aria-disabled') === 'true')
      const faint = Boolean(node.closest('.block-menu-sc, .block-menu-arrow, .block-menu-short, h6'))
      // A bold label on the accent colour: a large-text case (3:1).
      const need = disabled ? 2 : node.closest('.primary') ? 3 : faint || kind !== 'text' ? 3 : 4.5
      out.push({ name, kind, ratio: Math.round(best * 100) / 100, need, colour: colours.map((c) => hex(over(c, behind))).join('/'), behind: hex(behind) })
    }
    for (const root of nodes) {
      if (!root) { out.push({ name: 'missing', ratio: 0, need: 1 }); continue }
      for (const svg of [root, ...root.querySelectorAll('svg')].filter((n) => n instanceof SVGSVGElement)) {
        if (seen.has(svg) || getComputedStyle(svg).visibility === 'hidden') continue
        seen.add(svg)
        const alpha = opacity(svg)
        const colours = [...svg.querySelectorAll('path, rect, circle, line, polyline, polygon')].flatMap((shape) => {
          const s = getComputedStyle(shape)
          return [s.fill !== 'none' && { ...parse(s.fill) }, s.stroke !== 'none' && { ...parse(s.stroke) }].filter(Boolean).map((c) => ({ ...c, a: c.a * alpha * Number(s.opacity) }))
        }).filter((c) => c.a > 0.01)
        const owner = svg.closest('button, [class]:not(svg)')
        if (colours.length) check(svg, svg.getBoundingClientRect(), 'icon', colours, 'icon ' + (owner?.title || owner?.className || '').toString().slice(0, 50))
        else if (alpha < 0.02 && svg.getClientRects().length) out.push({ name: 'invisible icon ' + owner?.className, ratio: 1, need: 3 })
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const node = text.parentElement
        if (!text.data.replace(/[\\s\\u200b]/g, '') || node.closest('svg, .cm-editor') || seen.has(node) || getComputedStyle(node).visibility === 'hidden') continue
        seen.add(node)
        const range = document.createRange(); range.selectNodeContents(text)
        const c = parse(getComputedStyle(node).color)
        check(node, range.getBoundingClientRect(), 'text', [{ ...c, a: c.a * opacity(node) }], text.data.trim().slice(0, 30))
      }
      for (const input of [root, ...root.querySelectorAll('input, textarea')].filter((n) => /^(INPUT|TEXTAREA)$/.test(n.tagName))) {
        if (!input.getClientRects().length) continue
        const s = getComputedStyle(input, input.value ? null : '::placeholder')
        const c = parse(s.color)
        check(input, input.getBoundingClientRect(), input.value ? 'text' : 'placeholder', [{ ...c, a: c.a * opacity(input) * (input.value ? 1 : Number(s.opacity)) }], input.value || input.placeholder)
      }
    }
    return out
  }
  window.__panelContrast.selection = (nodes) => nodes.map((node) => {
    const box = node.getBoundingClientRect()
    const s = getComputedStyle(node, '::selection')
    let page = { r: 255, g: 255, b: 255, a: 1 }
    for (let n = node; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c.a > 0.99) { page = c; break } }
    const behind = over(parse(s.backgroundColor), page)
    return { name: node.textContent.slice(0, 20), kind: 'text', ratio: Math.round(ratio(over(parse(s.color), behind), behind) * 100) / 100, need: 4.5, colour: s.color, behind: hex(behind), box: box.width }
  })
  return true
})()`

const setLook = (look) => evaluate(`(() => {
  const key = 'horsemd.appearance.v1'
  const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), theme: ${JSON.stringify(look.theme)}, customTheme: ${JSON.stringify(look.customTheme || null)}, at: Date.now() })
  localStorage.setItem(key, next)
  window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
  return true
})()`)
const closeAll = async () => {
  await evaluate(`document.querySelector('.menu-backdrop')?.click()`)
  await pressKey(send, { key: 'Escape' })
  await sleep(60)
}

// An empty line at the end of the document; taken back after the panel.
const newLine = async () => {
  await press(await pointOf(`[...(${editor}).children].find((n) => n.textContent.startsWith('Text under'))`, 0.95))
  await evaluate(`(() => { const s = getSelection(); s.selectAllChildren([...(${editor}).children].find((n) => n.textContent.startsWith('Text under'))); s.collapseToEnd(); return true })()`)
  await sleep(60)
  await pressKey(send, { key: 'Enter', text: '\r' })
}
const blockCount = `(${editor}).children.length`

// A table handle is placed a moment after it shows (Windows: later than one
// read): press it once it stands still.
const openHandle = async (role, handle, group, label) => {
  const where = () => evaluate(`(() => { const r = (${handle})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null })()`)
  let at = await where()
  for (let i = 0, still = 0; i < 40 && still < 3; i += 1) {
    await sleep(50)
    const now = await where()
    still = now && at && now.x === at.x && now.y === at.y ? still + 1 : 0
    at = now
  }
  assert.ok(at || process.platform === 'win32', `${label}: the handle went away`)
  if (at) await press(at)
  await until(`Boolean(${group})`, label, process.platform === 'win32' ? 2500 : 8000).catch(async () => {
    // A background window on Windows takes one mouse event a second, and the
    // handles stay 2 s (editor-table-action-menu.js): the press comes too
    // late. Only the colours are checked here: show the menu and read it.
    if (process.platform === 'win32') {
      const shown = await evaluate(`(() => { const handle = [...(${editor}).querySelectorAll('.cell-handle[data-role="${role}-drag-handle"]')][0]; for (const node of [handle, handle?.querySelector('.button-group')]) if (node) node.dataset.show = 'true'; return Boolean(${handle}) && Boolean(${group}) })()`)
      if (shown) return
    }
    throw new Error(`${label} ${JSON.stringify(await evaluate(`(() => { const hit = document.elementFromPoint(${at.x}, ${at.y}); return { at: ${JSON.stringify(at)}, hit: hit?.outerHTML.slice(0, 120), handles: [...document.querySelectorAll('.milkdown-table-block .cell-handle')].map((n) => [n.dataset.role, n.dataset.show, Math.round(n.getBoundingClientRect().left), Math.round(n.getBoundingClientRect().top)]) } })()`))}`)
  })
}

// Opens a panel; returns the expression of the nodes to look at.
// The open conversations' tabs (the terminal has a row of its own).
const CHATS = `[...document.querySelectorAll('.hm-pane-tabs')].find((n) => n.offsetParent)`
const PANELS = {
  'table column menu': async () => {
    await press(await pointOf(inEditor('th')))
    const handle = visible('.milkdown-table-block .cell-handle[data-role="col-drag-handle"][data-show="true"]')
    await move(await pointOf(inEditor('td')))
    await until(`Boolean(${handle})`, 'no column handle')
    const group = visible('.milkdown-table-block .cell-handle .button-group[data-show="true"]')
    await openHandle('col', handle, group, 'no column menu')
    return `[${handle}, ${group}]`
  },
  'table row menu': async () => {
    await press(await pointOf(inEditor('td')))
    await move(await pointOf(inEditor('th')))
    await move(await pointOf(inEditor('td')))
    const handle = visible('.milkdown-table-block .cell-handle[data-role="row-drag-handle"][data-show="true"]')
    await until(`Boolean(${handle})`, 'no row handle')
    await openHandle('row', handle, visible('.milkdown-table-block .cell-handle .button-group[data-show="true"]'), 'no row menu')
    return `[${handle}]`
  },
  'table insert buttons': async () => {
    const at = await evaluate(`(async () => { const t = ${inEditor('th')}; t.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 140)); const r = t.getBoundingClientRect(); return { x: r.right - 2, y: r.bottom - 2 } })()`)
    await move({ x: at.x, y: at.y + 60 })
    await move(at)
    const button = visible('.hm-table-insert[data-show="true"]')
    await until(`Boolean(${button})`, 'no insert button')
    return `[...document.querySelectorAll('.hm-table-insert[data-show="true"]')]`
  },
  'block handle': async () => {
    // The handle shows for the pointer in the leading gutter.
    await move(await evaluate(`(async () => {
      const pm = ${editor}
      const line = [...pm.children].find((n) => n.textContent.startsWith('Text under'))
      line.scrollIntoView({ block: 'center' })
      await new Promise((resolve) => setTimeout(resolve, 140))
      const r = line.getBoundingClientRect()
      return { x: Math.max(pm.closest('.editor-host').getBoundingClientRect().left + 2, pm.getBoundingClientRect().left - 8), y: r.top + r.height / 2 }
    })()`))
    const handle = visible('.milkdown-block-handle[data-show="true"]')
    await until(`Boolean(${handle})`, 'no block handle')
    return `[${handle}]`
  },
  'list markers': async () => { await pointOf(inEditor('.label-wrapper')); return `[...(${editor}).querySelectorAll('.label-wrapper')]` },
  'code toolbar': async () => {
    await move(await pointOf(inEditor('.milkdown-code-block .codemirror-host'), 0.5, 0.2))
    await evaluate(`(${inEditor('.milkdown-code-block .tools')}).scrollIntoView({ block: 'center' })`)
    await sleep(120)
    await move(await pointOf(inEditor('.milkdown-code-block .tools'), 0.5))
    await sleep(250)
    return `[${inEditor('.milkdown-code-block .tools')}]`
  },
  'code languages': async () => {
    await press(await pointOf(inEditor('.milkdown-code-block .language-button')))
    await until(`Boolean((${inEditor('.milkdown-code-block .language-picker')})?.querySelector('li'))`, 'no language list')
    await sleep(120)
    return `[${inEditor('.milkdown-code-block .language-picker')}]`
  },
  'svg block toolbar': async () => {
    await move(await pointOf(inEditor('.hm-svg-code-block .tools'), 0.5))
    await sleep(250)
    return `[${inEditor('.hm-svg-code-block .tools')}]`
  },
  'image buttons': async () => {
    await move(await pointOf(inEditor('.milkdown-image-block img')))
    await sleep(300)
    return `[${inEditor('.milkdown-image-block .operation')}, ${inEditor('.milkdown-image-block .caption-input')}]`
  },
  'link card': async () => {
    const at = await pointOf(inEditor('a'))
    await move({ x: at.x + 1, y: at.y })
    await move(at)
    await until(`Boolean(${visible('.hm-link-card')})`, 'no link card')
    await sleep(200)
    return `[${visible('.hm-link-card')}]`
  },
  'selection toolbar': async () => {
    const at = await evaluate(`(async () => { const p = [...(${editor}).children].find((n) => n.textContent.startsWith('A paragraph')); p.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 140)); const r = p.getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 } })()`)
    for (const clickCount of [1, 2]) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount })
    }
    const bar = visible('.milkdown-toolbar[data-show="true"]')
    await until(`Boolean(${bar})`, 'no selection toolbar')
    await sleep(200)
    return `[${bar}]`
  },
  'text colour card': async () => {
    await PANELS['selection toolbar']()
    const bar = visible('.milkdown-toolbar[data-show="true"]')
    await move(await evaluate(`(() => { const r = ${bar}.querySelector('.hm-text-color-item').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`))
    const swatch = `${bar}?.querySelector('.hm-text-color-swatch')`
    await until(`Boolean(${swatch}?.getBoundingClientRect().width)`, 'no text colour card')
    await sleep(200)
    return `[${swatch}.parentElement]`
  },
  'slash menu': async () => {
    await newLine()
    await typeTextLikeUser(send, '/')
    const menu = visible('.milkdown-slash-menu[data-show="true"]')
    await until(`Boolean(${menu})`, 'no slash menu')
    await sleep(120)
    return `[${menu}]`
  },
  'formula preview': async () => {
    await newLine()
    await typeTextLikeUser(send, '$x^2+1')
    await until(`Boolean(${visible('.hm-math-preview')})`, 'no formula preview')
    await sleep(120)
    return `[${visible('.hm-math-preview')}]`
  },
  'image placeholder': async () => {
    await move(await pointOf(inEditor('.milkdown-image-block .image-edit')))
    return `[${inEditor('.milkdown-image-block .image-edit')}]`
  },
  'link edit card': async () => {
    await PANELS['link card']()
    await press(await pointOf(`document.querySelector('.hm-link-card [data-link-act=edit]')`))
    await until(`Boolean(${visible('.hm-link-card-edit')})`, 'no link edit card')
    return `[${visible('.hm-link-card')}]`
  },
  'tab menu': async () => {
    await press(await pointOf(`document.querySelector('.tab.active')`), 'right')
    await until(`Boolean(document.querySelector('.tab-ctxmenu'))`, 'no tab menu')
    return `[document.querySelector('.tab-ctxmenu')]`
  },
  'file menu': async () => {
    await evaluate(`document.querySelector('.tree-row')?.offsetParent ? true : (document.querySelectorAll('.activity-item')[1].click(), true)`)
    await sleep(120)
    await until(`Boolean(document.querySelector('.tree-row'))`, 'no file tree')
    await press(await pointOf(`document.querySelector('.tree-row')`), 'right')
    await until(`Boolean(document.querySelector('.context-menu'))`, 'no file menu')
    return `[document.querySelector('.context-menu')]`
  },
  'theme menu': async () => {
    await press(await pointOf(`[...document.querySelectorAll('.status-btn')].find((n) => n.offsetParent && /主题|Theme/i.test(n.title || n.textContent))`))
    await until(`Boolean(document.querySelector('.theme-menu'))`, 'no theme menu')
    return `[document.querySelector('.theme-menu')]`
  },
  'command palette': async () => {
    await evaluate(`document.querySelector('.icon-btn[title*="命令面板"], .icon-btn[title*="Command Palette" i]').click()`)
    await until(`Boolean(document.querySelector('.palette'))`, 'no command palette')
    return `[document.querySelector('.palette')]`
  },
  'context menu in a table': async () => {
    await press(await pointOf(inEditor('td')), 'right')
    await until(`Boolean(document.querySelector('.block-ctxmenu'))`, 'no context menu')
    await move(await evaluate(`(() => { const r = document.querySelector('[data-context-submenu-trigger=table]').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 } })()`))
    await sleep(250)
    return `[document.querySelector('.block-ctxmenu')]`
  },
  'context menu › insert': async () => {
    await press(await pointOf(inEditor('p')), 'right')
    await until(`Boolean(document.querySelector('[data-context-submenu-trigger=insert]'))`, 'no 插入 in the context menu')
    await move(await evaluate(`(() => { const r = document.querySelector('[data-context-submenu-trigger=insert]').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 } })()`))
    await sleep(250)
    return `[document.querySelector('[data-context-submenu=insert]')]`
  },
  // In a table cell: the three items are disabled and a note says why.
  'context menu › paragraph alignment': async () => {
    await press(await pointOf(inEditor('td')), 'right')
    await until(`Boolean(document.querySelector('[data-context-submenu-trigger=block-align]'))`, 'no 段落对齐 in the context menu')
    await move(await evaluate(`(() => { const r = document.querySelector('[data-context-submenu-trigger=block-align]').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 } })()`))
    await sleep(250)
    await until(`Boolean(document.querySelector('[data-block-align-note]'))`, 'no note under 段落对齐')
    return `[document.querySelector('[data-context-submenu=block-align]')]`
  },
  // With the toolbar on, its place is the toolbar; off, the menu has it.
  'context menu › text colour': async () => {
    const setToolbar = (on) => evaluate(`(() => { const key = 'horsemd.settings.v1'; const s = JSON.parse(localStorage.getItem(key) || '{}'); s.selectionToolbar = ${on}; const v = JSON.stringify(s); localStorage.setItem(key, v); window.dispatchEvent(new StorageEvent('storage', { key, newValue: v })) })()`)
    await PANELS['selection toolbar']()
    await setToolbar(false)
    await sleep(200)
    const at = await evaluate(`(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
    await press(at, 'right')
    await until(`Boolean(document.querySelector('[data-context-submenu-trigger=text-color]'))`, 'no 文字颜色 in the context menu')
    await move(await evaluate(`(() => { const r = document.querySelector('[data-context-submenu-trigger=text-color]').getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 } })()`))
    await sleep(250)
    await setToolbar(true)
    return `[document.querySelector('[data-context-submenu=text-color]')]`
  },
  'context menu on an image': async () => {
    await press(await pointOf(inEditor('.milkdown-image-block img')), 'right')
    await until(`Boolean(document.querySelector('.block-ctxmenu'))`, 'no context menu')
    await sleep(200)
    return `[document.querySelector('.block-ctxmenu')]`
  },
  // 批注 sidebar (#65): filters, group heading, kind tags, quotes, comment.
  // The shared .panel-head (title, count) is the outline's and is left out.
  'annotations panel': async () => {
    await evaluate(`document.querySelector('.review-panel')?.offsetParent ? true : (document.querySelector('.activity-bar [data-activity="review"]').click(), true)`)
    await sleep(120)
    await until(`Boolean(document.querySelector('.review-panel .review-item'))`, 'no annotations listed')
    return `[document.querySelector('.review-panel .review-filters'), document.querySelector('.review-panel .review-list')]`
  },
  'heading fold': async () => {
    await move(await pointOf(`[...(${editor}).children].find((n) => n.tagName === 'H2')`, 0.1))
    const toggle = visible('.hm-fold-toggle')
    await sleep(250)
    return `[${toggle}].filter(Boolean)`
  },
  // AI chat, terminal picker and AI rewrite (docs/ai-and-agent-prd.md).
  'AI chat': async () => {
    await evaluate(`Boolean(document.querySelector('.hm-assistant-slot')?.offsetParent) || document.querySelector('[data-assistant-toggle=chat]').click()`)
    await evaluate(`document.querySelector('[data-chat-history]') && document.querySelector('[data-chat-history-button]').click()`)
    await until(`Boolean(document.querySelector('.hm-chat-composer textarea')?.offsetParent)`, 'no chat')
    // One conversation: the close button of a tab not in front comes with the pointer.
    await until(`(() => { const more = ${CHATS}?.querySelectorAll('[data-pane-tab-close]')[1]; more?.click(); return !more })()`, 'more than one conversation')
    if (!await evaluate(`Boolean(document.querySelector('.hm-chat-answer'))`)) {
      await press(await pointOf(`document.querySelector('.hm-chat-composer textarea')`))
      await typeTextLikeUser(send, 'Hi')
      await pressKey(send, { key: 'Enter' })
    }
    await until(`document.querySelector('.hm-chat-answer')?.dataset.state === 'done'`, 'no answer')
    // The question's icons come with the pointer.
    await move(await pointOf(`document.querySelector('.hm-chat-question')`))
    await sleep(80)
    return `[document.querySelector('.hm-assistant')]`
  },
  // Where the answer goes, in words and on the page; then what went in.
  'insert an answer': async () => {
    await PANELS['AI chat']()
    await move(await pointOf(`document.querySelector('.hm-chat-answer [data-chat-insert]')`))
    await until(`document.querySelector('.hm-spot-layer:not([hidden])')?.dataset.mode === 'preview' && document.querySelector('.hm-tip')?.hidden === false`, 'no mark or no words')
    return `[document.querySelector('.hm-tip'), document.querySelector('.hm-spot-layer:not([hidden])')]`
  },
  'inserted answer': async () => {
    await PANELS['AI chat']()
    await press(await pointOf(`document.querySelector('.hm-chat-answer [data-chat-insert]')`))
    await until(`Boolean(document.querySelector('[data-insert-undo]'))`, 'nothing inserted')
    await sleep(900) // brought into view
    return `[document.querySelector('.hm-spot-layer:not([hidden])')]`
  },
  // 填入批注: the notes above the field; the answer, one put in, one not.
  'chat notes': async () => {
    await PANELS['AI chat']()
    await evaluate(`Boolean(document.querySelector('.hm-chat-notes')) || document.querySelector('[data-chat-notes]').click()`)
    await until(`Boolean(document.querySelector('.hm-chat-notes li'))`, 'no notes')
    return `[document.querySelector('.hm-chat-composer')]`
  },
  'chat notes answered': async () => {
    await PANELS['AI chat']()
    await evaluate(`document.querySelector('.hm-chat-notes-head button')?.click()`)
    await evaluate(`${CHATS}.querySelector(':scope > .icon-btn').click()`)
    await sleep(300)
    await evaluate(`document.querySelector('[data-chat-notes]').click()`)
    await until(`Boolean(document.querySelector('.hm-chat-notes li'))`, 'no notes')
    await evaluate(`document.querySelector('.hm-chat-send').click()`)
    await until(`Boolean(document.querySelector('.hm-chat-answer[data-state=done] [data-note-edit]'))`, 'no answer to the notes')
    await sleep(200)
    return `[document.querySelector('.hm-note-answer'), document.querySelector('.hm-chat-noted')]`
  },
  'chat picker': async () => {
    await evaluate(`Boolean(document.querySelector('.hm-chat-composer textarea')?.offsetParent) || document.querySelector('[data-assistant-toggle=chat]').click()`)
    await evaluate(`Boolean(document.querySelector('[data-chat-picker]')) || document.querySelector('[data-chat-attach]').click()`)
    await until(`Boolean(document.querySelector('[data-chat-picker] [data-pick]'))`, 'no picker')
    return `[document.querySelector('[data-chat-picker]')]`
  },
  'chat history': async () => {
    await evaluate(`Boolean(document.querySelector('.hm-assistant-slot')?.offsetParent) || document.querySelector('[data-assistant-toggle=chat]').click()`)
    await evaluate(`Boolean(document.querySelector('[data-chat-history]')) || document.querySelector('[data-chat-history-button]').click()`)
    await until(`Boolean(document.querySelector('[data-chat-id]'))`, 'no history')
    const box = await pointOf(`document.querySelector('[data-chat-id]')`)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...box })
    // The buttons of the other rows come with the pointer: their words only.
    return `[document.querySelector('.hm-chat-history-head'), document.querySelector('.hm-chat-history-row'), ...document.querySelectorAll('.hm-chat-history-open')]`
  },
  'chat commands': async () => {
    await evaluate(`Boolean(document.querySelector('.hm-chat-composer textarea')?.offsetParent) || document.querySelector('[data-assistant-toggle=chat]').click()`)
    const field = `document.querySelector('.hm-chat-composer textarea')`
    await press(await pointOf(field))
    await evaluate(`${field}.select()`)
    await pressKey(send, { key: 'Backspace' })
    await typeTextLikeUser(send, '/')
    await until(`Boolean(document.querySelector('[data-chat-commands]'))`, 'no commands')
    return `[document.querySelector('[data-chat-commands]')]`
  },
  'chat service': async () => {
    await evaluate(`Boolean(document.querySelector('.hm-chat-composer textarea')?.offsetParent) || document.querySelector('[data-assistant-toggle=chat]').click()`)
    await until(`Boolean(document.querySelector('[data-chat-service]')?.offsetParent)`, 'no service')
    await evaluate(`document.querySelector('.hm-chat-service-menu') || document.querySelector('[data-chat-service]').click()`)
    await until(`Boolean(document.querySelector('.hm-chat-service-menu[data-models=told]'))`, 'no service menu')
    return `[document.querySelector('.hm-chat-service-menu'), document.querySelector('.hm-chat-bar')]`
  },
  'chat context': async () => {
    await evaluate(`document.querySelector('.hm-chat-service-menu') && document.querySelector('[data-chat-service]').click()`)
    await until(`Boolean(document.querySelector('[data-chat-usage] svg'))`, 'nothing counted')
    await evaluate(`document.querySelector('.hm-chat-usage-menu') || document.querySelector('[data-chat-usage] > button').click()`)
    await until(`Boolean(document.querySelector('.hm-chat-usage-menu'))`, 'no list')
    return `[document.querySelector('.hm-chat-usage-menu'), document.querySelector('.hm-chat-bar')]`
  },
  'chat reasoning': async () => {
    await evaluate(`document.querySelector('.hm-chat-usage-menu') && document.querySelector('[data-chat-usage] > button').click()`)
    await evaluate(`document.querySelector('.hm-chat-service-menu') && document.querySelector('[data-chat-service]').click()`)
    await until(`Boolean(document.querySelector('[data-chat-setting=thinking] > button'))`, 'no reasoning level')
    await evaluate(`document.querySelector('.hm-chat-setting-menu') || document.querySelector('[data-chat-setting=thinking] > button').click()`)
    await until(`Boolean(document.querySelector('.hm-chat-setting-menu'))`, 'no levels')
    return `[document.querySelector('.hm-chat-setting-menu'), document.querySelector('.hm-chat-bar')]`
  },
  'terminal picker': async () => {
    await evaluate(`document.querySelector('[data-assistant-toggle=terminal]').click()`)
    await until(`Boolean(document.querySelector('.hm-terminal-session')?.offsetParent)`, 'no picker')
    return `[document.querySelector('.hm-assistant')]`
  },
  'AI rewrite': async () => {
    await evaluate(`document.querySelector('.hm-assistant')?.offsetParent && document.querySelector('[data-assistant-close]').click()`)
    await press(await pointOf(`[...(${editor}).children].find((n) => n.textContent.startsWith('A paragraph'))`, 0.05))
    await sleep(120)
    await evaluate(`window.dispatchEvent(new CustomEvent('hm:ai-rewrite', { detail: { action: 'polish' } }))`)
    await until(`document.querySelector('.hm-rewrite-card')?.dataset.state === 'done'`, 'no rewrite')
    return `[document.querySelector('.hm-rewrite-card')]`
  },
  'settings AI services': async () => {
    await openAiSettings()
    await evaluate(`document.querySelector('[data-add-service]').click()`)
    await until(`Boolean(document.querySelector('[data-ai-gallery]'))`, 'no services')
    await sleep(150)
    await evaluate(`document.querySelector('[data-ai-gallery]').scrollIntoView({ block: 'start' })`)
    return `[...document.querySelectorAll('[data-settings-assistant]')]`
  },
  'settings prompts': async () => {
    await openAiSettings()
    await evaluate(`[...document.querySelectorAll('.settings-nav-item')].find((n) => /提示词|Prompts/.test(n.textContent)).click()`)
    await until(`Boolean(document.querySelector('[data-prompt=notes] .hm-prompt-open'))`, 'no prompts')
    await evaluate(`document.querySelector('[data-prompt=notes] .hm-prompt-open').click()`)
    await until(`Boolean(document.querySelector('[data-prompt=notes] textarea'))`, 'closed')
    await evaluate(`document.querySelector('[data-settings-prompts=terminal]').scrollIntoView({ block: 'start' })`)
    return `[...document.querySelectorAll('[data-settings-prompts=terminal], [data-settings-prompts=chat]')]`
  },
  'settings AI form': async () => {
    await openAiSettings()
    await evaluate(`document.querySelector('[data-add-service]').click()`)
    await until(`Boolean(document.querySelector('[data-ai-provider=lmstudio]'))`, 'no services')
    await evaluate(`document.querySelector('[data-ai-provider=lmstudio]').click()`)
    await until(`Boolean(document.querySelector('[data-ai-panel=lmstudio] [data-ai-advanced]'))`, 'no form')
    await evaluate(`document.querySelector('[data-ai-advanced]').click()`)
    await until(`document.querySelector('[data-ai-local]')?.dataset.aiLocal !== 'asking'`, 'still asking')
    await evaluate(`document.querySelector('[data-ai-panel]').scrollIntoView({ block: 'center' })`)
    return `[document.querySelector('[data-ai-panel]')]`
  },
  // The open file renamed by another program (FileNotice.jsx); put back below.
  'file gone': async () => {
    await rename(file, movedFile)
    await until(`Boolean(document.querySelector('.hm-file-notice .primary'))`, 'no notice', 12000)
    return `[document.querySelector('.hm-file-notice'), document.querySelector('.tab-title.is-missing')]`
  }
}
const movedFile = file.replace(/\.md$/, ' moved.md')
async function openAiSettings() {
  await evaluate(`Boolean(document.querySelector('.hm-assistant')?.offsetParent) && document.querySelector('[data-assistant-close]').click()`)
  await evaluate(`document.querySelector('.activity-bar button:last-of-type').click()`)
  await until(`[...document.querySelectorAll('.settings-nav button')].some((n) => /AI/.test(n.innerText))`, 'no settings')
  await evaluate(`[...document.querySelectorAll('.settings-nav button')].find((n) => /AI/.test(n.innerText)).click()`)
  await until(`Boolean(document.querySelector('[data-add-service]'))`, 'no AI settings')
}

const failures = []
let checked = 0
const ai = await startMockAi()
ai.state.models = [{ id: 'mock', context_length: 131072 }, { id: 'mock-large' }, { id: 'mock-small' }, { id: 'mock-embedding-1' }]
ai.state.answer = (asked) => asked.includes('<notes>') ? 'Done.\n\n<edit n="1">**new** words</edit>\n<edit n="2"></edit>' : '## Title\n\n**Bold** and `code`, a [link](https://example.com).\n\n> quote 18\n\n| a |\n| - |\n| 1 |'
try {
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await until(`(${editor})?.dataset.horsemdReady === 'true'`, 'the editor did not open')
  await enableSelectionToolbar(evaluate)
  await evaluate(`window.api.aiSave({ service: 'custom', name: 'Mock', baseUrl: ${JSON.stringify('AIURL')}, model: 'mock', key: 'sk-good' })`.replace('AIURL', ai.url))
  await evaluate(`(() => {
    const key = 'horsemd.settings.v1'
    const next = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), aiEnabled: true, terminalEnabled: true })
    localStorage.setItem(key, next)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: next, storageArea: localStorage }))
  })()`)
  await until(`document.querySelectorAll('[data-assistant-toggle]').length === 2`, 'AI and terminal are not on')
  await evaluate(HELPERS)
  // Hidden windows run no CSS transitions: read the end states.
  await evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }'; document.head.append(s); return true })()`)
  await sleep(800)
  const blocks = await evaluate(blockCount)
  for (const look of LOOKS) {
    await setLook(look)
    await until(`document.body.classList.contains(${JSON.stringify(look.theme.includes('dark') ? 'dark' : 'light')}) && document.body.classList.contains('hm-has-custom-theme') === ${Boolean(look.customTheme)}`, `${look.label} was not applied`)
    await sleep(250)
    // Selected text in the document (it became near-black on a dark custom theme).
    const selected = await evaluate(`__panelContrast.selection([...(${editor}).querySelectorAll('p, h1, th')].slice(0, 4))`)
    checked += selected.length
    for (const item of selected) if (item.ratio < item.need) failures.push({ look: look.label, panel: 'selected text', ...item })
    for (const [panel, show] of Object.entries(PANELS)) {
      if (process.env.PANELS && !process.env.PANELS.split(',').includes(panel)) continue
      let found
      try {
        const nodes = await show()
        found = await evaluate(`__panelContrast(${nodes})`)
        // Nothing in it lies on a place the window is dragged by (#220).
        if (look === LOOKS[0]) for (const name of await evaluate(dragProblems(`(${nodes}).filter(Boolean)`))) failures.push({ look: look.label, panel, name: `moves the window: ${name}`, ratio: 0, need: 0 })
      } catch (error) {
        failures.push({ look: look.label, panel, name: error.message, ratio: 0, need: 0 })
        await closeAll()
        continue
      }
      checked += found.length
      if (!found.length) failures.push({ look: look.label, panel, name: 'nothing to look at', ratio: 0, need: 0 })
      for (const item of found) if (item.ratio < item.need) failures.push({ look: look.label, panel, ...item })
      if (process.env.SHOTS) await writeFile(join(process.env.SHOTS, `${look.label}-${panel.replace(/ /g, '-')}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
      if (panel === 'inserted answer') await evaluate(`document.querySelector('[data-insert-undo]').click()`)
      await closeAll()
      if (panel === 'file gone') {
        await rename(movedFile, file)
        await until(`!document.querySelector('.hm-file-notice')`, 'the notice stayed', 12000)
      }
      if (panel.startsWith('settings ')) {
        await evaluate(`document.querySelector('.tab.active .tab-close').click()`)
        await until(`Boolean((${editor})?.offsetParent)`, 'the document did not come back')
      }
      if (['slash menu', 'formula preview'].includes(panel)) {
        for (let i = 0; i < 12 && await evaluate(blockCount) > blocks; i += 1) await pressKey(send, { key: 'Backspace' })
        await sleep(60)
      }
    }
  }
  if (failures.length) for (const f of failures) console.log(`  ${f.look} · ${f.panel} · ${f.name}: ${f.ratio} < ${f.need} (${f.colour} on ${f.behind})`)
  assert.equal(failures.length, 0, `${failures.length} of ${checked} icons / texts are hard to see`)
  console.log(`PASS panel contrast: ${checked} icons and texts in ${Object.keys(PANELS).length} panels × ${LOOKS.length} themes (6 built-in, 3 custom) readable`)
} finally {
  ai.close()
  await stopBuiltElectron(app)
  await rm(root, { recursive: true, force: true })
}
