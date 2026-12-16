// Which typed lines make a table on Enter (Typora's rule) and what a typed
// delimiter row says. The editor side is test:table-typed-ui.
import assert from 'node:assert/strict'
import { delimiterRowAlignments, headerLineCells } from '../src/renderer/src/lib/typed-table-row.js'

const cells = (text) => headerLineCells(text)?.map(({ from, to }) => text.slice(from, to)) ?? null
assert.deepEqual(cells('| 序号 | 功能 |'), ['序号', '功能'])
assert.deepEqual(cells('|a|b|'), ['a', 'b'])
assert.deepEqual(cells('  | a |  | c |  '), ['a', '', 'c'])
assert.deepEqual(cells('| a\t| b |'), ['a', 'b'])
assert.deepEqual(cells('| x￼￼y | b |'), ['x￼￼y', 'b'], 'inline code / atoms are other characters')
for (const text of ['a | b', '| a | b', 'a | b |', '| a |', '||', '| |', '|a||', '', '    ']) {
  assert.equal(headerLineCells(text), null, `not a header line: ${JSON.stringify(text)}`)
}
assert.deepEqual(delimiterRowAlignments('| --- | --- |'), [null, null])
assert.deepEqual(delimiterRowAlignments('|:--|:-:|--:|-|'), ['left', 'center', 'right', null])
assert.deepEqual(delimiterRowAlignments('--- | ---'), [null, null])
assert.deepEqual(delimiterRowAlignments(' | - | '), [null])
for (const text of ['---', '| --- | a |', '| :: |', '| --- | |', '| - - |', '']) {
  assert.equal(delimiterRowAlignments(text), null, `not a delimiter row: ${JSON.stringify(text)}`)
}
console.log('PASS typed table rows: header lines as Typora reads them, delimiter rows and their alignment')
