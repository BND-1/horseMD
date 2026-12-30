// Live Mermaid rendering for ```mermaid code blocks — via Crepe's built-in
// code-block "preview" mechanism, the same one LaTeX uses. The diagram is the
// block's preview, shown by default with the source hidden; the code block's own
// toolbar gets a Hide/Edit toggle (next to Copy). No custom widget decoration.
//
// Two renderers (#208): Pele (lib/pele-render.js, Obsidian's; the default)
// draws in under a millisecond and lays out for the width there is; Mermaid
// draws what Pele cannot — a diagram with its own theme, HTML labels, anything
// Pele rejects (lib/pele-look.js `needsMermaid`, `peleFailed` below) — and
// everything when Settings › 编辑器 › 图表渲染 says so. Both are loaded lazily
// (dynamic import) only when a diagram is present.
// Colours follow the document's theme (lib/mermaid-palette.js: Mermaid's
// `base` theme with variables from the colours on screen; a Typora theme's
// `--mermaid-theme` is kept), every label / connector is then made readable
// on what it is drawn over (editor-mermaid-contrast.js), and every diagram is
// drawn again when the theme changes (watchAppearance). Rendered SVGs are
// cached by look::code, so switching back and forth is instant.
import { isDarkColor, mermaidLook, parseColor, sourceChoosesTheme } from '../lib/mermaid-palette.js'
import { fixMermaidContrast } from './editor-mermaid-contrast.js'
import { needsMermaid, normalizeDiagramEngine, PELE_VARIABLES, peleVariables } from '../lib/pele-look.js'
import { loadPele, peleReady, renderPele } from '../lib/pele-render.js'

const cache = new Map()
// Renders in flight, keyed by theme::code → array of waiting onDone callbacks.
// Using a Map (not a Set) means a SECOND block with the same source (or any
// caller that arrives mid-render) still gets its onDone fired when the render
// lands — otherwise it would sit on "rendering…" forever.
const pending = new Map()
// Mermaid maintains module-level rendering state (including the temporary SVG
// target). Rendering different diagrams concurrently can therefore strand every
// caller in its loading state. Keep the work queue module-local and serialize
// every actual `mermaid.render()` call; callers for the same source still share
// one queued job through `pending` above.
let renderQueue = Promise.resolve()
// CodeMirror emits a document update for every keystroke. A Mermaid render is
// asynchronous, so an older, temporarily-invalid source (for example `B -->`)
// can finish after the user has completed `B --> C`. Track the actual block,
// rather than only its Vue callback: Milkdown's callback is created during the
// first preview render and is not guaranteed to be recreated on each keystroke.
const previewBlockByCallback = new WeakMap()
const latestPreviewSource = new WeakMap()
const pendingPreviewRefresh = new WeakMap()
let mermaidMod = null
let mermaidInitKey = null // the config mermaid was last initialize()d with
let idSeq = 0 // monotonic render id (guaranteed unique, unlike Math.random)

// Sources Pele rejected → its error. Depends on the source only, not the look.
const peleFailed = new Map()
const MAX_CACHED = 600
const remember = (map, key, value) => {
  map.delete(key)
  map.set(key, value)
  if (map.size > MAX_CACHED) map.delete(map.keys().next().value)
}

let engineSetting = normalizeDiagramEngine()
export function setDiagramEngine(value) {
  const next = normalizeDiagramEngine(value)
  if (next === engineSetting) return
  engineSetting = next
  refreshAllMermaidPreviews({ force: true })
}
const engineFor = (code) => (
  engineSetting === 'mermaid' || needsMermaid(code) || peleFailed.has(code) ? 'mermaid' : 'pele'
)

async function getMermaid() {
  if (mermaidMod) return mermaidMod
  const m = await import('mermaid')
  mermaidMod = m.default || m
  return mermaidMod
}

const keyFor = (look, code) => look + '::' + code
// Pele's drawing depends on the width too; Mermaid's does not.
const lookKey = (look, engine) => (engine === 'pele' ? look.peleKey : look.key)

