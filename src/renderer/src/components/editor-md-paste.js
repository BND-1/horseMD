// Smart paste for Markdown.
//
// Milkdown's default paste does NOT parse pasted Markdown source — pasting a doc
// with `#` headings / tables / blockquotes / `$$` math / ```fences / `---` front
// matter lands as flat text. This handler runs in the DOM CAPTURE phase (before
// ProseMirror's own paste handler, which would build a slice from text/html and
// bypass us), reads text/markdown when HorseMD supplied it and otherwise inspects
// text/plain. When the payload clearly IS Markdown, it runs through Milkdown's
// own remark parser so it renders with full fidelity. Scoped triggers:
//   (1) raw mermaid code that starts with a diagram header → a mermaid block;
//   (1b) one whole SVG on several lines → an svg block (picture, #166);
//   (2) any strong Markdown block marker → parse the whole clipboard as Markdown.
// Never takes over when pasting INTO a code block (append code there).
import { planPastedImages, resolvePastedImages } from './editor-pasted-images.js'
import { Slice, Fragment } from '@milkdown/prose/model'
import { startsAsMermaid } from './editor-mermaid.js'
import { normalizeDisplayMath } from './editor-math.js'
import { hasStructuredWebHtml, normalizeWebPasteHtml } from './editor-web-paste.js'
import { pasteIntoTableCell } from './editor-table-paste.js'
import { svgCodeImage } from './editor-html.js'
import { pastedPlantuml } from '../lib/plantuml.js'
import { latexDelimitersEnabled } from '../lib/latex-delimiters.js'
import { FRONTMATTER, hasFrontmatter, parseBelowTop } from '../lib/frontmatter-place.js'

const lf = (text) => String(text).replace(/\r\n?/g, '\n')

