// Preferences every HorseMD window shares: the settings object
// (localStorage horsemd.settings.v1), theme / custom theme / language (the
// main window's session; other windows announce theirs under
// APPEARANCE_KEY), and applying them to this window (body theme classes,
// typography CSS variables, custom theme and user CSS). Moved out of App.jsx
// unchanged so the settings window (SettingsWindowApp.jsx) runs the same code.
// `isSecondary`: any window other than the main one (a tab window or the
// settings window) — it announces its appearance changes and follows the
// main window's session.
import { setPrompts } from '../lib/assistant/prompts.js'
import { setFeature } from '../lib/commands/command-definitions.js'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { THEMES, DEFAULT_THEME, applyTheme } from '../themes.js'
import { DEFAULT_LANG } from '../i18n.jsx'
import {
  SETTINGS_KEY,
  loadSettings,
  saveSettings,
  applyPageWidth,
  applyFontSize,
  applySourceFontOffset,
  applyLineHeight,
  applyParagraphSpacing,
  applyHeadingSpacing,
  applyTableAutoWrap,
  applySoftBreakDisplay,
  applyUiZoom
} from '../settings.js'
import { applyCustomTheme, applyUserCss } from '../customThemes.js'
import { useSystemColorScheme } from './useSystemColorScheme.js'
import { LS } from '../paths.js'
import { stepUiZoom } from '../../../shared/ui-zoom.js'
import { setLatexDelimitersEnabled } from '../lib/latex-delimiters.js'
import { setWikiLinksEnabled } from '../lib/wiki-files.js'
import { setCodeBlockWrap } from '../lib/code-wrap.js'
import { setHeadingLevelHint } from '../components/editor-heading-level.js'
import { setDiagramEngine } from '../components/editor-mermaid.js'
import { setImageSavePrefs } from '../lib/image-folder.js'
import { setTreeShowsImageFolders } from '../lib/tree-image-folders.js'

// Multi-window (tab tear-off): a secondary window that changes theme / custom
// theme / language says so here; the main window (and other secondaries)
// adopt it, and the main window keeps persisting it in its session as before.
export const APPEARANCE_KEY = 'horsemd.appearance.v1'

