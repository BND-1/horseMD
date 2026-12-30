import { cellAlign } from '../lib/table-cell-align.js'
import { writeDirections } from './editor-text-direction.js'
import { loadKatex } from '../lib/katex-lazy.js'
import { highlightCodeLines } from '../lib/export-code-highlight.js'
import { clearDiagramSize, renderMermaidForExport } from './editor-mermaid.js'
import { svgCodeImage } from './editor-html.js'
import { isSvgCodeLanguage } from './editor-svg-codeblock.js'
import { isPlantumlLanguage, renderPlantumlForExport } from '../lib/plantuml.js'
import { isMarkmapLanguage, renderMarkmapForExport } from '../lib/markmap.js'
import { materializeCopiedSoftBreaks } from './editor-copy.js'
import { parseFrontmatterMapping } from './editor-frontmatter.js'

const EXPORT_PREVIEW_DEADLINE_MS = 12000
const EXPORT_CODE = Symbol('complete export code block')

// The YAML front matter card (an editor control) becomes plain export markup:
// the same key / value table the card shows (nested keys indented), or the
// raw YAML when it is not a simple mapping. The templates style it and drop it
// when the export's includeFrontmatter is off (shared/export/frontmatter.js).
const buildFrontmatterGrid = (doc, entries) => {
  const dl = doc.createElement('dl')
  for (const entry of entries) {
    const dt = doc.createElement('dt')
    dt.textContent = entry.key
    const dd = doc.createElement('dd')
    if (entry.children.length) dd.appendChild(buildFrontmatterGrid(doc, entry.children))
    else dd.textContent = entry.value
    dl.append(dt, dd)
  }
  return dl
}

const materializeFrontmatterForExport = (clone) => {
  const doc = clone.ownerDocument || document
  clone.querySelectorAll('.hm-frontmatter-wrap').forEach((wrap) => {
    const value = wrap.dataset.value || ''
    if (!value.trim()) {
      wrap.remove()
      return
    }
    const section = doc.createElement('section')
    section.className = 'hm-frontmatter-export'
    // Keep the class through stripEditorAttributes (the templates style it).
    section.setAttribute('data-hm-pdf-preserve', '')
    const entries = parseFrontmatterMapping(value)
    if (entries) {
      section.appendChild(buildFrontmatterGrid(doc, entries))
    } else {
      const pre = doc.createElement('pre')
      pre.textContent = value
      section.appendChild(pre)
    }
    wrap.replaceWith(section)
  })
}

const stripEditorOnlyForExport = (clone) => {
  materializeFrontmatterForExport(clone)
  clone
    .querySelectorAll(
      'button, select, .language-picker, .language-list, .tools, ' +
        '.tools-button-group, .button-group, .cm-panel, .cm-tooltip, ' +
        '.preview-panel, .cell-handle, .line-handle, .handle, .add-button, ' +
        '.operation, .operation-item, .drag-preview, .milkdown-block-handle, ' +
        '.milkdown-toolbar, .image-resize-handle, .hm-image-resize-handle, .hm-image-resize-badge, .label-wrapper, .hm-frontmatter-wrap, ' +
        '.hm-review-widget, .hm-review-card, .ProseMirror-separator, .ProseMirror-trailingBreak, ' +
        // editing-only marks around inline code / a key the caret is in
        '.hm-inline-code-delimiter, .hm-html-token-tag'
    )
    .forEach((el) => el.remove())
  clone.querySelectorAll('script, iframe, object, embed, form').forEach((el) => el.remove())
  // `[[笔记]]`: its words, without brackets (it leads nowhere in the export).
  clone.querySelectorAll('.hm-wiki-syntax').forEach((el) => el.remove())
  clone.querySelectorAll('.hm-wiki-link, .hm-wiki-text').forEach((el) => el.replaceWith(...el.childNodes))
  clone.querySelectorAll('.hm-fold-hidden, .hm-heading-folded')
    .forEach((el) => el.classList.remove('hm-fold-hidden', 'hm-heading-folded'))
}

const cleanMathForExport = (math, { display } = {}) => {
  const copy = math.cloneNode(true)
  copy.querySelectorAll('annotation').forEach((node) => node.remove())
  ;[...copy.childNodes].forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) node.remove()
  })
  if (display) copy.setAttribute('display', 'block')
  return copy
}

