// Backspace at the start of a quote (user decision 2026-12-14): its first
// block leaves the quote as a normal paragraph, whatever stands above, and the
// block above is not touched. Before, the quote's first line went into a code
// block or a formula, and under a table or a picture that block was selected
// (a second press deleted it). Real clicks and keys:
// 1) every kind of quote under every kind of block (and the first item of a
//    list under a quote: the whole list went into the quote): the saved file
//    is the original with only that one change, in LF and CRLF files;
// 2) the first block of a document; undo; the next press joins as at the start
//    of any paragraph; an empty quote, also one made by `> ` just typed (it
//    becomes an empty line); the second paragraph of a quote still joins the
//    first; not at the start / with a selection: plain deletion; 3) reading
//    mode.
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { MOD_MODIFIER, pressKey, typeTextLikeUser } from './lib/human-input.mjs'
import { sleep } from './lib/cdp.mjs'

const ABOVE = {
  para: 'above',
  heading: '## head',
  code: '```js\nconst a = 1\n```',
  table: '| a | b |\n| --- | --- |\n| 1 | 2 |',
  image: '![p](assets/pic.png)',
  math: '$$\nx^2\n$$',
  mermaid: '```mermaid\ngraph LR; A-->B\n```',
  hr: '---',
  html: '<div>raw</div>',
  quote: '> up',
  quoteCode: '> ```\n> q\n> ```',
  list: '- up',
  ordered: '1. up',
  task: '- [ ] up',
  listCode: '- up\n\n  ```\n  c\n  ```'
}
// What the press makes of each (TXT: where the caret is).
const QUOTES = {
  one: ['> TXT', 'TXT'],
  two: ['> TXT\n>\n> two', 'TXT\n\n> two'],
  lines: ['> TXT\n> more', 'TXT\nmore'],
  marks: ['> **TXT** and [l](u)', '**TXT** and [l](u)'],
  thenList: ['> TXT\n>\n> - item', 'TXT\n\n> - item'],
  thenCode: ['> TXT\n>\n> ```\n> c\n> ```', 'TXT\n\n> ```\n> c\n> ```'],
  nested: ['> > TXT', '> TXT'],
  list: ['> - TXT\n> - b', '> TXT\n>\n> - b'],
  task: ['> - [ ] TXT', '> TXT']
}
const LISTS = {
  bullet: ['- TXT\n- b', 'TXT\n\n- b'],
  number: ['1. TXT', 'TXT'],
  todo: ['- [ ] TXT', 'TXT']
}
// A list item holding one: nothing above it but the item's own text.
const IN_ITEM = ['- a\n\n  > TXT', '- a\n\n  TXT']
const cases = [
  ...Object.keys(ABOVE).flatMap((above) => Object.keys(QUOTES).map((below) => [`${above} + quote:${below}`, ABOVE[above], ...QUOTES[below]])),
  ...['quote', 'quoteCode'].flatMap((above) => Object.keys(LISTS).map((below) => [`${above} + ${below}`, ABOVE[above], ...LISTS[below]])),
  ['item + quote', 'above', ...IN_ITEM]
]

const root = await mkdtemp(join(tmpdir(), 'horsemd-quote-backspace-'))
await mkdir(join(root, 'assets'))
await copyFile(new URL('../build/icons/128x128.png', import.meta.url), join(root, 'assets', 'pic.png'))
const editor = "[...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)"
let port = 28960 + (process.pid % 300)

async function open(name, text) {
  const file = join(root, name)
  await writeFile(file, text)
  port += 1
  const app = await launchBuiltElectron({ profileDir: join(root, `profile-${port}`), port, appArgs: [file] })
  const { evaluate, send } = app
  const until = async (fn, label, ms = 10000) => {
    const end = Date.now() + ms
    for (;;) {
      const value = await fn()
      if (value) return value
      if (Date.now() > end) throw new Error(label)
      await sleep(60)
    }
  }
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await until(() => evaluate(`Boolean((${editor})?.dataset.horsemdReady === 'true')`).catch(() => false), 'the editor did not open')
  await sleep(700)
  const press = async (key, modifiers = 0) => { await pressKey(send, { key, code: key, modifiers }); await sleep(50) }
  return {
    app, evaluate, send, until, file, press,
    backspace: () => press('Backspace'),
    type: async (value) => { await typeTextLikeUser(send, value); await sleep(60) },
    undo: async () => { await pressKey(send, { key: 'z', code: 'KeyZ', modifiers: MOD_MODIFIER }); await sleep(90) },
    markdown: () => evaluate('globalThis.__hmSourceReprintHarness.serialize(globalThis.__hmSourceReprintHarness.liveDoc())'),
    caret: () => evaluate(`(() => { const s = globalThis.__hmSourceReprintHarness.view().state.selection; return { at: s.$from.parentOffset, empty: s.empty, text: s.$from.parent.textContent, parents: Array.from({ length: s.$from.depth }, (_v, i) => s.$from.node(i + 1).type.name).join(' ') } })()`),
    // A click on the text, then Home: the caret before its first character.
    before: async (text) => {
      const point = await evaluate(`(async () => {
        const find = () => { const walk = document.createTreeWalker(${editor}, NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode()) { const at = n.data.indexOf(${JSON.stringify(text)}); if (at >= 0) { const r = document.createRange(); r.setStart(n, at); r.setEnd(n, at + ${text.length}); return r } } return null }
        let last = null
        for (let i = 0, still = 0; i < 80 && still < 3; i += 1) {
          const range = find()
          if (!range) return null
          const top = range.getBoundingClientRect().top
          still = top === last ? still + 1 : 0
          if (!still) range.startContainer.parentElement.scrollIntoView({ block: 'center' })
          last = find().getBoundingClientRect().top
          await new Promise((resolve) => setTimeout(resolve, 30))
        }
        const r = find().getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      })()`)
      assert.ok(point, `${text} is in the document`)
      for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 })
      await sleep(60)
      await press('Home')
    },
    save: async () => {
      await until(() => evaluate("(() => { const b = document.querySelector('.hm-save-fab'); b?.click(); return Boolean(b) })()"), 'no save button (the tab is not dirty)')
      await until(() => evaluate("!document.querySelector('.hm-save-fab')"), 'not saved')
    }
  }
}

