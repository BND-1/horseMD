// The pictures of a question: small ones in the field and in the bubble, and
// one of them large (the editor's own viewer: Esc, zoom, drag).
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../icons.jsx'
import { useEditorLightboxControls } from '../editor-lightbox.js'

export function PictureViewer({ chatId, picture, onClose, t }) {
  const [src, setSrc] = useState(picture.thumb)
  const [scale, setScaleLabel] = useState(1)
  const contentRef = useRef(null)
  const scaleRef = useRef(1)
  const translateRef = useRef({ x: 0, y: 0 })
  const controls = useEditorLightboxControls({ zoom: picture, setZoom: onClose, scaleRef, translateRef, contentRef, setScaleLabel })
  useEffect(() => {
    let url = ''
    let current = true
    window.api.aiPictureRead(chatId, picture.id).then((result) => {
      if (!current || !result?.ok) return
      url = URL.createObjectURL(new Blob([result.bytes], { type: result.type }))
      setSrc(url)
    }, () => {})
    return () => { current = false; if (url) URL.revokeObjectURL(url) }
  }, [chatId, picture.id])
  const button = (label, icon, run) => <button type="button" title={label} aria-label={label} onClick={run}><Icon name={icon} size={18} /></button>
  return createPortal(
    <div className="hm-image-lightbox" role="dialog" aria-modal="true" aria-label={picture.name} data-chat-viewer onClick={onClose}>
      <img ref={contentRef} src={src} alt={picture.name} width={picture.w} height={picture.h} onClick={(event) => event.stopPropagation()} />
      <div className="hm-lightbox-controls" onClick={(event) => event.stopPropagation()}>
        {button(t('lightbox.zoomOut'), 'search-minus', controls.zoomOut)}
        <span className="hm-lightbox-scale" aria-live="polite">{Math.round(scale * 100)}%</span>
        {button(t('lightbox.zoomIn'), 'search-plus', controls.zoomIn)}
        <span className="hm-lightbox-control-divider" />
        {button(t('lightbox.fit'), 'expand', controls.fitToWindow)}
      </div>
      <button type="button" className="hm-lightbox-close" autoFocus title={t('lightbox.close')} aria-label={t('lightbox.close')} onClick={onClose}><Icon name="close" size={18} /></button>
    </div>, document.body)
}

// `onRemove`: in the field; without it, sent.
export default function Pictures({ items, onOpen, onRemove, t }) {
  return (
    <div className={`hm-chat-pictures${onRemove ? ' own' : ''}${items.length === 1 ? ' one' : ''}`}>
      {items.map((item) => (
        <span key={item.key || item.id} className="hm-chat-picture" data-picture={item.id ? 'ready' : 'loading'}>
          <button type="button" className="hm-chat-picture-open" disabled={!item.id} title={item.name} aria-label={t('chat.openPicture', { name: item.name })} onClick={() => onOpen(item)}>
            {item.thumb ? <img src={item.thumb} alt="" width={item.w} height={item.h} draggable={false} /> : <Icon name="image" size={18} />}
          </button>
          {onRemove && <button type="button" className="hm-chat-picture-remove" data-tip={t('chat.detach', { name: item.name })} aria-label={t('chat.detach', { name: item.name })} onMouseDown={(event) => event.preventDefault()} onClick={() => onRemove(item)}><Icon name="close" size={10} /></button>}
        </span>
      ))}
    </div>
  )
}
