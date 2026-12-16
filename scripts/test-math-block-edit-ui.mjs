// `$$` math blocks edited in rich mode (Windows trace 2026-10-27: a 公式
// block from the slash menu, then typing → "检测到富文本与源码不一致").
// Crepe's remarkMathBlock rebuilt each math node as a LaTeX `code` node
// without `position`; the source reprint engine then sliced the document at
// `undefined` and printed it twice around the edit. Locked here: typing in a
// new 公式 block (slash menu, arrow keys, like the user) and in a block read
// from the file (LF and CRLF) — no warning, exact source, exact bytes saved,
// the authored `$$` lines untouched.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBuiltElectron, stopBuiltElectron } from './lib/electron-test-app.mjs'
import { pressKey, typeTextLikeUser } from './lib/human-input.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const root = await fs.mkdtemp(join(tmpdir(), 'horsemd-math-edit-'))

async function session(name, content, run) {
  const file = join(root, `${name}.md`)
  await fs.writeFile(file, content)
  const app = await launchBuiltElectron({ profileDir: join(root, `profile-${name}`), port: 9700 + Math.floor(Math.random() * 200), appArgs: [file, '--horsemd-input-trace'] })
  const evaluate = (expression) => app.evaluate(expression)
  try {
    for (let i = 0; i < 80; i += 1) {
      if (await evaluate(`Boolean([...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)?.pmViewDesc)`)) break
      await sleep(150)
    }
    await sleep(600)
    // An older installed build (Windows runs) shows the update card over the
    // document's right side.
    await evaluate(`document.querySelector('.update-toast-close')?.click()`)
    await evaluate(`(() => { window.__toasts = []; const seen = new WeakSet(); new MutationObserver(() => { for (const n of document.querySelectorAll('.hm-toast-msg')) { if (!seen.has(n)) { seen.add(n); window.__toasts.push(n.textContent) } } }).observe(document.body, { childList: true, subtree: true }) })()`)
    const h = {
      app,
      evaluate,
      key: (key, extra = {}) => pressKey(app.send, { key, ...extra }),
      // Real key presses (keyDown with the character): CodeMirror's input
      // handlers (bracket closing) see what a keyboard sends.
      type: async (text, gap = 20) => {
        for (const ch of [...text]) {
          const vk = ch.toUpperCase().charCodeAt(0)
          await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
          await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk })
          await sleep(gap)
        }
      },
      click: async ({ x, y }) => {
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
        await sleep(150)
      },
      endOfText: (text) => evaluate(`((text) => {
        const pm = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
        const walker = document.createTreeWalker(pm, NodeFilter.SHOW_TEXT)
        while (walker.nextNode()) {
          const node = walker.currentNode
          const at = node.nodeValue.indexOf(text)
          if (at < 0) continue
          const range = document.createRange(); range.setStart(node, at + text.length); range.collapse(true)
          const rect = range.getClientRects()[0] || node.parentElement.getBoundingClientRect()
          return { x: Math.round(rect.right + 1), y: Math.round(rect.top + rect.height / 2) }
        }
        return null
      })(${JSON.stringify(text)})`),
      toasts: () => evaluate('window.__toasts.slice()'),
      source: async () => {
        const toggle = () => evaluate(`[...document.querySelectorAll('.status-btn')].find((n) => n.offsetParent && /源码|Source/.test(n.title || ''))?.click()`)
        await toggle()
        let value = null
        for (let i = 0; i < 50 && value == null; i += 1) { await sleep(100); value = await evaluate(`[...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent)?.value ?? null`) }
        await toggle()
        for (let i = 0; i < 50; i += 1) { await sleep(100); if (!(await evaluate(`Boolean([...document.querySelectorAll('textarea.source-editor')].find((n) => n.offsetParent))`))) break }
        return value
      },
      save: async () => {
        await evaluate(`document.querySelector('.hm-save-fab')?.click()`)
        for (let i = 0; i < 80; i += 1) { if (!(await evaluate(`Boolean(document.querySelector('.hm-save-fab'))`))) return; await sleep(100) }
        throw new Error(`${name}: save did not finish: ${JSON.stringify(await evaluate('window.__toasts.slice()'))}`)
      }
    }
    await run(h, file)
  } finally {
    await stopBuiltElectron(app)
  }
}

