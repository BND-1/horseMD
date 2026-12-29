export const COMMAND_CONTEXTS = {
  APP: 'app',
  DOCUMENT: 'document',
  EDITOR: 'editor',
  REVIEW: 'review'
}

export const COMMAND_CATEGORIES = {
  FILE: 'file',
  VIEW: 'view',
  EDITOR: 'editor',
  REVIEW: 'review'
}

export const BLOCK_COMMAND_IDS = {
  paragraph: 'editor.block.paragraph',
  h1: 'editor.block.h1',
  h2: 'editor.block.h2',
  h3: 'editor.block.h3',
  h4: 'editor.block.h4',
  h5: 'editor.block.h5',
  h6: 'editor.block.h6'
}

export const LEGACY_COMMAND_ALIASES = {
  new: 'file.new',
  open: 'file.open',
  openFolder: 'workspace.openFolder',
  save: 'file.save',
  saveAs: 'file.saveAs',
  renameFile: 'file.rename',
  fileHistory: 'file.history',
  deletedFiles: 'file.deleted',
  attachFile: 'file.attach',
  uploadLocalImages: 'image.uploadAll',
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
  nextTab: 'tab.next',
  previousTab: 'tab.previous',
  palette: 'view.commandPalette',
  settings: 'app.settings',
  toggleSidebar: 'view.toggleSidebar',
  toggleImmersive: 'view.immersive',
  toggleReadingMode: 'view.readingMode',
  toggleAlwaysOnTop: 'window.alwaysOnTop',
  toggleFiles: 'view.showFiles',
  toggleOutline: 'view.showOutline',
  showReview: 'view.review',
  toggleTextDirection: 'view.textDirection',
  toggleAiChat: 'assistant.chat',
  toggleTerminal: 'assistant.terminal',
  aiRewrite: 'assistant.rewrite',
  headingFoldToggle: 'editor.fold.toggle',
  headingFoldAll: 'editor.fold.all',
  headingUnfoldAll: 'editor.fold.none',
  globalSearch: 'view.globalSearch',
  toggleSource: 'view.toggleSource',
  toggleTheme: 'view.cycleTheme',
  find: 'editor.find',
  replace: 'editor.replace',
  reviewAdd: 'review.add',
  reviewDelete: 'review.delete',
  reviewSubstitute: 'review.substitute',
  reviewHighlight: 'review.highlight',
  reviewCopyPrompt: 'review.copyPrompt',
  reviewAcceptAll: 'review.acceptAll',
  reviewRejectAll: 'review.rejectAll'
}

