// A file clicked in the terminal, to look at only: a picture, a film, sound,
// or the text of a copy from another computer. Esc goes back to the terminal.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Lightbox, { LightboxClose } from '../Lightbox.jsx'
import MarkdownView from './MarkdownView.jsx'

const MAX_MARKDOWN = 200_000

export default function FileLook({ t, file, computer, onClose }) {
  const { kind, name, url, path, text, copy, cut, encoding } = file
  const bar = useRef(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const before = document.activeElement
    bar.current?.focus({ preventScroll: true })
    return () => before?.focus?.({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (kind === 'picture') return undefined
    const onKey = (event) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [kind, onClose])

  const note = [copy && t('look.copy', { computer }), encoding && t('look.encoding'), cut && t('look.cut')].filter(Boolean).join(' ')
  const foot = (
    <div className="hm-look-bar" ref={bar} tabIndex={-1} onClick={(event) => event.stopPropagation()}>
      <span className="hm-look-name" title={copy ? file.there : path}>{name}</span>
      {note && <span className="hm-look-note">{note}</span>}
      {/* The system would run some texts (.command). */}
      {kind !== 'text' && <button type="button" onClick={() => { onClose(); window.api.openFileUrl(url) }}>{t('look.openWith')}</button>}
      <button type="button" onClick={() => window.api.showInFolder(path)}>{t(`look.reveal.${window.api.platform === 'darwin' ? 'mac' : 'other'}`)}</button>
    </div>
  )
  const broken = failed && <p className="hm-look-failed">{t('look.failed')}</p>
  const look = kind === 'picture' && !failed
    ? <Lightbox zoom={{ src: url }} onClose={onClose} onError={() => setFailed(true)} t={t}>{foot}</Lightbox>
    : (
      <div className="hm-image-lightbox hm-file-look" data-look={kind} onClick={onClose} role="dialog" aria-modal="true" aria-label={name}>
        {broken || (kind === 'text'
          ? (
            <article className="hm-look-page" onClick={(event) => event.stopPropagation()}>
              {/\.(?:md|markdown|mdx)$/i.test(name) && text.length <= MAX_MARKDOWN ? <MarkdownView text={text} t={t} /> : <pre>{text}</pre>}
            </article>
          )
          : kind === 'video'
            ? <video src={url} controls autoPlay onClick={(event) => event.stopPropagation()} onError={() => setFailed(true)} />
            : <audio src={url} controls autoPlay onClick={(event) => event.stopPropagation()} onError={() => setFailed(true)} />)}
        <LightboxClose t={t} onClose={onClose} />
        {foot}
      </div>
    )
  return createPortal(look, document.querySelector('.app') || document.body)
}