// Open a math block's code (Crepe shows only the formula by default), put the
// caret at the end of `text` inside it.
async function editMath(h, text) {
  // The block that holds `text` (the first LaTeX block when none does).
  await h.evaluate(`((text) => {
    const latex = [...document.querySelectorAll('.milkdown-code-block')].filter((n) => n.offsetParent && n.querySelector('.language-button')?.textContent.trim() === 'LaTeX')
    const block = latex.find((n) => n.querySelector('.cm-content')?.textContent.includes(text)) || latex[0]
    block.querySelector('.preview-toggle-button').click()
  })(${JSON.stringify(text)})`)
  await sleep(500)
  // In view first: a smaller window (Windows) had the line below the fold,
  // and the click missed the editor.
  await h.evaluate(`((text) => {
    const line = [...document.querySelectorAll('.milkdown-code-block .cm-line')].find((n) => n.offsetParent && n.textContent.includes(text))
    line.scrollIntoView({ block: 'center' })
  })(${JSON.stringify(text)})`)
  await sleep(400)
  const point = await h.evaluate(`((text) => {
    const line = [...document.querySelectorAll('.milkdown-code-block .cm-line')].find((n) => n.offsetParent && n.textContent.includes(text))
    const range = document.createRange(); range.selectNodeContents(line); range.collapse(false)
    const rect = range.getClientRects()[0] || line.getBoundingClientRect()
    return { x: Math.round(rect.right + 1), y: Math.round(rect.top + rect.height / 2) }
  })(${JSON.stringify(text)})`)
  await h.click(point)
}