const mathmlFromLatex = async (doc, latex, { display } = {}) => {
  if (!latex) return null
  try {
    const katex = await loadKatex()
    const tpl = doc.createElement('template')
    tpl.innerHTML = katex.renderToString(latex, {
      throwOnError: false,
      displayMode: !!display,
      output: 'mathml'
    })
    const math = tpl.content.querySelector('math')
    return math ? cleanMathForExport(math, { display }) : null
  } catch {
    return null
  }
}

const codeBlockText = (block) => {
  if (block[EXPORT_CODE]) return block[EXPORT_CODE].text
  const lines = [...block.querySelectorAll('.cm-line')].map((line) => line.textContent)
  if (lines.length) return lines.join('\n').replace(/\n+$/, '')
  return (block.textContent || '').replace(/^\s*LaTeX\s*/, '').replace(/\s*复制\s*/, '').trim()
}

const codeBlockLanguage = (block) => {
  if (block[EXPORT_CODE]) return block[EXPORT_CODE].language.toLowerCase()
  const codeMirrorLanguage = block.querySelector('.cm-content')?.dataset?.language?.trim() || ''
  const pickerLanguage = block.querySelector('.language-button')?.textContent?.trim() || ''
  return (codeMirrorLanguage || pickerLanguage).toLowerCase()
}

const isLatexLanguage = (language) =>
  ['latex', 'tex', 'stex'].includes(language) || language.startsWith('latex')

const sanitizeGeneratedSvg = (svg) => {
  svg.querySelectorAll('script').forEach((node) => node.remove())
  svg.querySelectorAll('*').forEach((node) => {
    ;[...node.attributes].forEach((attribute) => {
      if (/^on/i.test(attribute.name) ||
          (/^(?:href|xlink:href)$/i.test(attribute.name) && /^\s*javascript:/i.test(attribute.value))) {
        node.removeAttribute(attribute.name)
      }
    })
  })
  const viewBox = (svg.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number)
  if (viewBox.length === 4 && viewBox.every(Number.isFinite) && viewBox[2] > 0 && viewBox[3] > 0) {
    svg.setAttribute('width', String(viewBox[2]))
    svg.setAttribute('height', String(viewBox[3]))
  }
  clearDiagramSize(svg)
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  return svg
}

const materializeLatexPreview = async (block) => {
  const doc = block.ownerDocument
  const math = block.querySelector('.preview-panel math') ||
    await mathmlFromLatex(doc, codeBlockText(block), { display: true })
  if (!math) return false
  const wrapper = doc.createElement('figure')
  wrapper.appendChild(math.tagName?.toLowerCase() === 'math'
    ? cleanMathForExport(math, { display: true })
    : math)
  block.replaceWith(wrapper)
  return true
}

const materializeMermaidPreview = (block, svgMarkup) => {
  if (!svgMarkup) return false
  const doc = block.ownerDocument
  const template = doc.createElement('template')
  template.innerHTML = svgMarkup
  const svg = template.content.querySelector('svg')
  if (!svg) return false
  const wrapper = doc.createElement('figure')
  wrapper.className = 'hm-pdf-diagram hm-pdf-mermaid'
  wrapper.setAttribute('data-hm-pdf-preserve', '')
  wrapper.appendChild(sanitizeGeneratedSvg(svg))
  block.replaceWith(wrapper)
  return true
}

// ```svg (#166): exported as its picture, whichever of 图 / 代码 the block
// shows — the same image as an inline <svg> (#162): vector in the PDF,
// embedded in HTML, at its own size (scaled down to the page).
const materializeSvgCodePreview = (block, svg = codeBlockText(block)) => {
  const image = svgCodeImage(svg)
  if (!image) return false
  const doc = block.ownerDocument
  const wrapper = doc.createElement('figure')
  wrapper.className = 'hm-pdf-diagram hm-pdf-svg'
  wrapper.setAttribute('data-hm-pdf-preserve', '')
  const img = doc.createElement('img')
  img.src = image.src
  img.alt = ''
  img.setAttribute('style', image.width
    ? `width:${Math.round(image.width)}px;max-width:100%;height:auto;border-radius:0`
    : 'width:100%;height:auto;border-radius:0')
  wrapper.appendChild(img)
  block.replaceWith(wrapper)
  return true
}

