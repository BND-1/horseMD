// Which diagrams Pele draws and in which colours (#208, lib/pele-look.js, pure).
// The rendered checks: test:pele-diagrams-ui, test:mermaid-theme-contrast-ui.
import assert from 'node:assert/strict'
import { render } from 'pele'
import { contrast, parseColor } from '../src/renderer/src/lib/mermaid-palette.js'
import {
  needsMermaid, normalizeDiagramEngine, PELE_VARIABLES, peleVariables, withBetaName
} from '../src/renderer/src/lib/pele-look.js'

assert.equal(normalizeDiagramEngine(undefined), 'pele')
assert.equal(normalizeDiagramEngine('mermaid'), 'mermaid')
assert.equal(normalizeDiagramEngine('x'), 'pele')

// What Pele would leave out silently goes to Mermaid …
for (const code of [
  '%%{init: {"theme": "forest"}}%%\nflowchart LR\nA-->B',
  '%%{init: {"themeVariables": {"primaryColor": "#f00"}}}%%\nflowchart LR\nA-->B',
  '---\nconfig:\n  look: handDrawn\n---\nflowchart LR\nA-->B',
  '---\nconfig:\n  themeCSS: ".node rect { fill: red }"\n---\nflowchart LR\nA-->B',
  'flowchart LR\nA["<span style=\'color:red\'>红</span>"]-->B',
  'flowchart LR\nA["<font color=red>红</font>"]-->B',
  'flowchart LR\nA["<img src=\'a.png\'/>"]-->B',
  'flowchart LR\nA["<s>旧</s>"]-->B'
]) assert.equal(needsMermaid(code), true, code)
// … what it draws does not
for (const code of [
  'flowchart LR\nA["一<br/>二 <b>粗</b> <i>斜</i>"]-->B',
  'flowchart LR\nA[theme: x]-->B[look: handDrawn]\nstyle A fill:#f9f,stroke:#333',
  '%%{init: {"flowchart": {"curve": "basis"}}}%%\nflowchart LR\nA-->B',
  '---\ntitle: 标题\n---\nflowchart LR\nA-->B',
  'classDiagram\nclass List~T~\nA <|-- B'
]) assert.equal(needsMermaid(code), false, code)

// Mermaid 13's names without -beta
assert.equal(withBetaName('usecase\n  actor A'), 'usecase-beta\n  actor A')
assert.equal(withBetaName('---\ntitle: T\n---\n%% note\nradar\n  axis a'), '---\ntitle: T\n---\n%% note\nradar-beta\n  axis a')
assert.equal(withBetaName('railroad-ebnf\nx'), 'railroad-ebnf-beta\nx')
assert.equal(withBetaName('radar-beta\n  axis a'), null)
assert.equal(withBetaName('flowchart LR\nradar --> x'), null)
assert.equal(withBetaName('radars\n'), null)
assert.throws(() => render('radar\n  axis a["A"], b["B"], c["C"]\n  curve x{1,2,3}'), { code: 'unsupported-diagram' })
assert.match(render(withBetaName('radar\n  axis a["A"], b["B"], c["C"]\n  curve x{1,2,3}')).svg, /^<svg/)

// Colours, light / dark / a page whose text reads badly
for (const page of [
  { background: 'rgb(253, 251, 247)', text: 'rgb(42, 38, 32)', accent: 'rgb(200, 107, 53)' },
  { background: 'rgb(29, 25, 20)', text: 'rgb(208, 200, 188)', accent: 'rgb(230, 144, 85)' },
  { background: '#202020', text: '#303030', accent: '#e69055' },
  {}
]) {
  const v = peleVariables(page)
  for (const name of Object.keys(v)) {
    assert.ok(PELE_VARIABLES.includes(name), name)
    assert.ok(parseColor(v[name]), `${name}: ${v[name]}`)
  }
  const on = (a, b) => contrast(parseColor(v[a]), parseColor(v[b]))
  assert.ok(on('--pele-fg', '--pele-bg') >= 4.5, 'text on the page')
  assert.ok(on('--pele-fg', '--pele-surface') >= 4.5, 'text on a node')
  assert.ok(on('--pele-line', '--pele-bg') >= 3, 'lines on the page')
  assert.ok(on('--pele-muted', '--pele-surface') >= 4.5, 'quiet text on a node')
}
// Every variable we set or read is one Pele knows
const known = render('flowchart LR\nA-->B').svg + render('gantt\ndateFormat YYYY-MM-DD\nsection S\na :crit, 2026-01-01, 1d').svg
for (const name of ['--pele-bg', '--pele-fg', '--pele-line', '--pele-surface', '--pele-border', '--pele-accent', '--pele-critical']) {
  assert.ok(known.includes(`var(${name}`), `${name} is used by Pele`)
}
assert.deepEqual(parseColor('color(srgb 1 0.5 0 / 0.5)'), { r: 255, g: 127.5, b: 0, a: 0.5 })

console.log('PASS pele look: engine choice, names without -beta, readable page colours')
