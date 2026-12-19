export const MENU_COMMAND_IDS = new Set([
  'file.new',
  'file.open',
  'workspace.openFolder',
  'file.save',
  'file.saveAs',
  'file.attach',
  'file.exportPdf',
  'file.exportHtml',
  'file.exportImage',
  'file.print',
  'file.exportPandocDocx',
  'file.exportPandocEpub',
  'file.exportPandocLatex',
  'file.exportPandocOdt',
  'file.exportPandocRtf',
  'file.exportPandocMediawiki',
  'file.exportPandocTxt',
  'tab.close',
  'tab.reopenClosed',
  'view.commandPalette',
  'app.settings',
  'view.showOutline',
  'view.globalSearch',
  'view.toggleSource',
  'view.cycleTheme',
  'editor.find'
])

export const MENU_COMMAND_ALIASES = {
  new: 'file.new',
  open: 'file.open',
  openFolder: 'workspace.openFolder',
  save: 'file.save',
  saveAs: 'file.saveAs',
  attachFile: 'file.attach',
  exportPdf: 'file.exportPdf',
  exportHtml: 'file.exportHtml',
  exportImage: 'file.exportImage',
  print: 'file.print',
  exportPandocDocx: 'file.exportPandocDocx',
  exportPandocEpub: 'file.exportPandocEpub',
  exportPandocLatex: 'file.exportPandocLatex',
  exportPandocOdt: 'file.exportPandocOdt',
  exportPandocRtf: 'file.exportPandocRtf',
  exportPandocMediawiki: 'file.exportPandocMediawiki',
  exportPandocTxt: 'file.exportPandocTxt',
  closeTab: 'tab.close',
  reopenClosedTab: 'tab.reopenClosed',
  palette: 'view.commandPalette',
  settings: 'app.settings',
  toggleOutline: 'view.showOutline',
  globalSearch: 'view.globalSearch',
  toggleSource: 'view.toggleSource',
  toggleTheme: 'view.cycleTheme',
  find: 'editor.find'
}

export const DEFAULT_MENU_ACCELERATORS = {
  'file.new': 'CmdOrCtrl+N',
  'file.open': 'CmdOrCtrl+O',
  'workspace.openFolder': 'CmdOrCtrl+Shift+O',
  'file.save': 'CmdOrCtrl+S',
  'file.saveAs': 'CmdOrCtrl+Shift+S',
  'file.exportPdf': 'CmdOrCtrl+Shift+E',
  'file.print': 'CmdOrCtrl+Alt+P',
  'tab.close': 'CmdOrCtrl+W',
  // #197: Reopen Closed Tab took CmdOrCtrl+Shift+T from Toggle Theme, which
  // has no default accelerator since.
  'tab.reopenClosed': 'CmdOrCtrl+Shift+T',
  'view.commandPalette': 'CmdOrCtrl+P',
  'app.settings': 'CmdOrCtrl+,',
  'view.showOutline': 'CmdOrCtrl+Shift+L',
  'view.globalSearch': 'CmdOrCtrl+Shift+F',
  'view.toggleSource': 'CmdOrCtrl+/',
  'editor.find': 'CmdOrCtrl+F'
}

export function isValidAccelerator(value) {
  return value === null || (
    typeof value === 'string' &&
    value.length <= 80 &&
    /^[A-Za-z0-9+\-/\\[\]=,.;'` ]+$/.test(value)
  )
}

export function normalizeMenuKeybindingPayload(accelerators) {
  if (!accelerators || typeof accelerators !== 'object' || Array.isArray(accelerators)) {
    return { ok: false, error: 'invalid-payload' }
  }
  const next = {}
  const ignoredCommandIds = []
  for (const [commandId, accelerator] of Object.entries(accelerators)) {
    const resolvedId = MENU_COMMAND_IDS.has(commandId) ? commandId : MENU_COMMAND_ALIASES[commandId]
    if (!resolvedId || !MENU_COMMAND_IDS.has(resolvedId)) {
      ignoredCommandIds.push(commandId)
      continue
    }
    if (!isValidAccelerator(accelerator)) return { ok: false, error: 'invalid-accelerator' }
    next[resolvedId] = accelerator
  }
  return { ok: true, keybindings: next, ignoredCommandIds }
}

export function menuAcceleratorFor(keybindings, commandId, fallback) {
  return Object.prototype.hasOwnProperty.call(keybindings || {}, commandId)
    ? keybindings[commandId] || undefined
    : fallback
}

export function defaultMenuAcceleratorFor(commandId) {
  return DEFAULT_MENU_ACCELERATORS[commandId]
}
