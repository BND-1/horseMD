// The text of a Word document for AI 对话 (docs/ai-and-agent-prd.md §5.7).
// .docx goes through mammoth as simple HTML — headings, lists and tables stay,
// and models read it as well as Markdown; .doc through word-extractor as plain
// text. Pictures are only marked where they stand. Loaded on first use.
export const isWord = (name) => /\.(docx?|docm)$/i.test(String(name || ''))
const OLD_WORD = 0xd0cf11e0
const failed = (code) => Object.assign(new Error(code), { code })

// → { text, pictures }; throws with code 'locked' | 'unreadable'.
export async function wordText(bytes) {
  // By its first bytes: a renamed file is common.
  if (bytes.length > 8 && bytes.readUInt32BE(0) === OLD_WORD) {
    if (bytes.includes(Buffer.from('EncryptedPackage', 'utf16le'))) throw failed('locked')
    const { default: WordExtractor } = await import('word-extractor')
    try {
      const document = await new WordExtractor().extract(bytes)
      const text = [document.getBody(), document.getFootnotes(), document.getEndnotes()].map((part) => part.trim()).filter(Boolean).join('\n\n')
      return { text, pictures: 0 }
    } catch (error) { throw failed(/encrypt|password/i.test(error?.message) ? 'locked' : 'unreadable') }
  }
  const { default: mammoth } = await import('mammoth')
  let pictures = 0
  try {
    const { value } = await mammoth.convertToHtml({ buffer: bytes }, { convertImage: mammoth.images.imgElement(async () => { pictures += 1; return { src: '' } }) })
    return { text: value.replace(/<img[^>]*>/g, '[图片]').replace(/<a id="[^"]*"><\/a>/g, '').replace(/(<t[dh][^>]*>)<p>((?:(?!<\/?p>)[^])*)<\/p>(?=<\/t[dh]>)/g, '$1$2').replace(/<\/(p|h\d|li|ul|ol|tr|table)>/g, '$&\n').trim(), pictures }
  } catch { throw failed('unreadable') }
}
