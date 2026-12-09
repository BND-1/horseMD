// Left / centre / right for an image on its own line (user request
// 2026-12-04). Three buttons beside Crepe's caption button while the pointer
// is on the image (Notion, Feishu), and 对齐 in the image context menu. The
// Markdown is lib/aligned-image.js.
//
// Crepe's image block is a compiled Vue node view: it knows src, caption and
// ratio only. The alignment therefore shows through a node decoration
// (`data-hm-align` on the block, app.css), and the buttons are put into its
// `.operation` element from outside when the pointer first comes over it.
//
// An image inside a paragraph (user test 2026-12-08: CSDN exports write
// `![](a.png)␣␣⏎![](b.png)␣␣⏎text` — images on lines of their own, one
// paragraph; also `text![](a.png)`) has no alignment in Markdown. Centring or
// right-aligning it makes it a block of its own first (Notion / Feishu: every
// picture is a block): the text before stays in the paragraph, the text after
// becomes the next paragraph, the line breaks between them go. One step, one
// undo. Any of the three does it (none is shown as chosen: such an image has
// no alignment, it only stands where the line starts). Not in a table cell, not a linked image (a block has no link), not where the paragraph
// must stay (a list item starts with a paragraph). Its buttons are an overlay
// next to the editor DOM (like the table insert buttons): Milkdown's inline
// image view is a Vue app.
import { Fragment } from '@milkdown/prose/model'
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from '@milkdown/prose/state'
import { Decoration, DecorationSet } from '@milkdown/prose/view'
import { IMAGE_ALIGNS, imageBlockAttrs } from './editor-image-markdown.js'

const key = new PluginKey('hm-image-align')
const ICONS = {
  left: 'M3 5h18 M3 10h10 M3 14h10 M3 19h18',
  center: 'M3 5h18 M7 10h10 M7 14h10 M3 19h18',
  right: 'M3 5h18 M11 10h10 M11 14h10 M3 19h18'
}

const isImage = (node) => node?.type?.name === 'image-block'
// What the reader sees: an image without an alignment is centred.
export const shownAlign = (node) => (IMAGE_ALIGNS.includes(node?.attrs?.align) ? node.attrs.align : 'center')

const decorate = (doc, from, to) => {
  const out = []
  doc.nodesBetween(Math.max(0, from), Math.min(doc.content.size, to), (node, pos) => {
    if (isImage(node) && node.attrs.align) out.push(Decoration.node(pos, pos + node.nodeSize, { 'data-hm-align': node.attrs.align }))
    return !node.isTextblock
  })
  return out
}

// The ranges of the new document a transaction touched (an attribute step
// has an empty map, only a position).
const touched = (tr) => {
  const ranges = []
  tr.steps.forEach((step, index) => {
    const rest = tr.mapping.slice(index + 1)
    if (typeof step.attr === 'string' && Number.isInteger(step.pos)) {
      const pos = rest.map(step.pos, 1)
      ranges.push([pos, pos + 1])
      return
    }
    step.getMap().forEach((_from, _to, start, end) => ranges.push([rest.map(start, -1), rest.map(end, 1)]))
  })
  return ranges
}

// The image block an element belongs to: { pos, node } or null.
export function imageBlockOf(view, element) {
  const block = element?.closest?.('.milkdown-image-block')
  if (!block || !view?.dom.contains(block)) return null
  const pos = block.pmViewDesc?.posBefore
  const node = Number.isInteger(pos) ? view.state.doc.nodeAt(pos) : null
  return isImage(node) ? { pos, node } : null
}

const isBreak = (node) => node.type.name === 'hardbreak'
const isBlank = (node) => node.isText && !/[^ \t]/.test(node.text)
// The paragraph's children up to / after the image, without the blanks and
// line breaks that only separated them from it.
const trimEnd = (schema, nodes) => {
  const out = nodes.slice()
  while (out.length && (isBreak(out[out.length - 1]) || isBlank(out[out.length - 1]))) out.pop()
  const last = out[out.length - 1]
  if (last?.isText && /[ \t]$/.test(last.text)) out[out.length - 1] = schema.text(last.text.replace(/[ \t]+$/, ''), last.marks)
  return out
}
const trimStart = (schema, nodes) => {
  const out = nodes.slice()
  while (out.length && (isBreak(out[0]) || isBlank(out[0]))) out.shift()
  const first = out[0]
  if (first?.isText && /^[ \t]/.test(first.text)) out[0] = schema.text(first.text.replace(/^[ \t]+/, ''), first.marks)
  return out
}

