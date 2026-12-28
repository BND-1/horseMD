// Main's side of the terminal panel: starts and stops the terminal process
// (terminal-host.js) and passes keys and output between it and the window
// that opened the terminal. Only the main window may use it.
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import { pipeline } from 'node:stream'
import { homedir, tmpdir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import { herdrListCommand, isDiskPath, isSshHost, parseHerdr, quoteRemotePath, sshConfigHosts, terminalCommand, terminalEnv } from './terminal-commands.js'
import { dropName, packFiles, putFilesCommand, sendSize } from './terminal-files.js'
import { createTerminalOpener } from './terminal-open.js'
import { imageFileName, MAX_IMAGE_BYTES, putImageCommand, putImagePath, saveImageHere } from './terminal-images.js'

const size = (value, fallback, max) => Math.max(2, Math.min(max, Math.round(Number(value)) || fallback))
const pixels = (...sides) => { const [width, height] = sides.map((side) => Math.min(20_000, Math.round(Number(side)) || 0)); return width > 0 && height > 0 ? { width, height } : {} }

export function createTerminalService({ fork, modulePath, getPath, getLocale = () => '', version = '', shell: system = null, readMounts, trace = () => {}, platform = process.platform, env = process.env }) {
  const terminals = new Map()
  let host = null
  let nextId = 1

  const post = (message) => { try { host?.postMessage(message) } catch { /* exiting */ } }
  const finish = (id, payload) => {
    const entry = terminals.get(id)
    if (!entry) return
    terminals.delete(id)
    entry.process?.(null)
    entry.send('terminal:exit', { id, ...payload })
    trace('closed', { id, kind: entry.kind, ...payload })
    if (!terminals.size) stop()
  }
  const stop = () => {
    const current = host
    host = null
    try { current?.kill() } catch { /* gone */ }
  }
  const start = () => {
    const current = fork(modulePath)
    host = current
    current.on('message', (message) => {
      if (host !== current) return
      const entry = terminals.get(message?.id)
      if (!entry) return
      if (message.event === 'data') entry.send('terminal:data', { id: message.id, data: message.data })
      else if (message.event === 'process') { entry.process?.(message.name); entry.process = null }
      else if (message.event === 'opened') { entry.pid = message.pid; trace('opened', { id: message.id, kind: entry.kind, pid: message.pid }) }
      else if (message.event === 'exit') finish(message.id, { code: message.code ?? null, ...(message.error ? { error: message.error } : {}) })
    })
    current.on('exit', () => {
      if (host !== current) return
      host = null
      for (const id of [...terminals.keys()]) finish(id, { code: null, error: 'host-gone' })
    })
  }

  const shell = () => (platform === 'win32' ? '' : env.SHELL || (platform === 'darwin' ? '/bin/zsh' : '/bin/bash'))
  const childEnv = async () => terminalEnv(env, { path: await getPath(), locale: getLocale(), platform, version })

  const folder = async (path) => {
    try { if (isAbsolute(path) && (await fs.stat(path)).isDirectory()) return path } catch { /* gone */ }
    return homedir()
  }

  const open = async (spec, { cols, rows, width, height, send, owner }) => {
    const command = terminalCommand(spec, { platform, shell: shell() })
    const id = nextId++
    const cwd = await folder(command.cwd || '')
    const environment = await childEnv()
    terminals.set(id, { spec, cwd: spec.host ? '' : cwd, send, owner, kind: spec.kind, host: spec.host || '', shell: basename(command.file) })
    if (!host) start()
    post({ cmd: 'open', id, ...command, cwd, env: environment, cols: size(cols, 80, 1000), rows: size(rows, 24, 500), ...pixels(width, height) })
    return id
  }

  // One command here or on another computer, without a terminal: BatchMode
  // never asks for a password (that is what the terminal is for).
  const runOnce = async (sshHost, command, { input = null, timeout = 15_000 } = {}) => {
    if (sshHost && !isSshHost(sshHost)) return { code: 'bad-host', out: '' }
    if (!sshHost && platform === 'win32') return { code: 'none', out: '' }
    const environment = await childEnv()
    const [file, args] = sshHost
      ? ['ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', sshHost, command]]
      : ['/bin/sh', ['-c', command]]
    return new Promise((resolve) => {
      const child = execFile(file, args, { env: environment, timeout, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
        const text = String(stderr || '')
        if (!error) resolve({ code: 'ok', out: String(stdout) })
        // ssh's own failures are 255; anything else is the command's.
        else if (sshHost && (error.code === 255 || error.killed)) resolve({ code: /permission denied|host key|verification failed/i.test(text) ? 'login' : 'unreachable', out: '' })
        else if (error.code === 'ENOENT') resolve({ code: 'no-ssh', out: '' })
        else resolve({ code: error.code === 127 || /not found/i.test(text) ? 'none' : 'failed', out: String(stdout || '') })
      })
      if (input) {
        child.stdin?.on('error', () => {}) // it ended first: its exit code says why
        if (input.pipe) pipeline(input, child.stdin, () => {})
        else child.stdin?.end(input)
      }
    })
  }

  const openAddress = createTerminalOpener({ runOnce, childEnv, shell: system, platform, trace, ...(readMounts ? { readMounts } : {}) })

  return {
    open,
    openAddress: (id, request) => openAddress(terminals.get(id), request, (name) => terminals.get(id)?.send('terminal:fetching', { id, name })),
    write: (id, data) => post({ cmd: 'write', id, data: String(data) }),
    resize: (id, cols, rows, width, height) => post({ cmd: 'resize', id, cols: size(cols, 80, 1000), rows: size(rows, 24, 500), ...pixels(width, height) }),
    drawn: (id, length) => post({ cmd: 'drawn', id, length: Number(length) || 0 }),
    close: (id) => post({ cmd: 'close', id }),
    owns: (id, owner) => terminals.get(id)?.owner === owner,
    closeOwnedBy: (owner) => { for (const [id, entry] of terminals) if (entry.owner === owner) post({ cmd: 'close', id }) },
    // Programs still running in this computer's terminals (a session on
    // another computer or in herdr goes on without HorseMD); `only`: in that one.
    async busy(only = null) {
      const names = await Promise.all([...terminals].filter(([id, entry]) => entry.kind === 'local' && (only == null || id === only)).map(([id, entry]) => new Promise((resolve) => {
        entry.process = resolve
        post({ cmd: 'process', id })
        setTimeout(resolve, platform === 'win32' ? 4000 : 500, null)
      }).then((name) => (name && basename(String(name)).replace(/^-/, '') !== entry.shell ? basename(String(name)) : null))))
      return names.filter(Boolean)
    },
    async sessions(sshHost) {
      const { code, out } = await runOnce(sshHost, herdrListCommand)
      const found = parseHerdr(out)
      return found ? { ok: true, ...found } : { ok: false, code: code === 'ok' ? 'failed' : code }
    },
    async remoteFileExists(sshHost, path) {
      if (typeof path !== 'string' || !path || /[\0\r\n]/.test(path)) return { ok: false, code: 'failed' }
      const { code, out } = await runOnce(sshHost, `test -e ${quoteRemotePath(path)} && printf '%s yes\\n' ${quoteRemotePath(path)} || echo no`)
      if (code !== 'ok') return { ok: false, code }
      const said = out.trim().split('\n').pop()
      return said.endsWith(' yes') ? { ok: true, exists: true, path: said.slice(0, -4) } : { ok: true, exists: false }
    },
    // The first of these paths there is: on this computer (an Agent elsewhere
    // may write a path as it is here), else on the terminal's.
    async firstPath(id, paths) {
      const asked = (Array.isArray(paths) ? paths : []).filter(isDiskPath).slice(0, 8)
      for (const path of asked) {
        try { await fs.access(path.startsWith('~/') ? join(homedir(), path.slice(2)) : path); return path } catch { /* not here */ }
      }
      const sshHost = terminals.get(id)?.host
      if (!sshHost || !asked.length) return ''
      const { code, out } = await runOnce(sshHost, `${asked.map((path, index) => `${index ? 'elif' : 'if'} test -e ${quoteRemotePath(path)}; then echo ${index}`).join('; ')}; else echo no; fi`)
      return (code === 'ok' && asked[Number.parseInt(out.trim().split('\n').pop(), 10)]) || ''
    },
    // A picture for the program in this terminal: a file on its computer.
    async putImage(id, bytes, extension) {
      const entry = terminals.get(id)
      if (!entry || !(bytes instanceof Uint8Array) || !bytes.length) return { ok: false, code: 'failed' }
      if (bytes.length > MAX_IMAGE_BYTES) return { ok: false, code: 'too-large' }
      const name = imageFileName(extension)
      const started = Date.now()
      let result
      if (!entry.host) {
        try { result = { ok: true, path: await saveImageHere(join(tmpdir(), 'horsemd-images'), name, bytes) } } catch { result = { ok: false, code: 'failed' } }
      } else {
        const { code, out } = await runOnce(entry.host, putImageCommand(name, bytes.length), { input: Buffer.from(bytes), timeout: 120_000 })
        const path = code === 'ok' ? putImagePath(out) : ''
        result = path ? { ok: true, path } : { ok: false, code: code === 'ok' ? 'failed' : code }
      }
      trace('image', { id, bytes: bytes.length, ms: Date.now() - started, remote: Boolean(entry.host), ok: result.ok, code: result.code })
      return result
    },
    // A file or folder for the program in this terminal, on another computer.
    async sendFile(id, path) {
      const entry = terminals.get(id)
      // eslint-disable-next-line no-control-regex
      if (!entry?.host || typeof path !== 'string' || !isAbsolute(path) || /[\0-\x1f\x7f]/.test(path)) return { ok: false, code: 'failed' }
      const started = Date.now()
      let bytes = 0
      let result
      try {
        const real = (await fs.lstat(path)).isSymbolicLink() ? await fs.realpath(path) : path
        bytes = await sendSize(real)
        if (bytes === null) result = { ok: false, code: 'too-large' }
        else {
          const packed = packFiles(real, { platform, env: await childEnv() })
          const { code, out } = await runOnce(entry.host, putFilesCommand(dropName()), { input: packed.out, timeout: 900_000 })
          packed.stop()
          const there = code === 'ok' && await packed.ok ? putImagePath(out) : ''
          result = there ? { ok: true, path: there } : { ok: false, code: code === 'ok' ? 'failed' : code }
        }
      } catch { result = { ok: false, code: 'failed' } }
      trace('file', { id, bytes, ms: Date.now() - started, ok: result.ok, code: result.code })
      return result
    },
    async sshHosts() {
      try { return sshConfigHosts(await fs.readFile(join(homedir(), '.ssh', 'config'), 'utf8')) } catch { return [] }
    },
    stop
  }
}

