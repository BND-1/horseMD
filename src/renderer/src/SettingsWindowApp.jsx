// The settings window (?hmWindow=settings; main/windows.js): Settings in
// their own window, as Obsidian 1.13 does, so themes, fonts and CSS can be
// changed with the documents in view (user feedback 2026-11-28). Only the
// Settings page: none of App.jsx's document, session, watcher, update or
// automatic-sync machinery runs here.
//
// What it shares with the document windows:
//   - settings, theme, custom theme, language, keybindings: localStorage +
//     `storage` events (hooks/useSharedPrefs.js, hooks/useKeybindings.js);
//   - live previews, automatic sync results, sync registrations:
//     lib/settings-window-channel.js;
//   - requests the main window carries out (window:toMain): a sync folder
//     joining the workspace, 最近删除, the update download prompt.
// Sync runs started here skip the unsaved documents of every window: main
// asks them before each run (main/windows.js collectDirtyPaths).
import { useCallback, useEffect, useRef, useState } from 'react'
import SettingsView from './components/SettingsView.jsx'
import WindowControls from './components/WindowControls.jsx'
import { I18nProvider, translate } from './i18n.jsx'
import { useSharedPrefs } from './hooks/useSharedPrefs.js'
import { useKeybindings } from './hooks/useKeybindings.js'
import { useSyncWorkspaces } from './hooks/useSyncWorkspaces.js'
import { LS, loadSession, loadFolderRootsFromSession } from './paths.js'
import { DEFAULT_FONT_MONO, fontStack, writeFontStack } from './settings.js'
import { fireToast, HM_TOAST_EVENT } from './ui.js'
import { HISTORY_OPEN_EVENT } from './lib/history-ui.js'
import { broadcastHoverFont, setLiveBroadcast, useRemoteAutoSync, useRemoteGlobalShortcutStatus } from './lib/settings-window-channel.js'

const SECTION_KEY = 'horsemd.settingsWindow.section'
// Esc closes the window (Obsidian 1.13.5) unless something in it takes the
// key: a text field, an open font list / menu, a shortcut being recorded, a
// dialog.
const ESC_OWNERS = '.settings-font-menu, .settings-shortcut-recorder.recording, [role="dialog"], [aria-modal="true"], .menu-backdrop, .hm-pop'
const isEditable = (node) => !!node && (node.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName || ''))

const readSection = () => {
  try {
    return localStorage.getItem(SECTION_KEY) || null
  } catch {
    return null
  }
}