export const COMMAND_DEFINITIONS = [
  {
    id: 'file.new',
    handler: 'new',
    titleKey: 'cmd.new',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+N'],
    electronAccelerator: true,
    palette: true
  },
  {
    id: 'file.open',
    handler: 'open',
    titleKey: 'cmd.open',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+O'],
    electronAccelerator: true,
    palette: true
  },
  {
    id: 'workspace.openFolder',
    handler: 'openFolder',
    titleKey: 'cmd.openFolder',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Shift+O'],
    electronAccelerator: true,
    palette: true
  },
  {
    id: 'file.save',
    handler: 'save',
    titleKey: 'cmd.save',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: ['Mod+S'],
    electronAccelerator: true,
    palette: true
  },
  {
    id: 'file.saveAs',
    handler: 'saveAs',
    titleKey: 'cmd.saveAs',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: ['Mod+Shift+S'],
    electronAccelerator: true,
    palette: true
  },
  {
    // F2 (issue #156): the file-tree row that has focus, else the current
    // document — inline in the file tree when its row is showing, otherwise
    // the rename dialog. Renderer-only, like view.toggleSidebar.
    id: 'file.rename',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'renameFile',
    titleKey: 'cmd.renameFile',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['F2'],
    palette: true
  },
  {
    // Local version history of the current document / recently deleted
    // files (lib/history-ui.js). Renderer-only; hidden where the preload has
    // no history store (mobile).
    id: 'file.history',
    handler: 'fileHistory',
    titleKey: 'cmd.fileHistory',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: [],
    requiresApi: 'historyList',
    palette: true
  },
  {
    id: 'file.deleted',
    handler: 'deletedFiles',
    titleKey: 'cmd.recentlyDeleted',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: [],
    requiresApi: 'historyList',
    palette: true
  },
  {
    id: 'file.attach',
    handler: 'attachFile',
    titleKey: 'cmd.attachFile',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    electronAccelerator: true,
    capability: 'fileAttachments',
    palette: true
  },
  {
    // Every local image of the document to the image host (#196; Typora:
    // Format › Image › Upload All Local Images). Rich mode; the editor's
    // uploadLocalImages API (editor-image-upload.js). Desktop only.
    id: 'image.uploadAll',
    handler: 'uploadLocalImages',
    titleKey: 'cmd.uploadLocalImages',
    fallbackTitle: 'Upload All Local Images',
    category: COMMAND_CATEGORIES.EDITOR,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    requiresApi: 'uploadLocalImage',
    palette: true
  },
  {
    id: 'file.exportPdf',
    handler: 'exportPdf',
    titleKey: 'cmd.exportPdf',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: ['Mod+Shift+E'],
    electronAccelerator: true,
    capability: 'pdfExport',
    palette: true
  },
  {
    id: 'file.exportHtml',
    handler: 'exportHtml',
    titleKey: 'cmd.exportHtml',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    electronAccelerator: true,
    capability: 'htmlExport',
    palette: true
  },
  {
    // 导出图片 (#134, Typora: File › Export › Image). Desktop only.
    id: 'file.exportImage',
    handler: 'exportImage',
    titleKey: 'cmd.exportImage',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    electronAccelerator: true,
    capability: 'imageExport',
    requiresApi: 'exportImage',
    palette: true
  },
  {
    // 打印 (#209). Mod+P is quick open here.
    id: 'file.print',
    handler: 'print',
    titleKey: 'cmd.print',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: ['Mod+Alt+P'],
    electronAccelerator: true,
    capability: 'print',
    requiresApi: 'printPDFPreview',
    palette: true
  },
  ...[
    ['Docx', 'cmd.exportPandocDocx'],
    ['Epub', 'cmd.exportPandocEpub'],
    ['Latex', 'cmd.exportPandocLatex'],
    ['Odt', 'cmd.exportPandocOdt'],
    ['Rtf', 'cmd.exportPandocRtf'],
    ['Mediawiki', 'cmd.exportPandocMediawiki'],
    ['Txt', 'cmd.exportPandocTxt']
  ].map(([suffix, titleKey]) => ({
    id: `file.exportPandoc${suffix}`,
    handler: `exportPandoc${suffix}`,
    titleKey,
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    electronAccelerator: true,
    capability: 'pandocExport',
    palette: true
  })),
  {
    id: 'tab.close',
    handler: 'closeTab',
    titleKey: 'cmd.closeTab',
    fallbackTitle: 'Close Tab',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: ['Mod+W'],
    electronAccelerator: true
  },
  {
    // 重新打开关闭的标签页 (#197; VS Code / Chrome / Obsidian): this window's
    // most recently closed tab. Mod+Shift+T came from view.cycleTheme, which
    // has no default shortcut since (Typora / Obsidian have none).
    id: 'tab.reopenClosed',
    handler: 'reopenClosedTab',
    titleKey: 'cmd.reopenClosedTab',
    fallbackTitle: 'Reopen Closed Tab',
    category: COMMAND_CATEGORIES.FILE,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Shift+T'],
    electronAccelerator: true,
    palette: true
  },
  {
    id: 'tab.next',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'nextTab',
    titleKey: 'cmd.nextTab',
    fallbackTitle: 'Next Tab',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Ctrl+Tab']
  },
  {
    id: 'tab.previous',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'previousTab',
    titleKey: 'cmd.previousTab',
    fallbackTitle: 'Previous Tab',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Ctrl+Shift+Tab']
  },
  {
    // Settings in their own window (Obsidian 1.13) or the Settings tab; the
    // usual Preferences shortcut (Typora, Obsidian, VS Code).
    id: 'app.settings',
    handler: 'settings',
    titleKey: 'cmd.settings',
    fallbackTitle: 'Settings',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Comma'],
    electronAccelerator: true,
    palette: true
  },
  {
    id: 'view.commandPalette',
    handler: 'palette',
    titleKey: 'cmd.palette',
    fallbackTitle: 'Command Palette',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+P'],
    electronAccelerator: true
  },
  {
    id: 'view.toggleSidebar',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'toggleSidebar',
    titleKey: 'cmd.sidebar',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Shift+B'],
    palette: true
  },
  {
    // Full-screen reading/editing (Typora-style): hides every shell element
    // and leaves only the document. Renderer-only (no menu accelerator), like
    // the sidebar toggle, so the shortcut cannot double-fire.
    id: 'view.immersive',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'toggleImmersive',
    titleKey: 'cmd.immersive',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Shift+Enter'],
    palette: true
  },
  {
    // Reading mode (#163): documents become read-only so selecting and
    // copying can never edit them. Renderer-only, like view.immersive.
    id: 'view.readingMode',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'toggleReadingMode',
    capability: 'readingMode',
    titleKey: 'cmd.readingMode',
    fallbackTitle: 'Reading Mode',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Shift+R'],
    palette: true
  },
  {
    id: 'view.showFiles',
    handler: 'toggleFiles',
    titleKey: 'cmd.files',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: [],
    palette: true
  },
  {
    id: 'view.showOutline',
    handler: 'toggleOutline',
    titleKey: 'cmd.outline',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Shift+L'],
    electronAccelerator: true,
    palette: true
  },
  {
    // This file from right to left / left to right (#218).
    id: 'view.textDirection',
    handler: 'toggleTextDirection',
    titleKey: 'cmd.textDirection',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: [],
    palette: true
  },
  {
    // 批注 sidebar (#65): the review items of the document. No default
    // shortcut (every free Mod+Shift letter is taken or reserved); bindable.
    id: 'view.review',
    handler: 'showReview',
    titleKey: 'cmd.review',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: [],
    palette: true
  },
  {
    // AI and the terminal panel (docs/ai-and-agent-prd.md); hooks/useAssistant.js.
    id: 'assistant.chat',
    handler: 'toggleAiChat',
    titleKey: 'assistant.cmd.chat',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    feature: 'ai',
    capability: 'ai',
    defaultKeybindings: ['Mod+Alt+J'],
    palette: true
  },
  {
    // VS Code's key for its terminal.
    id: 'assistant.terminal',
    handler: 'toggleTerminal',
    titleKey: 'assistant.cmd.terminal',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    feature: 'terminal',
    capability: 'terminal',
    defaultKeybindings: ['Ctrl+Backquote'],
    palette: true
  },
  {
    id: 'assistant.rewrite',
    handler: 'aiRewrite',
    titleKey: 'assistant.cmd.rewrite',
    category: COMMAND_CATEGORIES.EDITOR,
    context: COMMAND_CONTEXTS.EDITOR,
    feature: 'ai',
    capability: 'ai',
    defaultKeybindings: ['Mod+J'],
    palette: true
  },
  {
    // Outline fold all (#122). Renderer-only capture-phase shortcuts (no menu
    // accelerator, no double fire); they act on the active document's fold
    // memory, so they also work while the outline panel is hidden.
    // ProseMirror owns Mod+[ / Mod+] (list lift/sink), not Mod+Alt+[ / ].
    id: 'outline.expandAll',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'outlineExpandAll',
    titleKey: 'cmd.outlineExpandAll',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Alt+BracketRight'],
    palette: true
  },
  {
    id: 'outline.collapseAll',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'outlineCollapseAll',
    titleKey: 'cmd.outlineCollapseAll',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Alt+BracketLeft'],
    palette: true
  },
  {
    // Heading folds in the document (view-only). Renderer-only capture
    // listeners like the outline ones, so they also work in reading mode
    // (focus leaves the read-only editor, ProseMirror keymaps never run).
    id: 'editor.fold.toggle',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'headingFoldToggle',
    titleKey: 'cmd.foldHeading',
    fallbackTitle: 'Fold / Unfold Heading',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Alt+Period'],
    palette: true
  },
  {
    id: 'editor.fold.all',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'headingFoldAll',
    titleKey: 'cmd.foldAllHeadings',
    fallbackTitle: 'Fold All Headings',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: [],
    palette: true
  },
  {
    id: 'editor.fold.none',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'headingUnfoldAll',
    titleKey: 'cmd.unfoldAllHeadings',
    fallbackTitle: 'Unfold All Headings',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: [],
    palette: true
  },
  {
    id: 'view.globalSearch',
    handler: 'globalSearch',
    titleKey: 'cmd.globalSearch',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Mod+Shift+F'],
    electronAccelerator: true,
    palette: true
  },
  {
    id: 'view.toggleSource',
    handler: 'toggleSource',
    titleKey: 'cmd.source',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: ['Mod+Slash'],
    electronAccelerator: true,
    palette: true
  },
  {
    // No default shortcut since #197 (Mod+Shift+T reopens a closed tab;
    // Typora / Obsidian bind none; Ctrl+Alt+T opens a terminal on Ubuntu).
    // View menu, palette and the status-bar theme switch stay; a user's own
    // binding still works.
    id: 'view.cycleTheme',
    handler: 'toggleTheme',
    titleKey: 'cmd.theme',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: [],
    electronAccelerator: true,
    palette: true
  },
  {
    // Unlike the other commands this one is NOT an Electron menu accelerator:
    // it is registered in the main process with globalShortcut so it also works
    // while the window is hidden to the tray. The renderer still owns the
    // binding (recording, persistence, conflicts) and pushes the resolved
    // accelerator to main; see buildGlobalAcceleratorPayload + the
    // 'window:setGlobalShortcuts' IPC.
    id: 'window.toggleVisibility',
    handler: 'toggleWindowVisibility',
    titleKey: 'cmd.toggleWindow',
    fallbackTitle: 'Show / Hide Window',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: ['Alt+M'],
    globalAccelerator: true,
    capability: 'globalShortcuts',
    palette: true
  },
  {
    // 窗口置顶 (Always on Top) of the window it runs in (main or secondary).
    // No default shortcut (Typora and Obsidian ship none). Renderer-only like
    // view.immersive / view.readingMode (useAlwaysOnTop.js listens in every
    // document window); the View menu checkbox acts in main directly.
    id: 'window.alwaysOnTop',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'toggleAlwaysOnTop',
    titleKey: 'cmd.alwaysOnTop',
    fallbackTitle: 'Keep Window on Top',
    category: COMMAND_CATEGORIES.VIEW,
    context: COMMAND_CONTEXTS.APP,
    defaultKeybindings: [],
    capability: 'alwaysOnTop',
    palette: true
  },
  {
    id: 'editor.find',
    handler: 'find',
    titleKey: 'cmd.find',
    category: COMMAND_CATEGORIES.EDITOR,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: ['Mod+F'],
    electronAccelerator: true,
    palette: true
  },
  {
    id: 'editor.replace',
    // Its key is handled by its own listener (lib/menuHandlers.js useGlobalKeys, a hook).
    ownKeyListener: true,
    handler: 'replace',
    titleKey: 'cmd.replace',
    category: COMMAND_CATEGORIES.EDITOR,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: ['Mod+Alt+F'],
    palette: true
  },
  {
    id: 'editor.bold',
    titleKey: 'cmd.bold',
    fallbackTitle: 'Bold',
    category: COMMAND_CATEGORIES.EDITOR,
    context: COMMAND_CONTEXTS.EDITOR,
    defaultKeybindings: ['Mod+B'],
    editorOwned: true,
    configurable: false
  },
  {
    id: 'editor.italic',
    titleKey: 'cmd.italic',
    fallbackTitle: 'Italic',
    category: COMMAND_CATEGORIES.EDITOR,
    context: COMMAND_CONTEXTS.EDITOR,
    defaultKeybindings: ['Mod+I'],
    editorOwned: true,
    configurable: false
  },
  {
    id: 'editor.highlight',
    titleKey: 'cmd.highlight',
    fallbackTitle: 'Highlight',
    category: COMMAND_CATEGORIES.EDITOR,
    context: COMMAND_CONTEXTS.EDITOR,
    defaultKeybindings: ['Mod+Alt+H'],
    editorOwned: true,
    configurable: false
  },
  {
    id: 'editor.code.exit',
    fallbackTitle: 'Exit Code Block',
    category: COMMAND_CATEGORIES.EDITOR,
    context: COMMAND_CONTEXTS.EDITOR,
    defaultKeybindings: ['Mod+Enter'],
    editorOwned: true,
    configurable: false
  },
  {
    id: 'editor.block.paragraph',
    titleKey: 'block.paragraph',
    category: COMMAND_CATEGORIES.EDITOR,
    context: COMMAND_CONTEXTS.EDITOR,
    defaultKeybindings: ['Mod+0'],
    editorOwned: true
  },
  ...[1, 2, 3, 4, 5, 6].map((level) => ({
    id: `editor.block.h${level}`,
    titleKey: `block.h${level}`,
    category: COMMAND_CATEGORIES.EDITOR,
    context: COMMAND_CONTEXTS.EDITOR,
    defaultKeybindings: [`Mod+${level}`],
    editorOwned: true
  })),
  {
    id: 'review.add',
    handler: 'reviewAdd',
    titleKey: 'cmd.reviewAdd',
    category: COMMAND_CATEGORIES.REVIEW,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    palette: true
  },
  {
    id: 'review.delete',
    handler: 'reviewDelete',
    titleKey: 'cmd.reviewDelete',
    category: COMMAND_CATEGORIES.REVIEW,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    palette: true
  },
  {
    id: 'review.substitute',
    handler: 'reviewSubstitute',
    titleKey: 'cmd.reviewSubstitute',
    category: COMMAND_CATEGORIES.REVIEW,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    palette: true
  },
  {
    id: 'review.highlight',
    handler: 'reviewHighlight',
    titleKey: 'cmd.reviewHighlight',
    category: COMMAND_CATEGORIES.REVIEW,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    palette: true
  },
  {
    id: 'review.copyPrompt',
    handler: 'reviewCopyPrompt',
    titleKey: 'cmd.reviewCopyPrompt',
    category: COMMAND_CATEGORIES.REVIEW,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    palette: true
  },
  {
    id: 'review.acceptAll',
    handler: 'reviewAcceptAll',
    titleKey: 'cmd.reviewAcceptAll',
    category: COMMAND_CATEGORIES.REVIEW,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    palette: true
  },
  {
    id: 'review.rejectAll',
    handler: 'reviewRejectAll',
    titleKey: 'cmd.reviewRejectAll',
    category: COMMAND_CATEGORIES.REVIEW,
    context: COMMAND_CONTEXTS.DOCUMENT,
    defaultKeybindings: [],
    palette: true
  }
]