try {
  // 1. A block read from the file: only its content line changes.
  const lf = '# 公式\n\n段落一。\n\n$$\nx^2\n$$\n\n段落二。\n'
  await session('existing-lf', lf, async (h, file) => {
    await editMath(h, 'x^2')
    await h.type('+1')
    await sleep(1500)
    assert.deepEqual(await h.toasts(), [], 'no warning while typing in a math block from the file')
    const expected = '# 公式\n\n段落一。\n\n$$\nx^2+1\n$$\n\n段落二。\n'
    assert.equal(await h.source(), expected)
    await h.save()
    assert.equal(await fs.readFile(file, 'utf8'), expected, 'saved bytes')
  })

  // 2. CRLF file: the `$$` lines and every other line keep CRLF.
  const crlf = '# 公式\r\n\r\n$$\r\n\\int_0^1 x\\,dx\r\n$$\r\n\r\n尾。\r\n'
  await session('existing-crlf', crlf, async (h, file) => {
    await editMath(h, 'dx')
    await h.type(' + C')
    await sleep(1500)
    assert.deepEqual(await h.toasts(), [], 'no warning in a CRLF file')
    await h.save()
    assert.equal(await fs.readFile(file, 'utf8'), '# 公式\r\n\r\n$$\r\n\\int_0^1 x\\,dx + C\r\n$$\r\n\r\n尾。\r\n', 'saved bytes (CRLF kept)')
  })

  // 3. The user's path: an empty line, "/", arrow keys to 公式, Enter, type.
  const base = '## 测试一下\n\n第一段文字。\n\n```\nabc\n```\n\nlm\n'
  await session('slash', base, async (h, file) => {
    await h.click(await h.endOfText('lm'))
    await h.key('Enter')
    await h.type('/')
    await sleep(900)
    const items = await h.evaluate(`[...document.querySelectorAll('.milkdown-slash-menu li')].map((li) => li.textContent.trim())`)
    const target = items.findIndex((label) => /公式/.test(label))
    assert.ok(target > 0, `公式 in the slash menu: ${items.join(' | ')}`)
    for (let i = 0; i < target; i += 1) { await h.key('ArrowDown'); await sleep(60) }
    assert.match(await h.evaluate(`document.querySelector('.milkdown-slash-menu li.hover')?.textContent || ''`), /公式/)
    await h.key('Enter')
    await sleep(500)
    await h.type('opjpio', 15)
    await sleep(1500)
    assert.deepEqual(await h.toasts(), [], 'no warning after typing in a new 公式 block')
    const expected = base + '\n$$\nopjpio\n$$\n'
    assert.equal(await h.source(), expected)
    await h.save()
    assert.equal(await fs.readFile(file, 'utf8'), expected, 'saved bytes')
  })

  // 4. LaTeX line breaks (user report 2026-10-30): `\\` / a trailing `\` at
  // a line end in a $$ block. The serializer turned them into the two-space
  // hard-break spelling, so a full serialization changed the formula and the
  // sync check paused (富文本与源码不一致). The live document must serialize
  // to a Markdown that parses back to itself, and the bytes are saved as typed.
  const latex = '题目给了两条曲线\n\n$$\nE_1:y^2 = x^3 +a_1 x + b \\pmod {p_1}\n$$\n'
  await session('latex-breaks', latex, async (h, file) => {
    await editMath(h, '{p_1}')
    await h.type('\\\\')
    await h.key('Enter')
    await h.type('E_2')
    await sleep(1500)
    assert.deepEqual(await h.toasts(), [], 'no warning after typing \\\\ in a math block')
    const faithful = await h.evaluate(`(() => { const x = globalThis.__hmSourceReprintHarness; const doc = x.liveDoc(); const md = x.serialize(doc); return { md, same: x.equivalent(md, doc) } })()`)
    assert.ok(faithful.same, `full serialization keeps the formula: ${JSON.stringify(faithful.md)}`)
    assert.match(faithful.md, /\{p_1\}\\\\\nE_2/)
    const expected = '题目给了两条曲线\n\n$$\nE_1:y^2 = x^3 +a_1 x + b \\pmod {p_1}\\\\\nE_2\n$$\n'
    assert.equal(await h.source(), expected)
    await h.save()
    assert.equal(await fs.readFile(file, 'utf8'), expected, 'saved bytes')
  })

  // 5. The user's real case: a NEW (untitled) document — its source is
  // generated from the serialization on every sync, so the formula went
  // through every line pass (hard-break spelling, escape restoration,
  // `<br />` / empty-item clean-up) and `\\` at a line end paused the sync
  // on each keystroke. `$$` + Enter as the user typed it.
  await session('untitled-latex', '占位\n', async (h) => {
    await h.evaluate(`[...document.querySelectorAll('button')].find((n) => /command palette|命令面板/i.test(n.title || n.getAttribute('aria-label') || ''))?.click()`)
    for (let i = 0; i < 40 && !(await h.evaluate(`Boolean(document.querySelector('.palette input'))`)); i += 1) await sleep(100)
    await h.evaluate(`document.querySelector('.palette input').focus()`)
    await h.app.send('Input.insertText', { text: '新建文件' })
    await sleep(250)
    await h.evaluate(`[...document.querySelectorAll('.palette-item')].find((n) => n.querySelector('.pi-title')?.textContent.trim() === '新建文件')?.click()`)
    for (let i = 0; i < 60 && !(await h.evaluate(`/未命名|Untitled/.test(document.querySelector('.tab.active')?.textContent || '')`)); i += 1) await sleep(100)
    await sleep(800)
    const box = await h.evaluate(`(() => { const b = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent).getBoundingClientRect(); return { x: Math.round(b.left + 60), y: Math.round(b.top + 20) } })()`)
    await h.click(box)
    const ins = async (text) => { for (const ch of [...text]) { await h.app.send('Input.insertText', { text: ch }); await sleep(30) } }
    await ins('题目给了两条曲线')
    await h.key('Enter')
    await ins('$$')
    await h.key('Enter')
    await sleep(700)
    assert.ok(await h.evaluate(`Boolean([...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent).querySelector('.milkdown-code-block .cm-content'))`), '$$ + Enter made a 公式 block')
    await ins('E_1:y^2 = x^3 + b')
    await sleep(800)
    await ins('\\\\')
    await sleep(1200)
    await h.key('Enter')
    await ins(' <br /> - d \\{a\\}')
    await sleep(1500)
    const fails = await h.evaluate('(globalThis.__hmSourceIntegrityTrace || []).filter((e) => e.ok === false).map((e) => e.preservationReason)')
    assert.deepEqual(await h.toasts(), [], 'no warning typing \\\\ + Enter in a new document')
    assert.deepEqual(fails, [], `no failed sync check: ${fails}`)
    const live = await h.evaluate('globalThis.__hmSourceReprintHarness.liveSource()')
    assert.ok(live.includes('$$\nE_1:y^2 = x^3 + b\\\\\n <br /> - d \\{a\\}\n$$'), `formula kept in the generated source: ${JSON.stringify(live)}`)
  })

  // 6. A line that is exactly `$$…$$` (mobile review 2026-11-14, the
  // welcome tour): opening the file rewrote it to the three-line form
  // before parsing, so after one click the next sync printed the block
  // again and the document turned dirty with no edit. The parse makes it a
  // math block itself now: a click + source switch changes nothing.
  const oneLine = '段落一。\n\n$$\\int_{0}^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$$\n\n段落二。\n'
  await session('one-line-click', oneLine, async (h, file) => {
    assert.equal(await h.evaluate(`[...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent).querySelectorAll('.milkdown-code-block').length`), 1, 'the $$…$$ line is a math block')
    await h.click(await h.endOfText('段落一'))
    await sleep(800)
    assert.equal(await h.source(), oneLine, 'a click does not rewrite the formula line')
    assert.equal(await h.evaluate(`Boolean(document.querySelector('.tab.active .tab-close.dirty'))`), false, 'not dirty')
    assert.deepEqual(await h.toasts(), [])
    assert.equal(await fs.readFile(file, 'utf8'), oneLine)
  })

  // 7. Editing that formula keeps its one-line spelling; only the formula
  // between the `$$` changes.
  await session('one-line-edit', 'a\n\n$$x^2$$\n\nb\n', async (h, file) => {
    await editMath(h, 'x^2')
    await h.type('+1')
    await sleep(1500)
    assert.deepEqual(await h.toasts(), [], 'no warning while typing in a one-line formula')
    assert.equal(await h.source(), 'a\n\n$$x^2+1$$\n\nb\n')
    await h.save()
    assert.equal(await fs.readFile(file, 'utf8'), 'a\n\n$$x^2+1$$\n\nb\n', 'saved bytes')
  })

  // 8. #191: the formula starts on the opening `$$` line and ends on the
  // closing one (`$$\begin{aligned}` … `\end{aligned}$$`, the issue's two
  // formulas). It was a KaTeX error (the opening line was thrown away) and
  // the block ran on to the end of the document. Now: two formulas drawn,
  // the text after them is text, a click changes nothing.
  const issue191 = [
    '# 推导',
    '',
    '$$\\begin{aligned}',
    '\\sum_{i=1}^n \\sum_{j=i}^n R(i, j)',
    '&= \\sum_{i=1}^n \\sum_{j=i}^n (i - 1) + \\sum_{j=1}^n j(n - j) \\\\',
    '&= 2 \\sum_{k=1}^{n-1} k(n - k) \\\\',
    '\\end{aligned}$$',
    '',
    '矩阵：',
    '',
    '$$r_{ij} = \\begin{pmatrix}',
    '1 & 2 & 5/2 & 6 \\\\',
    '1/2 & 1 & 3/2 & 3 \\\\',
    '\\end{pmatrix}$$',
    '',
    '## 后半篇',
    '',
    '$$5 块钱的东西',
    '这一行不是公式。',
    '',
    '尾段。',
    ''
  ].join('\n')
  const blocks = (h) => h.evaluate(`(() => {
    const pm = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
    return {
      math: [...pm.querySelectorAll('.milkdown-code-block')].map((b) => ({
        katex: Boolean(b.querySelector('.preview .katex')),
        error: b.querySelector('.katex-error')?.dataset.hmMathError || b.querySelector('.katex-error')?.getAttribute('title') || null
      })),
      blocks: [...pm.children].map((n) => n.tagName.toLowerCase() + (n.classList.contains('milkdown-code-block') ? '.math' : '') + ':' + n.textContent.trim().slice(0, 12))
    }
  })()`)
  await session('issue-191-open', issue191, async (h, file) => {
    await sleep(800)
    const seen = await blocks(h)
    assert.deepEqual(seen.math, [{ katex: true, error: null }, { katex: true, error: null }], `two formulas drawn, no KaTeX error: ${JSON.stringify(seen)}`)
    assert.ok(seen.blocks.some((b) => b.startsWith('h2:后半篇')), `the heading after the formulas is a heading: ${JSON.stringify(seen.blocks)}`)
    assert.ok(seen.blocks.some((b) => b.startsWith('p:$$5 块钱的东西')), `an unclosed $$ line is text: ${JSON.stringify(seen.blocks)}`)
    assert.ok(seen.blocks.some((b) => b.startsWith('p:尾段')), 'nothing swallowed')
    await h.click(await h.endOfText('矩阵'))
    await sleep(800)
    assert.equal(await h.source(), issue191, 'a click does not rewrite the formulas')
    assert.equal(await h.evaluate(`Boolean(document.querySelector('.tab.active .tab-close.dirty'))`), false, 'not dirty')
    assert.deepEqual(await h.toasts(), [])
    assert.equal(await fs.readFile(file, 'utf8'), issue191)
  })

  // 9. Editing such a formula keeps its spelling: a line typed in the
  // middle, then text added on the closing line.
  await session('issue-191-edit', issue191, async (h, file) => {
    await editMath(h, '1/2 & 1 & 3/2 & 3')
    await h.key('Enter')
    // (No `&` / `.`: this helper sends a character's code as the key code,
    // and 38 / 46 are ↑ / Delete.)
    await h.type('x + y \\\\')
    await sleep(1500)
    assert.deepEqual(await h.toasts(), [], 'no warning while typing in the formula')
    const expected = issue191.replace('1/2 & 1 & 3/2 & 3 \\\\\n', '1/2 & 1 & 3/2 & 3 \\\\\nx + y \\\\\n')
    assert.equal(await h.source(), expected, 'only the typed line is new; `$$r_{ij}` and `\\end{pmatrix}$$` stay')
    await h.save()
    assert.equal(await fs.readFile(file, 'utf8'), expected, 'saved bytes')
    assert.deepEqual((await blocks(h)).math.map((m) => m.error), [null, null], 'still drawn')
  })

  // 10. Two inline formulas side by side (Windows fuzz 2026-12-15, footnote
  // fixture seed 305; 0.14.15 too): a formula typed right after another one
  // is written `$x^2$$y$`, which remark-math read back as ONE formula
  // (`x^2$$y`), so the save paused. lib/math-text.js reads two, as Pandoc
  // and TeX do. Real typing, saved bytes, a cold reopen; LF and CRLF.
  const formulas = (h) => h.evaluate(`(() => {
    const out = []
    globalThis.__hmSourceReprintHarness.liveDoc().firstChild.forEach((n) => out.push(n.type.name === 'math_inline' ? '$' + n.attrs.value : n.text))
    return out
  })()`)
  for (const eol of ['\n', '\r\n']) {
    const name = `inline-side-by-side-${eol.length}`
    const content = `第一$x^2$项 first${eol}${eol}尾段${eol}`
    const expected = `第一$x^2$$y$项 first${eol}${eol}尾段${eol}`
    await session(name, content, async (h, file) => {
      // Caret right after the formula: the left half of 项.
      const at = await h.evaluate(`(() => {
        const pm = [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent)
        const walker = document.createTreeWalker(pm, NodeFilter.SHOW_TEXT)
        while (walker.nextNode()) {
          const node = walker.currentNode
          const i = node.nodeValue.indexOf('项 first')
          if (i < 0) continue
          const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1)
          const rect = range.getBoundingClientRect()
          return { x: Math.round(rect.left + 2), y: Math.round(rect.top + rect.height / 2) }
        }
        return null
      })()`)
      await h.click(at)
      await typeTextLikeUser(h.app.send, '$y$')
      await sleep(1500)
      assert.deepEqual(await formulas(h), ['第一', '$x^2', '$y', '项 first'], `${name}: two formulas in the editor`)
      assert.deepEqual(await h.toasts(), [], `${name}: no warning`)
      // A textarea's value has LF line endings; the saved bytes keep CRLF.
      assert.equal(await h.source(), expected.replace(/\r\n/g, '\n'), `${name}: source`)
      await h.save()
      assert.equal(await fs.readFile(file, 'utf8'), expected, `${name}: saved bytes`)
    })
    await session(`${name}-reopen`, expected, async (h, file) => {
      assert.deepEqual(await formulas(h), ['第一', '$x^2', '$y', '项 first'], `${name}: the reopened file holds two formulas`)
      await h.click(await h.endOfText('尾段'))
      await typeTextLikeUser(h.app.send, '。')
      await sleep(1200)
      assert.deepEqual(await h.toasts(), [], `${name}: an edit after reopening saves`)
      await h.save()
      assert.equal(await fs.readFile(file, 'utf8'), expected.replace(`尾段${eol}`, `尾段。${eol}`), `${name}: bytes after reopening`)
    })
  }

  console.log('PASS math block edit UI: #191 $$\\begin{…} … \\end{…}$$ drawn, nothing after it swallowed, an unclosed $$ line stays text, editing keeps the spelling; one-line $$…$$ stays as written (click, edit);  a new document\'s formula keeps \\\\ / <br /> / \\{ (no warning, no failed check); LaTeX \\\\ line breaks survive a full serialization;  typing in a slash-menu 公式 block and in $$ blocks from LF / CRLF files keeps the source exact, no mismatch warning; a formula typed right after another one saves as $x^2$$y$ and reopens as two')
} finally {
  await fs.rm(root, { recursive: true, force: true })
}
