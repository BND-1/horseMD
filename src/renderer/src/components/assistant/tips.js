// What an icon button does, in words, a moment after the pointer rests on it
// (user 2026-12-26: the system's own title comes after a second or more, or
// not at all): any element with `data-tip`. One at a time, for the page.
const WAIT_MS = 320
const NEXT_MS = 500 // from one button to the next: at once

let installed = false

export function installTips() {
  if (installed) return
  installed = true
  const tip = document.createElement('div')
  tip.className = 'hm-tip'
  tip.setAttribute('role', 'tooltip')
  tip.hidden = true
  let on = null
  let timer = 0
  let hiddenAt = -Infinity

  const place = () => {
    const text = on?.isConnected ? on.dataset.tip : ''
    if (!text) { hide(); return }
    tip.textContent = text
    if (!tip.isConnected) document.body.append(tip)
    tip.hidden = false
    const box = on.getBoundingClientRect()
    const { offsetWidth: width, offsetHeight: height } = tip
    // Below, as the system's: above it would lie on the answer it belongs to.
    const below = box.bottom + 6
    tip.style.top = `${Math.round(below + height <= innerHeight - 6 ? below : box.top - height - 6)}px`
    tip.style.left = `${Math.round(Math.max(6, Math.min(box.left + box.width / 2 - width / 2, innerWidth - width - 6)))}px`
  }
  // The words can change while they show (复制 → 已复制).
  const changes = new MutationObserver(() => { if (!tip.hidden) place() })
  const hide = () => {
    clearTimeout(timer)
    if (!tip.hidden) hiddenAt = performance.now()
    tip.hidden = true
    on = null
    changes.disconnect()
  }
  const show = (target) => {
    if (target === on) return
    hide()
    if (!target) return
    on = target
    changes.observe(target, { attributes: true, attributeFilter: ['data-tip'] })
    timer = setTimeout(place, performance.now() - hiddenAt < NEXT_MS ? 0 : WAIT_MS)
  }
  const of = (node) => (node instanceof Element ? node.closest('[data-tip]') : null)
  document.addEventListener('pointerover', (event) => { if (event.pointerType !== 'touch') show(of(event.target)) }, true)
  document.addEventListener('focusin', (event) => { const target = of(event.target); if (target?.matches(':focus-visible')) show(target) }, true)
  document.addEventListener('focusout', (event) => { if (on && event.target === on && !on.matches(':hover')) hide() }, true)
  document.documentElement.addEventListener('pointerleave', hide)
  // Away while its button moves, and back when that ends under the pointer: a
  // conversation still glides to its end when the answer's buttons are there,
  // and a pointer at rest sends nothing more.
  document.addEventListener('scroll', (event) => {
    if (!on || !event.target.contains?.(on)) return
    clearTimeout(timer)
    tip.hidden = true
    timer = setTimeout(() => { if (on?.matches(':hover, :focus-visible')) place(); else hide() }, WAIT_MS)
  }, true)
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') hide() }, true)
  window.addEventListener('blur', hide)
}
