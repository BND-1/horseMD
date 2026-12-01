// After a Mermaid render: make every label and connector readable on what it
// is actually drawn over (user report 2026-12-01). The palette
// (lib/mermaid-palette.js) covers the theme's own colours; this pass covers
// what a palette cannot: colours written in the diagram (`style A
// fill:#f9f`, `classDef`, a diagram's own `%%{init}%%` theme — AI-written
// diagrams nearly always carry light fills meant for a white page) and
// colours Mermaid hard-codes for some diagram types.
//
// Labels (SVG text, HTML labels inside foreignObject): the backdrop is the
// label's own background (an HTML label box), else the last filled shape
// painted before it that contains the label's centre (`isPointInFill`), else
// the page. Below 4.5:1 the label takes the theme text colour if that reads,
// else near-black / near-white (readableInk). Its fill / colour is set
// inline with !important (beats Mermaid's `<style>` and `style` statements).
// Connectors (unfilled strokes: edges, message lines, lifelines; and the
// arrowheads in <marker>s) need 3:1 against the page (WCAG non-text
// contrast); below that they take the theme line colour. Grid / tick lines
// stay faint on purpose.
//
// The SVG must be in the document (computed styles, geometry). Returns
// counts for the trace / tests.
import { contrast, luminance as luminanceOf, over, parseColor, readableInk, toHex } from '../lib/mermaid-palette.js'

const SHAPES = 'rect, circle, ellipse, polygon, path, polyline'
const CONNECTORS = 'path, line, polyline'
const SKIP_CONTAINERS = 'defs, marker, clipPath, mask, pattern, symbol'
const FAINT_ON_PURPOSE = /\b(grid|tick|domain|radarGraticule|graticule)\b/i

const visibleAlpha = (el) => {
  let alpha = 1
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    const cs = getComputedStyle(node)
    if (cs.display === 'none' || cs.visibility === 'hidden') return 0
    alpha *= parseFloat(cs.opacity || '1')
    if (node.tagName?.toLowerCase() === 'svg' && !node.parentElement?.closest('svg')) break
  }
  return alpha
}

const classChain = (el, root) => {
  const parts = []
  for (let node = el; node && node !== root; node = node.parentElement) {
    parts.push(node.getAttribute?.('class') || '', node.id || '')
  }
  return parts.join(' ')
}

function paintOf(el, prop, page) {
  const cs = getComputedStyle(el)
  const raw = cs[prop]
  if (!raw || raw.startsWith('url(')) return null
  const color = parseColor(raw)
  if (!color) return null
  // fill-opacity / stroke-opacity; element and ancestor opacity via visibleAlpha.
  const own = prop === 'fill' ? cs.fillOpacity : prop === 'stroke' ? cs.strokeOpacity : '1'
  const opacity = parseFloat(own || '1')
  const a = (color.a ?? 1) * (Number.isFinite(opacity) ? opacity : 1) * visibleAlpha(el)
  return { color: over({ ...color, a }, page), alpha: a }
}

// Five points across a label: its backdrop is what most of them sit on (a
// label straddling a dot's edge reads on the area around it).
function samplesOf(el) {
  const r = el.getBoundingClientRect()
  if (!r.width && !r.height) return null
  const cx = r.left + r.width / 2
  const cy = r.top + r.height / 2
  return [
    { x: cx, y: cy },
    { x: r.left + r.width * 0.25, y: cy },
    { x: r.left + r.width * 0.75, y: cy },
    { x: cx, y: r.top + r.height * 0.3 },
    { x: cx, y: r.top + r.height * 0.7 }
  ]
}

function majority(colors) {
  const counts = new Map()
  for (const c of colors) {
    const key = toHex(c)
    counts.set(key, { c, n: (counts.get(key)?.n || 0) + 1 })
  }
  let best = null
  for (const entry of counts.values()) if (!best || entry.n > best.n) best = entry
  return best?.c || colors[0]
}

// Chromium's isPointInFill takes an SVGPoint only (a DOMPoint throws).
function contains(shape, point) {
  try {
    const ctm = shape.getScreenCTM?.()
    const owner = shape.ownerSVGElement
    if (!ctm || !owner || typeof shape.isPointInFill !== 'function') return false
    const local = new DOMPoint(point.x, point.y).matrixTransform(ctm.inverse())
    const svgPoint = owner.createSVGPoint()
    svgPoint.x = local.x
    svgPoint.y = local.y
    return shape.isPointInFill(svgPoint)
  } catch {
    return false
  }
}

// Text-bearing elements: SVG <text> and HTML elements in a foreignObject
// that hold text of their own.
function labelsOf(svg) {
  const out = []
  svg.querySelectorAll('text').forEach((el) => {
    if (el.closest(SKIP_CONTAINERS)) return
    if ((el.textContent || '').trim()) out.push({ el, html: false })
  })
  svg.querySelectorAll('foreignObject *').forEach((el) => {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    if (own) out.push({ el, html: true })
  })
  return out
}

