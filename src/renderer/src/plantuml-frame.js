// The page behind plantuml.html: PlantUML's own engine (@plantuml/core, Java
// compiled to JavaScript; no Java, no server) turns a source into an SVG
// string. lib/plantuml.js asks, one diagram at a time.
import Viz from '@plantuml/core/viz-global.js'
import { renderToString } from '@plantuml/core'

globalThis.PLANTUML_VIZ = Viz

// What the engine loads on demand. Left alone it adds a <script> with the name
// found in the document (`!include <x/y>` → x.min.js): a document must never
// choose a script, so everything goes through here and never returns false
// (false = "load the script yourself").
const PARTS = {
  'themes.js': () => import('@plantuml/core/themes.js'),
  'emoji.js': () => import('@plantuml/core/emoji.js'),
  'openiconic.js': () => import('@plantuml/core/openiconic.js')
}
globalThis.PLANTUML_STDLIB_LOADER = (name, ok, fail) => {
  const load = Object.hasOwn(PARTS, name) ? PARTS[name] : null
  if (load) load().then(ok, (error) => fail(String(error)))
  else fail('not included in HorseMD')
  return true
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent || typeof event.data?.text !== 'string') return
  const { id, text, dark } = event.data
  const answer = (result) => window.parent.postMessage({ plantuml: true, id, ...result }, '*')
  try {
    // maxSvgSize 0: no limit. The engine refuses a side above 8192 px (a sequence
    // of some 280 messages); as an <img> scaled to the line any size is fine.
    renderToString(text.split('\n'), (svg) => answer({ svg }), (error) => answer({ error: String(error) }), { dark, maxSvgSize: 0 })
  } catch (error) {
    answer({ error: String(error) })
  }
})
window.parent.postMessage({ plantuml: true, ready: true }, '*')