// ---- The look: colours on screen → Mermaid config ----
// Exports print on white paper with Mermaid's default theme (as before).
const EXPORT_LOOK = {
  key: 'export',
  init: { theme: 'default' },
  page: { background: '#ffffff', text: '#333333', dark: false },
  line: '#333333'
}
const EXPORT_WIDTH = 720 // a page's text width

// A diagram for paper / the white lightbox: the theme's accent on white.
function exportLook() {
  return withPele(EXPORT_LOOK, {
    background: EXPORT_LOOK.page.background,
    text: EXPORT_LOOK.page.text,
    accent: resolveColorVar('--accent')
  }, { width: EXPORT_WIDTH })
}

function withPele(look, colors, { width = 0, own = {}, fontFamily = '' } = {}) {
  const variables = { ...peleVariables(colors), ...own }
  return {
    ...look,
    colorKey: look.key + JSON.stringify(variables), // without the width
    pele: { variables, width, fontFamily },
    peleKey: `pele:${look.key === 'export' ? 'export:' : ''}${width}:${fontFamily}:${JSON.stringify(variables)}`
  }
}

// ---- The width there is for a diagram ----
// Reported by a ResizeObserver, so reading it never forces a layout. In steps
// of 20 px: dragging a divider does not redraw on every pixel.
let contentWidth = 0
let widthTimer = null
const watchedContents = new WeakSet()
const widthStep = (px) => Math.max(200, Math.floor(px / 20) * 20)
const widthObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
  let changed = false
  for (const { target, contentRect } of entries) {
    if (!target.isConnected) {
      widthObserver.unobserve(target) // a closed tab
      watchedContents.delete(target)
      continue
    }
    if (!(contentRect.width > 0)) continue // a tab in the background
    const width = widthStep(contentRect.width)
    if (width !== contentWidth) changed = true
    contentWidth = width
  }
  if (!changed) return
  clearTimeout(widthTimer)
  widthTimer = setTimeout(() => refreshAllMermaidPreviews({ visibleOnly: true }), 120)
})
function watchWidth(content) {
  if (!widthObserver || !content?.offsetParent || watchedContents.has(content)) return
  watchedContents.add(content)
  const style = getComputedStyle(content)
  const width = content.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  if (width > 0) contentWidth = widthStep(width)
  widthObserver.observe(content)
}

function opaqueBackgroundBehind(el) {
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    const value = getComputedStyle(node).backgroundColor
    const color = parseColor(value)
    if (color && color.a >= 0.5) return value
  }
  const root = getComputedStyle(document.documentElement).backgroundColor
  return parseColor(root)?.a >= 0.5 ? root : '#ffffff'
}

function resolveColorVar(name) {
  const probe = document.createElement('span')
  probe.style.cssText = `position:absolute;visibility:hidden;color:var(${name})`
  document.body.appendChild(probe)
  const value = getComputedStyle(probe).color
  probe.remove()
  return value
}

// The editor content's page background (built-in themes: the editor surface;
// a Typora theme: #write / body), its text colour and the accent. A custom
// theme may name a Mermaid theme / font (Typora's variables).
const visibleContent = () => [...document.querySelectorAll('.milkdown .ProseMirror')].find((el) => el.offsetParent)
function readLook() {
  const content = visibleContent() || document.querySelector('.milkdown .ProseMirror')
  if (!content) return null
  return lookFor(content)
}

function lookFor(content) {
  const contentStyle = getComputedStyle(content)
  const own = {}
  for (const name of PELE_VARIABLES) {
    const value = contentStyle.getPropertyValue(name).trim()
    if (value) own[name] = value
  }
  const custom = document.body.classList.contains('hm-has-custom-theme')
  const themeVar = (name) => (
    getComputedStyle(document.documentElement).getPropertyValue(name) ||
    getComputedStyle(document.body).getPropertyValue(name)
  ).trim()
  const colors = {
    background: opaqueBackgroundBehind(content),
    text: contentStyle.color,
    accent: resolveColorVar('--accent')
  }
  const fontFamily = custom ? themeVar('--mermaid-font-family') : ''
  const typoraTheme = custom ? themeVar('--mermaid-theme') : ''
  const look = mermaidLook({ ...colors, typoraTheme, fontFamily })
  return withPele(look, colors, { width: contentWidth, own, fontFamily })
}

