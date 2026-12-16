import { useEffect, useMemo, useRef, useState } from 'react'
import { SIDE_TOC_SCRIPT } from '../../../../shared/export/html-side-toc.js'
import { Icon } from '../icons.jsx'

// A desktop window to the page: below 800 px the sidebar contents go above
// the document, so a narrower preview area shows the page scaled down.
const DESKTOP_MIN_WIDTH = 900

// `pageWidth` (导出图片, #134): the image's layout width, CSS px. The page is
// laid out at exactly that width — what the image will be — and scaled down
// to fit the preview; there is no desktop / phone toggle.
export default function HtmlPreview({ html, status, token, error, warnings, retry, t, phone = false, pageWidth = 0 }) {
  // Phones preview at phone width, with no desktop / phone toggle.
  const [viewport, setViewport] = useState(phone ? 'mobile' : 'desktop')
  // The sidebar contents mark the current heading with a script (#205). Only
  // those bytes can run: the document's CSP and ours (index.html) both allow
  // them by hash and nothing else. The frame keeps its own opaque origin.
  const scripted = useMemo(() => !!html && html.includes(SIDE_TOC_SCRIPT), [html])
  const frameRef = useRef(null)
  const hasHtml = !!html
  const [fit, setFit] = useState(1)
  useEffect(() => {
    const frame = frameRef.current
    if (frame && pageWidth > 0) {
      const box = frame.parentElement
      const measure = () => {
        const style = getComputedStyle(box)
        const room = box.clientWidth - parseFloat(style.paddingLeft || '0') - parseFloat(style.paddingRight || '0')
        setFit(Math.min(1, Math.max(0.1, room / pageWidth)))
      }
      const observer = new ResizeObserver(measure)
      observer.observe(box)
      measure()
      return () => observer.disconnect()
    }
    if (!frame || !scripted || viewport !== 'desktop') { setFit(1); return undefined }
    const observer = new ResizeObserver(() => setFit(Math.min(1, frame.parentElement.getBoundingClientRect().width / DESKTOP_MIN_WIDTH)))
    observer.observe(frame.parentElement)
    return () => observer.disconnect()
  }, [scripted, viewport, pageWidth, hasHtml])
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
        {pageWidth > 0 && <span className="hm-image-preview-size">{t('image.previewSize', { n: pageWidth, pct: Math.round(fit * 100) })}</span>}
        {!phone && !(pageWidth > 0) && <div className="hm-html-viewport-controls">
          <button type="button" className={viewport === 'desktop' ? 'active' : ''} title={t('html.desktopPreview')} onClick={() => setViewport('desktop')}><Icon name="monitor" size={15} /></button>
          <button type="button" className={viewport === 'mobile' ? 'active' : ''} title={t('html.mobilePreview')} onClick={() => setViewport('mobile')}><Icon name="smartphone" size={15} /></button>
        </div>}
      </div>
      <div className={`hm-html-preview-stage ${pageWidth > 0 ? 'image' : viewport}`}>
        {html && <iframe ref={frameRef} style={pageWidth > 0 ? { width: `${pageWidth}px`, ...(fit < 1 ? { zoom: fit } : {}) } : (fit < 1 ? { zoom: fit } : undefined)} key={scripted ? 'scripted' : 'static'} title={t('html.preview')} sandbox={scripted ? 'allow-scripts' : ''} srcDoc={html} />}
        {!html && status !== 'error' && <div className="hm-html-preview-empty">{t(status === 'previewing' ? 'html.generatingPreview' : 'html.previewWaiting')}</div>}
      </div>
      {status === 'previewing' && <div className="hm-html-preview-progress" role="status">{t('html.generatingPreview')}</div>}
      {status === 'error' && <div className="hm-html-preview-error" role="alert"><strong>{t('html.previewFailed')}</strong><span>{error}</span><button type="button" onClick={retry}>{t('pdf.retry')}</button></div>}
      {notes.length > 0 && <div className="hm-html-preview-warning" role="status">{notes.map((note) => <span key={note.key} data-warning={note.key}>{note.text}</span>)}</div>}
    </section>
  )
}