const CODE_PREVIEW_EXPORTERS = [
  {
    matches: isSvgCodeLanguage,
    materialize: (block) => materializeSvgCodePreview(block)
  },
  {
    // A diagram with a mistake in it stays as its code.
    matches: isPlantumlLanguage,
    materialize: async (block) => {
      const svg = await renderPlantumlForExport(codeBlockText(block))
      return svg ? materializeSvgCodePreview(block, svg) : false
    }
  },
  {
    matches: isMarkmapLanguage,
    materialize: async (block) => {
      const svg = await renderMarkmapForExport(codeBlockText(block))
      return svg ? materializeSvgCodePreview(block, svg) : false
    }
  },
  {
    matches: isLatexLanguage,
    materialize: (block) => materializeLatexPreview(block)
  },
  {
    matches: (language) => language === 'mermaid',
    materialize: (block, index, context) =>
      materializeMermaidPreview(block, context.mermaidPreviews.get(index))
  }
]

const materializeCodePreviewsForExport = async (clone, mermaidPreviews) => {
  const blocks = [...clone.querySelectorAll('.milkdown-code-block')]
  for (const [index, block] of blocks.entries()) {
    const language = codeBlockLanguage(block)
    const exporter = CODE_PREVIEW_EXPORTERS.find((candidate) => candidate.matches(language))
    // materialize may be async (KaTeX is lazy-loaded, P8) — await in block
    // order so replacements don't race.
    await exporter?.materialize(block, index, { mermaidPreviews })
  }
}

const materializeTaskListsForExport = (clone) => {
  clone.querySelectorAll('li > .label-wrapper .label.checked, li > .label-wrapper .label.unchecked')
    .forEach((label) => {
      const item = label.closest('li')
      if (!item) return
      const checkbox = clone.ownerDocument.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.disabled = true
      if (label.classList.contains('checked')) {
        checkbox.checked = true
        checkbox.setAttribute('checked', '')
      }
      item.insertBefore(checkbox, item.firstChild)
    })
}

// Typora's classes on a task item (#198): a Typora theme in the HTML export
// styles `.md-task-list-item > input`, `.task-list-done`… Set after
// stripEditorAttributes (it drops every class); the export stylesheets key on
// `li > input[type="checkbox"]`, not on these.
const markTaskListItemsForExport = (clone) => {
  clone.querySelectorAll('li').forEach((item) => {
    const box = item.firstElementChild
    if (box?.tagName !== 'INPUT' || box.getAttribute('type') !== 'checkbox') return
    const done = box.hasAttribute('checked')
    item.className = `md-task-list-item task-list-item ${done ? 'task-list-done checked' : 'task-list-not-done'}`
  })
}

const materializeTableLayoutsForExport = (root, clone) => {
  const sourceTables = [...root.querySelectorAll('table')]
  const clonedTables = [...clone.querySelectorAll('table')]
  clonedTables.forEach((table, tableIndex) => {
    const source = sourceTables[tableIndex]
    const sourceRow = source?.rows?.[0]
    const cells = [...(sourceRow?.cells || [])]
    const tableRect = source?.getBoundingClientRect()
    const wrapper = source?.closest('.table-wrapper, .hm-html-block') || root
    const availableWidth = wrapper?.getBoundingClientRect?.().width || root.getBoundingClientRect().width
    if (
      !tableRect?.width ||
      cells.length < 2 ||
      cells.some((cell) => Number(cell.colSpan || 1) !== 1)
    ) {
      table.setAttribute('data-hm-pdf-table-layout', 'content')
      return
    }

    const widths = cells.map((cell) => cell.getBoundingClientRect().width)
    const total = widths.reduce((sum, width) => sum + width, 0)
    if (!total || widths.some((width) => !Number.isFinite(width) || width <= 0)) {
      table.setAttribute('data-hm-pdf-table-layout', 'content')
      return
    }

    let colgroup = table.querySelector(':scope > colgroup')
    if (!colgroup) {
      colgroup = clone.ownerDocument.createElement('colgroup')
      table.insertBefore(colgroup, table.querySelector(':scope > thead, :scope > tbody, :scope > tfoot, :scope > tr'))
    }
    while (colgroup.children.length < widths.length) {
      colgroup.appendChild(clone.ownerDocument.createElement('col'))
    }
    while (colgroup.children.length > widths.length) {
      colgroup.lastElementChild.remove()
    }
    ;[...colgroup.children].forEach((column, index) => {
      column.setAttribute('data-hm-pdf-column', '')
      column.style.width = `${Number((widths[index] / total * 100).toFixed(4))}%`
    })

    const isWide = Number.isFinite(availableWidth) && availableWidth > 0 &&
      tableRect.width > availableWidth + 1
    table.setAttribute('data-hm-pdf-table-layout', 'measured')
    if (isWide) table.setAttribute('data-hm-pdf-table-wide', 'true')
    table.removeAttribute('style')
    table.style.width = isWide ? '100%' : `${Math.ceil(tableRect.width)}px`
    table.style.maxWidth = '100%'
  })
}

