import { useEffect, useMemo, useState } from 'react'
import { createPdfOptions, normalizePdfOptions } from '../../../../shared/pdf-options.js'
import { usePdfPreview } from '../../hooks/usePdfPreview.js'
import { loadSettings, saveSettings } from '../../settings.js'
import { Icon } from '../icons.jsx'
import PdfPreview from './PdfPreview.jsx'
import PdfSettings from './PdfSettings.jsx'
import ExportPhoneTabs, { isExportPhone } from '../export/ExportPhoneTabs.jsx'
import './pdf-export.css'

export default function PdfExportStudio({ request, saving, saveError, onCancel, onSave, t }) {
  const [options, setOptions] = useState(() => ({
    ...createPdfOptions(request.source?.title || '', t('pdf.tocTitle')),
    // Seed from the user's last choices so "pick once, persists" holds.
    densityPreset: loadSettings().lastPdfDensityPreset || 'standard',
    splitBlocks: loadSettings().lastPdfSplitBlocks !== false
  }))
  // Phones (capabilities.pdfOptions) draw no header / footer text and no
  // bookmarks: the request says so too. Desktop has no pdfOptions.
  const pdfCaps = window.api.capabilities?.pdfOptions
  const normalized = useMemo(() => {
    try {
      let next = normalizePdfOptions(options)
      if (pdfCaps?.headerFooterText === false) next = { ...next, headerEnabled: false, footerText: '' }
      if (pdfCaps?.outline === false) next = { ...next, generateOutline: false }
      return { options: next, error: null }
    } catch {
      return { options: null, error: 'invalid-page-range' }
    }
  }, [options, pdfCaps])
  const phone = isExportPhone()
  const print = request.purpose === 'print'
  const [phoneView, setPhoneView] = useState('preview')
  const preview = usePdfPreview({ request: normalized.options ? request : null, options: normalized.options })
  const [pageCount, setPageCount] = useState(null)
  // 'estimating' while a new preview is generating, else the last known total.
  const pageEstimate = preview.status === 'previewing' ? 'estimating' : pageCount

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !saving) onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel, saving])

  // Persist only the density and 内容跨页时 (not the whole options bag — header/footer
  // text, page ranges, document title are per-export and must NOT leak across
  // documents).
  useEffect(() => {
    const current = loadSettings()
    if (current.lastPdfDensityPreset === options.densityPreset && current.lastPdfSplitBlocks === options.splitBlocks) return
    saveSettings({ ...current, lastPdfDensityPreset: options.densityPreset, lastPdfSplitBlocks: options.splitBlocks })
  }, [options.densityPreset, options.splitBlocks])

  const canSave = preview.status === 'ready' && !!preview.token && !normalized.error && !saving

  return (
    <div className={`hm-pdf-studio${phone ? ` hm-export-phone hm-export-phone-${phoneView}` : ''}`} role="dialog" aria-modal="true" data-purpose={print ? 'print' : 'pdf'} aria-labelledby="hm-pdf-studio-title" aria-busy={saving || preview.status === 'previewing'} data-source-headings={request.source?.headings?.length || 0}>
      <header className="hm-pdf-studio-header">
        <div>
          <Icon name={print ? 'printer' : 'file'} size={18} />
          <h2 id="hm-pdf-studio-title">{t(print ? 'print.title' : 'pdf.title')}</h2>
        </div>
        <button type="button" className="hm-pdf-close" title={t(phone ? 'common.cancel' : 'edit.cancel')} disabled={saving} onClick={onCancel}><Icon name="close" size={18} /></button>
      </header>
      {phone && <ExportPhoneTabs value={phoneView} onChange={setPhoneView} t={t} />}
      <div className="hm-pdf-studio-body">
        <PdfSettings print={print} options={options} setOptions={setOptions} rangeError={normalized.error} t={t} pageEstimate={pageEstimate} />
        <PdfPreview {...preview} t={t} onPageCount={setPageCount} fitWidth={phone} />
      </div>
      <footer className="hm-pdf-studio-footer">
        <div className="hm-pdf-export-message" role={saveError ? 'alert' : 'status'}>
          {saveError ? t(print ? 'print.error' : 'pdf.error', { msg: saveError }) : t(print ? 'print.previewHint' : phone ? 'pdf.phoneShareHint' : 'pdf.previewHint')}
        </div>
        <button type="button" disabled={saving} onClick={onCancel}>{t(phone ? 'common.cancel' : 'edit.cancel')}</button>
        <button type="button" className="primary" disabled={!canSave} onClick={() => onSave(preview.token)}>
          {saving ? t(print ? 'print.printing' : 'pdf.saving') : t(print ? 'cmd.print' : phone ? 'pdf.exportShare' : 'pdf.export')}
        </button>
      </footer>
    </div>
  )
}
