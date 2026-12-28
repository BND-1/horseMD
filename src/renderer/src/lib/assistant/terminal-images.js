// Pictures pasted or dropped into the terminal (main/terminal/terminal-images.js).
export const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp|svg|heic|avif|tiff)$/i
export const isImage = (file) => file.type?.startsWith('image/') || IMAGE_RE.test(file.name || '')

// What to take from a paste: a screenshot, a copied picture, picture files
// from Finder (the clipboard has their names as text too). Text that came with
// a picture of itself (Excel, Word) stays text.
export function pastedImages(data, pathOf = () => '') {
  const files = [...(data?.files || [])]
  if (!files.length || !files.every(isImage)) return []
  if (data.getData('text/plain').trim() && !files.every((file) => pathOf(file))) return []
  return files
}

export const imageExtension = (file) => IMAGE_RE.exec(file.name || '')?.[1].toLowerCase() || file.type?.replace(/^image\/(?:x-)?/, '').replace(/\+.*$/, '') || 'png'

// As a terminal writes a dropped file: one word for the shell and the Agent.
export const pathWord = (path, platform) => (platform === 'win32'
  ? (/[\s&()';,]/.test(path) ? `"${path}"` : path)
  : path.replace(/[^\p{L}\p{N}_./:@%+=,~-]/gu, '\\$&'))