// A theme that names Mermaid's theme (Typora) wants Mermaid's drawing.
const engineInLook = (look, code) => (look.key.startsWith('typora:') ? 'mermaid' : engineFor(code))

// Read once per burst of renders (a document opening asks for every diagram
// at once); the appearance observer drops it at once.
// Before the editor content is in the document (a diagram can render while
// Crepe is still mounting) the body stands in, uncached; diagrams drawn for
// a look that is no longer current are drawn again (stale check below).
let lookCache = null
let lookAt = 0
let lastShownLook = null
function currentLook() {
  const now = performance.now()
  if (lookCache && lookCache.pele.width !== contentWidth) lookCache = null
  if (!lookCache || now - lookAt > 250) {
    const look = readLook()
    if (!look) return lookFor(document.body)
    lookCache = look
    lookAt = now
  }
  return lookCache
}

// A short id of a look, stamped on its SVGs (data-hm-mermaid-look).
const lookId = (key) => {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}

let staleTimer = null
function noteLook(look) {
  if (lastShownLook !== null && lastShownLook !== look.colorKey) {
    clearTimeout(staleTimer)
    staleTimer = setTimeout(refreshAllMermaidPreviews, 60)
  }
  lastShownLook = look.colorKey
}

// Theme switches (body classes), custom theme / snippet CSS (<head>) and a
// late first theme application all re-read the look; when it changed, every
// diagram in this window is drawn again.
const appearanceListeners = new Set()
export function onAppearanceChange(listener) {
  appearanceListeners.add(listener)
  watchAppearance()
}
export const pageBackground = () => opaqueBackgroundBehind(visibleContent() || document.body)
export const isPageDark = () => isDarkColor(parseColor(pageBackground()))
let appearanceObserver = null
let appearanceTimer = null
function watchAppearance() {
  if (appearanceObserver || typeof MutationObserver === 'undefined') return
  appearanceObserver = new MutationObserver(() => {
    clearTimeout(appearanceTimer)
    appearanceTimer = setTimeout(() => {
      for (const listener of appearanceListeners) listener()
      lookCache = null
      const look = currentLook()
      if (lastShownLook === null || look.colorKey === lastShownLook) return
      lastShownLook = look.colorKey
      refreshAllMermaidPreviews()
    }, 60)
  })
  appearanceObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] })
  appearanceObserver.observe(document.head, { childList: true, subtree: true, characterData: true })
}

// Draws again every diagram shown for another look (or not drawn yet).
// `visibleOnly`: the width changed — tabs in the background are measured when
// they are shown. `force`: the renderer changed.
export function refreshAllMermaidPreviews({ visibleOnly = false, force = false } = {}) {
  lookCache = null
  const look = currentLook()
  const current = new Set([lookId(look.key), lookId(look.peleKey)])
  document.querySelectorAll('.milkdown-code-block').forEach((block) => {
    if (visibleOnly && !block.offsetParent) return
    const svg = block.querySelector('.preview > svg[data-hm-mermaid-look]')
    if (!force && svg && current.has(svg.getAttribute('data-hm-mermaid-look'))) return
    const source = latestPreviewSource.get(block) ?? blockSource(block)
    if (source) refreshMermaidPreviewFromCodeBlock(block, source, 0)
  })
}

