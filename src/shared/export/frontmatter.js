// The export snapshot turns the YAML front matter card into
// <section class="hm-frontmatter-export"> (editor-pdf-content.js). Exports
// show it by default (the editor shows it too); includeFrontmatter: false
// leaves it out of the document entirely.
const FRONTMATTER_SECTION = /<section class="hm-frontmatter-export"[^>]*>[\s\S]*?<\/section>/g

export function withoutFrontmatter(html) {
  return String(html || '').replace(FRONTMATTER_SECTION, '')
}

// Pandoc's document metadata `lang:` / `dir:` (#198): top-level keys of the
// front matter YAML (the snapshot's `frontmatter`, the raw text), read as
// plain scalars — quotes and a trailing comment dropped. Returns the raw
// values; the HTML template validates them. Whether the YAML table is shown
// (includeFrontmatter) does not matter: they are metadata.
const META_LINE = /^(lang|dir)[ \t]*:[ \t]*(.*)$/
const MAX_FRONTMATTER_SCAN = 64 * 1024

export function frontmatterDocumentLanguage(yaml) {
  const meta = { lang: '', dir: '' }
  if (typeof yaml !== 'string' || !yaml) return meta
  for (const line of yaml.slice(0, MAX_FRONTMATTER_SCAN).split(/\r\n|\r|\n/)) {
    const match = META_LINE.exec(line)
    if (!match || meta[match[1]]) continue
    let value = match[2].replace(/(?:^|[ \t])#.*$/, '').trim()
    const quoted = /^(['"])(.*)\1$/.exec(value)
    if (quoted) value = quoted[2].trim()
    meta[match[1]] = value
  }
  return meta
}