export function fixMermaidContrast(svg, { page, text, line, minText = 4.5, minLine = 3 } = {}) {
  const stats = { labels: 0, labelsFixed: 0, connectors: 0, connectorsFixed: 0, markersFixed: 0 }
  if (!svg) return stats
  let pageColor = over(parseColor(page) || { r: 255, g: 255, b: 255, a: 1 }, { r: 255, g: 255, b: 255, a: 1 })
  // A diagram that paints its own background (some themes / diagram types).
  const own = paintOf(svg, 'backgroundColor', pageColor)
  if (own && own.alpha >= 0.35) pageColor = own.color
  const textColor = parseColor(text) ? over(parseColor(text), pageColor) : null
  const lineColor = parseColor(line) ? over(parseColor(line), pageColor) : null

  // Filled shapes in paint (document) order, with their client rects.
  const shapes = []
  svg.querySelectorAll(SHAPES).forEach((el) => {
    if (el.closest(SKIP_CONTAINERS)) return
    const fill = paintOf(el, 'fill', pageColor)
    if (!fill || fill.alpha < 0.35) return
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return
    shapes.push({ el, color: fill.color, rect })
  })

  for (const { el, html } of labelsOf(svg)) {
    const own = paintOf(el, html ? 'color' : 'fill', pageColor)
    if (!own || own.alpha < 0.05) continue
    const points = samplesOf(el)
    if (!points) continue
    stats.labels++
    let backdrop = null
    if (html) {
      for (let node = el; node && node.tagName?.toLowerCase() !== 'foreignobject'; node = node.parentElement) {
        const bg = paintOf(node, 'backgroundColor', pageColor)
        if (bg && bg.alpha >= 0.35) { backdrop = bg.color; break }
      }
    }
    if (!backdrop) {
      const anchor = html ? el.closest('foreignObject') || el : el
      const under = (point) => {
        for (let i = shapes.length - 1; i >= 0; i--) {
          const s = shapes[i]
          if (!(s.el.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING)) continue
          const r = s.rect
          if (point.x < r.left || point.x > r.right || point.y < r.top || point.y > r.bottom) continue
          if (contains(s.el, point)) return s.color
        }
        return pageColor
      }
      backdrop = majority(points.map(under))
    }
    if (contrast(own.color, backdrop) >= minText) continue
    const ink = toHex(readableInk(backdrop, textColor, minText))
    el.style.setProperty(html ? 'color' : 'fill', ink, 'important')
    if (!html) el.querySelectorAll('tspan').forEach((t) => t.style.setProperty('fill', ink, 'important'))
    el.setAttribute('data-hm-contrast', 'fixed')
    stats.labelsFixed++
  }

  svg.querySelectorAll(CONNECTORS).forEach((el) => {
    if (el.closest(SKIP_CONTAINERS)) return
    const fill = paintOf(el, 'fill', pageColor)
    if (fill && fill.alpha >= 0.35) return // a shape, not a connector
    const stroke = paintOf(el, 'stroke', pageColor)
    if (!stroke || stroke.alpha < 0.05) return
    const width = parseFloat(getComputedStyle(el).strokeWidth || '1')
    if (!(width > 0)) return
    if (FAINT_ON_PURPOSE.test(classChain(el, svg))) return
    stats.connectors++
    if (contrast(stroke.color, pageColor) >= minLine) return
    el.style.setProperty('stroke', toHex(readableInk(pageColor, lineColor, minLine)), 'important')
    el.setAttribute('data-hm-contrast', 'fixed')
    stats.connectorsFixed++
  })

  // Sankey links blend with `multiply`: on a dark page that is black.
  if (luminanceOf(pageColor) < 0.18) {
    svg.querySelectorAll('*').forEach((el) => {
      if (getComputedStyle(el).mixBlendMode === 'multiply') el.style.setProperty('mix-blend-mode', 'normal', 'important')
    })
  }

  svg.querySelectorAll('marker *').forEach((el) => {
    if (!/^(path|polygon|circle|rect|line|polyline|ellipse)$/i.test(el.tagName)) return
    for (const prop of ['fill', 'stroke']) {
      const paint = paintOf(el, prop, pageColor)
      if (!paint || paint.alpha < 0.05) continue
      if (contrast(paint.color, pageColor) >= minLine) continue
      el.style.setProperty(prop, toHex(readableInk(pageColor, lineColor, minLine)), 'important')
      el.setAttribute('data-hm-contrast', 'fixed')
      stats.markersFixed++
    }
  })
  return stats
}
