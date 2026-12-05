import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const electronViteBin = path.join(rootDir, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')

const env = { ...process.env }
// Remove rather than blanking: on Windows an empty ELECTRON_RUN_AS_NODE="" still boots Electron as Node.
delete env.ELECTRON_RUN_AS_NODE

const child = spawn(process.execPath, [electronViteBin, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env
})

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }
  process.exit(code ?? 0)
})