const resolveMermaidPreviews = async (root) => {
  const previews = new Map()
  const blocks = [...root.querySelectorAll('.milkdown-code-block')]
  const deadline = Date.now() + EXPORT_PREVIEW_DEADLINE_MS
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (codeBlockLanguage(block) !== 'mermaid') continue
    const code = codeBlockText(block)
    if (!code.trim()) continue
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    const svg = await Promise.race([
      renderMermaidForExport(code, { theme: 'default' }),
      new Promise((resolve) => setTimeout(() => resolve(null), remaining))
    ])
    if (svg) previews.set(index, svg)
  }
  return previews
}

const replaceKatexWithMathml = async (root) => {
  const doc = root.ownerDocument
  root.querySelectorAll('.katex-display').forEach((display) => {
    const math = display.querySelector('math')
    if (math) display.replaceWith(cleanMathForExport(math, { display: true }))
  })
  for (const katex of [...root.querySelectorAll('.katex')]) {
    const math = katex.querySelector('math')
    if (math) {
      katex.replaceWith(cleanMathForExport(math))
      continue
    }
    const inline = katex.closest("span[data-type='math_inline']")
    const fallback = await mathmlFromLatex(doc, inline?.dataset?.value || '', { display: false })
    if (fallback) katex.replaceWith(fallback)
  }
  await materializeHtmlBlockMath(root)
}

// A raw-HTML table block (renderHtmlNodeView, `.hm-html-block`) renders its
// bytes verbatim — `$x^2$` inside a cell stays literal text by design, because
// the node round-trips the original HTML through attrs.value. But the EXPORT
// is display-only: formulas the author clearly meant as math should render
// there. Walk text nodes inside html-block table cells and swap each
// `$...$` / `$$...$$` run for KaTeX MathML. Only the export clone changes;
// the editor DOM and the saved Markdown keep the literal bytes.
const INLINE_MATH_TEXT = /\$\$([^$]+)\$\$|\$([^$\n]+)\$/g
const materializeHtmlBlockMath = async (root) => {
  const doc = root.ownerDocument
  for (const table of [...root.querySelectorAll('.hm-html-block table, table.hm-html-block-table')]) {
    const walker = doc.createTreeWalker(table, NodeFilter.SHOW_TEXT)
    const targets = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (INLINE_MATH_TEXT.test(node.nodeValue || '')) targets.push(node)
      INLINE_MATH_TEXT.lastIndex = 0
    }
    for (const textNode of targets) {
      const text = textNode.nodeValue
      const fragment = doc.createDocumentFragment()
      let cursor = 0
      INLINE_MATH_TEXT.lastIndex = 0
      let match
      while ((match = INLINE_MATH_TEXT.exec(text))) {
        const latex = (match[1] != null ? match[1] : match[2] || '').trim()
        const math = latex ? await mathmlFromLatex(doc, latex, { display: match[1] != null }) : null
        if (!math) continue
        if (match.index > cursor) fragment.appendChild(doc.createTextNode(text.slice(cursor, match.index)))
        fragment.appendChild(math)
        cursor = match.index + match[0].length
      }
      if (cursor) {
        if (cursor < text.length) fragment.appendChild(doc.createTextNode(text.slice(cursor)))
        textNode.replaceWith(fragment)
      }
    }
  }
}

// Syntax colours (lib/export-code-highlight.js), computed before the
// synchronous flatten below.
const EXPORT_HIGHLIGHT = Symbol('horsemd-export-highlight')
const highlightCodeBlocksForExport = async (clone) => {
  for (const block of clone.querySelectorAll('.milkdown-code-block')) {
    const code = block[EXPORT_CODE]
    if (!code?.text || !block.querySelector('.cm-editor')) continue
    try {
      block[EXPORT_HIGHLIGHT] = await highlightCodeLines(code.text, code.language)
    } catch {
      block[EXPORT_HIGHLIGHT] = null
    }
  }
}

