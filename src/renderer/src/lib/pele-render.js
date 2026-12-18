// Mermaid source → SVG text with Pele (#208). Pele draws at once (no DOM, no
// queue), so after the first load a diagram can be redrawn within the same
// task. Loaded on demand, like Mermaid.
import { loadKatex } from './katex-lazy.js'
import { PELE_FONT, withBetaName } from './pele-look.js'

let pele = null
let katex = null
let loading = null
let seq = 0

// Below this a long left-to-right chart is drawn top to bottom (a phone, a
// narrow pane). Pele's own 640 px would turn charts in an ordinary window.
const UPRIGHT_BELOW = 480

const HAS_MATH = /\$\$[\s\S]+?\$\$/

export const peleReady = (code) => Boolean(pele && (katex || !HAS_MATH.test(code)))

export async function loadPele(code = '') {
  if (!pele) {
    loading ||= import('pele').catch((error) => { loading = null; throw error })
    pele = await loading
  }
  // Pele brings no typesetter for `$$…$$` in labels.
  if (!katex && HAS_MATH.test(code)) katex = await loadKatex()
}

// MathML only: KaTeX's HTML needs its stylesheet, which an exported file or
// an <img> does not have. Pele needs the size, so it is measured on the page.
function typesetMath(tex, size) {
  if (!katex) return null
  const probe = document.createElement('div')
  probe.style.cssText = `position:absolute;left:-9999px;top:0;visibility:hidden;display:inline-block;white-space:nowrap;line-height:normal;font-size:${size}px`
  try {
    probe.innerHTML = katex.renderToString(tex, { displayMode: true, output: 'mathml' })
    const math = probe.querySelector('math')
    if (!math) return null
    // KaTeX keeps the TeX in an <annotation>. The preview's sanitizer drops
    // that tag but not its text, which then showed beside the formula.
    math.querySelectorAll('annotation').forEach((node) => node.remove())
    math.querySelectorAll('semantics').forEach((node) => node.replaceWith(...node.childNodes))
    document.body.append(probe)
    const { width, height } = math.getBoundingClientRect()
    return width > 0 && height > 0 ? { html: math.outerHTML, width, height } : null
  } catch {
    return null // the label shows the TeX
  } finally {
    probe.remove()
  }
}

// Throws Pele's error (`code`, `message`). `width`: the room there is — labels
// wrap and, on a phone, a long left-to-right chart turns top to bottom.
export function renderPele(code, { width = 0, fontFamily = '' } = {}) {
  const options = {
    idPrefix: `hm-d${++seq}`,
    fontFamily: fontFamily || PELE_FONT,
    math: typesetMath,
    ...(width > 0 ? { maxWidth: width, directionBreakpoint: UPRIGHT_BELOW } : {})
  }
  try {
    return pele.render(code, options).svg
  } catch (error) {
    const alias = error?.code === 'unsupported-diagram' ? withBetaName(code) : null
    if (!alias) throw error
    return pele.render(alias, options).svg
  }
}