export function looksLikeMarkdown(text) {
  if (/^#{1,6}\s/m.test(text)) return true
  if (/^```/m.test(text)) return true
  if (/^>\s/m.test(text)) return true
  if (/^\|.*\|.*\n/m.test(text)) return true
  if (/^([-*+]\s|\d+\.\s)/m.test(text)) return true
  if (/\$\$/.test(text)) return true
  // A `\[` math block (LaTeX delimiters on, #124: AI answers); one line by
  // line would be literal text. Inline `\( \)` is kept by either path.
  if (latexDelimitersEnabled() && /^[ \t]*\\\[/m.test(text)) return true
  if (/^(\*\*\*|---)\s*$/m.test(text)) return true // hr / front-matter fence
  return false
}

const fencedMermaid = (text) => {
  const normalized = String(text || '').replace(/\r\n?/g, '\n')
  const match = normalized.match(/^(`{3,}|~{3,})[ \t]*mermaid[^\n]*\n([\s\S]*?)\n\1[ \t]*$/i)
  if (!match) return null
  return {
    body: match[2].replace(/\s+$/, ''),
    markdown: normalized
  }
}

const mermaidPaste = (text) => {
  const fenced = fencedMermaid(text)
  if (fenced) return fenced
  if (!startsAsMermaid(text)) return null
  const body = String(text || '').replace(/\r\n?/g, '\n').replace(/\s+$/, '')
  const fence = body.includes('```') ? '````' : '```'
  return {
    body,
    markdown: `${fence}mermaid\n${body}\n${fence}`
  }
}

// SVG source copied as text (AI chats, an .svg file in a code editor; user
// report 2026-11-29): one <svg> element on several lines, an XML declaration,
// doctype and comments around it allowed (`svgCodeImage`). Pasted as one
// paragraph per line (plainTextParagraphs) it became escaped text, and read
// as raw HTML a blank line inside it (AI output has them) would end the HTML
// block half way. As a ```svg block (#166) it shows the picture and keeps
// every byte. One line is left alone: it already parses as the inline SVG of
// #162 and may sit inside text.
const svgPaste = (text) => {
  const body = String(text || '').replace(/^\s*\n/, '').replace(/\s+$/, '')
  if (!body.includes('\n') || !svgCodeImage(body)) return null
  return pictureCode('svg', body)
}

// A whole diagram copied as text (`@startuml` … `@enduml`, a .puml file).
const plantumlPaste = (text) => {
  const body = pastedPlantuml(text)
  return body ? pictureCode('plantuml', body) : null
}

function pictureCode(language, body) {
  const longest = Math.max(0, ...(body.match(/^ {0,3}`{3,}/gm) || []).map((run) => run.trim().length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return { language, body, markdown: `${fence}${language}\n${body}\n${fence}` }
}

const inTableCell = ($pos) => {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const name = $pos.node(depth).type.name
    if (name === 'table_cell' || name === 'table_header') return true
  }
  return false
}

const codeBlockAtDom = (view, element) => {
  if (!element) return null
  try {
    const mapped = view.posAtDOM(element, 0)
    const $pos = view.state.doc.resolve(mapped)
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      const node = $pos.node(depth)
      if (node.type.name === 'code_block') {
        return { node, pos: $pos.before(depth) }
      }
    }
    const candidates = [
      { node: view.state.doc.nodeAt(mapped), pos: mapped },
      { node: $pos.nodeAfter, pos: mapped },
      { node: $pos.nodeBefore, pos: mapped - ($pos.nodeBefore?.nodeSize || 0) }
    ]
    const direct = candidates.find(({ node }) => node?.type?.name === 'code_block')
    if (direct) return direct
  } catch {}

  // CodeMirror node views can shield their internal DOM from posAtDOM. Match
  // the wrapper's document-order index to code_block nodes as a stable fallback.
  const domBlocks = [...view.dom.querySelectorAll('.milkdown-code-block')]
  const index = domBlocks.indexOf(element)
  if (index < 0) return null
  const documentBlocks = []
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === 'code_block') documentBlocks.push({ node, pos })
    return true
  })
  return documentBlocks[index] || null
}

const insertMermaidBesideCodeBlock = (view, target, body) => {
  try {
    const type = view.state.schema.nodes.code_block
    const node = type.create(
      { language: 'mermaid' },
      body ? view.state.schema.text(body) : null
    )
    const tr = target.node.textContent.trim()
      ? view.state.tr.insert(target.pos + target.node.nodeSize, node)
      : view.state.tr.replaceWith(target.pos, target.pos + target.node.nodeSize, node)
    view.dispatch(tr.scrollIntoView())
    return true
  } catch {
    return false
  }
}

// A browser can expose a Markdown copy as both text/plain and rendered HTML.
// Retaining the plain text is only safe when it accounts for the meaningful
// structure in that HTML. For example, a WeChat fallback such as "1. ..."
// must not replace a real heading, bold mark, or image from text/html.
function rawMarkdownCoversStructuredHtml(text, html) {
  // Include CSS-encoded line breaks when deciding whether the text fallback
  // covers HTML structure. A numbered line must not steal a styled HTML paste.
  const normalizedHtml = normalizeWebPasteHtml(html)
  const has = (pattern) => pattern.test(normalizedHtml)
  if (has(/<h[1-6](?:\s|>)/i) && !/^#{1,6}\s/m.test(text)) return false
  if (has(/<(?:ul|li)(?:\s|>)/i) && !/^[-*+]\s/m.test(text)) return false
  if (has(/<(?:ol)(?:\s|>)/i) && !/^\d+\.\s/m.test(text)) return false
  if (has(/<table(?:\s|>)/i) && !/^\|.*\|.*\n/m.test(text)) return false
  if (has(/<(?:strong|b)(?:\s|>)/i) && !/(?:\*\*|__)/.test(text)) return false
  if (has(/<(?:em|i)(?:\s|>)/i) && !/(?:\*[^*\n]+\*|_[^_\n]+_)/.test(text)) return false
  if (has(/<a(?:\s|>)/i) && !/\[[^\]]+\]\([^\)]+\)/.test(text)) return false
  if (has(/<img(?:\s|>)/i) && !/!\[[^\]]*\]\([^\)]+\)/.test(text)) return false
  if (has(/<br(?:\s|\/?>)/i) && !/\\\r?\n/.test(text)) return false
  return true
}

// Pasted text that starts with a `---` block: front matter at the very start of
// a document without one (or over the one there), else a divider and the lines
// under it, as the file reads it (Typora). The bytes pasted into the source are
// the same.
export function frontmatterInContext(state, parse, text) {
  const { from, to } = state.selection
  const atStart = hasFrontmatter(state.doc) ? from === 0 && to > 0 : from <= 1
  return atStart ? parse(text) : parseBelowTop(parse, text)
}

// Attach a capture-phase paste listener on the editor DOM. Returns a cleanup fn.
export function attachMdPasteHandler(view, parse, prepareRawMarkdownPaste, markUserEdit, { getDocPath, getImageFolder, isDestroyed } = {}) {
  const onPaste = (event) => {
    // Relative images copied from a document in another folder: let main make
    // them valid here first, then paste the rewritten clipboard
    // (editor-pasted-images.js). CodeMirror keeps its own paste.
    if (getDocPath && !event.__hmPastedImagesResolved && view.editable &&
      !event.target.closest?.('.milkdown-code-block') &&
      view.state.selection.$from.parent.type.name !== 'code_block') {
      const plan = planPastedImages(event.clipboardData, getDocPath(), getImageFolder?.())
      if (plan) {
        event.preventDefault()
        event.stopImmediatePropagation()
        resolvePastedImages(plan).then(({ data }) => {
          if (isDestroyed?.() || !view.dom.isConnected) return
          const again = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
          again.__hmPastedImagesResolved = true
          view.dom.dispatchEvent(again)
        })
        return
      }
    }
    // Browsers provide text/plain alongside text/html. Numbered headings and
    // divider-like prose in that fallback can resemble Markdown; keep the
    // structured HTML instead of flattening headings, marks and images.
    // Windows puts CRLF on the clipboard. Every check below reads lines with
    // `.` / `\n`, and `.` stops at CR: a pasted Markdown table was not taken
    // for Markdown, went in as text and Milkdown's table conversion pulled
    // the rest of the paragraph into its last cell (#171 fuzz). Read the
    // clipboard with LF only; the source owner writes the file's own line
    // ending.
    const plainText = lf(event.clipboardData?.getData('text/plain') || '')
    const markdownText = lf(event.clipboardData?.getData('text/markdown') || '')
    const text = markdownText || plainText
    const html = event.clipboardData?.getData('text/html') || ''
    const pastedMermaid = mermaidPaste(text)
    const codeBlockElement = event.target.closest?.('.milkdown-code-block')
    const targetCodeBlock = codeBlockAtDom(view, codeBlockElement)

    // CodeMirror owns paste inside code blocks. The old fallback waited for two
    // Mermaid headers to become one text node, then searched the whole source
    // for another header. That duplicated diagrams when a label happened to
    // contain a header-like phrase. Handle a real second Mermaid paste at the
    // DOM/PM block boundary instead: fill an empty block or insert one sibling.
    if (
      pastedMermaid &&
      targetCodeBlock &&
      String(targetCodeBlock.node.attrs.language || '').toLowerCase() === 'mermaid'
    ) {
      const hasExistingDiagram = !!targetCodeBlock.node.textContent.trim()
      const insertPos = hasExistingDiagram
        ? targetCodeBlock.pos + targetCodeBlock.node.nodeSize
        : targetCodeBlock.pos
      const cancelRawPaste = prepareRawMarkdownPaste?.({
        markdown: hasExistingDiagram
          ? `\n\n${pastedMermaid.markdown}`
          : pastedMermaid.markdown,
        from: insertPos,
        to: hasExistingDiagram
          ? insertPos
          : targetCodeBlock.pos + targetCodeBlock.node.nodeSize
      })
      markUserEdit?.()
      if (insertMermaidBesideCodeBlock(view, targetCodeBlock, pastedMermaid.body)) {
        event.preventDefault()
        event.stopImmediatePropagation()
      } else {
        cancelRawPaste?.()
      }
      return
    }

    // Other code blocks retain normal CodeMirror paste semantics.
    if (targetCodeBlock || view.state.selection.$from.parent.type.name === 'code_block') return

    // Before the HTML check: code editors (VS Code) put the code on the
    // clipboard as styled HTML too. A table cell holds no block: the lines
    // join the cell as before.
    const pastedPicture = svgPaste(text) || plantumlPaste(text)
    if (pastedPicture && !inTableCell(view.state.selection.$from)) {
      const schema = view.state.schema
      const node = schema.nodes.code_block.create({ language: pastedPicture.language }, schema.text(pastedPicture.body))
      const cancelRawPaste = prepareRawMarkdownPaste?.({
        markdown: pastedPicture.markdown,
        from: view.state.selection.from,
        to: view.state.selection.to
      })
      if (insert(view, Fragment.from(node))) {
        event.preventDefault()
        event.stopImmediatePropagation()
      } else {
        cancelRawPaste?.()
      }
      return
    }

    const structuredHtml = hasStructuredWebHtml(html)
    // HorseMD's own copy of an aligned paragraph / heading (段落对齐) is
    // `<p align="center">…</p>`, which does not look like Markdown; its HTML
    // flavour does not carry the alignment back in (a web page's centring is
    // not taken), so the Markdown it wrote is what is pasted.
    const ownAlignedBlock = Boolean(markdownText) && /^[ \t>*+\-\d.)]*<(?:p|h[1-6])\s+align\s*=/im.test(markdownText)
    const shouldHandleRawMarkdown = text && (looksLikeMarkdown(text) || ownAlignedBlock) &&
      (markdownText || !structuredHtml || rawMarkdownCoversStructuredHtml(text, html))

    // A Markdown-aware app often puts both a rendered HTML fragment and its
    // exact Markdown source on the clipboard. When the source covers all HTML
    // structure, parse that source ourselves instead of letting ProseMirror
    // consume HTML and serialize it again later. Web pages whose plain fallback
    // omits real headings, marks, links, or images keep the HTML path.
    if (structuredHtml && !shouldHandleRawMarkdown) return
    if (!text) return
    const schema = view.state.schema

    let handled = false
    let cancelRawPaste = null
    if (pastedMermaid) {
      const node = schema.nodes.code_block.create(
        { language: 'mermaid' },
        pastedMermaid.body ? schema.text(pastedMermaid.body) : null
      )
      cancelRawPaste = prepareRawMarkdownPaste?.({
        markdown: pastedMermaid.markdown,
        from: view.state.selection.from,
        to: view.state.selection.to
      })
      handled = insert(view, Fragment.from(node))
    } else if (!shouldHandleRawMarkdown && !markdownText && !html && /\S[^\n]*\n[\s\S]*\S/.test(text)) {
      // Plain text from a chat or notes app (WeChat, Notepad): one paragraph
      // per line, as in Notion, Feishu, Word and ProseMirror's own text paste.
      // Milkdown's clipboard plugin read it as Markdown, where a single line
      // break stays inside the paragraph: lines typed in WeChat became one
      // block, so a heading or a triple-click + bold took all of them (user
      // report 2026-11-15). Text with Markdown structure keeps its Markdown
      // meaning above (Typora); HTML clipboards keep the HTML path.
      const pasted = plainTextParagraphs(schema, parse, text)
      const slice = new Slice(pasted.fragment, 0, 0)
      if (pasteIntoTableCell(view, slice)) {
        handled = true
      } else {
        cancelRawPaste = pasted.markdown == null ? null : prepareRawMarkdownPaste?.({
          markdown: pasted.markdown,
          from: view.state.selection.from,
          to: view.state.selection.to
        })
        handled = insert(view, pasted.fragment, { open: true })
      }
    } else if (shouldHandleRawMarkdown) {
      const doc = frontmatterInContext(view.state, parse, normalizeDisplayMath(text))
      // In a table cell, a pasted table fills the cells and other blocks join
      // the cell (#152); inserting them would split the table.
      if (doc && doc.content && doc.content.size > 0 && pasteIntoTableCell(view, new Slice(doc.content, 0, 0))) {
        handled = true
      } else if (doc && doc.content && doc.content.size > 0 && pasteListItemTextIntoItem(view, doc.content, text, prepareRawMarkdownPaste)) {
        handled = true
      } else if (doc && doc.content && doc.content.size > 0) {
        cancelRawPaste = prepareRawMarkdownPaste?.({
          markdown: text,
          from: view.state.selection.from,
          to: view.state.selection.to
        })
        handled = insert(view, doc.content)
      }
    }

    if (handled) {
      event.preventDefault()
      event.stopImmediatePropagation()
    } else {
      cancelRawPaste?.()
    }
  }
  // capture = true so we run BEFORE ProseMirror's own paste handler (which would
  // build a slice from text/html and skip us).
  view.dom.addEventListener('paste', onPaste, true)
  return () => view.dom.removeEventListener('paste', onPaste, true)
}

// One list item (a whole line copied from a list, e.g. "2. text") pasted into
// another list item: insert only its text and marks. Inserting the list
// nested a new item with the old marker inside the target item and broke the
// target list's structure. Two or more items, or any other block, still paste
// as Markdown structure; pasting into a plain paragraph keeps the list (#98).
const LIST_TYPES = new Set(['bullet_list', 'ordered_list'])
const LIST_MARKER_RE = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/

export function singleListItemInline(fragment) {
  if (fragment.childCount !== 1) return null
  const list = fragment.firstChild
  if (!LIST_TYPES.has(list.type.name) || list.childCount !== 1) return null
  const item = list.firstChild
  if (item.type.name !== 'list_item' || item.childCount !== 1) return null
  const paragraph = item.firstChild
  return paragraph.type.name === 'paragraph' ? paragraph.content : null
}

// The item's own Markdown without its marker / checkbox; continuation lines
// lose the marker-width indent. Null when the text does not look like that.
export function listItemInlineMarkdown(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n')
  const match = lines[0].match(LIST_MARKER_RE)
  if (!match) return null
  const width = match[0].length
  return [lines[0].slice(width), ...lines.slice(1).map((line) => line.replace(new RegExp(`^ {0,${width}}`), ''))].join('\n')
}

function pasteListItemTextIntoItem(view, fragment, text, prepareRawMarkdownPaste) {
  const { $from, $to } = view.state.selection
  if (!$from.sameParent($to) || $from.parent.type.name !== 'paragraph' || $from.depth < 2) return false
  if ($from.node($from.depth - 1).type.name !== 'list_item') return false
  const inline = singleListItemInline(fragment)
  if (!inline || !inline.size) return false
  const markdown = listItemInlineMarkdown(text)
  const cancel = markdown == null ? null : prepareRawMarkdownPaste?.({ markdown, from: $from.pos, to: $to.pos })
  if (insert(view, inline)) return true
  cancel?.()
  return false
}

// Each non-blank line of plain text as a paragraph. A line keeps its inline
// Markdown (`**b**`, links) when it parses as exactly one paragraph on its
// own, else it is literal text (`1) a`, `=====`). Leading / trailing blanks
// go, as a paragraph's would; blank lines only separate (an empty paragraph
// has no Markdown). `markdown` is the exact source of the fragment (lines
// joined by blank lines) when every line kept its own bytes, else null and
// the source reprint writes it.
export function plainTextParagraphs(schema, parse, text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
    .map((line) => line.replace(/^[ \t]+|[ \t]+$/g, ''))
    .filter((line) => line.trim())
  const markdown = lines.join('\n\n')
  // Usually every line is plain prose: one parse of the whole text.
  let whole = null
  try { whole = parse(markdown) } catch {}
  if (whole?.childCount === lines.length) {
    const nodes = []
    whole.forEach((node, _offset, index) => {
      if (node.type === schema.nodes.paragraph && node.textContent.trim() === lines[index].trim()) nodes.push(node)
    })
    if (nodes.length === lines.length) return { fragment: Fragment.fromArray(nodes), markdown }
  }
  let exact = true
  const paragraphs = lines.map((line) => {
    let doc = null
    try { doc = parse(line) } catch {}
    const only = doc?.childCount === 1 ? doc.firstChild : null
    if (only?.type === schema.nodes.paragraph && only.textContent.trim()) return only
    exact = false
    return schema.nodes.paragraph.create(null, schema.text(line))
  })
  return { fragment: Fragment.fromArray(paragraphs), markdown: exact ? lines.join('\n\n') : null }
}

// `open`: the first pasted paragraph joins the text before the caret and the
// last one the text after it (ProseMirror's own paste), instead of standing
// apart.
function insert(view, fragment, { open = false } = {}) {
  try {
    const card = fragment.firstChild?.type.name === FRONTMATTER ? fragment.firstChild : null
    const content = card ? fragment.cut(card.nodeSize) : fragment
    const { tr } = view.state
    if (content.size) tr.replaceSelection(open ? Slice.maxOpen(content) : new Slice(content, 0, 0))
    else tr.deleteSelection()
    if (card) {
      // The card goes on top, the rest of the paste where the caret is. An
      // empty line it was pasted on is used up.
      const { firstChild } = tr.doc
      if (!content.size && firstChild.type.name === 'paragraph' && !firstChild.content.size) tr.replaceWith(0, firstChild.nodeSize, card)
      else tr.insert(0, card)
    }
    tr.scrollIntoView()
    view.dispatch(tr)
    return true
  } catch {
    return false
  }
}