// The contrast pass needs the SVG in the document (computed styles,
// geometry): an invisible host off screen (opacity, not visibility — the
// pass skips hidden elements).
function finishSvg(svgText, look, { engine = 'mermaid', id = '' } = {}) {
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;left:-100000px;top:0;width:1600px;opacity:0;pointer-events:none;contain:layout style'
  host.innerHTML = svgText
  document.body.appendChild(host)
  try {
    const svg = host.querySelector('svg')
    if (!svg) return svgText
    if (engine === 'pele') {
      // The same id as Mermaid's SVGs: what the lightbox, the preview's CSS
      // and the tests go by. The colours travel with the SVG, so a copy in an
      // exported file or an image keeps them.
      svg.id = id
      for (const [name, value] of Object.entries(look.pele.variables)) svg.style.setProperty(name, value)
    }
    svg.setAttribute('data-hm-diagram-engine', engine)
    fixMermaidContrast(svg, { page: look.page.background, text: look.page.text, line: look.line })
    // Milkdown's preview panel sanitizes with DOMPurify, whose list lacks
    // `dominant-baseline` (the only attribute of Mermaid 11's output it
    // drops): a quadrant chart opened from a file drew its title above the
    // diagram and its point labels over the points, until a redraw (which
    // bypasses the panel) put them back. The value in effect goes inline.
    svg.querySelectorAll('[dominant-baseline]').forEach((el) => {
      const value = getComputedStyle(el).dominantBaseline
      if (value) el.style.setProperty('dominant-baseline', value)
    })
    svg.setAttribute('data-hm-mermaid-bg', look.page.background)
    svg.setAttribute('data-hm-mermaid-look', lookId(lookKey(look, engine)))
    return host.innerHTML
  } catch (error) {
    globalThis.__hmLastMermaidFixError = String(error?.stack || error)
    return svgText
  } finally {
    host.remove()
  }
}
// Markdown copied from Windows editors can retain CRLF inside a fenced block,
// while CodeMirror exposes the same document as LF lines. Preview freshness is
// source-sensitive, so every path must use one canonical newline representation
// or a successful render is incorrectly discarded as stale.
const normalizeMermaidSource = (code) => String(code || '').replace(/\r\n?/g, '\n')
const canonicalMermaidSource = (code) => normalizeMermaidSource(code).trim()

function queueMermaidRender(job) {
  // Keep the queue alive after an individual failure so a bad diagram can never
  // block every later diagram in the document.
  const run = renderQueue.then(job, job)
  renderQueue = run.catch(() => {})
  return run
}

const removeRenderTarget = (id) => {
  document.getElementById(id)?.remove()
  document.getElementById('d' + id)?.remove()
}

// Pele's drawing, cached. null: Pele rejected it (kept in peleFailed).
function drawWithPele(look, code) {
  const key = keyFor(look.peleKey, code)
  const hit = cache.get(key)
  if (hit) return hit
  try {
    const svg = renderPele(code, look.pele)
    const result = { svg: finishSvg(svg, look, { engine: 'pele', id: 'hm-mermaid-' + ++idSeq }) }
    remember(cache, key, result)
    return result
  } catch (error) {
    remember(peleFailed, code, { code: error?.code || '', message: error?.message || String(error) })
    return null
  }
}