export default function SettingsWindowApp() {
  const session = useRef(loadSession()).current
  const prefs = useSharedPrefs({ session, isSecondary: true })
  const { settings, updateSettings, lang, setLang } = prefs
  const t = useCallback((key, vars) => translate(lang, key, vars), [lang])
  const tRef = useRef(t)
  tRef.current = t

  // Section: the one asked for (status bar → 云同步), else the last one here.
  const [activeSection, setActiveSection] = useState(() => window.api.settingsWindowSection || readSection() || 'editor')
  const [activeCssSnippetId, setActiveCssSnippetId] = useState(null)
  useEffect(() => {
    try { localStorage.setItem(SECTION_KEY, activeSection) } catch { /* storage unavailable */ }
  }, [activeSection])
  useEffect(() => window.api.onSettingsSection?.((section) => {
    if (typeof section === 'string' && section) setActiveSection(section)
  }), [])

  // Keybindings: shared through localStorage; the main window pushes the
  // menu / global accelerators when they change.
  const {
    keybindingState,
    effectiveKeybindings,
    setKeybindings,
    resetCommand: resetCommandKeybindings,
    resetAll: resetAllKeybindings
  } = useKeybindings()
  const globalShortcutStatus = useRemoteGlobalShortcutStatus()

  // Live previews reach the documents (sliders, the font under the pointer).
  useEffect(() => {
    setLiveBroadcast(true)
    return () => setLiveBroadcast(false)
  }, [])
  const [hoverFont, setHoverFont] = useState({})
  useEffect(() => { broadcastHoverFont(hoverFont) }, [hoverFont])
  useEffect(() => {
    const clear = () => broadcastHoverFont({})
    window.addEventListener('beforeunload', clear)
    return () => window.removeEventListener('beforeunload', clear)
  }, [])

  // Cloud sync: the workspace folders are the main window's (its session).
  const [folderRoots, setFolderRoots] = useState(() => loadFolderRootsFromSession(session))
  useEffect(() => {
    const onStorage = (event) => {
      if (event.storageArea && event.storageArea !== localStorage) return
      if (event.key !== LS) return
      try {
        setFolderRoots(loadFolderRootsFromSession(JSON.parse(event.newValue || '{}') || {}))
      } catch { /* keep the last list */ }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const addFolder = useCallback((path) => {
    window.api.windowToMain?.('addFolder', { path })
  }, [])
  const syncWorkspaces = useSyncWorkspaces({ folderRoots, addFolder, getDirtyPaths: null })
  const autoSync = useRemoteAutoSync()
  const syncAutoSave = syncWorkspaces.supported && settings.syncAuto && syncWorkspaces.registered.some((entry) => entry.connectionId)
  const enableSyncFolder = useCallback(async (rootPath) => {
    try {
      const entry = await syncWorkspaces.enableFolder(rootPath)
      fireToast(tRef.current('sync.enabled', { name: entry.name }))
    } catch (error) {
      fireToast(tRef.current('sync.enableFailed', { msg: error?.message || String(error) }), { sticky: true })
    }
  }, [syncWorkspaces.enableFolder])
  const addSyncFolder = useCallback(async () => {
    try {
      const entry = await syncWorkspaces.addSyncFolder()
      if (entry) fireToast(tRef.current('sync.enabled', { name: entry.name }))
    } catch (error) {
      fireToast(tRef.current('sync.enableFailed', { msg: error?.message || String(error) }), { sticky: true })
    }
  }, [syncWorkspaces.addSyncFolder])
  const removeSyncFolder = useCallback(async (rootPath) => {
    try {
      await syncWorkspaces.removeFolder(rootPath)
      fireToast(tRef.current('sync.stopped'))
    } catch (error) {
      fireToast(tRef.current('sync.stopFailed', { msg: error?.message || String(error) }), { sticky: true })
    }
  }, [syncWorkspaces.removeFolder])

  // Things that live in the main window: 最近删除, the update download.
  useEffect(() => {
    const onHistory = (event) => {
      if (event.detail?.kind === 'deleted') window.api.windowToMain?.('openDeletedFiles')
    }
    const onDownload = (event) => window.api.windowToMain?.('updateDownload', { info: event.detail || null })
    window.addEventListener(HISTORY_OPEN_EVENT, onHistory)
    window.addEventListener('hm:update-download', onDownload)
    return () => {
      window.removeEventListener(HISTORY_OPEN_EVENT, onHistory)
      window.removeEventListener('hm:update-download', onDownload)
    }
  }, [])

  // Menu: Cmd/Ctrl+W closes the window; document commands never reach here
  // (main/windows.js sendMenu).
  useEffect(() => window.api.onMenu?.((cmd) => {
    if (cmd === 'closeTab') window.api.windowClose?.()
  }), [])
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape' || event.isComposing) return
      const owned = isEditable(document.activeElement) || !!document.querySelector(ESC_OWNERS)
      // After the event: a handler that took it (the shortcut recorder)
      // prevented it.
      setTimeout(() => {
        if (!owned && !event.defaultPrevented) window.api.windowClose?.()
      }, 0)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  useEffect(() => {
    document.title = t('nav.settings')
  }, [t])
  // Main routes opens / section requests here once this is up.
  useEffect(() => { window.api.appReady?.() }, [])

  // Toasts (sync results, copy feedback).
  const [toast, setToast] = useState(null)
  useEffect(() => {
    let timer = null
    const onToast = (event) => {
      const detail = event?.detail
      const msg = typeof detail === 'string' ? detail : detail?.msg
      if (!msg) return
      const sticky = typeof detail === 'object' && !!detail?.sticky
      setToast({ msg, sticky, key: Date.now() + Math.random() })
      clearTimeout(timer)
      const ms = (typeof detail === 'object' && detail?.duration) || (sticky ? 0 : 1600)
      if (ms) timer = setTimeout(() => setToast(null), ms)
    }
    window.addEventListener(HM_TOAST_EVENT, onToast)
    return () => {
      window.removeEventListener(HM_TOAST_EVENT, onToast)
      clearTimeout(timer)
    }
  }, [])

  const platform = window.api.platform
  const platformClass = ({ win32: ' is-win', linux: ' is-linux', darwin: ' is-mac' })[platform] || ''
  const fwStack = writeFontStack(hoverFont.latin ?? settings.fontWriteLatin, hoverFont.write ?? settings.fontWrite)
  const fmStack = fontStack(hoverFont.mono ?? settings.fontMono, DEFAULT_FONT_MONO)
  const appFontStyle = {
    ...(fwStack ? { '--font-write': fwStack } : {}),
    ...(fmStack ? { '--font-mono': fmStack } : {})
  }

  return (
    <I18nProvider lang={lang} setLang={setLang}>
      <div className={`app hm-settings-window${platformClass}`} style={appFontStyle}>
        <div className="hm-settings-window-bar drag">
          <span className="hm-settings-window-title">{t('nav.settings')}</span>
          {(platform === 'win32' || platform === 'linux') && <WindowControls t={t} />}
        </div>
        <SettingsView
          settings={settings}
          onUpdateSettings={updateSettings}
          onHoverFont={setHoverFont}
          activeSection={activeSection}
          onActiveSectionChange={setActiveSection}
          activeCssSnippetId={activeCssSnippetId}
          onActiveCssSnippetIdChange={setActiveCssSnippetId}
          theme={prefs.effectiveTheme}
          setTheme={prefs.pickBuiltinTheme}
          customThemes={prefs.customThemes}
          customTheme={prefs.effectiveCustomTheme}
          onPickCustom={prefs.pickCustomTheme}
          onOpenThemesFolder={() => window.api.themesReveal?.()}
          onGetMoreThemes={() => window.api.openExternal('https://theme.typora.io/')}
          followsSystemTheme={prefs.followsSystemTheme}
          lang={lang}
          setLang={setLang}
          effectiveKeybindings={effectiveKeybindings}
          keybindingState={keybindingState}
          onSetKeybindings={setKeybindings}
          onResetCommandKeybindings={resetCommandKeybindings}
          onResetAllKeybindings={resetAllKeybindings}
          globalShortcutStatus={globalShortcutStatus}
          cloudSync={syncWorkspaces.supported}
          syncAutoSave={syncAutoSave}
          syncWorkspaces={syncWorkspaces}
          autoSync={autoSync}
          folderRoots={folderRoots}
          onEnableSyncFolder={enableSyncFolder}
          onAddSyncFolder={addSyncFolder}
          onRemoveSyncFolder={removeSyncFolder}
          syncLibraryRoot={null}
        />
        {toast && (
          <div className={`hm-toast${toast.sticky ? ' sticky' : ''}`} role="status" key={toast.key}>
            <span className="hm-toast-msg">{toast.msg}</span>
            {toast.sticky && (
              <button className="hm-toast-close" onClick={() => setToast(null)} aria-label="Close">×</button>
            )}
          </div>
        )}
      </div>
    </I18nProvider>
  )
}
