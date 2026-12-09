import { imageBlockSchema } from '@milkdown/kit/component/image-block'
import { alignedImageHtml, visitAlignedImages } from '../lib/aligned-image.js'

export const IMAGE_ALIGNS = ['left', 'center', 'right']

const ratioPattern = /^(?:0|[1-9]\d*)(?:\.\d+)?$/
// What the serializer writes for a resized image (`ratio.toFixed(2)`).
const writtenRatioPattern = /^(?:0|[1-9]\d*)\.\d{2}$/

function parseLegacyRatio(value) {
  if (typeof value !== 'string' || !ratioPattern.test(value)) return null
  const ratio = Number(value)
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null
}

function imageText(value) {
  return typeof value === 'string' ? value : ''
}

// The image-block attributes of a Markdown image `{ url, alt, title, align }`
// — what opening the file gives. Also used when an image inside a paragraph is
// made a block of its own (editor-image-align.js), so the editor holds exactly
// what reading the written Markdown back gives.
export function imageBlockAttrs({ url, alt: rawAlt, title: rawTitle, align }) {
  const alt = imageText(rawAlt)
  const title = imageText(rawTitle)
  const legacyRatio = parseLegacyRatio(alt)
  // A resized image with no caption is written `![0.79](url)` (no
  // title): read the ratio back, or the write and the read disagree —
  // every resize of such an image (a pasted WeChat article's `![](…)`)
  // ended in「富文本与源码不一致」(Air 2026-11-29), and a saved one
  // reopened full size with「0.79」as its caption. Without a title only
  // the written spelling counts, so alt text like `![2024](…)` stays
  // alt text at its own size (the ratio used to apply to any number:
  // that image was drawn 2024 times taller).
  const isLegacyImage = legacyRatio !== null && (Boolean(title) || writtenRatioPattern.test(alt))
  return {
    src: imageText(url),
    alt: isLegacyImage ? '' : alt,
    caption: isLegacyImage ? title : title || alt,
    ratio: isLegacyImage ? legacyRatio : 1,
    align: IMAGE_ALIGNS.includes(align) ? align : ''
  }
}

// Crepe's image-block component uses Markdown's image `alt` field to persist
// its resize ratio and puts the visible caption in `title`. That rewrites a
// normal `![description](url)` as `![1.00](url)` after the next rich edit.
// Keep an explicit alt attribute in the ProseMirror node, while still reading
// the numeric syntax emitted by earlier HorseMD versions for resized images.
export const imageBlockMarkdownSchema = imageBlockSchema.extendSchema((prev) => (ctx) => {
  const schema = prev(ctx)

  return {
    ...schema,
    attrs: {
      ...schema.attrs,
      alt: { default: '', validate: 'string' },
      // '' = no alignment written (shown centred), else left / center / right
      // from `<p align="…"><img …></p>` (lib/aligned-image.js).
      align: { default: '', validate: 'string' }
    },
    // A copied image block keeps all of it. `data-align`: an `align` on the
    // <img> itself would float it in the app it is pasted into.
    toDOM: (node) => {
      const { align, ...attrs } = node.attrs
      return ['img', { 'data-type': 'image-block', ...attrs, ...(align ? { 'data-align': align } : {}) }]
    },
    parseDOM: schema.parseDOM.map((rule) => ({
      ...rule,
      getAttrs: (dom) => ({
        ...rule.getAttrs(dom),
        alt: dom.getAttribute('alt') || '',
        align: IMAGE_ALIGNS.includes(dom.getAttribute('data-align')) ? dom.getAttribute('data-align') : ''
      })
    })),
    parseMarkdown: {
      match: ({ type }) => type === 'image-block',
      runner: (state, node, type) => {
        state.addNode(type, imageBlockAttrs(node))
      }
    },
    toMarkdown: {
      match: (node) => node.type.name === 'image-block',
      runner: (state, node) => {
        const alt = imageText(node.attrs.alt)
        const caption = imageText(node.attrs.caption)
        const ratio = Number(node.attrs.ratio)
        const resized = Number.isFinite(ratio) && ratio > 0 && Math.abs(ratio - 1) > 0.001

        const image = {
          url: imageText(node.attrs.src),
          // Keep the historical numeric ratio only when a user has actually
          // resized an image. Default-size images use standard Markdown alt.
          alt: resized ? ratio.toFixed(2) : alt || caption,
          title: resized ? caption || undefined : caption && caption !== alt ? caption : undefined
        }
        // Not for an image still without a source (the upload box).
        if (IMAGE_ALIGNS.includes(node.attrs.align) && image.url) {
          state.addNode('html', undefined, alignedImageHtml({ ...image, align: node.attrs.align }))
          return
        }
        state.openNode('paragraph')
        state.addNode('image', undefined, undefined, image)
        state.closeNode()
      }
    }
  }
})

// Milkdown's remark-image-block turns a paragraph holding only an image into
// an `image-block` node but drops the paragraph's `position`. The source
// reprint engine locates every block by its source offsets, so without one it
// cannot place an edit next to a standalone image (seen as the whole document
// printed twice around the edit, then rejected by verification). Do the same
// conversion first, keeping the position; Milkdown's pass then finds nothing.
export function remarkImageBlockWithPosition() {
  return (tree) => {
    const walk = (parent) => {
      if (!Array.isArray(parent?.children)) return
      parent.children.forEach((node, index) => {
        const only = node.type === 'paragraph' && node.children?.length === 1 ? node.children[0] : null
        if (only?.type === 'image') {
          parent.children[index] = { type: 'image-block', url: only.url, alt: only.alt, title: only.title, position: node.position }
          return
        }
        walk(node)
      })
    }
    walk(tree)
    visitAlignedImages(tree, (node, index, parent, image) => {
      parent.children[index] = { type: 'image-block', ...image, position: node.position }
    })
  }
}
