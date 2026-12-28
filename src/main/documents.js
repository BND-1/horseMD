import { BrowserWindow, dialog } from 'electron'
import { createPdfExportService } from './pdf-export.js'
import { createPandocExportService } from './pandoc-export.js'
import { createHtmlExportService } from './html-export.js'
import { createImageExportService } from './image-export.js'
import { lastDialogDir, rememberDialogDir, savePathIn } from './dialog-dir.js'

export function registerDocumentIpc(ipcMain, { getMainWindow, getUserDataPath, getThemesDir, markdownExtensions, isTrustedSender }) {
  // Dialogs belong to the window that asked (main or a secondary window).
  const getParentWindow = (event) => {
    const sender = event?.sender
    const win = sender && !sender.isDestroyed?.() ? BrowserWindow.fromWebContents(sender) : null
    return win && !win.isDestroyed() ? win : getMainWindow()
  }
  const pdfExport = createPdfExportService({ getMainWindow, getParentWindow })
  const htmlExport = createHtmlExportService({ getMainWindow, getParentWindow, getThemesDir })
  const pandocExport = createPandocExportService({ getMainWindow, getParentWindow, getUserDataPath })
  const imageExport = createImageExportService({ getMainWindow, getParentWindow, getHtmlPreview: htmlExport.getPreview })
  const trusted = (event) => !isTrustedSender || isTrustedSender(event)
  ipcMain.handle('dialog:openFiles', async (event, kind) => {
    const res = await dialog.showOpenDialog(getParentWindow(event), {
      defaultPath: lastDialogDir(),
      properties: ['openFile', 'multiSelections'],
      // For AI 对话 any kind: a filter would hide what it can read.
      filters: kind === 'any' ? [] : [
        { name: 'Markdown', extensions: markdownExtensions },
        { name: 'All Files', extensions: ['*'] }
      ]
    })
    if (res.canceled) return []
    rememberDialogDir(res.filePaths)
    return res.filePaths
  })

  ipcMain.handle('dialog:openAttachments', async () => {
    const res = await dialog.showOpenDialog({
      defaultPath: lastDialogDir(),
      properties: ['openFile', 'multiSelections'],
      title: 'Attach Files'
    })
    if (res.canceled) return []
    rememberDialogDir(res.filePaths)
    return res.filePaths
  })

  ipcMain.handle('dialog:openFolder', async (event) => {
    const res = await dialog.showOpenDialog(getParentWindow(event), { defaultPath: lastDialogDir(), properties: ['openDirectory'] })
    if (res.canceled) return null
    rememberDialogDir(res.filePaths, { folder: true })
    return res.filePaths[0]
  })

  ipcMain.handle('dialog:saveAs', async (event, defaultName) => {
    const res = await dialog.showSaveDialog(getParentWindow(event), {
      defaultPath: savePathIn(defaultName || 'Untitled.md'),
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }]
    })
    if (res.canceled) return null
    rememberDialogDir(res.filePath)
    return res.filePath
  })

  ipcMain.handle('pdf:preview', (event, payload) => trusted(event)
    ? pdfExport.createPreview(event, payload)
    : { ok: false, error: 'Untrusted renderer.' })
  ipcMain.handle('pdf:savePreview', (event, payload) => trusted(event)
    ? pdfExport.savePreview(event, payload)
    : { ok: false, error: 'Untrusted renderer.' })
  // 打印 (#209): the print preview of the given token, system print dialog.
  ipcMain.handle('pdf:printPreview', (event, payload) => trusted(event)
    ? pdfExport.printPreview(event, payload)
    : { ok: false, error: 'Untrusted renderer.' })
  ipcMain.handle('pdf:disposePreview', (event, token) => trusted(event)
    ? pdfExport.disposePreview(event, token)
    : false)
  ipcMain.handle('html:preview', (event, payload) => trusted(event)
    ? htmlExport.createPreview(event, payload)
    : { ok: false, error: 'Untrusted renderer.' })
  ipcMain.handle('html:savePreview', (event, payload) => trusted(event)
    ? htmlExport.savePreview(event, payload)
    : { ok: false, error: 'Untrusted renderer.' })
  ipcMain.handle('html:disposePreview', (event, token) => trusted(event)
    ? htmlExport.disposePreview(event, token)
    : false)
  // 导出图片 (#134): draws the HTML preview of the given token.
  ipcMain.handle('image:export', (event, payload) => trusted(event)
    ? imageExport.exportImage(event, payload)
    : { ok: false, error: 'Untrusted renderer.' })
  ipcMain.handle('image:cancelExport', (event) => trusted(event)
    ? imageExport.cancelExport(event)
    : false)
  ipcMain.handle('image:openResult', (event, kind) => trusted(event)
    ? imageExport.openResult(kind === 'folder' ? 'folder' : 'file', event)
    : { ok: false, error: 'Untrusted renderer.' })
  ipcMain.handle('pandoc:detect', (event) => trusted(event)
    ? pandocExport.detect()
    : { available: false, path: null, version: null, error: 'Untrusted renderer.' })
  ipcMain.handle('pandoc:selectExecutable', (event) => trusted(event)
    ? pandocExport.chooseExecutable(event)
    : { ok: false, error: 'Untrusted renderer.' })
  ipcMain.handle('pandoc:export', (event, payload) => trusted(event)
    ? pandocExport.exportDocument(payload, event)
    : { ok: false, error: 'Untrusted renderer.' })
  ipcMain.handle('pandoc:openResult', (event, kind) => trusted(event)
    ? pandocExport.openResult(kind === 'folder' ? 'folder' : 'file', event)
    : { ok: false, error: 'Untrusted renderer.' })
}
