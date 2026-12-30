// Where the system drags the window instead of giving the press to the page
// (-webkit-app-region). A press sent over CDP never meets it, so tests ask the
// way Electron works it out: every element in the order of the document adds
// (drag) or takes away (no-drag) its box, whatever lies on top of it.
// → the controls under `roots` whose middle or start cannot be clicked.
export const dragProblems = (roots) => `(() => {
  const areas = [...document.querySelectorAll('*')].map((node) => [getComputedStyle(node).webkitAppRegion, node])
    .filter(([region, node]) => (region === 'drag' || region === 'no-drag') && node.getClientRects().length)
    .map(([region, node]) => [region === 'drag', node.getBoundingClientRect()])
  const drags = (x, y) => areas.reduce((now, [drag, box]) => (x >= box.left && x < box.right && y >= box.top && y < box.bottom ? drag : now), false)
  const bad = []
  for (const root of ${roots}) for (const node of root.querySelectorAll('button, input, select, textarea, a, [role=switch], [role=option], [role=menuitem], [role=button]')) {
    const box = node.getBoundingClientRect()
    if (!box.width || !box.height) continue
    for (const x of [box.left + 4, box.left + 20, box.left + box.width / 2, box.right - 4]) {
      const y = box.top + box.height / 2
      if (x >= box.right || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
      const top = document.elementFromPoint(x, y)
      if (top && (node.contains(top) || top.contains(node)) && drags(x, y)) { bad.push((node.innerText || node.title || node.className || node.tagName).trim().split('\\n')[0].slice(0, 40) + ' @' + Math.round(x) + ',' + Math.round(y)); break }
    }
  }
  return bad
})()`
