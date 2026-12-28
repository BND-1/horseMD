// node-pty 1.1.0's npm package lost the execute bit of its macOS
// spawn-helper: every terminal failed with "posix_spawnp failed". Runs after
// `npm install`, so dev runs and packaged apps (which copy the mode) are right.
import { chmodSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..', 'node_modules', 'node-pty', 'prebuilds')
for (const name of existsSync(root) ? readdirSync(root) : []) {
  const helper = join(root, name, 'spawn-helper')
  if (existsSync(helper)) chmodSync(helper, 0o755)
}
