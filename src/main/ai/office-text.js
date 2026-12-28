// The text of an Office document for AI 对话 (docs/ai-and-agent-prd.md §5.7),
// each by a library: .docx through mammoth as simple HTML — headings, lists and
// tables stay, and models read it as well as Markdown; .doc through
// word-extractor; tables (Excel, WPS, Numbers) through SheetJS, as the cells
// show their values; slides, OpenDocument text, RTF and EPUB through
// officeparser as Markdown. Pictures are only marked where they stand.
// Runs in a thread of its own (office-reader.js); libraries load on first use.
import { SHEET, WORD } from '../../shared/ai/office-files.js'

const OLD_OFFICE = 0xd0cf11e0
const MAX_ROWS = 20_000 // of each sheet
const failed = (code) => Object.assign(new Error(code), { code })
const codeOf = (error) => failed(/encrypt|password/i.test(`${error?.officeIssue?.code} ${error?.message}`) ? 'locked' : 'unreadable')

async function oldWord(bytes) {
  const { default: WordExtractor } = await import('word-extractor')
  const document = await new WordExtractor().extract(bytes)
  return { text: [document.getBody(), document.getFootnotes(), document.getEndnotes()].map((part) => part.trim()).filter(Boolean).join('\n\n') }
}
async function word(bytes) {
  const { default: mammoth } = await import('mammoth')
  const { value } = await mammoth.convertToHtml({ buffer: bytes }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) })
  return { text: value.replace(/<img[^>]*>/g, '[图片]').replace(/<a id="[^"]*"><\/a>/g, '').replace(/(<t[dh][^>]*>)<p>((?:(?!<\/?p>)[^])*)<\/p>(?=<\/t[dh]>)/g, '$1$2').replace(/<\/(p|h\d|li|ul|ol|tr|table)>/g, '$&\n').trim() }
}

async function sheets(bytes) {
  const XLSX = await import('xlsx')
  // The code pages of old .xls files (Chinese ones: 936).
  XLSX.set_cptable(await import('xlsx/dist/cpexcel.full.mjs'))
  const book = XLSX.read(bytes, { dense: true, sheetStubs: true, sheetRows: MAX_ROWS })
  let cut = false
  const parts = book.SheetNames.map((name, at) => {
    const sheet = book.Sheets[name]
    const rows = sheet['!data'] || []
    if (rows.length >= MAX_ROWS) cut = true
    // Written by a program that calculates nothing (many Agents): the formula.
    for (const row of rows) for (const cell of row || []) if (cell?.t === 'z' && cell.f) Object.assign(cell, { t: 's', v: `=${cell.f}`, w: `=${cell.f}` })
    const text = XLSX.utils.sheet_to_csv(sheet, { FS: '\t', blankrows: false, strip: true }).trim()
    return text && `[工作表：${name}${book.Workbook?.Sheets?.[at]?.Hidden ? '（隐藏）' : ''}]\n${text}`
  }).filter(Boolean)
  return { text: parts.join('\n\n'), sheets: book.SheetNames.length, cut }
}

const MARKDOWN = { fallbackToHtml: { textFormatting: false, alignment: false, anchors: false, tables: false, embeds: false }, dialect: { attributeLists: 'none' } }
async function other(bytes) {
  const { OfficeParser } = await import('officeparser/slim')
  // Attachments: a chart's numbers come with them.
  const document = await OfficeParser.parseOffice(new Uint8Array(bytes), { extractAttachments: true, allowRemoteAssets: false })
  document.metadata = {}
  const { content } = document
  const slides = content[0]?.type === 'slide' && content
  const parts = []
  for (const [at, part] of (slides ? slides.map((slide) => [slide]) : [content]).entries()) {
    document.content = part
    const markdown = await document.to('md', { mdConfig: MARKDOWN })
    const text = String(markdown?.value ?? markdown).replace(/^---\n/, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]').replace(/^(#{1,6} .*?) \{#[^}\n]*\}$/gm, '$1').trim()
    parts.push(slides ? `[第 ${at + 1} 页]\n${text}` : text)
  }
  return { text: parts.join('\n\n'), ...(slides ? { pages: slides.length } : {}) }
}

// → { text, pages (slides), sheets, cut }; throws with code 'locked' |
// 'unreadable' | 'only-pictures'.
export async function officeText(bytes, name) {
  // By its first bytes: a renamed file is common.
  const old = bytes.length > 8 && bytes.readUInt32BE(0) === OLD_OFFICE
  if (old && bytes.includes(Buffer.from('EncryptedPackage', 'utf16le'))) throw failed('locked')
  let read
  try {
    read = await (WORD.test(name) ? (old ? oldWord : word) : SHEET.test(name) ? sheets : other)(bytes)
  } catch (error) { throw codeOf(error) }
  if (read.text.includes('[图片]') && !read.text.replace(/<[^>]*>|\[图片\]|\[第 \d+ 页\]/g, '').trim()) throw failed('only-pictures')
  return read
}