// What making the image at `pos` (inside a paragraph) a block of its own
// replaces: { from, to, nodes, imageAt } or null when it cannot be one.
export function inlineImageSplit(state, pos, align = 'center') {
  const node = state.doc.nodeAt(pos)
  if (node?.type.name !== 'image' || !node.attrs.src) return null
  if (node.marks.some((mark) => mark.type.name === 'link')) return null
  const blockType = state.schema.nodes['image-block']
  const $pos = state.doc.resolve(pos)
  const para = $pos.parent
  if (!blockType || para.type.name !== 'paragraph' || $pos.depth < 1) return null
  for (let depth = $pos.depth - 1; depth > 0; depth -= 1) if (/table/.test($pos.node(depth).type.name)) return null
  const children = []
  para.forEach((child) => children.push(child))
  const index = $pos.index()
  const before = trimEnd(state.schema, children.slice(0, index))
  const after = trimStart(state.schema, children.slice(index + 1))
  const { src, alt, title } = node.attrs
  const image = blockType.create(imageBlockAttrs({ url: src, alt, title, align: align === 'center' ? '' : align }))
  const nodes = [
    before.length ? para.type.create(para.attrs, before) : null,
    image,
    after.length ? para.type.create(para.attrs, after) : null
  ].filter(Boolean)
  const container = $pos.node($pos.depth - 1)
  const at = $pos.index($pos.depth - 1)
  if (!container.canReplace(at, at + 1, Fragment.from(nodes))) return null
  const from = $pos.before()
  return { from, to: $pos.after(), nodes, imageAt: from + (before.length ? nodes[0].nodeSize : 0) }
}

// The image an element belongs to that can be aligned:
// { pos, node, inline } or null.
export function alignTargetOf(view, element) {
  const block = imageBlockOf(view, element)
  if (block) return { ...block, inline: false }
  const span = element?.closest?.('.milkdown-image-inline')
  if (!span || !view?.dom.contains(span)) return null
  const pos = span.pmViewDesc?.posBefore
  if (!Number.isInteger(pos) || !inlineImageSplit(view.state, pos)) return null
  return { pos, node: view.state.doc.nodeAt(pos), inline: true }
}

// What a target shows as chosen: '' for an image inside a paragraph (none).
export const targetAlign = (target) => (target.inline ? '' : shownAlign(target.node))

// Centring an image takes the alignment off: `![…](…)` again.
export function setImageAlign(view, element, align) {
  const target = view?.editable ? alignTargetOf(view, element) : null
  if (!target || !IMAGE_ALIGNS.includes(align) || targetAlign(target) === align) return false
  if (!target.inline) {
    view.dispatch(view.state.tr.setNodeAttribute(target.pos, 'align', align === 'center' ? '' : align))
    return true
  }
  const split = inlineImageSplit(view.state, target.pos, align)
  if (!split) return false
  const { selection } = view.state
  const tr = view.state.tr.replaceWith(split.from, split.to, split.nodes)
  // Inside the paragraph (not the paragraph selected as a node: that maps).
  if (selection.from > split.from && selection.to < split.to) tr.setSelection(selectionAfterSplit(tr.doc, selection, target.pos, split))
  view.dispatch(tr)
  return true
}