// Render `code` to an SVG (async, cached), then call every onDone waiting on it.
// Mermaid is initialize()d at most once per theme (re-initializing on every
// render is a known way to break subsequent diagrams). The first render after
// the lazy import can race with Mermaid's init, so retry the same queued job once
// before caching an error. Importantly, the retry keeps *all* existing waiters.
async function ensureRender(look, code, onDone, { live = false } = {}) {
  if (engineInLook(look, code) === 'pele') {
    if (cache.has(keyFor(look.peleKey, code))) {
      onDone?.()
      return
    }
    try {
      await loadPele(code)
      if (live) watchWidth(visibleContent())
      drawWithPele(live ? currentLook() : look, code)
    } catch (error) {
      remember(peleFailed, code, { code: 'load', message: String(error?.message || error) })
    }
    // Drawn, or Mermaid's turn: the waiter asks again and finds either.
    if (engineInLook(look, code) === 'pele') {
      onDone?.()
      return
    }
  }
  const k = keyFor(look.key, code)
  if (cache.has(k)) {
    onDone?.()
    return
  }
  const waiters = pending.get(k)
  if (waiters) {
    // Already rendering this exact source — just queue, don't start a second.
    waiters.push(onDone)
    return
  }
  pending.set(k, onDone ? [onDone] : [])
  void queueMermaidRender(async () => {
    // A live preview is drawn for the look current when its turn comes (the
    // queue can be seconds behind a theme switch or the editor mounting).
    const drawLook = live ? currentLook() : look
    const renderOnce = async () => {
      const id = 'hm-mermaid-' + ++idSeq
      try {
        const mermaid = await getMermaid()
        // A diagram that names its own theme keeps it (Mermaid's directive
        // wins over the site theme, but the site's variables would still
        // repaint it): plain defaults for those.
        const own = sourceChoosesTheme(code)
        const initKey = own ? 'own-theme' : drawLook.key
        if (mermaidInitKey !== initKey) {
          mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', ...(own ? { theme: 'default' } : drawLook.init) })
          mermaidInitKey = initKey
        }
        const { svg } = await mermaid.render(id, code)
        return { svg: finishSvg(svg, drawLook) }
      } catch (e) {
        return { error: (e && e.message) || String(e) }
      } finally {
        removeRenderTarget(id)
      }
    }

    let result = await renderOnce()
    if (result.error) {
      await new Promise((resolve) => setTimeout(resolve, 300))
      result = await renderOnce()
    }
    if (result.error) result = await lastResort(drawLook, code, result)
    // Stored for the look it was drawn for; the waiters ask again with the
    // current look and find it.
    remember(cache, keyFor(drawLook.key, code), result)
    const cbs = pending.get(k) || []
    pending.delete(k)
    cbs.forEach((cb) => cb?.())
  })
}

// Mermaid failed too. Pele knows newer diagram types than our Mermaid, so a
// diagram that never went there gets its try; otherwise the clearer message:
// Pele's, unless it did not even know the diagram type.
async function lastResort(look, code, result) {
  if (!peleFailed.has(code)) {
    try {
      await loadPele(code)
      const drawn = drawWithPele(look, code)
      if (drawn) return drawn
    } catch {
      return result
    }
  }
  const failure = peleFailed.get(code)
  return failure && !['unsupported-diagram', 'load'].includes(failure.code) ? { error: failure.message } : result
}

// A diagram shown at another size (lightbox, PDF): its own size goes, the rest
// stays — Mermaid's root style is only a size, Pele's also holds its colours
// and font (without them every shape is black).
export function clearDiagramSize(svg) {
  if (svg.getAttribute('data-hm-diagram-engine') !== 'pele') {
    svg.removeAttribute('style')
    return
  }
  svg.style.removeProperty('max-width')
  svg.style.removeProperty('height')
}

// PDF export must not depend on whether the live preview happened to be
// mounted, visible, or finished rendering. Resolve the same strict Mermaid
// renderer explicitly and use the light theme that matches the PDF surface.
export async function renderMermaidForExport(code) {
  const trimmed = canonicalMermaidSource(code)
  if (!trimmed) return null
  const look = exportLook()
  const cached = () => cache.get(keyFor(lookKey(look, engineInLook(look, trimmed)), trimmed))
  if (!cached()) await new Promise((resolve) => ensureRender(look, trimmed, resolve))
  return cached()?.svg || null
}

