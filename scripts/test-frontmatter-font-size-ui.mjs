// The YAML card follows the document's font size (user feedback 2026-12-18:
// the text was too small, and the YAML source / edit box stayed 12.5px at any
// size): the key / value table is as large as a paragraph, the source and the
// edit box as large as a code block.
// The source has no box of its own inside the card, and the edit box shows all
// of its lines, also while lines are added.
import assert from 'node:assert/strict'
import { open, sleep } from './lib/probe-session.mjs'

const PM = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
const rest = '\n正文\n\n```js\nconst a = 1\n```\n'
const docs = {
  table: '---\ntitle: 标题\nmeta:\n  type: a\n---\n' + rest,
  source: '---\ntitle: 标题\ntags:\n  - a\n  - b\ncategories:\n  - c\n  - d\nseries:\n  - e\n---\n' + rest
}
let port = 9740
for (const [kind, doc] of Object.entries(docs)) {
  const s = await open('fm-size', doc, port++)
  const size = (selector) => s.app.evaluate(`parseFloat(getComputedStyle(${PM}.querySelector(${JSON.stringify(selector)})).fontSize)`)
  const near = (a, b, label) => assert.ok(Math.abs(a - b) < 0.1, `${label}: ${a} = ${b}`)
  const toggle = async () => { await s.app.evaluate(`${PM}.querySelector('.hm-frontmatter-action').click()`); await sleep(250) }
  try {
    for (const px of [16, 12, 24]) {
      await s.app.evaluate(`(() => { const key = 'horsemd.settings.v1'; const value = JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), fontSize: ${px} }); localStorage.setItem(key, value); window.dispatchEvent(new StorageEvent('storage', { key, newValue: value })) })()`)
      await sleep(400)
      const text = await size(':scope > p')
      const code = await size('.cm-content')
      near(text, px, `${kind}: the document is at ${px}px`)
      if (kind === 'table') {
        for (const cell of ['dt', 'dd', '.hm-frontmatter-grid-nested dd']) near(await size(`.hm-frontmatter-grid ${cell}`), text, `table ${cell} at ${px}px`)
      } else {
        near(await size('.hm-frontmatter-raw'), code, `source at ${px}px`)
        const box = JSON.parse(await s.app.evaluate(`(() => { const c = getComputedStyle(${PM}.querySelector('.hm-frontmatter-raw')); return JSON.stringify([c.borderTopWidth, c.marginTop, c.backgroundColor]) })()`))
        assert.deepEqual(box, ['0px', '0px', 'rgba(0, 0, 0, 0)'], 'source: no box inside the card')
      }
      await toggle()
      near(await size('.hm-frontmatter-input'), code, `${kind}: edit box at ${px}px`)
      const hidden = () => s.app.evaluate(`(() => { const t = ${PM}.querySelector('.hm-frontmatter-input'); return t.scrollHeight - t.clientHeight })()`)
      assert.ok(await hidden() <= 1, `${kind}: every line shows at ${px}px`)
      if (px === 24) {
        await s.app.evaluate(`(() => { const t = ${PM}.querySelector('.hm-frontmatter-input'); t.focus(); t.setSelectionRange(t.value.length, t.value.length) })()`)
        for (let i = 0; i < 6; i += 1) await s.app.send('Input.insertText', { text: `\nkey${i}: v` })
        await sleep(300)
        assert.ok(await s.app.evaluate(`${PM}.querySelector('.hm-frontmatter-input').value.includes('key5: v')`), `${kind}: typed`)
        assert.ok(await hidden() <= 1, `${kind}: grows with added lines`)
      }
      await toggle()
    }
  } finally { await s.close() }
}
console.log('PASS YAML card font size: table = paragraph, source and edit box = code block, at 12 / 16 / 24 px; one box, the edit box shows every line')