// A selection inside the paragraph that was split. The image itself → the new
// block. Text → the same text: the paragraph before keeps its start (only its
// end was trimmed), the one after its end (only its start was). Never a node
// selection for a caret: typing would replace the picture.
function selectionAfterSplit(doc, selection, imagePos, split) {
  if (selection instanceof NodeSelection && selection.from === imagePos) return NodeSelection.create(doc, split.imageAt)
  const image = doc.nodeAt(split.imageAt)
  const beforeEnd = split.imageAt - 1
  const afterStart = split.imageAt + image.nodeSize
  const after = doc.nodeAt(afterStart)
  const hasAfter = afterStart < split.from + split.nodes.reduce((size, node) => size + node.nodeSize, 0)
  const oldAfterSize = split.to - 1 - (imagePos + 1)
  const map = (pos) => {
    if (pos <= imagePos) return split.imageAt > split.from ? Math.min(pos, beforeEnd) : null
    if (!hasAfter) return null
    return afterStart + 1 + Math.max(0, pos - (imagePos + 1) - (oldAfterSize - after.content.size))
  }
  const anchor = map(selection.anchor)
  const head = map(selection.head)
  if (anchor !== null && head !== null) return TextSelection.create(doc, anchor, head)
  // A caret before the image with no text before it, or after it with none
  // after: the nearest text the other way.
  return Selection.near(doc.resolve(selection.head <= imagePos ? split.imageAt + image.nodeSize : split.imageAt), selection.head <= imagePos ? 1 : -1)
}

