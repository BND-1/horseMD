// Front matter (`---` … `---`) is front matter only as the first thing in a
// file. A piece of Markdown that starts with such a block and goes anywhere else
// reads as a divider and the lines under it.

export const FRONTMATTER = 'frontmatter'

export const hasFrontmatter = (doc) => doc?.firstChild?.type.name === FRONTMATTER

// The end of the front matter: nothing goes above it. 0 without one.
export const frontmatterEnd = (doc) => (hasFrontmatter(doc) ? doc.firstChild.nodeSize : 0)

// `parse` a piece that does not stand at the top of its document.
export function parseBelowTop(parse, text) {
  const doc = parse(text)
  if (!hasFrontmatter(doc)) return doc
  const read = parse(`x\n\n${text}`)
  return read.type.create(read.attrs, read.content.cut(read.content.firstChild.nodeSize))
}
