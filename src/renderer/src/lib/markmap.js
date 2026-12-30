// ```markmap: a Markdown outline (headings, lists) as a mind map (user request
// 2026-12-30), drawn by the official packages (@markmap/parse, @markmap/render,
// MIT): text → tree → SVG, no script and no HTML of the document in it, nothing
// from the network. Loaded with the first map.
export const isMarkmapLanguage = (language) => /^markmap$/i.test(String(language || '').trim())

let modules = null
const load = () => (modules ??= Promise.all([import('@markmap/parse'), import('@markmap/render')])
  .then(([{ parse }, render]) => ({ parse, render, measurer: render.createCanvasMeasurer(), plugins: [render.basicContent, render.createImageContent({ allow: () => false })] }))
  .catch((error) => { modules = null; throw error }))

// What maps written for Obsidian or VS Code (markmap 0.x) call the same things.
const OLD_NAMES = { colorFreezeLevel: 'colorDepth', initialExpandLevel: 'foldLevel', maxWidth: 'wrapWidth', spacingHorizontal: 'levelGap', spacingVertical: 'siblingGap' }
export function markmapOptions(input) {
  const out = {}
  for (const [name, value] of Object.entries(input && typeof input === 'object' ? input : {})) {
    // -1: all of it open; 0: written for "not wrapped" by hand, kept.
    if (name === 'initialExpandLevel' && !(Number(value) >= 0)) continue
    out[OLD_NAMES[name] || name] = OLD_NAMES[name] && value !== '' && Number.isFinite(Number(value)) ? Number(value) : value
  }
  return out
}

const walk = (node, visit, depth = 0) => { visit(node, depth); for (const child of node.children) walk(child, visit, depth + 1) }

// The nodes closed when the map is first shown: `foldLevel`, and
// `<!-- markmap: fold -->` in a line.
function foldedAtFirst(root, foldLevel) {
  const folded = new Set()
  const visit = (node, depth, all) => {
    const every = all || Boolean(node.data.foldAll)
    if (node.children.length && (every || node.data.fold || (foldLevel >= 0 && depth >= foldLevel))) folded.add(node.id)
    for (const child of node.children) visit(child, depth + 1, every)
  }
  visit(root, 0, false)
  return folded
}

const PAD = 6
const num = (value) => String(Math.round(value * 100) / 100)

// → { svg, folded, branches } or null when there is nothing to draw.
// `folded`: ids of the closed nodes; left out, as the map says itself.
// `dark`: for a dark page. `page`: colours of the page (CSS values) instead of
// the map's own paper.
export async function drawMarkmap(source, { id = '', folded = null, dark = false, page = null } = {}) {
  const { parse, render, measurer, plugins } = await load()
  const { root, frontmatter } = parse(String(source || '').replace(/\r\n?/g, '\n'))
  if (!root.children.length && !root.content.length) return null
  const { options, json } = render.resolveRenderOptions({ wrapWidth: 320 }, markmapOptions(frontmatter?.markmap))
  const branches = new Set()
  walk(root, (node) => { if (node.children.length) branches.add(node.id) })
  const closed = folded ? new Set([...folded].filter((each) => branches.has(each))) : foldedAtFirst(root, json.foldLevel ?? -1)
  const result = render.renderTree(root, { ...options, measurer, plugins, folded: closed })
  const { theme, bounds } = result
  const tokens = { ...theme.tokens, ...(dark ? theme.darkTokens : {}), ...page }
  const [x, y, width, height] = [bounds.x - PAD, bounds.y - PAD, bounds.width + 2 * PAD, bounds.height + 2 * PAD]
  // A node with something below it can be pressed; edges carry ids too.
  const drawing = render.primitivesToSVG(result.primitives)
    .replace(/(<g transform="[^"]*"(?: opacity="[^"]*")? data-node-id=")([^"]*)"/g, (all, start, node) => (branches.has(node) ? `${start}${node}" class="hm-markmap-branch"` : all))
  const colours = render.tokensToCSS(tokens).replace(/"/g, '&quot;')
  const paper = page ? '' : `<rect x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(height)}" style="fill:var(--mm-bg)"/>`
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg"${id ? ` id="${id}"` : ''} class="hm-markmap" width="${num(width)}" height="${num(height)}" viewBox="${[x, y, width, height].map(num).join(' ')}" style="${colours}">${paper}${drawing}</svg>`,
    folded: closed,
    branches
  }
}

// All of it open, on white: exports and the enlarged picture. '' when it cannot be drawn.
export const renderMarkmapForExport = (source) => drawMarkmap(source, { folded: [] }).then((map) => map?.svg || '', () => '')
