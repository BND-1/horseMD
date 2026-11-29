import { imageBlockSchema } from '@milkdown/kit/component/image-block'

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
      alt: { default: '', validate: 'string' }
    },
    parseMarkdown: {
      match: ({ type }) => type === 'image-block',
      runner: (state, node, type) => {
        const alt = imageText(node.alt)
        const title = imageText(node.title)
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

        state.addNode(type, {
          src: imageText(node.url),
          alt: isLegacyImage ? '' : alt,
          caption: isLegacyImage ? title : title || alt,
          ratio: isLegacyImage ? legacyRatio : 1
        })
      }
    },
    toMarkdown: {
      match: (node) => node.type.name === 'image-block',
      runner: (state, node) => {
        const alt = imageText(node.attrs.alt)
        const caption = imageText(node.attrs.caption)
        const ratio = Number(node.attrs.ratio)
        const resized = Number.isFinite(ratio) && ratio > 0 && Math.abs(ratio - 1) > 0.001

        state.openNode('paragraph')
        state.addNode('image', undefined, undefined, {
          url: imageText(node.attrs.src),
          // Keep the historical numeric ratio only when a user has actually
          // resized an image. Default-size images use standard Markdown alt.
          alt: resized ? ratio.toFixed(2) : alt || caption,
          title: resized ? caption || undefined : caption && caption !== alt ? caption : undefined
        })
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
  }
}
