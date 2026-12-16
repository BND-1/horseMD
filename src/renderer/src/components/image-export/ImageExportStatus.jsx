import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'
import '../pandoc-export/pandoc-export.css'

const splitPath = (path) => {
  const value = String(path || '')
  const cut = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'))
  return cut < 0 ? { name: value, dir: '' } : { name: value.slice(cut + 1), dir: value.slice(0, cut) || value.slice(0, 1) }
}

// 导出图片 (#134): what was written, like the Pandoc export's success dialog.
// One image: 打开文件 (focused) / 在文件夹中显示 / 关闭. Several: their names
// and 在文件夹中显示 (focused). Nothing opens by itself; main opens only the
// files it just wrote.
export default function ImageExportStatus({ result, onDismiss, t }) {
  const [openError, setOpenError] = useState('')
  const [opening, setOpening] = useState(false)
  const primaryRef = useRef(null)

  useEffect(() => { setOpenError('') }, [result])
  useEffect(() => { primaryRef.current?.focus() }, [result])
  useEffect(() => {
    if (!result) return undefined
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onDismiss()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [result, onDismiss])

  if (!result?.files?.length) return null
  const files = result.files
  const several = files.length > 1
  const first = splitPath(files[0])
  const last = splitPath(files[files.length - 1])

  const open = async (kind) => {
    if (opening) return
    setOpening(true)
    setOpenError('')
    try {
      const answer = await window.api.openImageExportResult(kind)
      if (answer?.ok) onDismiss()
      else setOpenError(answer?.code === 'missing' ? t('pandoc.openMissing') : t('pandoc.openFailed', { msg: answer?.error || '' }))
    } catch (error) {
      setOpenError(t('pandoc.openFailed', { msg: error?.message || String(error || '') }))
    } finally {
      setOpening(false)
    }
  }

  const failedImages = Number(result.warnings?.failedImages || 0) + Number(result.warnings?.pendingImages || 0)
  return (
    <div className="hm-pandoc-status hm-image-export-status" role="dialog" aria-modal="true" aria-labelledby="hm-image-export-title" data-image-count={files.length}>
      <div className="hm-pandoc-status-dialog success">
        <div className="hm-pandoc-status-icon success"><Icon name="check" size={20} /></div>
        <div className="hm-pandoc-status-copy">
          <h2 id="hm-image-export-title">{several ? t('image.doneSeveral', { n: files.length }) : t('image.done')}</h2>
          <p className="hm-pandoc-file" title={several ? files.join('\n') : files[0]}>
            {several ? t('image.fileRange', { first: first.name, last: last.name }) : first.name}
          </p>
          <p className="hm-pandoc-dir">{t('image.size', { w: result.width, h: result.height })}</p>
          {first.dir && <p className="hm-pandoc-dir" title={first.dir}>{t('pandoc.savedIn', { dir: first.dir })}</p>}
          {several && <p className="hm-pandoc-dir">{t('image.splitHelp')}</p>}
          {failedImages > 0 && <p className="warning">{t('image.missingPictures', { n: failedImages })}</p>}
          {openError && <p className="error" role="alert">{openError}</p>}
        </div>
        <div className="hm-pandoc-status-actions">
          <button type="button" onClick={onDismiss}>{t('find.close')}</button>
          {several
            ? <button type="button" className="primary" ref={primaryRef} onClick={() => open('folder')} disabled={opening}>{t('pandoc.showInFolder')}</button>
            : (
              <>
                <button type="button" onClick={() => open('folder')} disabled={opening}>{t('pandoc.showInFolder')}</button>
                <button type="button" className="primary" ref={primaryRef} onClick={() => open('file')} disabled={opening}>{t('pandoc.openFile')}</button>
              </>
            )}
        </div>
      </div>
    </div>
  )
}
