// What the terminal panel starts (docs/ai-and-agent-prd.md §4.2). Pure.
//   { kind: 'local', cwd, command }            this computer's shell
//   { kind: 'ssh', host, cwd, command }        the system's ssh
//   { kind: 'herdr', host?, session }          herdr itself: every workspace in it
//   { kind: 'herdr', host?, terminalId, takeover }  one terminal of it
export const quotePosix = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`

// ~/x has to be opened by the shell that has the home folder.
export const quoteRemotePath = (path) => (path === '~' ? '"$HOME"' : path.startsWith('~/') ? `"$HOME"/${quotePosix(path.slice(2))}` : quotePosix(path))

// A path read from a terminal that may be looked for on a disk. Never
// //server or \\server: Windows would sign in there.
export const isDiskPath = (path) => typeof path === 'string' && path.length < 4096 && /^(?:~?\/(?!\/)|[A-Za-z]:[\\/])/.test(path) && !/[\0-\x1f]/.test(path)

// A name from ~/.ssh/config, user@host or ssh://user@host:port. Never an
// option (a leading -) or anything a shell would read.
export const isSshHost = (host) => /^(?:ssh:\/\/)?[A-Za-z0-9_][A-Za-z0-9_.@:%-]{0,250}$/.test(String(host || ''))
const isTerminalId = (id) => /^[A-Za-z0-9_][A-Za-z0-9_.:%-]{0,120}$/.test(String(id || ''))

const isSessionName = (name) => /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,120}$/.test(String(name || ''))

// COLORTERM: ssh does not pass it on, and herdr would draw with 256 colours.
const HERDR = 'PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH" COLORTERM=truecolor herdr'
const AGENTS_BELOW = '--hm-agents--'
// Two questions, one connection. The exit code is the second one's.
export const herdrListCommand = `${HERDR} session list --json 2>/dev/null; echo; echo ${AGENTS_BELOW}; ${HERDR} agent list`
const herdrAttach = ({ session, terminalId, takeover }) => {
  if (terminalId) return `${HERDR} terminal attach ${terminalId}${takeover ? ' --takeover' : ''}`
  return session === 'default' ? HERDR : `${HERDR} session attach ${session}`
}

const inShell = (command) => `exec "\${SHELL:-/bin/sh}" -ilc ${quotePosix(`${command}\nexec "\${SHELL:-/bin/sh}" -il`)}`

export function terminalCommand(spec, { platform = process.platform, shell = '' } = {}) {
  const command = String(spec?.command || '').trim()
  // A line break in a start command would be a second command.
  if (/[\r\n\0]/.test(command) || /\0/.test(spec?.cwd || '')) throw new Error('bad-command')
  if (spec?.kind === 'local') {
    if (platform === 'win32') {
      return { file: shell || 'powershell.exe', args: ['-NoLogo', ...(command ? ['-NoExit', '-Command', command] : [])], cwd: spec.cwd }
    }
    const file = shell || '/bin/sh'
    return { file, args: command ? ['-ilc', `${command}\nexec ${quotePosix(file)} -il`] : ['-il'], cwd: spec.cwd }
  }
  if (spec?.host != null && !isSshHost(spec.host)) throw new Error('bad-host')
  if (spec?.kind === 'ssh') {
    if (!spec.host) throw new Error('bad-host')
    const remote = [
      spec.cwd ? `cd ${quoteRemotePath(spec.cwd)} 2>/dev/null` : '',
      command ? inShell(command) : spec.cwd ? 'exec "${SHELL:-/bin/sh}" -il' : ''
    ].filter(Boolean).join('; ')
    return { file: 'ssh', args: ['-t', spec.host, ...(remote ? [remote] : [])] }
  }
  if (spec?.kind === 'herdr') {
    if (spec.terminalId ? !isTerminalId(spec.terminalId) : !isSessionName(spec.session)) throw new Error('bad-session')
    if (spec.host) return { file: 'ssh', args: ['-t', spec.host, herdrAttach(spec)] }
    return { file: '/bin/sh', args: ['-c', `exec env ${herdrAttach(spec)}`] }
  }
  throw new Error('bad-kind')
}

// `herdr agent list` → what the picker shows.
export function parseHerdrSessions(text) {
  let json
  try { json = JSON.parse(text) } catch { return null }
  const rows = Array.isArray(json) ? json : json?.result?.agents || json?.agents
  if (!Array.isArray(rows)) return null
  return rows.filter((row) => isTerminalId(row?.terminal_id)).map((row) => ({
    terminalId: row.terminal_id,
    agent: String(row.agent || ''),
    status: ['idle', 'working', 'blocked', 'done'].includes(row.agent_status) ? row.agent_status : 'unknown',
    title: String(row.name || row.terminal_title_stripped || row.terminal_title || '').slice(0, 120),
    cwd: String(row.foreground_cwd || row.cwd || '')
  }))
}

// The answer to herdrListCommand: the herdrs that run there and the Agents of
// the default one. null: no herdr runs. Only running ones: starting one is the
// user's (it would live on with the environment HorseMD gave it).
export function parseHerdr(text) {
  const [head, tail = ''] = String(text || '').split(`${AGENTS_BELOW}\n`)
  const sessions = parseHerdrSessions(tail)
  let running = []
  try {
    running = JSON.parse(head).sessions.filter((row) => row?.running === true && isSessionName(row.name)).map((row) => row.name)
  } catch { /* an older herdr */ }
  if (sessions && !running.includes('default')) running.unshift('default')
  return running.length ? { herdrs: running, sessions: sessions || [] } : null
}

// The folders its panes work in: of the one in front, then of those beside it
// (never another project's: its README.md is not the one that was clicked);
// `terminalId`: of that one only.
export const herdrPanesCommand = (session) => `${HERDR}${isSessionName(session) ? ` --session ${session}` : ''} pane list`
export function parseHerdrPanes(text, terminalId = '') {
  let panes
  try { panes = JSON.parse(text).result.panes } catch { return [] }
  if (!Array.isArray(panes)) return []
  const front = panes.find((pane) => (terminalId ? pane?.terminal_id === terminalId : pane?.focused === true))
  if (!front) return []
  const near = (pane) => (pane === front ? 0 : terminalId ? 9 : pane.tab_id === front.tab_id ? 1 : pane.workspace_id === front.workspace_id ? 2 : 9)
  return panes.filter((pane) => near(pane) < 9).sort((a, b) => near(a) - near(b)).flatMap((pane) => [pane.foreground_cwd, pane.cwd]).filter((cwd) => typeof cwd === 'string' && cwd)
}

// Names in ~/.ssh/config, for the "add a computer" form.
export function sshConfigHosts(text) {
  const hosts = []
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = /^\s*Host\s*[=\s]\s*(.+?)\s*$/i.exec(line)
    for (const name of match ? match[1].split(/\s+/) : []) {
      if (!/[*?!]/.test(name) && isSshHost(name) && !hosts.includes(name)) hosts.push(name)
    }
  }
  return hosts.slice(0, 100)
}

// The environment of a program in the terminal: the user's, without what
// belongs to HorseMD or to the terminal HorseMD itself was started from.
export function terminalEnv(env, { path, locale = '', platform = process.platform, version = '' } = {}) {
  const out = {}
  for (const [name, value] of Object.entries(env)) {
    if (value == null || /^(ELECTRON_|HERDR_|HORSEMD_|HM_|CLAUDECODE$|CLAUDE_CODE_|NODE_OPTIONS$|TMUX|TERM_)/.test(name)) continue
    out[name] = value
  }
  if (path) out.PATH = path
  out.TERM = 'xterm-256color'
  out.COLORTERM = 'truecolor'
  out.TERM_PROGRAM = 'HorseMD'
  out.TERM_PROGRAM_VERSION = version
  // An app opened from Finder has no LANG: Chinese would come out as ???.
  if (platform !== 'win32' && !out.LANG && !out.LC_ALL) {
    const match = /^([a-z]{2})-([A-Z]{2})$/.exec(locale)
    out.LANG = `${match ? `${match[1]}_${match[2]}` : /^zh/.test(locale) ? 'zh_CN' : 'en_US'}.UTF-8`
  }
  return out
}
