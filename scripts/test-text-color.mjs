// Text colour (#210), the pure part: which tags are only a colour, taking the
// colour out of a tag that does more, and the palette's contrast (light on
// white and on the app's paper, dark on the dark themes; app.css agrees).
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { TEXT_COLORS, colorOfOpenTag, colorOpenTag, isTextColor, paletteColor, setsTextColor, withoutTextColor } from '../src/renderer/src/lib/text-color.js'

for (const [open, color] of [
  ['<span style="color:#c62828">', '#c62828'],
  ["<span style='color: red;'>", 'red'],
  ['<font color="#ff0000">', '#ff0000'],
  ['<font color=red>', 'red'],
  ["<FONT COLOR='Blue'>", 'Blue'],
  ['<font style="color:rgb(38, 38, 38);">', 'rgb(38, 38, 38)'],
  ['<span style="color: hsl(120 50% 40% / 0.8)">', 'hsl(120 50% 40% / 0.8)'],
  ['<span>', null],
  ['<span color="red">', null],
  ['<u style="color:red">', null],
  ['<font size="5" color="red">', null],
  ['<span style="background-color:red">', null],
  ['<span style="color:red;background:#eee">', null],
  ['<span class="x" style="color:red">', null],
  ['<span style="color:inherit">', null],
  ['<span style="color:var(--x)">', null],
  ['<span style="color:url(javascript:alert(1))">', null],
  ['<span style="color:red" onclick="x()">', null]
]) assert.equal(colorOfOpenTag(open), color, open)

for (const [open, sets, without] of [
  ['<font style="color:red;background:#eee">', true, '<font style="background:#eee">'],
  ['<font style="background:#eee;color:red;">', true, '<font style="background:#eee">'],
  ['<font size="5" color="red">', true, '<font size="5">'],
  ['<font color=red size=5>', true, '<font size=5>'],
  ['<span style="color:red">', true, null],
  ['<font color="red">', true, null],
  ['<span class="x" style="color:red">', true, '<span class="x">'],
  ['<span style="background-color:red">', false, '<span style="background-color:red">'],
  ['<span style="background:url(a;color:b)">', false, '<span style="background:url(a;color:b)">'],
  ['<kbd>', false, '<kbd>'],
  ['<span color="red">', false, '<span color="red">']
]) {
  assert.equal(setsTextColor(open), sets, `sets a colour: ${open}`)
  assert.equal(withoutTextColor(open), without, `without its colour: ${open}`)
}

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}
const css = await readFile(new URL('../src/renderer/src/styles/app.css', import.meta.url), 'utf8')
for (const { id, hex, dark } of TEXT_COLORS) {
  assert.ok(isTextColor(hex) && paletteColor(hex).id === id && colorOfOpenTag(colorOpenTag(hex)) === hex)
  assert.ok(contrast(hex, '#ffffff') >= 4.5, `${id} on white: ${contrast(hex, '#ffffff').toFixed(2)}`)
  assert.ok(contrast(dark, '#2b2b2b') >= 4.5, `${id} on dark: ${contrast(dark, '#2b2b2b').toFixed(2)}`)
  assert.ok(css.includes(`body.dark [data-hm-text-color='${id}'] { color: ${dark} !important; }`), `app.css shows ${id} as ${dark} on dark themes`)
}
console.log(`PASS text colour: tags that only colour, taking the colour out, ${TEXT_COLORS.length} palette colours readable on light and dark`)
