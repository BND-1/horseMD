// Mermaid colours that follow the theme (lib/mermaid-palette.js, pure).
// The rendered check is test:mermaid-theme-contrast-ui.
import assert from 'node:assert/strict'
import {
  categoricalColors, contrast, mermaidLook, parseColor, readableInk, sourceChoosesTheme, toHex, typoraMermaidTheme
} from '../src/renderer/src/lib/mermaid-palette.js'

// colours
assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 })
assert.deepEqual(parseColor('rgb(29, 25, 20)'), { r: 29, g: 25, b: 20, a: 1 })
assert.equal(parseColor('rgba(0, 0, 0, 0)').a, 0)
assert.equal(parseColor('rgb(1 2 3 / 50%)').a, 0.5)
assert.equal(parseColor('transparent'), null)
assert.equal(parseColor('url(#g)'), null)
assert.equal(Math.round(contrast(parseColor('#000'), parseColor('#fff'))), 21)
assert.equal(contrast(parseColor('#777'), parseColor('#777')), 1)

// readableInk: the preferred colour when it reads, else the better ink
const dark = parseColor('#1d1914')
const lightText = parseColor('#d0c8bc')
assert.equal(readableInk(dark, lightText), lightText)
assert.equal(toHex(readableInk(parseColor('#ff99ff'), lightText)), '#1b1b1b', 'light text on an AI pink fill → dark ink')
assert.equal(toHex(readableInk(parseColor('#222222'), parseColor('#111111'))), '#f7f7f7', '#111 on #222 → light ink')

// the look follows the page
const warmDark = mermaidLook({ background: 'rgb(29, 25, 20)', text: 'rgb(208, 200, 188)', accent: 'rgb(230, 144, 85)' })
const warmLight = mermaidLook({ background: 'rgb(253, 251, 247)', text: 'rgb(42, 38, 32)', accent: 'rgb(200, 107, 53)' })
assert.equal(warmDark.init.theme, 'base')
assert.equal(warmDark.init.darkMode, true)
assert.equal(warmLight.init.darkMode, false)
assert.notEqual(warmDark.key, warmLight.key)
assert.equal(warmDark.page.background, '#1d1914')
for (const look of [warmDark, warmLight]) {
  const v = look.init.themeVariables
  const bg = parseColor(v.background)
  assert.ok(contrast(parseColor(v.textColor), bg) >= 4.5, 'text on the page')
  assert.ok(contrast(parseColor(v.lineColor), bg) >= 3, 'lines on the page')
  assert.ok(contrast(parseColor(v.primaryTextColor), parseColor(v.primaryColor)) >= 4.5, 'node text on nodes')
  assert.ok(contrast(parseColor(v.noteTextColor), parseColor(v.noteBkgColor)) >= 4.5, 'note text on notes')
  assert.equal(v.altSectionBkgColor, v.background, 'no white Gantt band on a dark page')
  for (let i = 0; i < 12; i++) {
    assert.ok(contrast(parseColor(v['cScaleLabel' + i]), parseColor(v['cScale' + i])) >= 4.5, `section ${i} label`)
  }
  assert.equal(v.xyChart.plotColorPalette.split(',').length, 12)
  assert.ok(v.packet.blockFillColor && v.packet.labelColor)
}
// a page whose text colour reads badly still gets readable text
const bad = mermaidLook({ background: '#202020', text: '#303030', accent: '#e69055' })
assert.ok(contrast(parseColor(bad.init.themeVariables.textColor), parseColor('#202020')) >= 4.5)

// categorical colours stand apart from each other and from the page
const cats = categoricalColors(parseColor('#c86b35'), false)
assert.equal(new Set(cats.map(toHex)).size, 12)

// Typora's --mermaid-theme
assert.equal(typoraMermaidTheme(' "forest" '), 'forest')
assert.equal(typoraMermaidTheme('night'), 'dark')
assert.equal(typoraMermaidTheme('something'), null)
const forest = mermaidLook({ background: '#fff', text: '#333', accent: '#c86b35', typoraTheme: 'forest' })
assert.equal(forest.init.theme, 'forest')
assert.equal(forest.init.themeVariables, undefined)

// a diagram that picks its own theme
assert.equal(sourceChoosesTheme('%%{init: {"theme": "forest"}}%%\nflowchart LR\nA-->B'), true)
assert.equal(sourceChoosesTheme("%%{ init: { 'theme':'dark' } }%%\ngraph TD"), true)
assert.equal(sourceChoosesTheme('---\nconfig:\n  theme: neutral\n---\nflowchart LR'), true)
assert.equal(sourceChoosesTheme('flowchart LR\n  A[theme: x] --> B'), false)
assert.equal(sourceChoosesTheme('%%{init: {"flowchart": {"curve": "basis"}}}%%\nflowchart LR'), false)

console.log('PASS mermaid palette: colours, contrast, readable ink, theme-following look (light / dark), section / chart / packet colours, Typora --mermaid-theme, own-theme diagrams')
