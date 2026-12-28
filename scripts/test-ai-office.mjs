// Office documents and text files of any kind for AI 对话 (main/ai/office-*.js,
// attachments.js): every format's words, what cannot be read is said by a code,
// and reading does not hold up the process that asks.
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as XLSX from 'xlsx'
import * as codepages from 'xlsx/dist/cpexcel.full.mjs'
import numbersTemplate from 'xlsx/dist/xlsx.zahl.mjs'
import { collectAttachments } from '../src/main/ai/attachments.js'

XLSX.set_cptable(codepages)
const fixtures = resolve('scripts/fixtures/ai-files')
const root = await mkdtemp(join(tmpdir(), 'horsemd-office-'))
const read = async (path, options) => (await collectAttachments([{ path }], { markdownPattern: /\.md$/i, ...options }))[0]
const textOf = async (path) => { const item = await read(path); assert.equal(item.error, undefined, path); return item.files[0].text }
const make = async (name, content) => { const path = join(root, name); await writeFile(path, content); return path }
try {
  // 1. Tables: dates, amounts and per cents as the cells show them, a code
  // with its zeros, a formula without a result, line breaks in a cell.
  for (const kind of ['xlsx', 'xls', 'ods']) {
    const item = await read(join(fixtures, `budget.${kind}`))
    const { text, about } = item.files[0]
    assert.match(text, /^\[工作表：一季度\]\n日期\t项目\t金额\t占比\t备注\n2026-01-05\t房租\t12,000\.00\t25%\t"含物业\n两个月"\n2026-02-10\t设备\t35999\.5\t75%\ta \| b\n合计\t\t/, kind)
    assert.match(text, kind === 'xlsx' ? /合计\t\t=SUM\(C2:C3\)/ : /合计\t\t47999\.5/, kind)
    assert.match(text, /\[工作表：人员\]\n姓名\t工号\n张三\t00123/, kind)
    assert.match(text, kind === 'ods' ? /\[工作表：隐藏的/ : /\[工作表：隐藏的（隐藏）\]\n密/, kind)
    assert.ok(!text.includes('空表'), 'an empty sheet')
    assert.equal(item.sheets, 4)
    assert.match(about, /4 个工作表/)
  }
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['城市', '人数'], ['重庆', 12]]), '客户')
  assert.match(await textOf(await make('苹果.numbers', XLSX.write(book, { type: 'buffer', bookType: 'numbers', numbers: numbersTemplate }))), /城市\t人数\n重庆\t12/)
  // By hand (nothing here writes one): BOF, code page 936, one cell 城市, EOF.
  const record = (type, ...body) => [type, 0, body.length, 0, ...body]
  const old = Buffer.from([...record(0x09, 2, 0, 0x10, 0), ...record(0x42, 0xa8, 3), ...record(0x04, 0, 0, 0, 0, 0, 0, 0, 4, 0xb3, 0xc7, 0xca, 0xd0), ...record(0x0a)])
  assert.match(await textOf(await make('老的.xls', old)), /\n城市$/, 'code page 936')
  assert.match(await textOf(await make('导出.xls', '<html><meta charset="utf-8"><table><tr><td>单号</td><td>7</td></tr></table></html>')), /单号\t7/, 'a web page called .xls')

  // 2. Slides: in the order they are shown, tables, a chart's numbers, notes,
  // grouped text, where a picture stands.
  for (const kind of ['pptx', 'odp']) {
    const item = await read(join(fixtures, `launch.${kind}`))
    const { text, about } = item.files[0]
    assert.match(text, /^\[第 1 页\]\n# 新品发布\n\n2026 年计划\n\n\[第 2 页\]\n# 对比\n\n\| 型号 \| 价格 \|\n[^\n]+\n\| 甲 \| 1,999 \|\n\n\[第 3 页\]\n# 三个重点\n[^]*价格 & 渠道[^]*线上优先[^]*这里要慢点讲/, kind)
    assert.match(text, /\[第 5 页\][^]*\[图片\][^]*组合里的文字|\[第 5 页\][^]*组合里的文字[^]*\[图片\]/, kind)
    if (kind === 'pptx') assert.match(text, /\[第 4 页\]\n# 销量\n\n\|  \| 线上 \|\n\| --- \| --- \|\n\| 一月 \| 120 \|\n\| 二月 \| 180 \|/)
    assert.ok(!/base64|\{#|created:/.test(text), text)
    assert.equal(item.pages, 5)
    assert.match(about, /共 5 页/)
  }

  // 3. Text documents.
  for (const kind of ['docx', 'doc', 'odt', 'rtf', 'epub']) {
    const text = await textOf(join(fixtures, `contract.${kind}`))
    for (const part of ['第一章 总则', '经协商', '首付 30%', '80,000', '这是脚注内容']) assert.ok(text.includes(part), `${kind}: ${part}`)
    assert.ok(!/base64|\{#/.test(text), kind)
  }

  // 4. What cannot be read says why.
  await cp(join(fixtures, 'contract.docx'), join(root, '改名.doc'))
  assert.match(await textOf(join(root, '改名.doc')), /第一章 总则/, 'by its bytes')
  const why = async (path) => (await read(path)).error
  assert.equal(await why(join(fixtures, 'locked.xlsx')), 'locked')
  assert.equal(await why(join(fixtures, 'only-pictures.pptx')), 'only-pictures')
  for (const name of ['坏的.pptx', '坏的.docx', '坏的.odt', '坏的.epub']) assert.equal(await why(await make(name, 'no such file')), 'unreadable', name)
  assert.equal(await why(await make('断的.xlsx', (await readFile(join(fixtures, 'budget.xlsx'))).subarray(0, 3000))), 'unreadable')
  for (const name of ['老.ppt', '演讲.key', '稿.pages']) assert.equal(await why(await make(name, '\xd0\xcf')), 'resave', name)
  assert.equal(await why(await make('片.mp4', Buffer.alloc(5 * 1024 * 1024))), 'not-text', 'a film is not "too large"')
  assert.equal(await why(await make('长.log', 'a'.repeat(5 * 1024 * 1024))), 'too-big')
  assert.equal(await why(join(root, '没有.xlsx')), 'missing')

  // 5. Text of any name and encoding.
  const gbk = Buffer.from([0xb3, 0xc7, 0xca, 0xd0, 0x2c, 0x31, 0x32, 0x0d, 0x0a]) // 城市,12
  assert.equal(await textOf(await make('中文表.csv', gbk)), '城市,12\r\n')
  assert.equal(await textOf(await make('记事本.txt', Buffer.from('\uFEFF你好', 'utf16le'))), '你好')
  assert.equal(await textOf(await make('Dockerfile', 'FROM node')), 'FROM node')
  assert.equal(await textOf(await make('组件.vue', '\uFEFF<template>好</template>')), '<template>好</template>')

  // 6. A large table: only its first rows, said so, and this process goes on.
  const many = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(many, XLSX.utils.aoa_to_sheet(Array.from({ length: 60_000 }, (_, i) => [i, `订单${i}`, `客户${i % 977}`, i * 3.14, '已发货'])), '订单')
  const large = await make('大表.xlsx', XLSX.write(many, { type: 'buffer', bookType: 'xlsx', compression: true }))
  let last = performance.now()
  let longest = 0
  const beat = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now }, 5)
  const started = performance.now()
  const some = await read(large, { budget: 10_000_000 })
  const ms = performance.now() - started
  clearInterval(beat)
  assert.equal(some.complete, false)
  assert.ok(some.files[0].text.includes('订单19000\t') && !some.files[0].text.includes('订单25000\t'))
  assert.ok(longest < Math.max(120, ms / 3), `held up ${Math.round(longest)} of ${Math.round(ms)} ms`)
  const again = performance.now()
  await read(large, { budget: 10_000_000 })
  assert.ok(performance.now() - again < 100, 'kept')
  console.log(`large table: ${Math.round(ms)} ms, held up ${Math.round(longest)} ms`)
} finally { await rm(root, { recursive: true, force: true }) }
console.log('ai office: ok')
