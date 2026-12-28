// Mouse positions in pixels (mode 1016, what Claude Code asks for). Programs
// divide them by a whole number of pixels per cell, but a cell here is e.g.
// 7.8 px wide: 40 columns to the right they were off by several. So programs
// are told of whole cells (the pty's size, CSI 14 t / 16 t), and every position
// is put on that grid.
export function terminalPixels(term, measure) {
  let on = false
  const cell = () => {
    const { width = 0, height = 0 } = measure() || {}
    const real = { x: width / term.cols, y: height / term.rows }
    return { real, x: Math.max(1, Math.round(real.x)), y: Math.max(1, Math.round(real.y)) }
  }
  const size = () => { const { x, y, real } = cell(); return real.x ? { width: x * term.cols, height: y * term.rows } : {} }
  // The last of the two encodings a program sets is the one xterm uses.
  const mode = (final, set) => term.parser.registerCsiHandler({ prefix: '?', final }, (params) => {
    for (const param of params) if (param === 1016 || param === 1006) on = set && param === 1016
    return false
  })
  mode('h', true)
  mode('l', false)
  return {
    size,
    // CSI 14 t: the text area; CSI 16 t: one cell.
    answers(reply) {
      term.parser.registerCsiHandler({ final: 't' }, (params) => {
        const { width, height } = size()
        if (!width || params.length > 1) return false
        if (params[0] === 14) reply(`\x1b[4;${height};${width}t`)
        else if (params[0] === 16) reply(`\x1b[6;${height / term.rows};${width / term.cols}t`)
        else return false
        return true
      })
    },
    input(data) {
      if (!on) return data
      const { real, x: w, y: h } = cell()
      if (!real.x || !real.y) return data
      const put = (value, from, to, cells) => Math.min(cells * to, Math.floor(Number(value) * to / from) + 1)
      return data.replace(/^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/, (_all, button, x, y, final) => `\x1b[<${button};${put(x, real.x, w, term.cols)};${put(y, real.y, h, term.rows)}${final}`)
    }
  }
}
