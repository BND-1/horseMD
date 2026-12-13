import { useEffect, useMemo, useRef, useState } from 'react'
import { createHtmlOptions, HTML_THEME_CHOICES, HTML_TOC_POSITIONS, normalizeHtmlOptions } from '../../../../shared/html-options.js'
import { useHtmlPreview } from '../../hooks/useHtmlPreview.js'
import { Icon } from '../icons.jsx'
import HtmlPreview from './HtmlPreview.jsx'
import HtmlSettings from './HtmlSettings.jsx'
import ExportPhoneTabs, { isExportPhone } from '../export/ExportPhoneTabs.jsx'
import '../pdf-export/pdf-export.css'
import './html-export.css'

export default function HtmlExportStudio({
  request, saving, saveError, onCancel, onSave, t, customCss = '', onCustomCssChange,
  themeChoice = 'clean', onThemeChoiceChange, tocPosition = 'side', onTocPositionChange, currentThemeFile = '', currentThemeName = ''
}) {
  const [options, setOptions] = useState(() => ({
    ...createHtmlOptions(t('html.tocTitle'), t('html.documentLang')),
    // The custom CSS is the user's, not the document's (#198): it is kept.
    customCss: typeof customCss === 'string' ? customCss : '',
    // So is the style (only the style). 'current' while no custom theme is
    // active exports as clean (normalizeHtmlOptions) and stays remembered.
    theme: HTML_THEME_CHOICES.includes(themeChoice) ? themeChoice : 'clean',
    // And the place of the contents (#205).
    tocPosition: HTML_TOC_POSITIONS.includes(tocPosition) ? tocPosition : 'side'
  }))
  // The theme file is the editor's current one, read when the preview is
  // made (the main process loads its CSS by this name).
  const normalized = useMemo(
    () => normalizeHtmlOptions({ ...options, customTheme: currentThemeFile }),
    [options, currentThemeFile]
  )
  useCustomCssPersistence(options.customCss, customCss, onCustomCssChange)
  const setTheme = (theme) => {
    setOptions((previous) => ({ ...previous, theme }))
    if (theme !== themeChoice) onThemeChoiceChange?.(theme)
  }
  const setTocPosition = (value) => {
    setOptions((previous) => ({ ...previous, tocPosition: value }))
    if (value !== tocPosition) onTocPositionChange?.(value)
  }
  const currentTheme = currentThemeFile ? { file: currentThemeFile, name: currentThemeName } : null
  const preview = useHtmlPreview({ request, options: normalized })
  const phone = isExportPhone()
  const [phoneView, setPhoneView] = useState('preview')

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !saving) onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel, saving])

  const canSave = preview.status === 'ready' && !!preview.token && !saving
  return (
    <div className={`hm-pdf-studio hm-html-studio${phone ? ` hm-export-phone hm-export-phone-${phoneView}` : ''}`} role="dialog" aria-modal="true" aria-labelledby="hm-html-studio-title" aria-busy={saving || preview.status === 'previewing'}>
      <header className="hm-pdf-studio-header">
        <div><Icon name="globe" size={18} /><h2 id="hm-html-studio-title">{t('html.title')}</h2></div>
        <button type="button" className="hm-pdf-close" title={t(phone ? 'common.cancel' : 'edit.cancel')} disabled={saving} onClick={onCancel}><Icon name="close" size={18} /></button>
      </header>
      {phone && <ExportPhoneTabs value={phoneView} onChange={setPhoneView} t={t} />}
      <div className="hm-pdf-studio-body">
        <HtmlSettings
          options={options}
          setOptions={setOptions}
          theme={normalized.theme}
          setTheme={setTheme}
          setTocPosition={setTocPosition}
          currentTheme={currentTheme}
          t={t}
        />
        <HtmlPreview {...preview} t={t} phone={phone} />
      </div>
      <footer className="hm-pdf-studio-footer">
        <div className="hm-pdf-export-message" role={saveError ? 'alert' : 'status'}>{saveError ? t('html.error', { msg: saveError }) : t(phone ? 'html.phoneShareHint' : 'html.previewHint')}</div>
        <button type="button" disabled={saving} onClick={onCancel}>{t(phone ? 'common.cancel' : 'edit.cancel')}</button>
        <button type="button" className="primary" disabled={!canSave} onClick={() => onSave(preview.token)}>{saving ? t('html.saving') : t(phone ? 'html.exportShare' : 'html.export')}</button>
      </footer>
    </div>
  )
}

// Written back through App's settings (one owner, so a later settings change
// never puts an older copy back): 400 ms after typing stops, and when the
// Studio closes (cancel, Esc, export).
function useCustomCssPersistence(value, initial, onChange) {
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const latestRef = useRef(value)
  latestRef.current = value
  const savedRef = useRef(initial)
  useEffect(() => {
    if (value === savedRef.current) return undefined
    const timer = setTimeout(() => {
      savedRef.current = value
      onChangeRef.current?.(value)
    }, 400)
    return () => clearTimeout(timer)
  }, [value])
  useEffect(() => () => {
    if (latestRef.current === savedRef.current) return
    savedRef.current = latestRef.current
    onChangeRef.current?.(latestRef.current)
  }, [])
}
