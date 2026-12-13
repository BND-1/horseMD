// Indent / outdent in lists (user report 2026-12-12: a numbered list could not
// go inside a bullet list or the other way round, Ctrl+[ / Ctrl+] did nothing
// in most places and never for tables and images). Real clicks and keys in
// the editor; for every case the saved file, what reopening it gives, and the
// undo:
// 1) Mod+] on the first item of a list under a list of the other kind, one by
//    one and as a selection; into a list already there; Tab the same;
// 2) a paragraph, heading, table, image, code block after a list goes in with
//    Mod+] and out with Mod+[, the authored bytes re-indented only; in a table
//    Tab still moves between cells, in code Mod+] still indents the code;
// 3) `1. ` / `- ` typed in an item of the other kind; Mod+Alt+7 / 8;
// 4) right-click › 缩进; 5) nothing to do: nothing happens, the focus stays;
// 6) CRLF; 7) reading mode.
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { MOD_MODIFIER, pressKey, typeTextLikeUser } from './lib/human-input.mjs'
import { sleep } from './lib/cdp.mjs'

const root = await mkdtemp(join(tmpdir(), 'horsemd-list-indent-'))
await mkdir(join(root, 'assets'))
await copyFile(new URL('../build/icons/128x128.png', import.meta.url), join(root, 'assets', 'pic.png'))
const editor = "[...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)"
const MARKDOWN = 'globalThis.__hmSourceReprintHarness.serialize(globalThis.__hmSourceReprintHarness.liveDoc())'
const SHIFT = 8
// The document as a structure: kinds and texts, no editor-only attributes and
// no empty line the editor keeps below a list or a table.
const SHAPE = `(() => {
  const read = (node) => node.isTextblock ? node.type.name + ':' + node.textContent : node.isLeaf ? node.type.name : node.type.name + (node.attrs.order > 1 ? node.attrs.order : '') + '(' + node.children.map(read).join(', ') + ')'
  return read(globalThis.__hmSourceReprintHarness.liveDoc()).replace(/(?:, paragraph:)+\\)$/, ')')
})()`
let port = 28900 + (process.pid % 300)
let round = 0

async function open(text) {
  round += 1
  const file = join(root, `case-${round}.md`)
  await writeFile(file, text)
  const start = async () => {
    port += 1
    const app = await launchBuiltElectron({ profileDir: join(root, `profile-${round}`), port, appArgs: [file] })
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    const end = Date.now() + 15000
    while (!(await app.evaluate(`(${editor})?.dataset.horsemdReady === 'true'`).catch(() => false))) {
      if (Date.now() > end) throw new Error('the editor did not open')
      await sleep(60)
    }
    await sleep(500)
    return app
  }
  let app = await start()
  const ui = {
    file,
    get app() { return app },
    evaluate: (code) => app.evaluate(code),
    send: (...args) => app.send(...args),
    stop: () => stopBuiltElectron(app),
    // Without the empty line the editor keeps below a list or a table.
    markdown: async () => (await app.evaluate(MARKDOWN)).replace(/(?:\n*<br \/>)?\n*$/, '\n'),
    shape: () => app.evaluate(SHAPE),
    key: async (key, code, modifiers = 0, extra = {}) => { await pressKey(app.send, { key, code, modifiers, ...extra }); await sleep(110) },
    in: () => ui.key(']', 'BracketRight', MOD_MODIFIER),
    out: () => ui.key('[', 'BracketLeft', MOD_MODIFIER),
    type: async (value) => { await typeTextLikeUser(app.send, value); await sleep(90) },
    undo: async () => { await ui.key('z', 'KeyZ', MOD_MODIFIER); await sleep(60) },
    // The end of the text `value`, or the middle of the image.
    point: (value) => app.evaluate(`(() => {
      const root = ${editor}
      if (${JSON.stringify(value)} === 'IMAGE') { const r = root.querySelector('.milkdown-image-block img, img').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } }
      const walk = document.createTreeWalker(root, 4)
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (node.data.trim() !== ${JSON.stringify(value)}) continue
        const range = document.createRange(); range.selectNodeContents(node)
        const r = range.getBoundingClientRect()
        return { x: r.right - 1, y: r.top + r.height / 2, left: r.left + 1 }
      }
      return null
    })()`),
    mouse: (type, point, extra = {}) => app.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra }),
    click: async (value, extra = {}) => {
      const point = await ui.point(value)
      assert.ok(point, `"${value}" is on the page`)
      await ui.mouse('mouseMoved', point, { button: 'none', buttons: 0 })
      await ui.mouse('mousePressed', point, extra)
      await ui.mouse('mouseReleased', point, extra)
      await sleep(160)
    },
    select: async (first, last) => {
      const a = await ui.point(first)
      const b = await ui.point(last)
      await ui.mouse('mouseMoved', { x: a.left, y: a.y }, { button: 'none', buttons: 0 })
      await ui.mouse('mousePressed', { x: a.left, y: a.y })
      for (let i = 1; i <= 6; i += 1) { await ui.mouse('mouseMoved', { x: a.left + (b.x - a.left) * i / 6, y: a.y + (b.y - a.y) * i / 6 }); await sleep(20) }
      await ui.mouse('mouseReleased', b)
      await sleep(200)
    },
    labels: () => app.evaluate(`[...(${editor}).querySelectorAll('li')].map((li) => (li.querySelector('.label')?.textContent.trim() || '•') + ' ' + li.querySelector('p').textContent)`),
    toast: () => app.evaluate(`[...document.querySelectorAll('[class*="toast"]')].map((node) => node.innerText).join(' ')`),
    save: async () => {
      const end = Date.now() + 10000
      while (!(await app.evaluate("(() => { const b = document.querySelector('.hm-save-fab'); b?.click(); return Boolean(b) })()"))) {
        if (Date.now() > end) throw new Error('no save button (the tab is not dirty)')
        await sleep(60)
      }
      while (await app.evaluate("Boolean(document.querySelector('.hm-save-fab'))")) {
        if (Date.now() > end) throw new Error(`not saved: ${await ui.toast()}`)
        await sleep(60)
      }
      return readFile(file, 'utf8')
    },
    reopen: async () => { await stopBuiltElectron(app); app = await start() }
  }
  return ui
}

