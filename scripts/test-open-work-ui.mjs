// How much work opening a document is, counted, not timed (2026-12-14).
// Every one of these once made Chromium style and lay out the whole new page
// again: each code block getting its highlighting (a read of the page's
// selection), each formula (a width read after a write), contenteditable. An
// 80 000-character document took 157 layouts, 580 of 780 ms.
//  1. a document with 40 code blocks and 20 formulas opens with a few
//     layouts, however many blocks there are; it is highlighted, formulas
//     that are too wide scroll, the others do not;
//  2. a click in a code block that was never focused puts the caret there,
//     and typing goes there (its selection was not read while it was loaded);
//  3. several files opened at once keep their order; a missing one and one
//     named twice do not disturb the others;
//  4. the saved session is not read again while typing;
//  5. code in a language not used before is coloured in the first frame that
//     shows it (it was grey first, coloured up to half a second later);
//  6. scrolled right after opening, the outline marks the heading that is
//     there (its offsets were measured before the code blocks had their
//     height and kept for 2 s);
//  7. a document opened while the one before still waits for its languages
//     does not overtake it, and the first one is built its own way: one with
//     more than 40 code blocks mounts them as they come into view (#126), also
//     when a small one was opened right after it.
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { sleep } from './lib/cdp.mjs'
import { documentCodeLanguages } from '../src/renderer/src/lib/code-languages.js'

assert.deepEqual([...documentCodeLanguages('```JS x\na\n```\n\n- ~~~python\n  b\n  ~~~\n\n> 1. ````go{1}\n\n```\nplain\n```\n\ninline ```c``` code\n\n$$\nx\n$$\n')],
  ['js', 'python', 'go{1}', 'latex'], 'the languages of a document')
assert.deepEqual([...documentCodeLanguages('no code, $x$')], [])

const root = join(tmpdir(), 'horsemd-open-work-ui')
rmSync(root, { recursive: true, force: true })
mkdirSync(root, { recursive: true })
const wide = Array.from({ length: 60 }, (_, i) => `a_{${i}} x^{${i}}`).join(' + ')
const doc = (blocks) => `# 文档 ${blocks}\n\n` + Array.from({ length: blocks }, (_, i) => `第 ${i} 段，一些**文字**。\n\n\`\`\`js\nconst value${i} = ${i} // 注释\nreturn value${i}\n\`\`\`\n\n` + (i % 2 ? '' : `$$\n${i % 4 ? 'E = mc^2' : wide}\n$$\n`)).join('\n')
const file = (name, text) => { const path = join(root, name); writeFileSync(path, text); return path }
const first = file('first.md', '# 开始\n\n正文。\n')
const small = file('small.md', doc(4))
const large = file('large.md', doc(40))
const rust = file('rust.md', '# 新语言\n\n```rust\nfn main() { let x = 1; }\n```\n\n' + '一段文字。\n\n'.repeat(20))
const ruby = file('ruby.md', '# 长文\n\n' + Array.from({ length: 30 }, (_, i) => `第 ${i} 段，${'一些文字'.repeat(80)}。\n\n\`\`\`ruby\ndef f${i}; return ${i}; end\n\`\`\`\n`).join('\n'))
// More than 40 code blocks: they are mounted as they come into view.
const sections = file('sections.md', '# 开头\n\n' + Array.from({ length: 45 }, (_, i) => `第 ${i} 段。\n\n\`\`\`js\n${Array.from({ length: 16 }, (_, k) => `const v${k} = ${k}`).join('\n')}\n\`\`\`\n\n## 小节 ${i}\n\n文字。\n`).join('\n'))
const heavy = file('heavy.md', '# 很多代码\n\n' + Array.from({ length: 60 }, (_, i) => `\`\`\`go\nvar v${i} = ${i}\n${'x := 1 // 一些代码\n'.repeat(12)}\`\`\`\n`).join('\n') + '\n结尾\n')
const after = file('after.md', '# 后打开\n\n后打开的正文。\n')
const many = ['a', 'b', 'c', 'd', 'e'].map((name) => file(`${name}.md`, `# ${name}\n\n内容 ${name}\n`))

