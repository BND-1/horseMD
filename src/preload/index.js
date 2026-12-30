import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron'

// Subscribe to a main→renderer channel; returns an unsubscribe function.
const on = (channel) => (cb) => {
  const fn = (_e, payload) => cb(payload)
  ipcRenderer.on(channel, fn)
  return () => ipcRenderer.removeListener(channel, fn)
}

// Manual rich/source bug reproduction is opt-in at process launch. The main
// process keeps the switch authoritative; the renderer only pays the tracing
// cost when the switch is present.
const inputTraceEnabled = ipcRenderer.sendSync('debug:inputTraceEnabled') === true

// Multi-window (tab tear-off): a secondary window loads the same page with
// ?hmWindow=secondary&wid=<n>; the main window has no query.
const windowQuery = (() => {
  try {
    return new URLSearchParams(globalThis.location?.search || '')
  } catch {
    return new URLSearchParams()
  }
})()
// The settings window (?hmWindow=settings[&section=…]) shows only Settings.
// Any other value is the main window.
const windowRole = ({ secondary: 'secondary', settings: 'settings' })[windowQuery.get('hmWindow')] || 'main'
const windowId = windowRole === 'secondary' ? (Number.parseInt(windowQuery.get('wid') || '', 10) || 0) : 0
const settingsWindowSection = windowRole === 'settings' ? (windowQuery.get('section') || null) : null

// 界面缩放 (main/ui-zoom.js): set here, before the page draws anything. An
// install that never chose one gets the zoom its window already has (made with
// the View menu before the setting existed), which settings.js then keeps.
const uiZoomAtStart = (() => {
  let saved
  try {
    saved = JSON.parse(globalThis.localStorage.getItem('horsemd.settings.v1') || '{}').uiZoom
  } catch { /* nothing saved */ }
  return ipcRenderer.sendSync('window:uiZoom', saved)
})()