// The HTML string to show as the block's preview for a given mermaid source.
// Kicks off (or reuses) a render; `onUpdate` fires when an async render lands.
// `now`: draw at once when that is possible (typing, a theme or width change:
// no「rendering…」in between). Not while a document opens: drawing measures,
// and the page being built would be laid out each time.
// `keep`: a picture is shown already; undefined instead of the hint, so it
// stays until the new one (or an error) is there.
function previewHtml(code, t, onUpdate, { now = false, keep = false } = {}) {
  const trimmed = canonicalMermaidSource(code)
  if (!trimmed) return ''
  const look = currentLook()
  noteLook(look)
  if (now && engineInLook(look, trimmed) === 'pele' && peleReady(trimmed)) drawWithPele(look, trimmed)
  const c = cache.get(keyFor(lookKey(look, engineInLook(look, trimmed)), trimmed))
  if (c && c.svg) return c.svg
  if (c && c.error) return `<div class="hm-mermaid-error">${t('mermaid.error')} ${escapeHtml(c.error)}</div>`
  ensureRender(look, trimmed, onUpdate, { live: true })
  return keep ? undefined : `<div class="hm-mermaid-hint">${t('mermaid.rendering')}</div>`
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))

// Build the `renderPreview(language, text, setPreview)` for codeBlockConfig.
// Returns null for non-mermaid blocks (no preview, no toggle → normal code
// block). For mermaid, returns the diagram HTML synchronously when cached, or
// kicks the async render and updates via setPreview when it lands.
export function createMermaidPreviewRenderer(getT) {
  const t = (k) => (getT ? getT(k) : k)
  rememberTranslator(getT)
  watchAppearance()
  return (language, text, setPreview) => {
    const lang = String(language || '').toLowerCase()
    if (lang !== 'mermaid') return null
    const source = canonicalMermaidSource(text)
    // Crepe always provides setPreview here. Keep a safe sync-only fallback so
    // this renderer remains usable from callers that only request HTML.
    if (typeof setPreview !== 'function') return previewHtml(source, t, () => {})
    claimPreviewBlock(setPreview, source)
    const refresh = () => {
      // Rendering source changes faster than Mermaid can finish. The node view
      // invokes this renderer again with the newer source, so the current
      // invocation is authoritative only while it remains the latest one.
      if (!isCurrentPreview(setPreview, source)) return
      const next = previewHtml(source, t, refresh)
      if (isCurrentPreview(setPreview, source)) setPreview(next)
    }
    // Typing in a code block, as opposed to a document being opened.
    const typedIn = document.activeElement?.closest?.('.cm-editor')?.closest('.milkdown-code-block')
    // A string sets the preview immediately; undefined leaves it as it is.
    return previewHtml(source, t, refresh, { now: Boolean(typedIn), keep: Boolean(typedIn?.querySelector('.preview > svg')) })
  }
}

export function readMermaidCodeSource(code, view = null) {
  if (!code) return ''
  const block = code.closest?.('.milkdown-code-block')
  // CodeMirror virtualizes long documents, so its DOM is only a visual window.
  // When the ProseMirror view is available (input / save paths), resolve the
  // complete code_block node first. This is the same full-document boundary as
  // the code-block Copy command and must remain the source of truth.
  if (view && block) {
    try {
      const pos = view.posAtDOM(block, 0)
      const $pos = view.state.doc.resolve(pos)
      const ancestors = []
      for (let depth = $pos.depth; depth >= 0; depth -= 1) ancestors.push($pos.node(depth))
      const node = [
        ...ancestors,
        view.state.doc.nodeAt(pos),
        $pos.nodeAfter,
        $pos.nodeBefore
      ].find((candidate) => candidate?.type?.name === 'code_block')
      if (node) return normalizeMermaidSource(node.textContent)
    } catch {}

    // A CodeMirror node view can shield `posAtDOM`. Its wrapper order still
    // matches the document's code_block order, providing a complete-node
    // fallback without ever treating virtual `.cm-line` DOM as full content.
    const blockIndex = [...view.dom.querySelectorAll('.milkdown-code-block')].indexOf(block)
    if (blockIndex >= 0) {
      let currentIndex = -1
      let matched = null
      view.state.doc.descendants((node) => {
        if (node.type.name !== 'code_block') return true
        currentIndex += 1
        if (currentIndex !== blockIndex) return true
        matched = node
        return false
      })
      if (matched) return normalizeMermaidSource(matched.textContent)
    }
  }
  // innerText intentionally returns an empty string while Crepe hides the code
  // panel in preview-only mode. This DOM-only fallback is sufficient only for
  // short, fully mounted blocks; initial preview ownership below compares it as
  // a prefix rather than assuming it is the whole source.
  const lines = [...code.querySelectorAll('.cm-line')]
  if (lines.length) return normalizeMermaidSource(lines.map((line) => line.textContent || '').join('\n'))
  return normalizeMermaidSource(code.textContent)
}