export function registerTerminalIpc(ipcMain, { service, isMainWindow, isTrustedSender, clipboardHasImage = () => false }) {
  const refuse = { ok: false, code: 'untrusted' }
  ipcMain.handle('terminal:open', async (event, spec, dimensions) => {
    if (!isMainWindow(event)) return refuse
    const { sender } = event
    try {
      const send = (channel, payload) => { if (!sender.isDestroyed()) sender.send(channel, payload) }
      const id = await service.open(spec || {}, { ...dimensions, send, owner: sender.id })
      return { ok: true, id }
    } catch (error) {
      return { ok: false, code: String(error?.message || error) }
    }
  })
  const command = (channel, run) => ipcMain.on(channel, (event, id, ...args) => {
    if (isMainWindow(event) && service.owns(id, event.sender.id)) run(id, ...args)
  })
  command('terminal:write', service.write)
  command('terminal:resize', service.resize)
  command('terminal:drawn', service.drawn)
  command('terminal:close', service.close)
  if (process.platform !== 'darwin') {
    ipcMain.on('terminal:focus', (event, focused) => {
      if (isMainWindow(event)) event.sender.setIgnoreMenuShortcuts(focused === true)
    })
  }
  ipcMain.handle('terminal:putImage', (event, id, bytes, extension) => (isMainWindow(event) && service.owns(id, event.sender.id) ? service.putImage(id, bytes, extension) : refuse))
  ipcMain.handle('terminal:sendFile', (event, id, path) => (isMainWindow(event) && service.owns(id, event.sender.id) ? service.sendFile(id, path) : refuse))
  ipcMain.handle('terminal:firstPath', (event, id, paths) => (isMainWindow(event) && service.owns(id, event.sender.id) ? service.firstPath(id, paths) : ''))
  ipcMain.handle('terminal:openAddress', (event, id, request) => (isMainWindow(event) && service.owns(id, event.sender.id) ? service.openAddress(id, request) : refuse))
  ipcMain.handle('terminal:clipboardImage', (event) => (isMainWindow(event) ? clipboardHasImage() : false))
  ipcMain.handle('terminal:busy', (event, id) => (isMainWindow(event) ? service.busy(id ?? null) : []))
  // The settings window tests a computer too.
  ipcMain.handle('terminal:sessions', (event, host) => (isTrustedSender(event) ? service.sessions(host || null) : refuse))
  ipcMain.handle('terminal:fileExists', (event, host, path) => (isTrustedSender(event) ? service.remoteFileExists(host || null, path) : refuse))
  ipcMain.handle('terminal:sshHosts', (event) => (isTrustedSender(event) ? service.sshHosts() : []))
}