// One document: `steps(ui)`, then the saved file is `saved`, reopening it
// shows the same document, and undoing (before the save) gives the source back.
async function check(name, source, steps, saved, { undo = null, labels = null } = {}) {
  const ui = await open(source)
  try {
    const before = await ui.markdown()
    await steps(ui)
    if (labels) assert.deepEqual(await ui.labels(), labels, `${name}: the markers shown`)
    const live = await ui.markdown()
    const shape = await ui.shape()
    if (undo != null) {
      for (let i = 0; i < undo; i += 1) await ui.undo()
      assert.equal(await ui.markdown(), before, `${name}: undo`)
      for (let i = 0; i < undo; i += 1) await ui.key('z', 'KeyZ', MOD_MODIFIER | SHIFT)
      assert.equal(await ui.markdown(), live, `${name}: redo`)
    }
    const file = await ui.save()
    assert.equal(file, saved, `${name}: the saved file`)
    assert.doesNotMatch(await ui.toast(), /不一致|mismatch/i, `${name}: no sync warning`)
    await ui.reopen()
    assert.equal(await ui.shape(), shape, `${name}: reopened`)
    console.log(`ok ${name}`)
  } finally {
    await ui.stop()
  }
}

const REPORT = '# perf\n\n- perf is a tool.\n- features:\n\n1. cpu\n2. trace\n3. stat\n\nend\n'
const only = process.env.ONLY
const cases = {
  report: async () => {
    await check('numbers under a bullet, one by one', REPORT, async (ui) => {
      for (const item of ['cpu', 'trace', 'stat']) { await ui.click(item); await ui.in() }
    }, '# perf\n\n- perf is a tool.\n- features:\n  1. cpu\n  2. trace\n  3. stat\n\nend\n', { undo: 3, labels: ['• perf is a tool.', '• features:', '1. cpu', '2. trace', '3. stat'] })
    await check('numbers under a bullet, selected', REPORT, async (ui) => {
      await ui.select('cpu', 'stat'); await ui.in()
    }, '# perf\n\n- perf is a tool.\n- features:\n  1. cpu\n  2. trace\n  3. stat\n\nend\n', { undo: 1 })
    await check('in, out, in again', REPORT, async (ui) => {
      await ui.select('cpu', 'stat'); await ui.in(); await ui.out(); await ui.in()
    }, '# perf\n\n- perf is a tool.\n- features:\n  - cpu\n  - trace\n  - stat\n\nend\n')
    await check('bullets under a number, with Tab', '1. one\n2. two:\n\n- a\n- b\n', async (ui) => {
      await ui.click('a'); await ui.key('Tab', 'Tab'); await ui.click('b'); await ui.key('Tab', 'Tab')
    }, '1. one\n2. two:\n   - a\n   - b\n', { undo: 2, labels: ['1. one', '2. two:', '• a', '• b'] })
    await check('into the numbered list already there', '- a\n  1. x\n  2. y\n- b\n- c\n', async (ui) => {
      await ui.click('b'); await ui.in()
    }, '- a\n  1. x\n  2. y\n  3. b\n- c\n', { undo: 1, labels: ['• a', '1. x', '2. y', '3. b', '• c'] })
    await check('a loose list with its own markers, whole', '* one\n* two:\n\n1) cpu\n\n2) trace\n\nend\n', async (ui) => {
      await ui.select('cpu', 'trace'); await ui.in()
    }, '* one\n* two:\n  1) cpu\n\n  2) trace\n\nend\n', { undo: 1 })
    await check('its first item alone', '* one\n* two:\n\n1) cpu\n2) trace\n\nend\n', async (ui) => {
      await ui.click('cpu'); await ui.in()
    }, '* one\n* two:\n  1) cpu\n\n1) trace\n\nend\n', { undo: 1 })
    await check('one level below the item above, no more', '- a\n  1. x\n\n- b\n\n* c\n', async (ui) => {
      await ui.click('c'); await ui.in(); await ui.in()
    }, '- a\n  1. x\n\n- b\n  * c\n', { undo: 1 })
    await check('CRLF', REPORT.replace(/\n/g, '\r\n'), async (ui) => {
      await ui.select('cpu', 'stat'); await ui.in()
    }, '# perf\n\n- perf is a tool.\n- features:\n  1. cpu\n  2. trace\n  3. stat\n\nend\n'.replace(/\n/g, '\r\n'))
  },
  blocks: async () => {
    const kinds = {
      paragraph: ['para **bold**  \nmore', 'more'],
      heading: ['## head', 'head'],
      table: ['| a   | b |\n| :-- | --- |\n| x   | y |', 'x'],
      image: ['![p](assets/pic.png)', 'IMAGE']
    }
    for (const [kind, [markdown, at]] of Object.entries(kinds)) {
      const inside = markdown.replace(/\n/g, '\n  ')
      await check(`${kind} into the item`, `- one\n- two\n\n${markdown}\n\nend\n`, async (ui) => {
        await ui.click(at); await ui.in()
      }, `- one\n- two\n\n  ${inside}\n\nend\n`, { undo: 1 })
      await check(`${kind} out of the item`, `- one\n- two\n\n  ${inside}\n- three\n`, async (ui) => {
        await ui.click(at); await ui.out()
      }, `- one\n- two\n\n${markdown}\n\n- three\n`, { undo: 1 })
    }
    const code = '```js\nconst a = 1\n\n  b()\n```'
    const ui = await open(`- one\n\n${code}\n\n| a | b |\n| --- | --- |\n| x | y |\n`)
    try {
      await ui.click('x')
      await ui.key('Tab', 'Tab')
      await ui.type('!')
      assert.match(await ui.markdown(), /\| x \| (?:!|y!|!y) \|/, 'Tab still moves to the next cell')
      await ui.undo()
    } finally { await ui.stop() }
    await check('code with the menu', `- one\n\n${code}\n\nend\n`, async (ui) => {
      const point = await ui.evaluate(`(() => { const r = (${editor}).querySelector('.cm-line').getBoundingClientRect(); return { x: r.left + 30, y: r.top + r.height / 2 } })()`)
      await ui.mouse('mousePressed', point); await ui.mouse('mouseReleased', point); await sleep(150)
      await menu(ui, point, 'in')
    }, `- one\n\n  ${code.replace(/\n(?!\n)/g, '\n  ')}\n\nend\n`)
  },
  typed: async () => {
    await check('`1. ` typed in a nested bullet', '- one\n- two\n\nend\n', async (ui) => {
      await ui.click('two'); await ui.key('Enter', 'Enter', 0, { text: '\r' }); await ui.key('Tab', 'Tab')
      await ui.type('1. cpu'); await ui.key('Enter', 'Enter', 0, { text: '\r' }); await ui.type('trace')
    }, '- one\n- two\n  1. cpu\n  2. trace\n\nend\n', { labels: ['• one', '• two', '1. cpu', '2. trace'] })
    await check('`- ` typed in a nested number', '1. one\n2. two\n\nend\n', async (ui) => {
      await ui.click('two'); await ui.key('Enter', 'Enter', 0, { text: '\r' }); await ui.key('Tab', 'Tab')
      await ui.type('- cpu'); await ui.key('Enter', 'Enter', 0, { text: '\r' }); await ui.type('trace')
    }, '1. one\n2. two\n   - cpu\n   - trace\n\nend\n')
    await check('`1. ` in the middle of a list', '- one\n- two\n- three\n', async (ui) => {
      await ui.click('two'); await ui.key('Home', 'Home'); await ui.type('1. ')
    }, '- one\n\n1. two\n\n- three\n', { labels: ['• one', '1. two', '• three'] })
    const ui = await open('- one\n- two\n')
    try {
      await ui.click('two'); await ui.key('Home', 'Home'); await ui.type('1. ')
      assert.deepEqual(await ui.labels(), ['• one', '1. two'])
      await ui.undo()
      assert.deepEqual(await ui.labels(), ['• one', '• 1. two'], 'one undo gives the typed text back')
    } finally { await ui.stop() }
    await check('Mod+Alt+7 in a nested list', '- one\n- two\n  - a\n  - b\n', async (ui) => {
      await ui.click('a'); await ui.key('7', 'Digit7', MOD_MODIFIER | 1)
    }, '- one\n- two\n  1. a\n  2. b\n', { undo: 1 })
  },
  menu: async () => {
    await check('right-click › 缩进', '- one\n\n| a | b |\n| --- | --- |\n| x | y |\n', async (ui) => {
      await menu(ui, await ui.point('x'), 'in')
    }, '- one\n\n  | a | b |\n  | --- | --- |\n  | x | y |\n')
    const ui = await open('one\n\npara\n\n- a\n- b\n')
    try {
      const entry = async (value) => {
        const point = await ui.point(value)
        await ui.mouse('mousePressed', point, { button: 'right', buttons: 2 }); await ui.mouse('mouseReleased', point, { button: 'right' })
        await sleep(250)
        const state = await ui.evaluate(`['in', 'out'].map((d) => { const b = document.querySelector('[data-list-indent="' + d + '"]'); return b ? !b.disabled : null })`)
        await ui.key('Escape', 'Escape')
        return state
      }
      assert.deepEqual(await entry('para'), [null, null], 'no entry where nothing can move')
      assert.deepEqual(await entry('a'), [false, true])
      assert.deepEqual(await entry('b'), [true, true])
      // Nothing to do: nothing changes and the focus stays in the document.
      const before = await ui.markdown()
      for (const value of ['para', 'one']) {
        await ui.click(value)
        for (const press of [ui.in, ui.out, () => ui.key('Tab', 'Tab', SHIFT)]) await press()
        assert.equal(await ui.evaluate(`(${editor}).contains(document.activeElement)`), true, 'the focus stays')
      }
      await ui.click('a'); await ui.in()
      assert.equal(await ui.markdown(), before)
      // Reading mode.
      await ui.key('R', 'KeyR', MOD_MODIFIER | SHIFT)
      await sleep(300)
      await ui.click('b'); await ui.in(); await ui.out()
      assert.equal(await ui.markdown(), before, 'reading mode')
      console.log('ok nothing to do, reading mode')
    } finally { await ui.stop() }
  }
}
async function menu(ui, point, direction) {
  await ui.mouse('mouseMoved', point, { button: 'none', buttons: 0 })
  await ui.mouse('mousePressed', point, { button: 'right', buttons: 2 })
  await ui.mouse('mouseReleased', point, { button: 'right' })
  await sleep(300)
  const center = (selector) => ui.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null })()`)
  const parent = await center('[data-context-submenu-trigger="list-indent"]')
  assert.ok(parent, 'the menu has 缩进')
  await ui.mouse('mouseMoved', parent, { button: 'none', buttons: 0 })
  await sleep(250)
  const item = await center(`[data-list-indent="${direction}"]`)
  assert.ok(item, 'the submenu is open')
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await ui.mouse(type, item, type === 'mouseMoved' ? { button: 'none', buttons: 0 } : {})
  await sleep(200)
}

try {
  for (const [name, run] of Object.entries(cases)) if (!only || only.split(',').includes(name)) await run()
  console.log('PASS list indent / outdent')
} finally {
  await rm(root, { recursive: true, force: true })
}
