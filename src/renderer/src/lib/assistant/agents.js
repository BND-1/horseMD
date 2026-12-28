// The terminal Agents with a ready start command (Settings › 终端 Agent) and
// their logos in the session list. '' is a plain shell.
export const AGENTS = [
  { id: 'claude', name: 'Claude Code', command: 'claude' },
  { id: 'codex', name: 'Codex', command: 'codex' },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini' },
  { id: 'opencode', name: 'OpenCode', command: 'opencode' }
]

// "FOO=1 /opt/bin/claude --resume" or herdr's agent name → the Agent, or null.
export function agentOf(command) {
  const words = String(command || '').trim().split(/\s+/).filter((word) => !/^\w+=/.test(word))
  const program = (words[0] || '').split(/[\\/]/).pop().replace(/\.(?:exe|cmd|ps1)$/i, '').toLowerCase()
  return AGENTS.find((agent) => agent.id === program || agent.name.toLowerCase() === String(command || '').trim().toLowerCase()) || null
}