const app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 9647, appArgs: [first, '--horsemd-input-trace'] })
const evaluate = (source) => app.evaluate(source)
const until = async (source, what) => { for (let i = 0; i < 200; i += 1) { if (await evaluate(source)) return; await sleep(50) } assert.fail(`timed out: ${what}`) }
const editor = `[...document.querySelectorAll('.ProseMirror')].find((node) => node.offsetParent)`
const ready = (text) => `(() => { const pm = ${editor}; return Boolean(pm && pm.dataset.horsemdReady === 'true' && pm.textContent.includes(${JSON.stringify(text)})) })()`
const layouts = async () => Object.fromEntries((await app.send('Performance.getMetrics')).result.metrics.map((m) => [m.name, m.value])).LayoutCount
const openPath = (path) => evaluate(`window.dispatchEvent(new CustomEvent('hm:open-document', { detail: ${JSON.stringify({ path })} }))`)
try {
  await until(ready('正文'), 'first document')
  await app.send('Performance.enable')
  await sleep(1500)

  const opened = {}
  for (const [path, blocks] of [[small, 4], [large, 40]]) {
    const before = await layouts()
    await openPath(path)
    // Nothing is asked of the page here that would lay it out.
    await sleep(3000)
    opened[blocks] = await layouts() - before
    await until(ready(`文档 ${blocks}`), `document with ${blocks} code blocks`)
    const state = await evaluate(`(() => { const pm = ${editor}; return {
      code: pm.querySelectorAll('.milkdown-code-block .cm-editor').length,
      plain: [...pm.querySelectorAll('.cm-content[data-language="javascript"]')].filter((n) => !n.querySelector('.cm-line span[class]')).length,
      wide: pm.querySelectorAll('.katex-display[data-hm-math-overflow="true"]').length,
      fits: pm.querySelectorAll('.katex-display[data-hm-math-overflow="false"]').length,
      wrong: [...pm.querySelectorAll('.preview > .katex-display')].filter((n) => (n.scrollWidth > n.clientWidth + 1) !== (n.dataset.hmMathOverflow === 'true')).length
    } })()`)
    assert.equal(state.plain, 0, `all code is highlighted: ${JSON.stringify(state)}`)
    assert.deepEqual([state.wide, state.fits, state.wrong], [blocks / 4, blocks / 4, 0], `formulas too wide scroll, the others do not: ${JSON.stringify(state)}`)
  }
  console.log(`layouts while opening: ${opened[4]} with 4 code blocks, ${opened[40]} with 40`)
  assert.ok(opened[40] <= 45, `opening 40 code blocks + 20 formulas took ${opened[40]} layouts`)
  console.log('PASS 1 a document with many code blocks and formulas opens with few layouts')

  const spot = await evaluate(`(async () => {
    const content = [...${editor}.querySelectorAll('.cm-content')].filter((n) => n.textContent.includes('value21'))[0]
    content.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 400))
    const line = content.querySelectorAll('.cm-line')[1]; const range = document.createRange(); range.selectNodeContents(line); const box = range.getBoundingClientRect()
    return { x: box.right + 60, y: box.y + box.height / 2 } })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...spot, button: 'left', clickCount: 1 })
  await sleep(300)
  await evaluate(`(() => { const get = Storage.prototype.getItem; window.__sessionReads = 0; Storage.prototype.getItem = function (key) { if (key === 'minimd.session.v1') window.__sessionReads += 1; return get.call(this, key) } })()`)
  for (const text of [' ', '+', ' ', '1']) { await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: text, text, unmodifiedText: text }); await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: text }); await sleep(60) }
  await sleep(600)
  const typed = await evaluate(`globalThis.__hmSourceReprintHarness.serialize(globalThis.__hmSourceReprintHarness.liveDoc())`)
  assert.ok(typed.includes('const value21 = 21 // 注释\nreturn value21 + 1\n```'), 'typed at the end of the clicked code line')
  console.log('PASS 2 a click in a code block never focused before puts the caret there')
  assert.equal(await evaluate('window.__sessionReads'), 0, 'the saved session is not read while typing')
  console.log('PASS 4 the saved session is not read again while typing')

  for (const path of [rust, ruby]) {
    await evaluate(`(() => { window.__frames = []; const look = () => { const pm = ${editor}; const code = pm?.querySelectorAll('.cm-content') || []
      const text = [...code].map((n) => n.textContent).join('')
      if (/fn main|def f0/.test(text)) { const row = [...code].filter((n) => !n.querySelector('.cm-line span[class]')).length; if (window.__frames.at(-1) !== row) window.__frames.push(row) } }
      const tick = () => { const channel = new MessageChannel(); channel.port1.onmessage = look; channel.port2.postMessage(0); if (window.__frames) requestAnimationFrame(tick) }; requestAnimationFrame(tick) })()`)
    await openPath(path)
    await sleep(2500)
    const frames = await evaluate(`(() => { const rows = window.__frames; window.__frames = null; return rows })()`)
    assert.deepEqual(frames, [0], `uncoloured code blocks, frame by frame (${path.split('/').pop()}): ${JSON.stringify(frames)}`)
  }
  console.log('PASS 5 code in a new language is coloured in the first frame that shows it')

  await evaluate(`[...document.querySelectorAll('.activity-bar button, .activity-btn')].find((n) => /大纲|Outline/.test(n.title + n.getAttribute('aria-label')))?.click()`)
  await sleep(500)
  if (!(await evaluate(`Boolean(document.querySelector('.outline-list')?.offsetParent)`))) await evaluate(`[...document.querySelectorAll('.activity-bar button, .activity-btn')].find((n) => /大纲|Outline/.test(n.title + n.getAttribute('aria-label')))?.click()`)
  await openPath(sections)
  await until(ready('小节 44'), 'the document with sections')
  const marked = await evaluate(`(async () => {
    const pm = ${editor}; const scroller = pm.closest('.editor-scroll'); const top = scroller.getBoundingClientRect().top
    const second = pm.querySelector('h2')
    // The first section heading 200 px below the top edge: the title is still the current one.
    for (let i = 0; i < 3; i += 1) { scroller.scrollTop += second.getBoundingClientRect().top - top - 200; await new Promise((r) => setTimeout(r, 120)) }
    await new Promise((r) => setTimeout(r, 900))
    return { below: Math.round(second.getBoundingClientRect().top - top), marked: document.querySelector('.outline-list [class*=active]')?.textContent.trim() }
  })()`)
  assert.ok(marked.below > 100 && marked.below < 400, `the heading is below the top edge: ${JSON.stringify(marked)}`)
  assert.equal(marked.marked, '开头', `the outline marks the section at the top: ${JSON.stringify(marked)}`)
  console.log('PASS 6 scrolled right after opening, the outline marks the right heading')

  const order = await evaluate(`(async () => {
    const open = (path) => window.dispatchEvent(new CustomEvent('hm:open-document', { detail: { path } }))
    const seen = []
    const watch = new MutationObserver((records) => { for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1) { const pm = n.matches('.ProseMirror') ? n : n.querySelector('.ProseMirror'); if (pm) seen.push(pm) } })
    watch.observe(document.body, { childList: true, subtree: true })
    open(${JSON.stringify(heavy)})
    for (let i = 0; i < 400 && !document.querySelector('.tab.active')?.textContent.includes('heavy'); i += 1) await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0) })
    open(${JSON.stringify(after)})
    await new Promise((r) => setTimeout(r, 3500))
    watch.disconnect()
    const first = seen.find((pm) => pm.textContent.includes('很多代码'))
    return { order: seen.map((pm) => pm.querySelector('h1')?.textContent),  waiting: first?.querySelectorAll('.milkdown-code-block-placeholder').length, blocks: first?.querySelectorAll('.milkdown-code-block').length, shown: ${editor}.querySelector('h1').textContent }
  })()`)
  assert.equal(order.shown, '后打开', JSON.stringify(order))
  assert.deepEqual([...new Set(order.order)], ['很多代码', '后打开'], `built in the order they were opened: ${JSON.stringify(order)}`)
  assert.ok(order.blocks === 60 && order.waiting >= 40, `the document with 60 code blocks mounts them as they come into view: ${JSON.stringify(order)}`)
  console.log('PASS 7 two documents opened right after each other: each is built its own way, in order')

  // A saved session with these files, as after a restart (a file deleted in
  // the meantime, and one listed twice).
  const list = [many[0], many[1], join(root, 'missing.md'), many[2], many[0], many[3], many[4]]
  await evaluate(`(() => {
    const set = Storage.prototype.setItem
    const session = { ...JSON.parse(localStorage.getItem('minimd.session.v1') || '{}'), openPaths: ${JSON.stringify(list)}, untitled: [], active: ${JSON.stringify(many[2])}, activePath: ${JSON.stringify(many[2])} }
    set.call(localStorage, 'minimd.session.v1', JSON.stringify(session))
    Storage.prototype.setItem = function (key, value) { if (key !== 'minimd.session.v1') set.call(this, key, value) }
  })()`)
  await app.send('Page.reload')
  await sleep(1500)
  await until(`document.querySelectorAll('.tab').length >= 5`, 'the files of the session')
  await sleep(1000)
  const names = await evaluate(`[...document.querySelectorAll('.tab')].map((tab) => (tab.textContent.match(/[a-z]+\.md/) || [''])[0])`)
  assert.deepEqual(names, ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'], 'the order of the session, each file once, without the missing one')
  for (const name of ['a', 'e', 'c']) {
    await evaluate(`[...document.querySelectorAll('.tab')].find((tab) => tab.textContent.includes('${name}.md')).click()`)
    await until(ready(`内容 ${name}`), `${name}.md shows its own text`)
  }
  console.log('PASS 3 several files opened at once keep their order, each with its own text')
} finally {
  await stopBuiltElectron(app, { removeProfile: true })
}