export const COMMAND_BY_ID = Object.fromEntries(COMMAND_DEFINITIONS.map((command) => [command.id, command]))
export const COMMAND_BY_HANDLER = Object.fromEntries(
  COMMAND_DEFINITIONS.filter((command) => command.handler).map((command) => [command.handler, command])
)

export function resolveCommandId(commandIdOrAlias) {
  if (COMMAND_BY_ID[commandIdOrAlias]) return commandIdOrAlias
  return LEGACY_COMMAND_ALIASES[commandIdOrAlias] || null
}

export function getCommandHandler(commandIdOrAlias) {
  const commandId = resolveCommandId(commandIdOrAlias)
  return commandId ? COMMAND_BY_ID[commandId]?.handler || null : null
}

export function getCommandTitle(command, t) {
  const title = command.titleKey ? t(command.titleKey) : ''
  if (title && title !== command.titleKey) return title
  return command.fallbackTitle || command.id
}

// Features off until the user turns them on in Settings (AI, the terminal):
// their commands are then not in the palette or the shortcut list, and their
// keys stay free. Set by useSharedPrefs in every window.
const features = new Set()
export function setFeature(name, on) {
  if (on) features.add(name)
  else features.delete(name)
}
export const isFeatureOn = (name) => features.has(name)

export function isCommandAvailable(command, capabilities = {}) {
  if (command.feature && !features.has(command.feature)) return false
  if (command.capability && capabilities[command.capability] === false) return false
  // A command backed by an optional preload API (e.g. history on mobile).
  if (command.requiresApi && typeof window !== 'undefined' && typeof window.api?.[command.requiresApi] !== 'function') return false
  return true
}
