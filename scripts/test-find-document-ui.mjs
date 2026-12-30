// Find in rich mode looks in the document, not in the page (user report
// 2026-12-30: "Python" in line 270 of a code block was found in source mode
// only — a long code block draws the lines in view). Every kind of place a
// word can stand in; the hits are the source mode's, in view and marked; what
// is no text of the document (buttons, line numbers) is not found; replacing
// writes only the matches; the count follows the typing.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'
import { sleep } from './lib/cdp.mjs'

const code = Array.from({ length: 400 }, (_, i) => (i === 270 ? '    event.events = EPOLLIN;   /* Pythonic note */' : i === 390 ? `    ${'long '.repeat(60)}wideword();` : `    call_${i}(fd, ${i});`))
const lines = [
  '---', 'title: yamlword', '---', '',
  '# Find', '', 'A **bold**word and [li*nk*ed](https://a.b/hidden) `co`de.', '', 'soft one', 'soft two', '',
  '- item listword', '  1. deeper listword', '', '> quoteword', '', '| a | b |', '| --- | --- |', '| cellword | x **ce**llword |', '',
  ...Array.from({ length: 40 }, (_, i) => [`Paragraph ${i}.`, '']).flat(),
  '```c', ...code, '```', '',
  'Inline $\\alpha + mathword$ and <kbd>keyword1</kbd> <b class="x">tagword</b>.', '', '$$', '\\frac{blockmath}{2}', '$$', '',
  '```mermaid', 'flowchart LR', '  A[diagramword] --> B[other]', '```', '',
  '<div align="center">htmlword</div>', '', 'Note[^n1].', '', '[^n1]: footword', '',
  '## Folded', '', 'foldword', '', '## Last', '', 'lastword end', ''
]
const mod = process.platform === 'darwin' ? 4 : 2
const only = process.env.EOL
for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  if (only && only !== name) continue
  const root = await mkdtemp(join(tmpdir(), 'horsemd-find-document-'))
  const file = join(root, 'doc.md')
  const source = lines.join(eol)
  await writeFile(file, source)
  const app = await launchBuiltElectron({ profileDir: join(root, 'profile'), port: 29690 + process.pid % 40, appArgs: [file, '--horsemd-input-trace'] })
  const js = (text) => app.evaluate(text)
  const send = app.send.bind(app)
  const until = async (text, what, tries = 100) => { for (let i = 0; i < tries; i += 1) { if (await js(`Boolean(${text})`)) return; await sleep(60) } throw new Error(`${name}: ${what}`) }
  const pm = `[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)`
  const set = (at, text) => js(`(() => { const n = document.querySelectorAll('.findbar input')[${at}]; n.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(n, ${JSON.stringify(text)}); n.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  const count = () => js(`document.querySelector('.findbar-count').textContent`)
  // What is marked as the current match: its words, and whether it can be seen.
  const current = () => js(`(() => {
    const page = (${pm}).closest('.editor-scroll').getBoundingClientRect()
    const seen = (b) => b && b.height > 0 && b.top >= page.top && b.bottom <= page.bottom && b.left < page.right
    const text = [...(CSS.highlights.get('hm-find-current') || [])][0]
    if (text) return { how: 'text', text: text.toString(), seen: seen(text.getBoundingClientRect()) }
    const codes = [...document.querySelectorAll('.hm-find-mark.current')]
    if (codes.length) {
      const box = codes[0].closest('.cm-scroller').getBoundingClientRect(), b = codes[0].getBoundingClientRect()
      return { how: 'code', text: codes.map((n) => n.textContent).join(''), seen: seen(b) && b.left >= box.left && b.right <= box.right + 1 }
    }
    const frame = document.querySelector('.hm-find-frame.current')
    return frame && { how: 'frame', text: '', seen: seen(frame.getBoundingClientRect()) }
  })()`)
  const search = async (word, total, how, text = word) => {
    await set(0, word)
    const at = `document.querySelector('.findbar-count').textContent`
    await until(`${at} === '${total ? 1 : 0}/${total}'`, `${word}: expected ${total}`).catch(async (error) => { throw new Error(`${error.message}, got ${await count()}`) })
    if (!total) return
    let now
    for (let i = 0; i < 25; i += 1) { now = await current(); if (now?.seen) break; await sleep(60) }
    assert.deepEqual(now, { how, text: how === 'frame' ? '' : text, seen: true }, `${name}: ${word}`)
  }
  try {
    await until(`(${pm})?.textContent.includes('lastword') && document.querySelectorAll('.cm-editor').length > 1`, 'no document')
    await sleep(600)
    await js(`(${pm}).focus()`)
    await pressKey(send, { key: 'f', code: 'KeyF', modifiers: mod })
    await until(`document.querySelector('.findbar input')`, 'no find bar')

    // 1. The report, from the top of the document and back.
    await search('pythonic', 1, 'code', 'Pythonic')
    await search('Find', 1, 'text')
    // 2. Every place.
    await search('boldword', 1, 'text')
    await search('linked', 1, 'text')
    await search('code', 1, 'text')
    await search('listword', 2, 'text')
    await search('quoteword', 1, 'text')
    await search('cellword', 2, 'text')
    await search('events = EPOLLIN', 1, 'code')
    await search('wideword', 1, 'code')
    await search('mathword', 1, 'frame')
    await search('blockmath', 1, 'frame')
    await search('diagramword', 1, 'frame')
    await search('keyword1', 1, 'text')
    await search('tagword', 1, 'text')
    await search('htmlword', 1, 'text')
    await search('footword', 1, 'text')
    await search('yamlword', 1, 'text')
    await search('call_', 398, 'code')
    // 3. What is not the document's: buttons, languages, line numbers.
    await search('复制', 0)
    await search('折叠', 0)
    // 4. A word in a folded section opens it.
    await js(`(() => { const h = [...(${pm}).querySelectorAll('h2')].find((n) => n.textContent === 'Folded'); h.dispatchEvent(new CustomEvent('hm-heading-fold', { bubbles: true, detail: { action: 'toggle' } })) })()`)
    await search('foldword', 1, 'text')
    // 5. Next / previous go round, from code into text and back; all are marked.
    await search('note', 2, 'code')
    await js(`document.querySelectorAll('.findbar button')[1].click()`)
    assert.deepEqual([await count(), (await current()).how, (await current()).text], ['2/2', 'text', 'Note'])
    await js(`document.querySelectorAll('.findbar button')[1].click()`)
    await until(`document.querySelector('.hm-find-mark.current')?.textContent === 'note'`, 'back in the code')
    await search('Paragraph', 40, 'text')
    await until(`CSS.highlights.get('hm-find').size === 40`, 'not every match is marked')
    // … and a folded block of code shows the line in its small window.
    await js(`[...document.querySelectorAll('.hm-code-fold-button')].find((n) => n.closest('.hm-code-foldable')).click()`)
    await until(`document.querySelector('.hm-code-folded')`, 'the code did not fold')
    await search('Pythonic', 1, 'code')
    assert.equal(await js(`(() => { const w = document.querySelector('.hm-code-folded .codemirror-host').getBoundingClientRect(), b = document.querySelector('.hm-find-mark.current').getBoundingClientRect(); return b.top >= w.top && b.bottom <= w.bottom })()`), true, 'outside the small window')
    await js(`document.querySelector('.hm-code-folded .hm-code-fold-button').click()`)
    await search('end', 1, 'text')
    // 6. Nothing was changed by looking.
    assert.equal(await js(`Boolean(document.querySelector('.tab.active.dirty, .tab.active .tab-dirty'))`), false, 'searching made the file dirty')

    // 7. The count follows the text while the bar is open.
    await search('lastword', 1, 'text')
    const place = await js(`(() => { const p = [...(${pm}).querySelectorAll('p')].at(-1).getBoundingClientRect(); return { x: p.left + 4, y: p.top + p.height / 2 } })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...place, button: 'left', clickCount: 1 })
    await pressKey(send, { key: 'End', code: 'End' })
    await typeTextLikeUser(send, ' lastword')
    await until(`document.querySelector('.findbar-count').textContent.endsWith('/2')`, 'the typed one was not counted')

    // 8. Replace: one in the code, then all of a word across formatting,
    // a formula, a diagram. Only these places change in the file.
    const press = (words) => js(`[...document.querySelectorAll('.findbar-textbtn')].at(${words}).click()`)
    const put = async (word, total, text, button) => {
      await set(0, word); await until(`document.querySelector('.findbar-count').textContent.endsWith('/${total}')`, `${word} before replacing`)
      await set(1, text); await press(button)
      await until(`document.querySelector('.findbar-count').textContent.endsWith('/${button === 0 ? total - 1 : 0}')`, `${word} was not replaced`)
    }
    await put('Pythonic', 1, 'Rusty', 0)
    await put('cellword', 2, 'zelle', 1)
    await put('mathword', 1, 'y', 1)
    await put('blockmath', 1, 'z', 1)
    await put('diagramword', 1, 'Start', 1)
    await put('listword', 2, 'punkt', 0)
    await until(`document.querySelector('.hm-save-fab')`, 'nothing to save')
    await js(`document.querySelector('.hm-save-fab').click()`)
    const want = source.replace('Pythonic', 'Rusty').replace('| cellword | x **ce**llword |', '| zelle | x **zelle** |').replace('mathword', 'y').replace('blockmath', 'z')
      .replace('diagramword', 'Start').replace('item listword', 'item punkt').replace('lastword end', 'lastword end lastword')
    let saved
    for (let i = 0; i < 60; i += 1) { saved = await readFile(file, 'utf8'); if (saved === want) break; await sleep(100) }
    assert.equal(saved, want, `${name}: only the matches change`)
    await pressKey(send, { key: 'Escape', code: 'Escape' })
    console.log(`ok   ${name}`)
  } catch (error) {
    if (process.env.SHOT) await writeFile(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64'))
    throw error
  } finally {
    await stopBuiltElectron(app)
    await rm(root, { recursive: true, force: true })
  }
}
console.log('PASS find in the document: code out of view, words across formatting, formulas, diagrams, tables, folds; replaced in place')
