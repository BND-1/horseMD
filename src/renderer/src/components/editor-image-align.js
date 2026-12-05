// Left / centre / right for an image on its own line (user request
// 2026-12-04). Three buttons beside Crepe's caption button while the pointer
// is on the image (Notion, Feishu), and 对齐 in the image context menu. The
// Markdown is lib/aligned-image.js.
//
// Crepe's image block is a compiled Vue node view: it knows src, caption and
// ratio only. The alignment therefore shows through a node decoration
// (`data-hm-align` on the block, app.css), and the buttons are put into its
// `.operation` element from outside when the pointer first comes over it.
import { Plugin, PluginKey } from '@milkdown/prose/state'
import { Decoration, DecorationSet } from '@milkdown/prose/view'
import { IMAGE_ALIGNS } from './editor-image-markdown.js'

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

// Centring an image takes the alignment off: `![…](…)` again.
export function setImageAlign(view, element, align) {
  const target = view?.editable ? imageBlockOf(view, element) : null
  if (!target || !IMAGE_ALIGNS.includes(align) || shownAlign(target.node) === align) return false
  view.dispatch(view.state.tr.setNodeAttribute(target.pos, 'align', align === 'center' ? '' : align))
  return true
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
          const stale = next.find(from, to).filter((deco) => deco.from >= from - 1 && deco.from <= to)
          if (stale.length) next = next.remove(stale)
          const fresh = decorate(tr.doc, from, to).filter((deco) => !next.find(deco.from, deco.to).some((old) => old.from === deco.from))
          if (fresh.length) next = next.add(tr.doc, fresh)
        }
        return next
      }
    },
    props: { decorations: (state) => key.getState(state) },
    view(view) {
      const mark = (block) => {
        const group = block?.querySelector('.hm-image-align')
        const target = group && imageBlockOf(view, block)
        if (!target) return
        const now = shownAlign(target.node)
        for (const button of group.children) button.setAttribute('aria-pressed', String(button.dataset.align === now))
      }
      const build = (block) => {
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
          if (!align) return
          onEdit?.()
          setImageAlign(view, group, align)
          mark(block)
        })
        return group
      }
      const onOver = (event) => {
        const block = event.target?.closest?.('.milkdown-image-block')
        const operation = view.editable && block?.querySelector('.image-wrapper > .operation')
        if (!operation) return
        if (!operation.querySelector('.hm-image-align')) operation.prepend(build(block))
        mark(block)
      }
      view.dom.addEventListener('pointerover', onOver)
      return { destroy: () => view.dom.removeEventListener('pointerover', onOver) }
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