export function createImageAlignPlugin({ getT, onEdit }) {
  const t = (name) => getT?.(name) || name
  return new Plugin({
    key,
    state: {
      init: (_config, state) => DecorationSet.create(state.doc, decorate(state.doc, 0, state.doc.content.size)),
      apply(tr, set) {
        if (!tr.docChanged) return set
        let next = set.map(tr.mapping, tr.doc)
        for (const [from, to] of touched(tr)) {
          // The same nodes on both sides: `find` returns the decorations that
          // touch the range, so the images ending at `from` or starting at
          // `to` are redrawn too. With `decorate(from, to)` an image right
          // after a heading lost its alignment whenever the heading changed
          // (Milkdown sets heading ids after every load: aligned images under
          // a heading reopened centred, and exported / copied centred).
          const stale = next.find(from, to)
          if (stale.length) next = next.remove(stale)
          const fresh = decorate(tr.doc, from - 1, to + 1).filter((deco) => !next.find(deco.from, deco.to).some((old) => old.from === deco.from))
          if (fresh.length) next = next.add(tr.doc, fresh)
        }
        return next
      }
    },
    props: { decorations: (state) => key.getState(state) },
    view(view) {
      const buttons = (onPick) => {
        const group = document.createElement('div')
        group.className = 'hm-image-align'
        group.contentEditable = 'false'
        group.setAttribute('role', 'group')
        group.setAttribute('aria-label', t('imageMenu.align'))
        for (const align of IMAGE_ALIGNS) {
          const button = document.createElement('button')
          button.type = 'button'
          button.tabIndex = -1
          button.dataset.align = align
          button.title = t(`imageMenu.align.${align}`)
          button.setAttribute('aria-label', button.title)
          button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="${ICONS[align]}"/></svg>`
          group.appendChild(button)
        }
        // The press belongs to the button: no node selection, no drag.
        for (const type of ['pointerdown', 'mousedown', 'dblclick']) group.addEventListener(type, (event) => { event.preventDefault(); event.stopPropagation() })
        group.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          const align = event.target.closest?.('button')?.dataset.align
          if (align) onPick(align)
        })
        return group
      }
      const mark = (group, now) => {
        for (const button of group.children) button.setAttribute('aria-pressed', String(button.dataset.align === now))
      }

      // An image block: the buttons go into Crepe's operation bar.
      const markBlock = (block) => {
        const group = block?.querySelector('.hm-image-align')
        const target = group && imageBlockOf(view, block)
        if (target) mark(group, shownAlign(target.node))
      }
      const blockButtons = (block) => buttons((align) => {
        onEdit?.()
        setImageAlign(view, block, align)
        markBlock(block)
      })

      // An image inside a paragraph: an overlay at its top-right corner.
      const root = view.dom.parentElement
      const layer = document.createElement('div')
      layer.className = 'hm-image-align-layer'
      let inline = null
      let hideTimer = 0
      const hide = () => {
        clearTimeout(hideTimer)
        inline = null
        inlineGroup.dataset.show = 'false'
      }
      const inlineGroup = buttons((align) => {
        const span = inline
        hide()
        if (!span) return
        onEdit?.()
        setImageAlign(view, span, align)
      })
      inlineGroup.dataset.show = 'false'
      layer.appendChild(inlineGroup)
      root?.appendChild(layer)
      const hideSoon = () => {
        clearTimeout(hideTimer)
        hideTimer = setTimeout(hide, 300)
      }
      // Not for an icon or a badge inside a sentence.
      const MIN_SIZE = 48
      const showInline = (span) => {
        if (inline === span) return clearTimeout(hideTimer)
        const rect = view.editable ? span.querySelector('img')?.getBoundingClientRect() : null
        if (!rect || rect.width < MIN_SIZE || rect.height < MIN_SIZE || !alignTargetOf(view, span)) return
        clearTimeout(hideTimer)
        inline = span
        const origin = layer.getBoundingClientRect()
        // Its right edge 8 px inside the image's (app.css: translateX(-100%)).
        inlineGroup.style.left = `${Math.round(rect.right - origin.left - 8)}px`
        inlineGroup.style.top = `${Math.round(rect.top - origin.top + 8)}px`
        mark(inlineGroup, '')
        inlineGroup.dataset.show = 'true'
      }

      const onOver = (event) => {
        const block = event.target?.closest?.('.milkdown-image-block')
        if (block) {
          const operation = view.editable && block.querySelector('.image-wrapper > .operation')
          if (!operation) return
          if (!operation.querySelector('.hm-image-align')) operation.prepend(blockButtons(block))
          markBlock(block)
          return
        }
        const span = event.target?.closest?.('.milkdown-image-inline')
        if (span) showInline(span)
      }
      // Also on a move: an image scrolled under a resting pointer gets no
      // pointerover, nor does one whose buttons were just used.
      const onMove = (event) => {
        if (inline || event.buttons) return
        const span = event.target?.closest?.('.milkdown-image-inline')
        if (span) showInline(span)
      }
      const onOut = (event) => {
        // A finger leaves on every lift: the buttons stay until a press
        // elsewhere, a scroll or a key.
        if (!inline || event.pointerType === 'touch') return
        const to = event.relatedTarget
        if (to && (inline.contains(to) || layer.contains(to))) return
        hideSoon()
      }
      const keep = () => clearTimeout(hideTimer)
      const onDownElsewhere = (event) => {
        if (inline && !layer.contains(event.target) && !inline.contains(event.target)) hide()
      }
      view.dom.addEventListener('pointerover', onOver)
      view.dom.addEventListener('pointermove', onMove, { passive: true })
      view.dom.addEventListener('pointerout', onOut)
      layer.addEventListener('pointerover', keep)
      layer.addEventListener('pointerout', onOut)
      view.dom.addEventListener('keydown', hide, true)
      document.addEventListener('scroll', hide, true)
      document.addEventListener('pointerdown', onDownElsewhere, true)
      return {
        update: (current) => {
          if (inline && (!inline.isConnected || !current.editable)) hide()
        },
        destroy: () => {
          clearTimeout(hideTimer)
          view.dom.removeEventListener('pointerover', onOver)
          view.dom.removeEventListener('pointermove', onMove)
          view.dom.removeEventListener('pointerout', onOut)
          view.dom.removeEventListener('keydown', hide, true)
          document.removeEventListener('scroll', hide, true)
          document.removeEventListener('pointerdown', onDownElsewhere, true)
          layer.remove()
        }
      }
    }
  })
}

// A rich copy (公众号, mail, Word): the picture where the editor shows it,
// and only the picture — the clone held the caption button's icon, the caption
// box and the buttons above, and the icon was pasted next to every image.
export function materializeCopiedImageBlocks(root) {
  const place = (element, image, align) => {
    const line = root.ownerDocument.createElement('div')
    line.setAttribute('style', `text-align:${align === 'left' || align === 'right' ? align : 'center'};`)
    element.replaceWith(line)
    line.appendChild(image)
  }
  root.querySelectorAll('.milkdown-image-block').forEach((block) => {
    const image = block.querySelector('.image-wrapper > img')
    if (image) place(block, image, block.getAttribute('data-hm-align'))
  })
  // A folded section is copied from the document (toDOM), not from the DOM.
  root.querySelectorAll('img[data-type="image-block"][data-align]').forEach((image) => place(image, image, image.getAttribute('data-align')))
}
