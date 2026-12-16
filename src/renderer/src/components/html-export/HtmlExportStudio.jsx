import { useEffect, useMemo, useRef, useState } from 'react'
import { createHtmlOptions, HTML_THEME_CHOICES, HTML_TOC_POSITIONS, normalizeHtmlOptions } from '../../../../shared/html-options.js'
import { imageLayoutWidth, normalizeImageHtmlOptions, normalizeImageScale, normalizeImageWidth } from '../../../../shared/export/image-export-plan.js'
import { useHtmlPreview } from '../../hooks/useHtmlPreview.js'
import { Icon } from '../icons.jsx'
import HtmlPreview from './HtmlPreview.jsx'
import HtmlSettings from './HtmlSettings.jsx'
import ExportPhoneTabs, { isExportPhone } from '../export/ExportPhoneTabs.jsx'
import '../pdf-export/pdf-export.css'
import './html-export.css'

// `request.format` 'png' = 导出图片 (#134, Typora: File › Export › Image): the
// same Studio and preview, for one long PNG — a page width instead of 全宽,
// the contents only before the document, and 清晰度 (1× / 2× / 3×).
// `imageWidth` / `imageScale` (+ their onChange) are the remembered image
// choices; `themeChoice` is then the image's remembered style.
export default function HtmlExportStudio({
  request, saving, saveError, onCancel, onSave, t, customCss = '', onCustomCssChange,
  themeChoice = 'clean', onThemeChoiceChange, tocPosition = 'side', onTocPositionChange, currentThemeFile = '', currentThemeName = '',
  imageWidth = 'standard', onImageWidthChange, imageScale = 2, onImageScaleChange
}) {
  const image = request?.format === 'png'
  const [options, setOptions] = useState(() => ({
    ...createHtmlOptions(t('html.tocTitle'), t('html.documentLang')),
    // The custom CSS is the user's, not the document's (#198): it is kept.
    customCss: typeof customCss === 'string' ? customCss : '',
    // So is the style (only the style). 'current' while no custom theme is
    // active exports as clean (normalizeHtmlOptions) and stays remembered.
    theme: HTML_THEME_CHOICES.includes(themeChoice) ? themeChoice : 'clean',
    // And the place of the contents (#205); an image has them on top.
    tocPosition: image ? 'top' : (HTML_TOC_POSITIONS.includes(tocPosition) ? tocPosition : 'side'),
    ...(image ? { contentWidth: normalizeImageWidth(imageWidth) } : {})
  }))
  const [scale, setScaleState] = useState(() => normalizeImageScale(imageScale))
  // The theme file is the editor's current one, read when the preview is
  // made (the main process loads its CSS by this name).
  const normalized = useMemo(
    () => (image ? normalizeImageHtmlOptions : normalizeHtmlOptions)({ ...options, customTheme: currentThemeFile }),
    [options, currentThemeFile, image]
  )
  const setScale = (value) => {
    const next = normalizeImageScale(value)
    setScaleState(next)
    if (next !== imageScale) onImageScaleChange?.(next)
  }
  // The image width is remembered when it changes (the style too, below).
  const imageWidthRef = useRef(imageWidth)
  useEffect(() => {
    if (!image || options.contentWidth === imageWidthRef.current) return
    imageWidthRef.current = options.contentWidth
    onImageWidthChange?.(options.contentWidth)
  }, [image, options.contentWidth, onImageWidthChange])
  const layoutWidth = image ? imageLayoutWidth(normalized) : 0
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
  const preview = useHtmlPreview({ request, options: normalized, purpose: image ? 'image' : 'html' })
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
  const hint = image ? t('image.previewHint') : t(phone ? 'html.phoneShareHint' : 'html.previewHint')
  const exportLabel = image
    ? (saving ? t('image.saving') : t('image.export'))
    : (saving ? t('html.saving') : t(phone ? 'html.exportShare' : 'html.export'))
  return (
    <div className={`hm-pdf-studio hm-html-studio${image ? ' hm-image-studio' : ''}${phone ? ` hm-export-phone hm-export-phone-${phoneView}` : ''}`} role="dialog" aria-modal="true" aria-labelledby="hm-html-studio-title" aria-busy={saving || preview.status === 'previewing'} data-export-format={image ? 'png' : 'html'}>
      <header className="hm-pdf-studio-header">
        <div><Icon name={image ? 'image' : 'globe'} size={18} /><h2 id="hm-html-studio-title">{t(image ? 'image.title' : 'html.title')}</h2></div>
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
          image={image ? { scale, setScale, layoutWidth } : null}
          t={t}
        />
        <HtmlPreview {...preview} t={t} phone={phone} pageWidth={layoutWidth} />
      </div>
      <footer className="hm-pdf-studio-footer">
        <div className="hm-pdf-export-message" role={saveError ? 'alert' : 'status'}>{saveError ? t(image ? 'image.error' : 'html.error', { msg: saveError }) : hint}</div>
        {/* While an image is drawn, 取消 stops it (the Studio stays). */}
        <button type="button" disabled={saving && !image} onClick={onCancel}>{saving && image ? t('image.stop') : t(phone ? 'common.cancel' : 'edit.cancel')}</button>
        <button type="button" className="primary" disabled={!canSave} onClick={() => onSave(preview.token, image ? { scale } : undefined)}>{exportLabel}</button>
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
