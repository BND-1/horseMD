// A picture or a diagram over the whole window: zoom, drag, Esc. Used by the
// editor and for a picture clicked in the terminal (`children`: more on it).
import { useRef, useState } from 'react'
import { Icon } from './icons.jsx'
import { useEditorLightboxControls } from './editor-lightbox.js'

// SVG images (#162) are vector: open them fitted to the window, keeping their
// ratio, instead of at the 300×150 an SVG without a width defaults to.
const isVectorImageSrc = (src) => /^data:image\/svg\+xml|\.svg(?:[?#]|$)/i.test(src || '')
const fitVectorLightboxImage = (event) => {
  const image = event.currentTarget
  if (!image.classList.contains('hm-lightbox-vector')) return
  const width = image.naturalWidth
  const height = image.naturalHeight
  if (!width || !height) return
  const maxHeight = parseFloat(getComputedStyle(image).maxHeight)
  const scale = Math.min(
    (window.innerWidth * 0.9) / width,
    (Number.isFinite(maxHeight) ? maxHeight : window.innerHeight * 0.95 - 64) / height
  )
  image.style.width = `${width * scale}px`
  image.style.height = `${height * scale}px`
}

// The round × in the corner, also over a film or a text (FileLook.jsx).
export const LightboxClose = ({ t, onClose }) => (
  <button className="hm-lightbox-close" title={t('lightbox.close')} aria-label={t('lightbox.close')} onClick={onClose}>
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
  </button>
)

// `zoom`: { type: 'svg', html, width } or { src }.
export default function Lightbox({ zoom, onClose, onError, t, children }) {
  // Pan / zoom state (refs so dragging doesn't re-render per frame).
  // Adapted from @digyear's PR #27 (Mermaid fullscreen lightbox).
  const scaleRef = useRef(1)
  const contentRef = useRef(null)
  const translateRef = useRef({ x: 0, y: 0 })
  const [scale, setScaleLabel] = useState(1)
  const { fitToWindow, showActualSize, zoomIn, zoomOut } = useEditorLightboxControls({
    zoom, setZoom: onClose, scaleRef, translateRef, contentRef, setScaleLabel
  })
  const keep = (event) => event.stopPropagation()
  return (
    <div className="hm-image-lightbox" onClick={() => onClose(null)} role="dialog" aria-modal="true">
      {zoom.type === 'svg'
        ? <div ref={contentRef} className="hm-lightbox-svg" dangerouslySetInnerHTML={{ __html: zoom.html }} onClick={keep} />
        : <img ref={contentRef} src={zoom.src} alt="" className={isVectorImageSrc(zoom.src) ? 'hm-lightbox-vector' : undefined} onLoad={fitVectorLightboxImage} onError={onError} onClick={keep} />}
      <div className="hm-lightbox-controls" onClick={keep}>
        <button title={t('lightbox.zoomOut')} aria-label={t('lightbox.zoomOut')} onClick={zoomOut}>
          <Icon name="search-minus" size={18} />
        </button>
        <span className="hm-lightbox-scale" aria-live="polite">{Math.round(scale * 100)}%</span>
        <button title={t('lightbox.zoomIn')} aria-label={t('lightbox.zoomIn')} onClick={zoomIn}>
          <Icon name="search-plus" size={18} />
        </button>
        <span className="hm-lightbox-control-divider" />
        <button title={t('lightbox.fit')} aria-label={t('lightbox.fit')} onClick={fitToWindow}>
          <Icon name="expand" size={17} />
        </button>
        <button className="hm-lightbox-actual" title={t('lightbox.actual')} aria-label={t('lightbox.actual')} onClick={showActualSize}>
          1:1
        </button>
      </div>
      <LightboxClose t={t} onClose={() => onClose(null)} />
      {children}
    </div>
  )
}