const flattenCodeMirrorBlocks = (clone) => {
  const doc = clone.ownerDocument
  clone.querySelectorAll('.cm-editor').forEach((cm) => {
    const fullCode = cm.closest('.milkdown-code-block')?.[EXPORT_CODE]
    const highlighted = cm.closest('.milkdown-code-block')?.[EXPORT_HIGHLIGHT]
    const lines = fullCode
      ? fullCode.text.split('\n')
      : [...cm.querySelectorAll('.cm-line')].map((line) => line.textContent)
    const pre = doc.createElement('pre')
    // Typora's class for a fenced block: a Typora theme in the HTML export
    // styles `.md-fences` (#198). No export stylesheet keys on it.
    pre.className = 'md-fences'
    // Keep the line-number spans' classes through stripEditorAttributes, which
    // removes every class unless the element sits inside [data-hm-pdf-preserve].
    pre.setAttribute('data-hm-pdf-preserve', '')
    const code = doc.createElement('code')
    if (lines.length) {
      // Emit one row per line with a right-aligned line number, so the printed
      // PDF shows a code gutter like the editor (see .hm-code-line in the print
      // stylesheet).
      lines.forEach((lineText, index) => {
        const row = doc.createElement('span')
        row.className = 'hm-code-line'
        const num = doc.createElement('span')
        num.className = 'hm-code-line-num'
        num.textContent = String(index + 1)
        const text = doc.createElement('span')
        text.className = 'hm-code-line-text'
        const segments = highlighted?.length === lines.length ? highlighted[index] : null
        if (segments) {
          for (const [part, style] of segments) {
            if (!style) { text.appendChild(doc.createTextNode(part)); continue }
            const token = doc.createElement('span')
            token.setAttribute('style', style)
            token.textContent = part
            text.appendChild(token)
          }
        } else {
          text.textContent = lineText
        }
        row.appendChild(num)
        row.appendChild(text)
        code.appendChild(row)
      })
    } else {
      code.textContent = (cm.textContent || '').replace(/\n+$/, '')
    }
    pre.appendChild(code)
    cm.replaceWith(pre)
  })
}

// Inline `<svg>` source renders as an <img> (editor-html.js). The export CSS
// makes every image a centred block, so keep an icon in its line and let an
// SVG without a width fill the line, as in the editor.
// Image blocks: Crepe's caption is an <input> (placeholder 写图片说明), which
// exported as a text box under every image with alt text. Export a <figure>
// with the image and, when there is one, a <figcaption>. `captions` are read
// from the live editor (an input's typed value is not an attribute).
const materializeImageBlocksForExport = (clone, captions) => {
  const doc = clone.ownerDocument
  clone.querySelectorAll('.milkdown-image-block').forEach((block, index) => {
    const image = block.querySelector('img')
    if (!image) {
      block.remove()
      return
    }
    const figure = doc.createElement('figure')
    const align = block.getAttribute('data-hm-align')
    if (align === 'left' || align === 'right') figure.setAttribute('data-hm-pdf-align', align)
    figure.appendChild(image)
    const caption = String(captions[index] ?? '').trim()
    if (caption) {
      const figcaption = doc.createElement('figcaption')
      figcaption.textContent = caption
      figure.appendChild(figcaption)
    }
    block.replaceWith(figure)
  })
}

const materializeInlineSvgForExport = (clone) => {
  clone.querySelectorAll('.hm-html-svg > img').forEach((image) => {
    const host = image.parentElement
    if (!host.classList.contains('hm-html-svg-block')) {
      image.setAttribute('style', 'display:inline-block;margin:0;vertical-align:middle;border-radius:0')
    } else if (host.classList.contains('hm-html-svg-fluid')) {
      image.setAttribute('style', 'width:100%;border-radius:0')
    } else {
      image.setAttribute('style', 'border-radius:0')
    }
    image.setAttribute('data-hm-pdf-preserve', '')
  })
}

