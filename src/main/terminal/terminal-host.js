// The process that holds the panel's terminals (an Electron utilityProcess):
// node-pty is native code, and a crash in it must not take HorseMD down (the
// folder watcher runs apart for the same reason). Started with the first
// terminal, stopped with the last (terminal-service.js).
import { execFile } from 'node:child_process'
import pty from 'node-pty'

const port = process.parentPort
const terminals = new Map()
// Output the panel has not drawn yet: past HIGH the program is paused, so
// `yes` or a huge log cannot fill the memory.
const HIGH = 400_000
const LOW = 50_000

// The size in pixels. node-pty 1.1 always says 0 × 0, and herdr then hands an
// Agent that asked for pixel mouse positions (Claude Code) cells instead: every
// click and wheel turn landed in the pane's top left corner. No other way to
// that ioctl from Node; without perl it stays as it was.
const TIOCSWINSZ = process.platform === 'darwin' ? 0x80087467 : 0x5414
const setPixels = (entry, { cols, rows, width, height }) => {
  if (process.platform === 'win32' || !width || !height || !entry.term.ptsName) return
  entry.pixels?.kill()
  entry.pixels = execFile('perl', ['-e', 'open(my $t, "+<", $ARGV[0]) or exit 1; ioctl($t, $ARGV[1], pack("S4", @ARGV[2..5]))',
    entry.term.ptsName, TIOCSWINSZ, rows, cols, width, height].map(String), { timeout: 3000 }, () => {})
}

const open = ({ id, file, args, cwd, env, cols, rows, width, height }) => {
  let term
  try {
    term = pty.spawn(file, args, { name: 'xterm-256color', cwd, env, cols, rows })
  } catch (error) {
    port.postMessage({ event: 'exit', id, error: String(error?.message || error) })
    return
  }
  const entry = { term, waiting: 0, paused: false, buffer: '', timer: null }
  terminals.set(id, entry)
  setPixels(entry, { cols, rows, width, height })
  const flush = () => {
    entry.timer = null
    if (!entry.buffer) return
    entry.waiting += entry.buffer.length
    port.postMessage({ event: 'data', id, data: entry.buffer })
    entry.buffer = ''
    if (!entry.paused && entry.waiting > HIGH) { entry.paused = true; term.pause() }
  }
  term.onData((data) => {
    entry.buffer += data
    entry.timer ??= setTimeout(flush, 6)
  })
  term.onExit(({ exitCode, signal }) => {
    clearTimeout(entry.timer)
    flush()
    terminals.delete(id)
    port.postMessage({ event: 'exit', id, code: exitCode, signal })
  })
  port.postMessage({ event: 'opened', id, pid: term.pid })
}

// The program in front. On Windows node-pty only ever names the shell: ask
// which processes share its console, then what they are called.
const program = async (term) => {
  if (process.platform !== 'win32') return term.process
  const pids = await term._agent._getConsoleProcessList()
  for (const pid of pids.filter((each) => each !== term.pid).slice(0, 8)) {
    const name = await new Promise((resolve) => {
      execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 3000 }, (_error, out) => resolve(/^"([^"]+)"/.exec(String(out || '').trim())?.[1]))
    })
    if (name && !/^conhost/i.test(name)) return name.replace(/\.exe$/i, '')
  }
  return null
}

port.on('message', ({ data: message }) => {
  if (message.cmd === 'open') { open(message); return }
  const entry = terminals.get(message.id)
  if (!entry) return
  const { term } = entry
  try {
    if (message.cmd === 'write') term.write(message.data)
    else if (message.cmd === 'resize') { term.resize(message.cols, message.rows); setPixels(entry, message) }
    else if (message.cmd === 'close') term.kill()
    else if (message.cmd === 'process') {
      const answer = (name) => port.postMessage({ event: 'process', id: message.id, name })
      program(term).then(answer, () => answer(null))
    }
    else if (message.cmd === 'drawn') {
      entry.waiting = Math.max(0, entry.waiting - message.length)
      if (entry.paused && entry.waiting < LOW) { entry.paused = false; term.resume() }
    }
  } catch { /* it ended meanwhile: 'exit' follows */ }
})
