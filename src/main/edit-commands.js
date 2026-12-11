// 粘贴 / 粘贴为纯文本 from HorseMD's own context menus (#200). A page cannot
// read the clipboard for a paste itself (document.execCommand('paste') is
// refused), so the window that asks runs Chromium's own command: the same
// paste event as Cmd/Ctrl+V — every paste handler (Markdown, images, tables,
// images from another document) applies. pasteAndMatchStyle gives that event
// the plain text only (Typora / Obsidian: Paste as Plain Text).
const COMMANDS = new Set(['paste', 'pasteAndMatchStyle'])

export function registerEditCommandIpc(ipcMain, { isTrustedSender } = {}) {
  ipcMain.handle('edit:command', (event, name) => {
    if (isTrustedSender && !isTrustedSender(event)) return false
    if (!COMMANDS.has(name)) return false
    const sender = event?.sender
    if (!sender || sender.isDestroyed?.() || typeof sender[name] !== 'function') return false
    sender[name]()
    return true
  })
}