function blockSource(block) {
  return canonicalMermaidSource(readMermaidCodeSource(block?.querySelector('.cm-content')))
}

function claimPreviewBlock(setPreview, source) {
  // The immediate Vue watch can run before its CodeMirror DOM is mounted. A
  // microtask catches the mounted block before Mermaid's lazy render completes.
  queueMicrotask(() => {
    const current = previewBlockByCallback.get(setPreview)
    if (current?.isConnected) {
      // `text` is the complete ProseMirror node content provided by Crepe. Keep
      // it as the freshness baseline; CodeMirror's DOM may only contain a
      // virtualized subset of a long diagram.
      latestPreviewSource.set(current, source)
      return
    }
    const blocks = [...document.querySelectorAll('.milkdown-code-block')]
    const block = blocks.find((candidate) => {
      if (candidate.__horsemdMermaidPreviewCallback === setPreview) return true
      if (candidate.__horsemdMermaidPreviewCallback) return false
      const visibleSource = blockSource(candidate)
      // Long CodeMirror documents virtualize their line DOM. At initial mount
      // the visible portion is the leading source prefix, not the whole node.
      // A prefix match safely claims that block without ever using the partial
      // DOM text as Mermaid input.
      return visibleSource === source ||
        (!!visibleSource && source.startsWith(visibleSource))
    })
    if (!block) return
    block.__horsemdMermaidPreviewCallback = setPreview
    previewBlockByCallback.set(setPreview, block)
    latestPreviewSource.set(block, source)
  })
}

function isCurrentPreview(setPreview, source) {
  const block = previewBlockByCallback.get(setPreview)
  if (block?.isConnected) return latestPreviewSource.get(block) === source
  // Before the Vue component has mounted, permit its first render. Once the
  // CodeMirror source changes, the old source is absent and its completion is
  // suppressed instead of overwriting the block with a stale parse error.
  return [...document.querySelectorAll('.milkdown-code-block')]
    .some((candidate) => {
      const visibleSource = blockSource(candidate)
      return visibleSource === source ||
        (!!visibleSource && source.startsWith(visibleSource))
    })
}

// Milkdown's CodeMirror node view can update ProseMirror before its Vue preview
// watch runs, leaving renderPreview's original callback attached to the old
// content. Refresh the actual preview panel from the CodeMirror input path.
// Debouncing keeps normal typing to one Mermaid render rather than one render
// per character, while `latestPreviewSource` rejects every superseded result.
export function refreshMermaidPreviewFromCodeBlock(block, source, delay = 120) {
  if (!block || String(block.querySelector('.language-button')?.textContent || '').trim().toLowerCase() !== 'mermaid') return
  const normalized = canonicalMermaidSource(source)
  latestPreviewSource.set(block, normalized)
  const existing = pendingPreviewRefresh.get(block)
  if (existing) clearTimeout(existing)
  const timer = setTimeout(() => {
    pendingPreviewRefresh.delete(block)
    if (!block.isConnected || latestPreviewSource.get(block) !== normalized) return
    const panel = block.querySelector('.preview')
    if (!panel) return
    const update = () => {
      if (!block.isConnected || latestPreviewSource.get(block) !== normalized) return
      const html = previewHtml(normalized, translate, update, { now: true, keep: Boolean(panel.querySelector(':scope > svg')) })
      if (html !== undefined) panel.innerHTML = html
    }
    update()
  }, delay)
  pendingPreviewRefresh.set(block, timer)
}

