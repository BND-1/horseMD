// HTML export: the contents beside the document (#205; Typora's export with
// its outline). Typora's structure and class names — `.typora-export-sidebar`,
// `.outline-content`, `.outline-item-active` … — so a theme or a custom CSS
// written for Typora's sidebar works here too. Ours on top of it: the sidebar
// follows the current heading, a narrow window shows the contents above the
// document (Typora hides them), right-to-left pages have it on the right.

// The only script an export ever holds, and only with this sidebar: it marks
// the heading being read. The CSP allows exactly these bytes (the hash), so a
// script in the document still cannot run. Where scripts are blocked the
// links work, only the mark is missing. After an edit run
// `npm run test:document-export`: it prints the new hash, which is here and
// in src/renderer/index.html (the preview frame inherits that CSP).
export const SIDE_TOC_SCRIPT = `(function () {
  var box = document.querySelector('.typora-export-sidebar .outline-content')
  if (!box) return
  var items = []
  var active = null
  var pinned = null
  var queued = false
  box.querySelectorAll('.outline-label').forEach(function (link) {
    var heading = document.getElementById(link.getAttribute('href').slice(1))
    if (heading) items.push({ link: link, heading: heading, row: link.closest('.outline-item-wrapper') })
  })
  if (!items.length) return
  function mark(item) {
    if (item === active) return
    if (active) {
      active.row.classList.remove('outline-item-active')
      active.link.removeAttribute('aria-current')
    }
    active = item
    item.row.classList.add('outline-item-active')
    item.link.setAttribute('aria-current', 'location')
    var row = item.link.getBoundingClientRect()
    var view = box.getBoundingClientRect()
    if (row.top < view.top + 40) box.scrollTop -= view.top + 40 - row.top
    else if (row.bottom > view.bottom - 40) box.scrollTop += row.bottom - view.bottom + 40
  }
  // The current heading is the last one above a line 60 px below the top. On
  // the last screen that line moves down to the bottom: headings that cannot
  // reach the top get their turn too.
  function locate() {
    queued = false
    if (pinned) return mark(pinned)
    var height = window.innerHeight
    var end = Math.max(0, document.documentElement.scrollHeight - height)
    var rest = Math.max(0, end - window.pageYOffset)
    var last = Math.min(height, end)
    var line = last && rest < last ? 60 + (height - 60) * (1 - rest / last) : 60
    var found = items[0]
    for (var i = 1; i < items.length; i += 1) {
      if (items[i].heading.getBoundingClientRect().top > line) break
      found = items[i]
    }
    mark(found)
  }
  function queue() {
    if (queued) return
    queued = true
    window.requestAnimationFrame(locate)
  }
  // A heading jumped to stays the current one until the reader scrolls.
  function pin(id) {
    pinned = null
    items.forEach(function (item) { if (item.heading.id === id) pinned = item })
    queue()
  }
  function pinHash() {
    var id = window.location.hash.slice(1)
    try { id = decodeURIComponent(id) } catch (error) { /* as written */ }
    pin(id)
  }
  box.addEventListener('click', function (event) {
    var link = event.target.closest('.outline-label')
    if (!link) return
    var id = link.getAttribute('href').slice(1)
    // HorseMD's preview (about:srcdoc): "#id" would mean the app's own page.
    if (window.location.protocol === 'about:') {
      event.preventDefault()
      var heading = document.getElementById(id)
      if (heading) heading.scrollIntoView()
    }
    pin(id)
  })
  ;['wheel', 'touchmove', 'keydown', 'pointerdown'].forEach(function (type) {
    window.addEventListener(type, function () { pinned = null }, { capture: true, passive: true })
  })
  window.addEventListener('scroll', queue, { passive: true })
  window.addEventListener('resize', queue)
  window.addEventListener('load', queue)
  window.addEventListener('hashchange', pinHash)
  pinHash()
})()`

export const SIDE_TOC_SCRIPT_HASH = 'sha256-bQb/JAGZ7Xblm7R+v2Fpw2/eYmgMpZv8KarT6K6Ci4c='

// Ordinary specificity, as in Typora's base.css: a theme's bare `ul`, `li`,
// `a` rules must not lay out the sidebar.
export const SIDE_TOC_CSS = `
.typora-export-show-outline{--hm-toc-width:clamp(220px,21vw,290px)}
.typora-export-show-outline .typora-export-content{display:flex;align-items:flex-start;max-width:1440px;margin:0 auto}
.typora-export-sidebar{flex:0 0 var(--hm-toc-width);margin:0 18px 0 0;font-size:13.5px;line-height:1.45}
[dir="rtl"] .typora-export-sidebar{margin:0 0 0 18px}
.typora-export-show-outline #write{flex:2 1 0%;min-width:0}
.typora-export-sidebar .outline-content{position:fixed;top:0;width:var(--hm-toc-width);max-height:100%;overflow:hidden auto;overscroll-behavior:contain;padding:52px 6px 32px 14px;scrollbar-width:thin;scrollbar-color:rgba(127,127,127,.4) transparent}
[dir="rtl"] .typora-export-sidebar .outline-content{padding:52px 14px 32px 6px}
.outline-content ul,.outline-content li{margin:0;padding:0;list-style:none}
.outline-content ul ul{padding-inline-start:1em}
.outline-content .outline-label{display:grid;padding:3px 8px;text-align:left;border-radius:4px;color:inherit;text-decoration:none;overflow-wrap:anywhere;opacity:.8}
[dir="rtl"] .outline-content .outline-label{text-align:right}
.outline-content .outline-label>bdi,.outline-content .outline-label::after{grid-area:1/1;min-width:0}
.outline-content .outline-label::after{content:attr(data-text);visibility:hidden;font-weight:700}
.outline-content .outline-label:hover{background:rgba(127,127,127,.14);opacity:1}
.typora-export-show-outline .outline-item-active>.outline-item .outline-label{font-weight:700;opacity:1}
@media screen and (max-width:800px){
.typora-export-show-outline .typora-export-content{display:block}
.typora-export-show-outline .typora-export-sidebar{max-width:860px;margin:0 auto;padding:20px 20px 0}
.typora-export-show-outline .typora-export-sidebar .outline-content{position:static;width:auto;max-height:none;padding:8px;border:1px solid rgba(127,127,127,.3);border-radius:6px}
.typora-export-show-outline .outline-item-active>.outline-item .outline-label{font-weight:inherit;opacity:.8}
}
@media print{
.typora-export-show-outline .typora-export-content{display:block;max-width:none}
.typora-export-show-outline .typora-export-sidebar{display:none}
}`

// Our own styles: the page card keeps its width and sits beside the sidebar.
export const SIDE_TOC_PAGE_CSS = `
.typora-export-show-outline .typora-export-content{justify-content:center;max-width:none}
@media screen and (min-width:801px){.typora-export-show-outline .hm-html-shell{flex:0 1 auto;min-width:0;margin-inline:0 20px}}`

// `nodes`: the heading tree of html-document.js; `escape`: its escapeHtml.
export function buildSideToc(nodes, title, escape) {
  const render = (list) => list.map((node) => {
    const text = escape(node.text)
    return `<li class="outline-item-wrapper outline-h${node.level}"><div class="outline-item"><a class="outline-label" href="#${escape(node.id)}" data-text="${text}"><bdi>${text}</bdi></a></div>${node.children.length ? `<ul class="outline-children">${render(node.children)}</ul>` : ''}</li>`
  }).join('')
  return `<nav class="typora-export-sidebar" aria-label="${escape(title)}"><div class="outline-content"><ul>${render(nodes)}</ul></div></nav>`
}