const stripEditorAttributes = (clone) => {
  clone.querySelectorAll('*').forEach((el) => {
    if (el.closest('[data-hm-pdf-preserve]')) return
    const measuredTable = el.closest('table[data-hm-pdf-table-layout="measured"]')
    const preserveTableStyle = measuredTable &&
      (el === measuredTable || (el.tagName === 'COL' && el.hasAttribute('data-hm-pdf-column')))
    // A text colour (#210) is content: the colour as the file says it, not
    // what a dark theme shows instead.
    const textColor = el.classList.contains('hm-text-color') ? el.style.color : ''
    // So is the side a table column was given (the templates start every cell
    // where its text does).
    const align = cellAlign(el, el.closest('[dir]')?.getAttribute('dir') === 'rtl')
    el.removeAttribute('class')
    if (!preserveTableStyle) el.removeAttribute('style')
    if (textColor) el.style.color = textColor
    if (align) el.style.textAlign = align
    el.removeAttribute('contenteditable')
    ;[...el.attributes].forEach((attribute) => {
      if (
        attribute.name.startsWith('on') ||
        (/^(?:href|src|xlink:href)$/i.test(attribute.name) && /^\s*javascript:/i.test(attribute.value)) ||
        (attribute.name.startsWith('data-') && !attribute.name.startsWith('data-hm-pdf-')) ||
        attribute.name.startsWith('aria-')
      ) {
        el.removeAttribute(attribute.name)
      }
    })
  })
  clone.querySelectorAll('[data-hm-pdf-preserve]')
    .forEach((element) => element.removeAttribute('data-hm-pdf-preserve'))
}

export async function createPdfSourceFromEditor(root, { codeBlocks } = {}) {
  if (!root) return null
  const clone = root.cloneNode(true)
  writeDirections(root, clone.children)
  if (root.ownerDocument.body.classList.contains('hm-preserve-soft-breaks')) {
    materializeCopiedSoftBreaks(clone)
  }
  // Freeze full model contents before the first await. Virtualized CodeMirror
  // DOM is only a viewport and may omit both the middle and the last line.
  if (codeBlocks) {
    const blocks = [...clone.querySelectorAll('.milkdown-code-block')]
    if (blocks.length !== codeBlocks.length) throw new Error('Export code-block snapshot is not ready; please retry.')
    blocks.forEach((block, index) => { block[EXPORT_CODE] = codeBlocks[index] })
  }
  // The front matter's raw YAML: the HTML template reads Pandoc's `lang` /
  // `dir` from it (#198), whether or not the YAML table is exported.
  const frontmatter = root.querySelector('.hm-frontmatter-wrap')?.dataset.value || ''
  const imageCaptions = [...root.querySelectorAll('.milkdown-image-block')].map((block) =>
    block.querySelector('input.caption-input, input')?.value ?? ''
  )
  const imageSources = [...root.querySelectorAll('img')].map((image) =>
    image.currentSrc || image.getAttribute('src') || ''
  )
  const mermaidPreviews = await resolveMermaidPreviews(clone)
  const images = []
  const clonedImages = [...clone.querySelectorAll('img')]
  clonedImages.forEach((image, index) => {
    const src = imageSources[index] || image.getAttribute('src') || ''
    image.removeAttribute('srcset')
    if (!src) {
      image.remove()
      return
    }
    if (/^data:/i.test(src)) return
    // Fixed-width index so no placeholder is a substring of another: with a
    // bare `${index + 1}`, `horsemd-pdf-resource-1` is a substring of `-10`…`-19`
    // and `-2` of `-20`, so the substring-based split/join in stagePdfImages
    // silently destroys placeholders 10+ (they fail the `html.includes` guard and
    // are skipped — neither staged nor counted as unresolved). ≥10 images broke.
    const placeholder = `horsemd-pdf-resource-${String(index + 1).padStart(4, '0')}`
    image.setAttribute('src', placeholder)
    images.push({ placeholder, src })
  })

  await materializeCodePreviewsForExport(clone, mermaidPreviews)
  materializeInlineSvgForExport(clone)
  materializeImageBlocksForExport(clone, imageCaptions)
  materializeTaskListsForExport(clone)
  materializeTableLayoutsForExport(root, clone)
  stripEditorOnlyForExport(clone)
  await highlightCodeBlocksForExport(clone)
  flattenCodeMirrorBlocks(clone)
  await replaceKatexWithMathml(clone)
  stripEditorAttributes(clone)
  markTaskListItemsForExport(clone)

  const headings = [...clone.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading, index) => {
    const id = `hm-pdf-heading-${index + 1}`
    heading.id = id
    return {
      id,
      level: Number(heading.tagName.slice(1)),
      text: heading.textContent?.trim() || ''
    }
  })
  return { html: clone.innerHTML, headings, images, frontmatter }
}