async function everyPair(eol, label) {
  const at = (text, index) => text.replace('TXT', `TXT${index}.`)
  const build = (side) => cases.map(([, above, from, to], i) => `start ${i}\n\n${above}\n\n${at(side ? to : from, i)}\n\nend ${i}`).join('\n\n').replace(/\n/g, eol) + eol
  const ui = await open(`pairs-${label}.md`, build(0))
  try {
    for (let i = 0; i < cases.length; i += 1) {
      const [name] = cases[i]
      await ui.before(`TXT${i}.`)
      const start = await ui.caret()
      assert.ok(start.at === 0 && start.empty && start.text.startsWith(`TXT${i}.`), `${label} ${name}: the caret starts before the text ${JSON.stringify(start)}`)
      await ui.backspace()
      const caret = await ui.caret()
      assert.ok(caret.at === 0 && caret.empty && caret.text.startsWith(`TXT${i}.`) && caret.parents.endsWith('paragraph'), `${label} ${name}: the caret stays before the text, in its own paragraph ${JSON.stringify(caret)}`)
      const levels = (value) => value.parents.split(' ').filter((type) => type === 'blockquote' || type === 'list_item').length
      assert.equal(levels(caret), levels(start) - 1, `${label} ${name}: one level out ${JSON.stringify([start.parents, caret.parents])}`)
    }
    await ui.save()
    assert.equal(await readFile(ui.file, 'utf8'), build(1), `${label}: the saved file has only these changes`)
  } finally {
    await stopBuiltElectron(ui.app)
  }
}

async function single() {
  const ui = await open('single.md', '> first\n\n```js\nconst a = 1\n```\n\n> quoted\n\nmid\n\n> one\n>\n> second\n\nlast\n')
  try {
    const original = await ui.markdown()
    // The first block of the document: there was nothing to join, the press
    // did nothing.
    await ui.before('first')
    await ui.backspace()
    assert.ok((await ui.markdown()).startsWith('first\n\n```'), 'a quote at the top of the document')
    await ui.undo()
    assert.equal(await ui.markdown(), original, 'undo gives the quote back')

    await ui.before('quoted')
    await ui.backspace()
    assert.ok((await ui.markdown()).includes('const a = 1\n```\n\nquoted\n\nmid'))
    await ui.undo()
    assert.equal(await ui.markdown(), original)

    // Out of the quote it is a paragraph like any other: the next press joins.
    await ui.before('mid')
    await ui.backspace()
    assert.ok((await ui.markdown()).includes('> quotedmid'), 'a normal paragraph joins the text above')
    await ui.undo()
    assert.equal(await ui.markdown(), original)

    await ui.before('second')
    await ui.backspace()
    assert.ok((await ui.markdown()).includes('> onesecond'), 'inside a quote its paragraphs join')
    await ui.undo()
    assert.equal(await ui.markdown(), original)

    await ui.before('one')
    await ui.press('ArrowRight')
    await ui.backspace()
    assert.ok((await ui.markdown()).includes('> ne\n'), 'elsewhere it deletes a character')
    await ui.undo()
    await ui.before('one')
    await ui.press('End', 8)
    await ui.backspace()
    const emptied = await ui.caret()
    assert.equal(emptied.parents, 'blockquote paragraph', 'a selection is deleted, the quote stays')
    assert.equal(emptied.text, '')
    // …and the next press takes the empty line out.
    await ui.backspace()
    assert.equal((await ui.caret()).parents, 'paragraph', 'an empty line leaves the quote')
    await ui.type('again')
    assert.ok((await ui.markdown()).includes('mid\n\nagain\n\n> second'), await ui.markdown())
    for (let n = 0; n < 12 && (await ui.markdown()) !== original; n += 1) await ui.undo()
    assert.equal(await ui.markdown(), original)

    // `> ` just typed: the line is a normal one again, the next press takes it.
    await ui.before('last')
    await ui.press('End')
    await pressKey(ui.send, { key: 'Enter', code: 'Enter', text: '\r' })
    await ui.type('> ')
    assert.equal((await ui.caret()).parents, 'blockquote paragraph', 'typing makes a quote')
    await ui.backspace()
    assert.equal((await ui.caret()).parents, 'paragraph')
    assert.equal((await ui.caret()).text, '', 'Backspace right after it: an empty line')
    await ui.backspace()
    assert.equal((await ui.caret()).text, 'last')
    // (Milkdown's own empty line at the end of a document has no Markdown.)
    assert.equal((await ui.markdown()).trimEnd(), original.trimEnd())

    // Reading mode changes nothing.
    const before = await ui.markdown()
    await ui.evaluate("document.querySelector('.hm-reading-btn').click()")
    await ui.until(() => ui.evaluate(`(${editor}).getAttribute('contenteditable') === 'false'`), 'reading mode did not start')
    await ui.before('quoted')
    await ui.backspace()
    assert.equal(await ui.markdown(), before, 'reading mode')
  } finally {
    await stopBuiltElectron(ui.app)
  }
}

try {
  await single()
  await everyPair('\n', 'LF')
  await everyPair('\r\n', 'CRLF')
  console.log(`PASS Backspace at the start of a quote: ${cases.length} cases in LF and CRLF, undo, next press, empty quote, typed marker, reading mode`)
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
}
