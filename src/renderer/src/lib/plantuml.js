// PlantUML sources → SVG text (#217). The drawing happens in a hidden page of
// its own (plantuml.html), made when the first diagram is asked for.

const LANGUAGES = new Set(['plantuml', 'puml'])
export const isPlantumlLanguage = (language) => LANGUAGES.has(String(language || '').trim().toLowerCase())

const START = /^[ \t]*@start\w+/m
const lf = (text) => String(text || '').replace(/\r\n?/g, '\n')

// The engine wants @startuml … @enduml; a block without them is taken as if
// they were there (GitLab, VS Code). `added`: lines put before the user's.
export function plantumlSource(text) {
  const body = lf(text).replace(/\s+$/, '')
  return START.test(body) ? { text: body, added: 0 } : { text: `@startuml\n${body}\n@enduml`, added: 1 }
}

// One whole diagram copied as text → its source, else null (paste).
export function pastedPlantuml(text) {
  const body = lf(text).replace(/^\s*\n/, '').replace(/\s+$/, '')
  const match = /^[ \t]*@start(\w+)\b[^\n]*\n(?:[\s\S]*\n)?[ \t]*@end(\w+)$/.exec(body)
  if (!match || match[1] !== match[2] || (body.match(/^[ \t]*@start\w+/gm) || []).length !== 1) return null
  return body
}

// Does the source choose colours? Those are made for a white page: such a
// diagram is drawn on white in a dark theme too. `#name: String` at the start
// of a line is a protected member of a class, not a colour.
export function plantumlHasColors(text) {
  return /^\s*(?:!theme\b|skin\s|<style\b)|skinparam\b[^\n]*(?:color|\{)|<(?:color|back)\b/im.test(text) ||
    /[^\s#&][^\n#&]*#(?:[0-9a-f]{3,8}\b|[a-z]{3,})/i.test(text) ||
    /^\s*#\w+:[^\n]*;\s*$/m.test(text)
}

const plain = (svg) => {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  return [...doc.querySelectorAll('text')].map((node) => node.textContent.replace(/\u00a0/g, ' ').trim()).filter(Boolean)
}

// A mistake in the source comes back as a picture (green text on nothing,
// with the engine's build variables in it). Read from it: the line and the
// reason → { line, message }, or null for a diagram.
export function plantumlProblem(svg, added = 0) {
  if (!/\(line \d+\)|has crashed/.test(svg)) return null
  const lines = plain(svg)
  const at = lines.findIndex((line) => /^\[From .*\(line \d+\)/.test(line))
  if (at >= 0) {
    const line = Number(/\(line (\d+)\)/.exec(lines[at])[1]) - added
    return { line: line > 0 ? line : 0, message: lines.at(-1) }
  }
  return lines.some((line) => /PlantUML .*has crashed/.test(line)) ? { line: 0, message: '' } : null
}

// The engine lays some kinds of dark diagram on a dark sheet of its own, which
// shows as a slab on the page.
const withoutDarkSheet = (svg) => svg
  .replace(' style="background-color:#1B1B1B;"', '')
  .replace(/<rect x="0" y="0" width="[\d.]+" height="[\d.]+" fill="#1B1B1B" stroke="none"\/>/, '')

const LIMIT_MS = 20000
const cache = new Map() // look + text → Promise of { svg } | { problem }
const MAX_CACHED = 300
let frame = null
let queue = Promise.resolve()
let sequence = 0

function openFrame() {
  if (frame?.element.isConnected) return frame.ready
  const element = document.createElement('iframe')
  // Drawn off the page, not display:none: the engine measures text in it.
  element.style.cssText = 'position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0;opacity:0;pointer-events:none'
  element.tabIndex = -1
  element.setAttribute('aria-hidden', 'true')
  element.className = 'hm-plantuml-frame'
  element.src = new URL('plantuml.html', document.baseURI).href.replace(/\?.*$/, '')
  const opened = { element, waiting: new Map() }
  opened.ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('PlantUML did not start')), LIMIT_MS)
    opened.onMessage = (event) => {
      if (event.source !== element.contentWindow || !event.data?.plantuml) return
      if (event.data.ready) {
        clearTimeout(timer)
        resolve(opened)
      } else {
        opened.waiting.get(event.data.id)?.(event.data)
      }
    }
  })
  window.addEventListener('message', opened.onMessage)
  document.body.appendChild(element)
  frame = opened
  return opened.ready
}

function closeFrame() {
  if (!frame) return
  window.removeEventListener('message', frame.onMessage)
  frame.element.remove()
  frame = null
}

async function draw(source, dark) {
  try {
    const { element, waiting } = await openFrame()
    const id = ++sequence
    const answer = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('PlantUML did not answer')), LIMIT_MS)
      waiting.set(id, (data) => {
        clearTimeout(timer)
        waiting.delete(id)
        resolve(data)
      })
      element.contentWindow.postMessage({ id, text: source.text, dark }, '*')
    })
    if (!answer.svg) return { problem: { line: 0, message: String(answer.error || '').replace(/^(?:java\.[\w.]+:\s*)+/, '') } }
    const problem = plantumlProblem(answer.svg, source.added)
    return problem ? { problem } : { svg: dark ? withoutDarkSheet(answer.svg) : answer.svg }
  } catch (error) {
    closeFrame() // the next one starts afresh
    return { problem: { line: 0, message: error.message }, failed: true }
  }
}

/** → Promise of { svg } or { problem: { line, message } }; never rejects. */
export function renderPlantuml(text, { dark = false } = {}) {
  const key = `${dark ? 'dark' : 'light'}\n${lf(text)}`
  let result = cache.get(key)
  if (!result) {
    const source = plantumlSource(text)
    result = queue.then(() => draw(source, dark))
    queue = result
    cache.set(key, result)
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value)
    result.then(({ failed }) => { if (failed) cache.delete(key) })
  }
  return result
}

/** The drawing for a white page (exports, the enlarged picture), or null. */
export const renderPlantumlForExport = async (text) => (
  String(text || '').trim() ? (await renderPlantuml(text)).svg || null : null
)
