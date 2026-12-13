import { useEffect, useMemo, useRef, useState } from 'react'
import { SIDE_TOC_SCRIPT } from '../../../../shared/export/html-side-toc.js'
import { Icon } from '../icons.jsx'

// A desktop window to the page: below 800 px the sidebar contents go above
// the document, so a narrower preview area shows the page scaled down.
const DESKTOP_MIN_WIDTH = 900

export default function HtmlPreview({ html, status, token, error, warnings, retry, t, phone = false }) {
  // Phones preview at phone width, with no desktop / phone toggle.
  const [viewport, setViewport] = useState(phone ? 'mobile' : 'desktop')
  // The sidebar contents mark the current heading with a script (#205). Only
  // those bytes can run: the document's CSP and ours (index.html) both allow
  // them by hash and nothing else. The frame keeps its own opaque origin.
  const scripted = useMemo(() => !!html && html.includes(SIDE_TOC_SCRIPT), [html])
  const frameRef = useRef(null)
  const [fit, setFit] = useState(1)
  useEffect(() => {
    const frame = frameRef.current
    if (!frame || !scripted || viewport !== 'desktop') { setFit(1); return undefined }
    const observer = new ResizeObserver(() => setFit(Math.min(1, frame.parentElement.getBoundingClientRect().width / DESKTOP_MIN_WIDTH)))
    observer.observe(frame.parentElement)
    return () => observer.disconnect()
  }, [scripted, viewport])
  // One box, one line each (it sits over the preview's foot).
  const notes = [
    warnings?.unresolvedImages > 0 && { key: 'images', text: t('html.resourceWarning', { n: warnings.unresolvedImages }) },
    // 当前主题 (#198): the theme could not be read (clean was used), or some
    // of its files were not embedded.
    warnings?.themeMissing && { key: 'theme-missing', text: t('html.themeMissing') },
    warnings?.themeAssetsSkipped > 0 && { key: 'theme-assets', text: t('html.themeAssetsSkipped', { n: warnings.themeAssetsSkipped }) }
  ].filter(Boolean)
  return (
    <section className="hm-html-preview" aria-label={t('html.preview')} data-preview-token={token || ''} data-preview-status={status}>
      <div className="hm-html-preview-toolbar">
        <span>{t('html.preview')}</span>
        {!phone && <div className="hm-html-viewport-controls">
          <button type="button" className={viewport === 'desktop' ? 'active' : ''} title={t('html.desktopPreview')} onClick={() => setViewport('desktop')}><Icon name="monitor" size={15} /></button>
          <button type="button" className={viewport === 'mobile' ? 'active' : ''} title={t('html.mobilePreview')} onClick={() => setViewport('mobile')}><Icon name="smartphone" size={15} /></button>
        </div>}
      </div>
      <div className={`hm-html-preview-stage ${viewport}`}>
        {html && <iframe ref={frameRef} style={fit < 1 ? { zoom: fit } : undefined} key={scripted ? 'scripted' : 'static'} title={t('html.preview')} sandbox={scripted ? 'allow-scripts' : ''} srcDoc={html} />}
        {!html && status !== 'error' && <div className="hm-html-preview-empty">{t(status === 'previewing' ? 'html.generatingPreview' : 'html.previewWaiting')}</div>}
      </div>
      {status === 'previewing' && <div className="hm-html-preview-progress" role="status">{t('html.generatingPreview')}</div>}
      {status === 'error' && <div className="hm-html-preview-error" role="alert"><strong>{t('html.previewFailed')}</strong><span>{error}</span><button type="button" onClick={retry}>{t('pdf.retry')}</button></div>}
      {notes.length > 0 && <div className="hm-html-preview-warning" role="status">{notes.map((note) => <span key={note.key} data-warning={note.key}>{note.text}</span>)}</div>}
    </section>
  )
}
