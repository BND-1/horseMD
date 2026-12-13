import assert from 'node:assert/strict'
import { settleEditorMarkdown } from '../src/renderer/src/lib/editor-flush-settle.js'

let calls = 0
const settled = await settleEditorMarkdown(() => {
  calls += 1
  return calls < 3 ? null : 'safe source\n'
}, { delays: [0, 0, 0] })

assert.equal(settled, 'safe source\n')
assert.equal(
  calls,
  4,
  'the durability boundary must retry a transient failure and continue observing every configured settle delay'
)

calls = 0
const blocked = await settleEditorMarkdown(() => {
  calls += 1
  return null
}, { delays: [0, 0] })

assert.equal(blocked, null)
assert.equal(calls, 3, 'a persistent ambiguity must remain fail closed after bounded retries')

let received = null
const receive = (options) => { received = options; return 'ok' }
await settleEditorMarkdown(receive, { force: true, delays: [] })
assert.deepEqual(received, { force: true, settle: false })
await settleEditorMarkdown(receive, { settle: true, delays: [0] })
assert.deepEqual(received, { force: false, settle: true }, 'the switch to source converts the pair the caret is in')

console.log('PASS editor flush settle: transient mappings retry; persistent ambiguity stays fail closed')
