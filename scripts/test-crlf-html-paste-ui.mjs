// #203 (Windows): a comment of several lines pasted into a list of a CRLF
// file raised the rich/source mismatch warning and nothing was saved any
// more. The clipboard has `\n`, the file `\r\n`, and an html node kept the
// line endings it was read with. They are the file's format, not content:
// the pasted block is written with the file's own line endings, and HTML the
// file already had keeps its bytes.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { open, sleep } from './lib/probe-session.mjs'

const comment = '<!-- tree:start -->\n<!-- tree:config\nhidden = [\n    ".gitignore", "a.yml",\n]\n-->\n```sh\n./\n└── README.md\n```\n\n<!-- tree:end -->'
const div = '<div align="center">\n  <b>粗</b>\n  文字\n</div>'
const doc = `# t\n\n${div}\n\n1. 一\n\n    - 甲\n    - 乙\n\n2. 二\n\n尾段\n`
let port = 9560
for (const eol of ['\n', '\r\n']) {
  for (const [name, text] of Object.entries({ comment })) {
    for (const place of ['end of an item', 'an empty item', 'an empty line']) {
      const label = `${name} in ${place}, ${eol === '\n' ? 'LF' : 'CRLF'}`
      const s = await open('crlf-html', doc.replaceAll('\n', eol), port++)
      try {
        await s.clickText(place === 'an empty line' ? '尾段' : '乙')
        if (place !== 'end of an item') { await s.key('Enter'); await sleep(150) }
        await s.app.evaluate(`(() => { const data = new DataTransfer(); data.setData('text/plain', ${JSON.stringify(text.replaceAll('\n', eol))}); [...document.querySelectorAll('.ProseMirror')].find((n) => n.offsetParent).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })) })()`)
        await sleep(900)
        // Typing goes on, and still reaches the source.
        await s.clickText('二')
        await s.type('后')
        await sleep(900)
        assert.deepEqual(await s.toasts(), [], label)
        await s.app.evaluate(`document.querySelector('.hm-save-fab')?.click()`)
        let saved = ''
        for (let i = 0; i < 60 && !saved.includes('二后'); i += 1) { await sleep(60); saved = await readFile(s.file, 'utf8') }
        assert.ok(saved.includes('二后'), `${label}: saved`)
        if (eol === '\r\n') assert.ok(!/[^\r]\n/.test(saved), `${label}: one kind of line ending ${JSON.stringify(saved)}`)
        else assert.ok(!saved.includes('\r'), label)
        const lf = saved.replaceAll('\r\n', '\n')
        assert.ok(lf.startsWith(`# t\n\n${div}\n\n1. 一\n`), `${label}: the HTML the file had ${JSON.stringify(lf)}`)
        const bare = (value) => value.split('\n').map((line) => line.trim()).filter(Boolean).join('\n')
        assert.ok(bare(lf.slice(lf.indexOf('1. 一'))).replace(/^(- )+</m, '<').includes(bare(text)), `${label}: all of the pasted text ${JSON.stringify(lf)}`)
      } finally { await s.close() }
    }
  }
}
console.log('PASS HTML of several lines pasted into LF and CRLF files: no warning, saved whole, one kind of line ending')
