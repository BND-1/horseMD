// The file tree without image folders (#194; see imageFolderMatcher in
// image-folder.js). A matching folder stays when Markdown is inside it (up to
// three levels down) or when hidden files are shown (Settings › 文件与图片 ›
// 显示隐藏文件, set here by App.jsx).
import { imageFolderMatcher } from './image-folder.js'

let showAll = false
export function setTreeShowsImageFolders(value) {
  showAll = Boolean(value)
}

async function holdsMarkdown(dir, readDir, depth) {
  let nodes
  try {
    nodes = await readDir(dir)
  } catch {
    return true
  }
  if (!Array.isArray(nodes)) return true
  if (nodes.some((n) => n.type !== 'dir')) return true
  if (depth <= 0) return false
  for (const n of nodes) {
    if (await holdsMarkdown(n.path, readDir, depth - 1)) return true
  }
  return false
}

export async function withoutImageFolders(nodes, readDir, { matcher = imageFolderMatcher(), showHidden = showAll } = {}) {
  if (showHidden || !Array.isArray(nodes)) return nodes
  const candidates = nodes.filter((node) => matcher(node, nodes))
  if (!candidates.length) return nodes
  const hide = new Set()
  await Promise.all(candidates.map(async (node) => {
    if (!(await holdsMarkdown(node.path, readDir, 2))) hide.add(node.path)
  }))
  return hide.size ? nodes.filter((n) => !hide.has(n.path)) : nodes
}