const api = {
  uiZoomAtStart,
  setUiZoom: (percent) => ipcRenderer.sendSync('window:uiZoom', percent),
  onUiZoomStep: on('window:uiZoomStep'),
  // dialogs
  openFiles: (kind) => ipcRenderer.invoke('dialog:openFiles', kind),
  openAttachments: () => ipcRenderer.invoke('dialog:openAttachments'),
  openFolder: () => ipcRenderer.invoke('dialog:openFolder'),
  saveAs: (defaultName) => ipcRenderer.invoke('dialog:saveAs', defaultName),
  previewPDF: (source, defaultName, options, sourcePath, purpose) =>
    ipcRenderer.invoke('pdf:preview', { source, defaultName, options, sourcePath, purpose }),
  savePDFPreview: (token, defaultName) =>
    ipcRenderer.invoke('pdf:savePreview', { token, defaultName }),
  // 打印 (#209): the print preview (previewPDF with purpose 'print') of `token`.
  printPDFPreview: (token) => ipcRenderer.invoke('pdf:printPreview', { token }),
  disposePDFPreview: (token) => ipcRenderer.invoke('pdf:disposePreview', token),
  previewHTML: (source, defaultName, options, sourcePath, purpose) =>
    ipcRenderer.invoke('html:preview', { source, defaultName, options, sourcePath, purpose }),
  saveHTMLPreview: (token, defaultName) =>
    ipcRenderer.invoke('html:savePreview', { token, defaultName }),
  disposeHTMLPreview: (token) => ipcRenderer.invoke('html:disposePreview', token),
  // 导出图片 (#134): the image preview (previewHTML with purpose 'image') of
  // `token` drawn as PNG; main asks where to save.
  exportImage: (token, options) => ipcRenderer.invoke('image:export', { token, scale: options?.scale }),
  cancelImageExport: () => ipcRenderer.invoke('image:cancelExport'),
  openImageExportResult: (kind) => ipcRenderer.invoke('image:openResult', kind),
  detectPandoc: () => ipcRenderer.invoke('pandoc:detect'),
  selectPandocExecutable: () => ipcRenderer.invoke('pandoc:selectExecutable'),
  exportWithPandoc: (payload) => ipcRenderer.invoke('pandoc:export', payload),
  openPandocResult: (kind) => ipcRenderer.invoke('pandoc:openResult', kind),
  allowLocalFonts: () => ipcRenderer.invoke('permissions:allowLocalFonts'),

  // fs
  readFile: (path) => ipcRenderer.invoke('fs:readFile', path),
  writeFile: (path, content, options) => ipcRenderer.invoke('fs:writeFile', path, content, options),
  conflictCopyPath: (path) => ipcRenderer.invoke('fs:conflictCopyPath', path),
  // Local version history + 「最近删除」 (docs/cloud-sync-review.md P1).
  historyList: (path) => ipcRenderer.invoke('history:list', path),
  historyRead: (path, id) => ipcRenderer.invoke('history:read', path, id),
  historyRestore: (path, id) => ipcRenderer.invoke('history:restore', path, id),
  historyPin: (path, id, pinned) => ipcRenderer.invoke('history:pin', path, id, pinned),
  historyDeleted: () => ipcRenderer.invoke('history:deleted'),
  historyReadDeleted: (id) => ipcRenderer.invoke('history:readDeleted', id),
  historyRestoreDeleted: (id) => ipcRenderer.invoke('history:restoreDeleted', id),
  historyUsage: () => ipcRenderer.invoke('history:usage'),
  historyClear: () => ipcRenderer.invoke('history:clear'),
  historyConfigure: (options) => ipcRenderer.invoke('history:configure', options),
  rename: (oldPath, newPath) => ipcRenderer.invoke('fs:rename', oldPath, newPath),
  deleteItem: (path) => ipcRenderer.invoke('fs:delete', path),
  createFile: (path, content) => ipcRenderer.invoke('fs:createFile', path, content),
  createDir: (path) => ipcRenderer.invoke('fs:createDir', path),
  duplicate: (path) => ipcRenderer.invoke('fs:duplicate', path),
  readDir: (dir, options) => ipcRenderer.invoke('fs:readDir', dir, options),
  findMovedFile: (path, content) => ipcRenderer.invoke('fs:findMoved', path, content),
  networkPaths: (paths) => ipcRenderer.invoke('fs:networkPaths', paths),
  checkPlaces: (query) => ipcRenderer.invoke('places:check', query),
  connectPlace: (path) => ipcRenderer.invoke('places:connect', path),
  listFiles: (root) => ipcRenderer.invoke('fs:listFiles', root),
  noteVault: (docPath, roots) => ipcRenderer.invoke('fs:noteVault', docPath, roots),
  findNote: (docPath, target, roots) => ipcRenderer.invoke('fs:findNote', docPath, target, roots),
  openFolderTree: (dir) => ipcRenderer.invoke('fs:openFolderTree', dir),
  getPathForDroppedFile: (file) => webUtils.getPathForFile(file),
  classifyDroppedPaths: (paths) => ipcRenderer.invoke('fs:classifyPaths', paths),
  setShowHidden: (val) => ipcRenderer.invoke('settings:setShowHidden', val),

  // Workspace-wide content search (issue #120).
  searchWorkspace: (request) => ipcRenderer.invoke('search:workspace', request),

  // Sync workspaces: the renderer can register an explicitly selected root,
  // but never receives registry paths or arbitrary network/credential access.
  syncListWorkspaces: () => ipcRenderer.invoke('sync:workspaceList'),
  syncAdoptWorkspace: (rootPath) => ipcRenderer.invoke('sync:workspaceAdopt', rootPath),
  syncRemoveWorkspace: (rootPath) => ipcRenderer.invoke('sync:workspaceRemove', rootPath),
  syncListConnections: () => ipcRenderer.invoke('sync:connectionList'),
  syncAddWebDavConnection: (config) => ipcRenderer.invoke('sync:connectionAddWebDav', config),
  syncAddS3Connection: (config) => ipcRenderer.invoke('sync:connectionAddS3', config),
  syncStartOfficialLogin: (config) => ipcRenderer.invoke('sync:officialLoginStart', config),
  syncAddOfficialConnection: (config) => ipcRenderer.invoke('sync:officialLoginVerify', config),
  syncOfficialAccount: (connectionId) => ipcRenderer.invoke('sync:officialAccount', connectionId),
  syncOfficialEnabled: () => ipcRenderer.invoke('sync:officialEnabled'),
  syncUpdateConnection: (connectionId, config) => ipcRenderer.invoke('sync:connectionUpdate', connectionId, config),
  syncRemoveConnection: (connectionId) => ipcRenderer.invoke('sync:connectionRemove', connectionId),
  syncTestConnection: (connectionId) => ipcRenderer.invoke('sync:connectionTest', connectionId),
  syncBindWorkspaceConnection: (rootPath, connectionId, options) =>
    ipcRenderer.invoke('sync:workspaceBindConnection', rootPath, connectionId, options),
  syncUnlockWorkspace: (rootPath, password) => ipcRenderer.invoke('sync:workspaceUnlock', rootPath, password),
  syncChangeEncryptionPassword: (rootPath, oldPassword, newPassword) =>
    ipcRenderer.invoke('sync:encryptionPassword', rootPath, oldPassword, newPassword),
  syncPreview: (rootPath, strategy) => ipcRenderer.invoke('sync:preview', rootPath, strategy),
  syncRun: (rootPath, strategy, options) => ipcRenderer.invoke('sync:run', rootPath, strategy, options),
  onSyncProgress: on('sync:progress'),
  // action: 'pause' | 'resume' | 'stop'
  syncControl: (rootPath, action) => ipcRenderer.invoke('sync:control', rootPath, action),
  syncStatus: () => ipcRenderer.invoke('sync:status'),
  // AI services (main/ai/ai-service.js): keys go in, never out.
  aiList: () => ipcRenderer.invoke('ai:list'),
  aiSave: (draft) => ipcRenderer.invoke('ai:save', draft),
  aiRemove: (id) => ipcRenderer.invoke('ai:remove', id),
  aiSetDefault: (id) => ipcRenderer.invoke('ai:setDefault', id),
  aiModels: (draft) => ipcRenderer.invoke('ai:models', draft),
  aiAbout: (draft) => ipcRenderer.invoke('ai:about', draft),
  aiRun: (requestId, payload) => ipcRenderer.invoke('ai:run', requestId, payload),
  aiCancel: (requestId) => ipcRenderer.send('ai:cancel', requestId),
  // Conversations kept on this computer (main/ai/chat-store.js), and the files
  // and folders attached to a question (main/ai/attachments.js).
  aiChats: () => ipcRenderer.invoke('ai:chats'),
  aiChatRead: (id) => ipcRenderer.invoke('ai:chatRead', id),
  aiChatSave: (chat) => ipcRenderer.invoke('ai:chatSave', chat),
  aiChatRemove: (id) => ipcRenderer.invoke('ai:chatRemove', id),
  aiCollect: (items, options) => ipcRenderer.invoke('ai:collect', items, options),
  // Pictures of a conversation (main/ai/picture-store.js); PDFs and pictures
  // read from the disk (main/ai/media-files.js).
  aiPictureSave: (chatId, bytes, type) => ipcRenderer.invoke('ai:pictureSave', chatId, bytes, type),
  aiPictureRead: (chatId, id) => ipcRenderer.invoke('ai:pictureRead', chatId, id),
  aiPictureRemove: (chatId, id) => ipcRenderer.invoke('ai:pictureRemove', chatId, id),
  aiReadMedia: (path, known) => ipcRenderer.invoke('ai:readMedia', path, known),
  aiCMap: (name) => ipcRenderer.invoke('ai:cMap', name),
  onAiEvent: on('ai:event'),
  onAiChanged: on('ai:changed'),
  // Terminal panel (main/terminal/terminal-service.js), main window only.
  terminalOpen: (spec, dimensions) => ipcRenderer.invoke('terminal:open', spec, dimensions),
  terminalWrite: (id, data) => ipcRenderer.send('terminal:write', id, data),
  terminalResize: (id, cols, rows, width, height) => ipcRenderer.send('terminal:resize', id, cols, rows, width, height),
  terminalDrawn: (id, length) => ipcRenderer.send('terminal:drawn', id, length),
  terminalClose: (id) => ipcRenderer.send('terminal:close', id),
  // Windows / Linux: menu shortcuts (Ctrl+W …) go to the terminal while it has the focus.
  terminalFocus: (focused) => ipcRenderer.send('terminal:focus', focused === true),
  terminalBusy: (id) => ipcRenderer.invoke('terminal:busy', id),
  terminalSessions: (host) => ipcRenderer.invoke('terminal:sessions', host),
  terminalFileExists: (host, path) => ipcRenderer.invoke('terminal:fileExists', host, path),
  terminalFirstPath: (id, paths) => ipcRenderer.invoke('terminal:firstPath', id, paths),
  terminalOpenAddress: (id, request) => ipcRenderer.invoke('terminal:openAddress', id, request),
  onTerminalFetching: on('terminal:fetching'),
  terminalPutImage: (id, bytes, extension) => ipcRenderer.invoke('terminal:putImage', id, bytes, extension),
  terminalSendFile: (id, path) => ipcRenderer.invoke('terminal:sendFile', id, path),
  terminalClipboardImage: () => ipcRenderer.invoke('terminal:clipboardImage'),
  terminalSshHosts: () => ipcRenderer.invoke('terminal:sshHosts'),
  onTerminalData: on('terminal:data'),
  onTerminalExit: on('terminal:exit'),
  syncListRemoteWorkspaces: (connectionId) => ipcRenderer.invoke('sync:remoteWorkspaceList', connectionId),
  syncJoinWorkspace: (rootPath, connectionId, workspaceId, options) => ipcRenderer.invoke('sync:workspaceJoin', rootPath, connectionId, workspaceId, options),

  // watch
  // owner: 'workspace' (default) | 'cloud' — a folder watched for both
  // closes when both stopped.
  watchStart: (dir, owner) => ipcRenderer.invoke('watch:start', dir, owner),
  watchStop: (dir, owner) => ipcRenderer.invoke('watch:stop', dir, owner),
  watchFile: (path) => ipcRenderer.invoke('watch:file', path),
  unwatchFile: (path) => ipcRenderer.invoke('watch:unfile', path),
  // Pictures that changed on disk (lib/changed-pictures.js): their versions,
  // and Chromium's memory of loaded pictures emptied (shown ones stay).
  pictureVersions: (urls) => ipcRenderer.invoke('image:versions', urls),
  forgetPictures: () => webFrame.clearCache(),

  // shell
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  openFileUrl: (url, options) => ipcRenderer.invoke('shell:openFileUrl', url, options),
  showInFolder: (path) => ipcRenderer.invoke('shell:showInFolder', path),
  // Image context menu (main/image-actions.js): url = the image's displayed URL.
  imageCopyAt: (x, y) => ipcRenderer.invoke('image:copyAt', x, y),
  // 粘贴 / 粘贴为纯文本 from the context menus: 'paste' | 'pasteAndMatchStyle'.
  editCommand: (name) => ipcRenderer.invoke('edit:command', name),
  imageFilePath: (url) => ipcRenderer.invoke('image:filePath', url),
  imageReveal: (url) => ipcRenderer.invoke('image:reveal', url),
  imageSaveAs: (url) => ipcRenderer.invoke('image:saveAs', url),
  copyText: (text) => ipcRenderer.invoke('clipboard:writeText', String(text ?? '')),

  // An image already in the document (#196): src as written + the document path.
  uploadLocalImage: (command, src, docPath) => ipcRenderer.invoke('image:uploadLocal', command, src, docPath),
  // image host: write the bytes to a temp file, run the user's upload command on
  // it, and return the URL it prints. Returns { ok, url } or { ok:false, error }.
  uploadImage: (command, name, bytes) =>
    ipcRenderer.invoke('image:upload', command, name, bytes),

  // save a pasted/dropped image into the document's image folder (`folder`,
  // default ./assets; no image host); returns { ok, path } with a relative
  // path to insert into Markdown.
  saveImage: (docPath, name, bytes, folder) =>
    ipcRenderer.invoke('image:save', docPath, name, bytes, folder),
  // save an image pasted into an UNSAVED doc to the global paste folder; returns
  // { ok, url } (a file:// URL) so it shows as a real path, not a base64 blob.
  savePaste: (name, bytes) => ipcRenderer.invoke('image:savePaste', name, bytes),
  // images in content pasted from another document: { ok, results: { url: newUrl } }
  importPastedImages: (sourceDocPath, targetDocPath, urls, folder) =>
    ipcRenderer.invoke('image:importPasted', sourceDocPath, targetDocPath, urls, folder),
  // at save time, move base64 / paste-folder images into the doc's image
  // folder and rewrite the Markdown to relative paths; returns { content, changed }.
  inlineForSave: (content, targetPath, folder) =>
    ipcRenderer.invoke('image:inlineForSave', content, targetPath, folder),
  // copy arbitrary files into the document's image folder and return a
  // relative Markdown link target.
  saveAttachment: (docPath, sourcePath, folder) =>
    ipcRenderer.invoke('attachment:save', docPath, sourcePath, folder),

  // custom themes (user CSS files in userData/themes)
  themesList: () => ipcRenderer.invoke('themes:list'),
  themeRead: (file) => ipcRenderer.invoke('themes:read', file),
  themesReveal: () => ipcRenderer.invoke('themes:reveal'),

  // window controls (custom title-bar buttons on Windows/Linux)
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  windowIsMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  // 窗口置顶 (Always on Top) of THIS window (main or secondary; refused for
  // the settings window). Resolves to the window's state afterwards.
  windowSetAlwaysOnTop: (on) => ipcRenderer.invoke('window:setAlwaysOnTop', { on: on === true }),
  windowIsAlwaysOnTop: () => ipcRenderer.invoke('window:isAlwaysOnTop'),
  windowToggleDevTools: () => ipcRenderer.invoke('window:toggleDevTools'),
  // Settings › General: with close-to-tray on, closing the window hides it to
  // the tray instead of quitting (tray icon / the show-hide shortcut bring it
  // back).
  setCloseToTray: (enabled) => ipcRenderer.invoke('window:setCloseToTray', enabled),
  // Command palette + global keybindings: hide/show the window (main owns the
  // window) and push the user's effective OS-level accelerators. Only command
  // ids whitelisted in the main process are registered.
  toggleWindowVisibility: () => ipcRenderer.invoke('window:toggleVisibility'),
  setGlobalShortcuts: (accelerators) => ipcRenderer.invoke('window:setGlobalShortcuts', accelerators),

  // in-app update (#164): check, download (verified in main), install on restart
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateCancel: () => ipcRenderer.invoke('update:cancel'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  updateShowFile: () => ipcRenderer.invoke('update:showFile'),
  updateGetState: () => ipcRenderer.invoke('update:getState'),
  onUpdateState: on('update:state'),
  updateSetMode: (mode) => ipcRenderer.invoke('update:setMode', mode),
  // default Markdown editor (#170)
  defaultAppGet: () => ipcRenderer.invoke('defaultApp:get'),
  defaultAppSet: () => ipcRenderer.invoke('defaultApp:set'),
  onDefaultAppChanged: on('default-app:changed'),
  setMenuKeybindings: (accelerators) => ipcRenderer.invoke('menu:setKeybindings', accelerators),
  getMenuKeybindings: () => ipcRenderer.invoke('menu:getKeybindings'),
  getMenuSnapshot: () => ipcRenderer.invoke('menu:getSnapshot'),

  // Development-only manual input tracing. The main process ignores these
  // calls unless HorseMD was launched with --horsemd-input-trace.
  inputTraceEnabled,
  getInputTraceInfo: () => ipcRenderer.invoke('debug:inputTraceInfo'),
  writeInputTrace: (entry) => ipcRenderer.invoke('debug:inputTrace', entry),

  // app close: main asks before closing so the renderer can warn about unsaved
  // changes, then calls confirmAppClose() to proceed or cancelAppClose() to abort.
  confirmAppClose: () => ipcRenderer.send('app:confirm-close'),
  // Bring the window forward before the unsaved-changes confirm (a modal of it).
  showForConfirm: () => ipcRenderer.invoke('app:show-for-confirm'),
  // Write localStorage to disk now (after the settings change).
  flushStorage: () => ipcRenderer.send('storage:flush'),
  cancelAppClose: () => ipcRenderer.send('app:cancel-close'),
  // Renderer signals it has registered its main→renderer listeners (e.g.
  // open-paths); main then delivers any files/folders queued at launch (#36).
  // A secondary window calls it too (main then routes opens / closes to it).
  appReady: () => ipcRenderer.send('app-ready'),

  // Multi-window (tab tear-off). Tab payloads are the renderer's own JSON;
  // main reads only `path`.
  windowRole,
  windowId,
  // Drag of a tab: start → token (invoke); a TARGET window that got the drop
  // on its tab bar reports the insert index; the SOURCE ends the drag and main
  // decides: { result: 'none' | 'moved' | 'torn' }.
  tabDragStart: (payload) => ipcRenderer.invoke('tab:dragStart', payload),
  tabDropIndex: (token, index) => ipcRenderer.send('tab:dropIndex', token, index),
  tabDragEnd: (token, info) => ipcRenderer.invoke('tab:dragEnd', token, info),
  moveTabToNewWindow: (payload) => ipcRenderer.invoke('tab:toNewWindow', payload),
  moveTabToMain: (payload) => ipcRenderer.invoke('tab:toMain', payload),
  // { payloads: [payload], index: number | null }
  onTabReceive: on('tab:receive'),
  // Secondary window at start: { tabs: payload[], activeIndex }.
  takeInitialTabs: () => ipcRenderer.invoke('window:initialTabs'),
  // Paths this window should open itself; ones open in another window are
  // shown there (focused) by main.
  claimPaths: (paths) => ipcRenderer.invoke('window:claimPaths', paths),
  // Secondary: { tabs: [{ path, title, untitledContent? }], activePath, openPaths };
  // main: { openPaths } (routing only).
  saveWindowSession: (state) => ipcRenderer.send('window:session', state),
  // action: 'settings' | 'openFolder' | 'globalSearch' | 'home' | 'toggleSidebar';
  // from the settings window also 'addFolder' { path } | 'openDeletedFiles' |
  // 'updateDownload' { info } (main renderer: onWindowRequest).
  windowToMain: (action, data) => ipcRenderer.send('window:toMain', action, data),
  onWindowRequest: on('window:request'),
  // Settings in their own window (one at most): open / focus it at a section.
  openSettingsWindow: (section) => ipcRenderer.invoke('settings-window:open', section ? { section } : {}),
  settingsWindowSection,
  onSettingsSection: on('settings:section'),
  // UI tests written for the Settings tab keep it (scripts/lib/electron-test-app.mjs).
  testRun: process.env.HORSEMD_TEST_RUN === '1',
  testSettingsInTab: process.env.HORSEMD_TEST_SETTINGS_TAB === '1',
  // Before a sync run main asks every document window for its unsaved files
  // (handler() → absolute paths).
  onSyncDirtyRequest: (handler) => {
    const fn = (_e, token) => {
      let paths = []
      try { paths = handler() || [] } catch { paths = [] }
      ipcRenderer.send('sync:dirty-reply', token, paths)
    }
    ipcRenderer.on('sync:dirty-request', fn)
    return () => ipcRenderer.removeListener('sync:dirty-request', fn)
  },
  // Quit with secondary windows: main asks each to flush and report its
  // unsaved count, quitPrepared({ dirty }).
  onAppQuitPrepare: on('app-quit-prepare'),
  quitPrepared: (info) => ipcRenderer.send('app:quit-prepared', info),

  // events from main
  onOpenPaths: on('open-paths'),
  onOpenFolderPath: on('open-folder'),
  onMenu: on('menu'),
  onWatchChanged: on('watch:changed'),
  onFileChanged: on('file:changed'),
  onFileMissing: on('file:missing'),
  onWindowMaximized: on('window:maximized'),
  // This window's always-on-top state changed (menu, shortcut, window manager).
  onWindowAlwaysOnTop: on('window:alwaysOnTop'),
  onAppCloseRequest: on('app-close-request'),

  platform: process.platform,

  // Feature capabilities for the renderer to gate UI uniformly across desktop /
  // mobile (mobile provides its own set via the Capacitor shim). Exposed HERE,
  // not added later in the renderer: contextBridge freezes this object, so
  // assigning `window.api.capabilities` from the renderer throws ("object is not
  // extensible") and white-screens the app. Desktop supports everything.
  capabilities: {
    folderWorkspace: true,
    watch: true,
    windowControls: true,
    // Desktop-only: closing the window can hide it to the system tray, with a
    // global shortcut to bring it back.
    closeToTray: true,
    // Desktop-only: OS-level (globalShortcut) commands such as show/hide window.
    globalShortcuts: true,
    devtools: true,
    pdfExport: true,
    htmlExport: true,
    imageExport: true,
    print: true,
    pandocExport: true,
    imageHostExec: true,
    nativeMenus: true,
    externalShell: true,
    revealInFolder: true,
    splitView: true,
    fileAttachments: true,
    cloudSync: true,
    nativeDropOpen: true,
    // Tabs can be torn off into secondary windows and moved between them.
    multiWindow: true,
    // 窗口置顶: each document window can be kept above other windows.
    alwaysOnTop: true,
    // 界面缩放: the whole interface bigger or smaller (phones: no).
    uiZoom: true,
    // AI chat / rewrite and the terminal panel (docs/ai-and-agent-prd.md).
    ai: true,
    terminal: true
  }
}

contextBridge.exposeInMainWorld('api', api)
