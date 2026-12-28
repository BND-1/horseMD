// When the text selected in the document goes into an Agent's input: with the
// first words the user types there, not with the selection itself (what is in
// a terminal cannot be taken back). Fed with everything xterm sends to the
// program; says whether `data` is such words: 'start' of an input, 'more' of
// one already begun, '' = no.
export function typingGate() {
  let begun = false // something stands in the input
  let held = false // a command or an answer to a menu: until it is sent
  return {
    next(data) {
      if (['\r', '\x03', '\x15'].includes(data)) { begun = held = false; return '' }
      if (data === '\x1b') { held = false; return '' }
      const pasted = data.startsWith('\x1b[200~')
      // Keys, mouse and answers of the terminal itself.
      // eslint-disable-next-line no-control-regex
      if (!data || held || (!pasted && /^[\u0000-\u001f\u007f]/.test(data))) return ''
      // "/compact", "!ls", "1" in a question of the Agent's.
      if (!begun && !pasted && /^[/!0-9]/.test(data)) { held = true; return '' }
      const where = begun ? 'more' : 'start'
      begun = true
      return where
    },
    filled() { begun = true }
  }
}

// Is an Agent what reads the keys? `running`: the program in this computer's
// shell. Claude Code's own binary is called after its version; Gemini CLI runs
// as node.
export function agentListens(spec, running, agentOf) {
  if (spec.kind === 'herdr') return true
  if (spec.kind === 'ssh') return Boolean(agentOf(spec.command))
  return Boolean(running) && (Boolean(agentOf(running)) || /^(?:node|\d+\.\d+\.\d+)$/i.test(running.replace(/\.exe$/i, '')))
}
