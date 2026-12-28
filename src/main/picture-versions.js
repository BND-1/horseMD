import fs from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lookUpAgain, networkVolumes } from './network-volume.js'

// Which version of a picture file is on the disk now, for the pictures a
// document shows (renderer lib/changed-pictures.js asks every second).
const MAX_PICTURES = 2000
const AT_ONCE = 24

const pathOf = (url) => {
  try {
    return /^file:/i.test(url) ? fileURLToPath(url) : null
  } catch {
    return null
  }
}

async function eachOf(items, run) {
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next
      next += 1
      await run(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker))
}

// → per URL { key, mtimeMs }, '' when there is no file, null when it cannot
// be told (a share asleep, not a file: URL).
export async function pictureVersions(urls, { network = networkVolumes, lookUp = lookUpAgain, stat = (p) => fs.stat(p) } = {}) {
  if (!Array.isArray(urls)) return []
  const paths = urls.slice(0, MAX_PICTURES).map((url) => pathOf(String(url || '')))
  // On a share the Mac keeps answering with the file it knew: one look-up per
  // folder makes it ask again (network-volume.js).
  const folders = new Map()
  for (const path of paths) if (path && !folders.has(dirname(path))) folders.set(dirname(path), path)
  await eachOf([...folders.values()], async (path) => {
    if (await network.isNetworkPath(path).catch(() => false)) await lookUp(path)
  })
  const versions = new Array(paths.length).fill(null)
  await eachOf(paths, async (path, index) => {
    if (!path) return
    try {
      const st = await stat(path)
      versions[index] = st.isFile() ? { key: `${st.size}:${st.mtimeMs}:${st.ino}`, mtimeMs: st.mtimeMs } : ''
    } catch (error) {
      versions[index] = error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? '' : null
    }
  })
  return versions
}

export function registerPictureVersionsIpc(ipcMain) {
  ipcMain.handle('image:versions', (_event, urls) => pictureVersions(urls))
}