// Mermaid diagram-type keywords that START a new diagram. A header is valid only
// at the start of the source or a later line. Searching anywhere in the text is
// unsafe: labels can legitimately contain strings such as "flowchart TD" or
// "sequenceDiagram", which previously split one diagram into duplicate blocks.
import { Plugin, PluginKey } from '@milkdown/prose/state'
import { rememberTranslator, translate } from '../lib/live-translator.js'
const DIRECTIONS = '(?:TB|TD|BT|RL|LR)'
const DIAGRAM_HEADER_SOURCE =
  '(?:(?:flowchart|graph)\\s+' + DIRECTIONS + '\\b' +
  '|(?:sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|journey|gitGraph|mindmap|timeline|quadrantChart|requirementDiagram|C4(?:Context|Container|Component|Dynamic|Deployment)|xychart(?:-beta)?|eventmodeling|(?:sankey|block|architecture|packet|agentflow|cynefin|ishikawa|radar|railroad(?:-(?:ebnf|abnf|peg))?|swimlane|treemap|treeView|usecase|venn|wardley)-beta)(?=\\s|$))'
const DIAGRAM_START = new RegExp(
  '^' + DIAGRAM_HEADER_SOURCE,
  'i'
)
const DIAGRAM_LINE_START = new RegExp(
  '^' + DIAGRAM_HEADER_SOURCE,
  'gim'
)

// Does `text` begin with a mermaid diagram header? (Used by the paste handler to
// turn pasted raw mermaid into a block instead of plain text.)
export function startsAsMermaid(text) {
  const t = String(text || '').trim()
  return !!t && DIAGRAM_START.test(t)
}

// Split mermaid source into one chunk per diagram, by finding every diagram
// header at column zero. A second paste is now intercepted at the CodeMirror
// block boundary, so this plugin is only a safety net for already-mashed source
// and no longer needs the old, false-positive-prone mid-line heuristic.
function splitDiagrams(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n')
  DIAGRAM_LINE_START.lastIndex = 0
  const idx = []
  let m
  while ((m = DIAGRAM_LINE_START.exec(t))) idx.push(m.index)
  if (idx.length <= 1) return []
  const segs = []
  for (let i = 0; i < idx.length; i++) {
    const seg = t.slice(idx[i], idx[i + 1] ?? t.length).replace(/^\s+|\s+$/g, '')
    if (seg) segs.push(seg)
  }
  return segs
}

// appendTransaction plugin: when a mermaid block ends up holding 2+ diagrams,
// split it into one code_block per diagram. Catches the "paste a 2nd diagram
// into the block" mashup (the paste itself is handled by CodeMirror, below the
// ProseMirror layer, so we react after the fact). Idempotent — each resulting
// block has one diagram, so it won't re-split.
export function createMermaidSplitPlugin() {
  return new Plugin({
    key: new PluginKey('hm-mermaid-split'),
    appendTransaction(transs, _oldState, newState) {
      if (!transs.some((t) => t.docChanged)) return null
      const jobs = []
      newState.doc.descendants((node, pos) => {
        if (
          node.type.name === 'code_block' &&
          String(node.attrs.language || '').toLowerCase() === 'mermaid'
        ) {
          const segs = splitDiagrams(node.textContent)
          if (segs.length > 1) jobs.push({ pos, size: node.nodeSize, segs })
        }
        return true
      })
      if (!jobs.length) return null
      const tr = newState.tr
      // Replace from the last block back so earlier positions stay valid.
      jobs.sort((a, b) => b.pos - a.pos)
      for (const { pos, size, segs } of jobs) {
        const type = newState.schema.nodes.code_block
        const nodes = segs.map((s) => type.create({ language: 'mermaid' }, s ? newState.schema.text(s) : null))
        tr.replaceWith(pos, pos + size, nodes)
      }
      return tr.setMeta('addToHistory', false)
    }
  })
}