export function useSharedPrefs({ session, isSecondary }) {
  const [theme, setTheme] = useState(session.theme || DEFAULT_THEME)
  // Active custom CSS theme (filename in userData/themes), or null. Overlays the
  // built-in base theme. `customThemes` is the list scanned from that folder.
  const [customTheme, setCustomTheme] = useState(session.customTheme || null)
  const [customThemes, setCustomThemes] = useState([])
  const [lang, setLang] = useState(session.lang || DEFAULT_LANG)
  // User preferences (page width, image-host command). Persisted separately from
  // the session; see settings.js.
  const [settings, setSettings] = useState(loadSettings)
  const systemIsDark = useSystemColorScheme()
  const followsSystemTheme = settings.themeMode === 'system'
  const effectiveTheme = followsSystemTheme
    ? (systemIsDark ? settings.systemDarkTheme : settings.systemLightTheme)
    : theme

  // ----------------------------- theme / i18n -----------------------------
  useEffect(() => {
    applyTheme(effectiveTheme)
  }, [effectiveTheme])

  // ----------------------------- settings ---------------------------------
  // Apply the editor page width live, and persist any settings change.
  useEffect(() => {
    applyPageWidth(settings.pageWidth)
  }, [settings.pageWidth])
  useEffect(() => {
    applyFontSize(settings.fontSize)
  }, [settings.fontSize])
  useEffect(() => {
    applySourceFontOffset(settings.sourceFontOffset)
  }, [settings.sourceFontOffset])
  useEffect(() => {
    applyLineHeight(settings.lineHeight)
  }, [settings.lineHeight])
  useEffect(() => {
    applyParagraphSpacing(settings.paragraphSpacing)
  }, [settings.paragraphSpacing])
  useEffect(() => {
    applyHeadingSpacing(settings.headingSpacing)
  }, [settings.headingSpacing])
  useEffect(() => {
    applyTableAutoWrap(settings.tableAutoWrap)
  }, [settings.tableAutoWrap])
  useEffect(() => {
    setCodeBlockWrap(settings.codeBlockWrap !== false)
  }, [settings.codeBlockWrap])
  useEffect(() => {
    setHeadingLevelHint(settings.headingLevelHint !== false)
  }, [settings.headingLevelHint])
  useEffect(() => {
    setDiagramEngine(settings.diagramEngine)
  }, [settings.diagramEngine])
  useEffect(() => {
    setWikiLinksEnabled(settings.wikiLinks)
  }, [settings.wikiLinks])
  useEffect(() => {
    applySoftBreakDisplay(settings.preserveSoftBreaks)
  }, [settings.preserveSoftBreaks])
  useLayoutEffect(() => {
    applyUiZoom(settings.uiZoom)
  }, [settings.uiZoom])
  // ⌘ / Ctrl + plus / minus / 0 (View menu), in the window they are pressed in.
  useEffect(() => window.api?.onUiZoomStep?.((direction) => {
    setSettings((prev) => ({ ...prev, uiZoom: stepUiZoom(prev.uiZoom, direction) }))
  }), [])
  const markdownSyntax = useMemo(() => {
    // Read live by the micromark syntax (lib/latex-delimiters.js): set here,
    // during render, so it is in place before any editor below parses.
    setLatexDelimitersEnabled(settings.markdownLatexDelimiters === true)
    return {
      subscript: settings.markdownSubscript === true,
      superscript: settings.markdownSuperscript === true,
      latexDelimiters: settings.markdownLatexDelimiters === true
    }
  }, [settings.markdownSubscript, settings.markdownSuperscript, settings.markdownLatexDelimiters])
  useEffect(() => {
    applyUserCss(settings.userCssSnippets)
  }, [settings.userCssSnippets])
  // Read live at paste / drop / save time (lib/image-folder.js); set during
  // render like the LaTeX flag above.
  setImageSavePrefs(settings.imageSaveMode, settings.imageSaveFolder)
  // The file tree leaves image folders out unless hidden files are shown (#194).
  setTreeShowsImageFolders(settings.showHiddenFiles)
  // Commands of features the user has not turned on do not exist.
  setFeature('ai', settings.aiEnabled)
  setFeature('terminal', settings.terminalEnabled)
  setPrompts(settings.aiPrompts)
  // Settings adopted from another window (storage event below) are already
  // saved: writing them back would only echo.
  const adoptedSettingsRef = useRef(null)
  useEffect(() => {
    if (settings === adoptedSettingsRef.current) return
    saveSettings(settings)
  }, [settings])
  // Merge a partial settings change (from the Settings modal).
  const updateSettings = useCallback((partial) => {
    setSettings((prev) => ({ ...prev, ...partial }))
  }, [])

  // ----------------------------- custom themes ----------------------------
  const refreshThemes = useCallback(() => {
    window.api.themesList?.().then(setCustomThemes).catch(() => {})
  }, [])
  useEffect(() => {
    refreshThemes()
  }, [refreshThemes])
  // Imported third-party themes are a manual mode choice. System mode always
  // applies its explicit built-in light/dark pair; user CSS snippets remain
  // active in both modes and can use prefers-color-scheme when needed.
  const effectiveCustomTheme = followsSystemTheme ? null : customTheme
  useEffect(() => {
    if (!effectiveCustomTheme) {
      applyCustomTheme(null)
      return
    }
    let alive = true
    window.api
      .themeRead(effectiveCustomTheme)
      .then((css) => alive && applyCustomTheme(css))
      .catch(() => {
        if (!alive) return
        applyCustomTheme(null)
        setCustomTheme(null)
      })
    return () => {
      alive = false
    }
  }, [effectiveCustomTheme])
  // Picking a built-in theme clears any custom overlay; picking a custom one
  // keeps the built-in as the base (chrome + light/dark).
  const pickBuiltinTheme = useCallback((id) => {
    setTheme(id)
    setCustomTheme(null)
    updateSettings({ themeMode: 'manual' })
  }, [updateSettings])

  const pickCustomTheme = useCallback((file) => {
    setCustomTheme(file)
    updateSettings({ themeMode: 'manual' })
  }, [updateSettings])

  const cycleTheme = useCallback(() => {
    setTheme((cur) => {
      const i = THEMES.findIndex((x) => x.id === cur)
      return THEMES[(i + 1) % THEMES.length].id
    })
    setCustomTheme(null)
    updateSettings({ themeMode: 'manual' })
  }, [updateSettings])

  // ------------------- multi-window: shared preferences -------------------
  // Every HorseMD window shares localStorage. Settings changed in one window
  // apply in all (storage event); theme / custom theme / language live in the
  // main window's session, so a secondary window announces its own changes
  // under APPEARANCE_KEY and follows the main window's session. Without other
  // windows no storage event ever fires, so the main window is unchanged.
  const appearanceRef = useRef({ theme, customTheme, lang })
  const appearanceLocalAtRef = useRef(0)
  useEffect(() => {
    const last = appearanceRef.current
    if (last.theme === theme && last.customTheme === customTheme && last.lang === lang) return
    appearanceRef.current = { theme, customTheme, lang }
    if (!isSecondary) return
    appearanceLocalAtRef.current = Date.now()
    try {
      localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ theme, customTheme, lang, at: Date.now() }))
    } catch { /* storage unavailable */ }
  }, [isSecondary, theme, customTheme, lang])
  useEffect(() => {
    const adoptAppearance = (next) => {
      if (!next || typeof next !== 'object') return
      const cur = appearanceRef.current
      const value = {
        theme: typeof next.theme === 'string' && next.theme ? next.theme : cur.theme,
        customTheme: 'customTheme' in next ? (next.customTheme || null) : cur.customTheme,
        lang: typeof next.lang === 'string' && next.lang ? next.lang : cur.lang
      }
      if (value.theme === cur.theme && value.customTheme === cur.customTheme && value.lang === cur.lang) return
      appearanceRef.current = value
      setTheme(value.theme)
      setCustomTheme(value.customTheme)
      setLang(value.lang)
    }
    const parse = (raw) => {
      try { return raw ? JSON.parse(raw) : null } catch { return null }
    }
    const onStorage = (event) => {
      if (event.storageArea && event.storageArea !== localStorage) return
      if (event.key === SETTINGS_KEY) {
        const next = loadSettings()
        adoptedSettingsRef.current = next
        setSettings(next)
      } else if (event.key === APPEARANCE_KEY) {
        adoptAppearance(parse(event.newValue))
      } else if (event.key === LS && isSecondary) {
        // The main window's session carries the current appearance; ignore
        // it briefly after a change made here, until main has adopted ours.
        if (Date.now() - appearanceLocalAtRef.current < 2000) return
        const next = parse(event.newValue)
        if (next) adoptAppearance({ theme: next.theme, customTheme: next.customTheme ?? null, lang: next.lang })
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [isSecondary])

  return {
    settings, setSettings, updateSettings,
    theme, setTheme, customTheme, setCustomTheme, customThemes, refreshThemes, lang, setLang,
    followsSystemTheme, effectiveTheme, effectiveCustomTheme,
    pickBuiltinTheme, pickCustomTheme, cycleTheme, markdownSyntax
  }
}
