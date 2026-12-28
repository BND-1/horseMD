// Text a program hands to the clipboard (OSC 52): herdr when the mouse selects
// something, Claude Code's /copy, vim, tmux. xterm drops it. Only writing: a
// program that asks what is in the clipboard ("?") gets no answer.
export function clipboardText(data) {
  const at = data.indexOf(';')
  const encoded = at < 0 ? '' : data.slice(at + 1)
  if (!encoded || encoded === '?') return null
  try {
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0))
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes) || null
  } catch { return null }
}
