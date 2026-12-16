import { useCallback, useRef, useState } from 'react'

// The HTML Studio, also for 导出图片 (#134): a request with format 'png'
// opens it in image mode, and its save asks main to draw the preview as PNG
// (window.api.exportImage). The finished image export is kept for its
// status dialog (file names + 打开文件 / 在文件夹中显示).
export function useHtmlExport({ tRef }) {
  const [htmlExportState, setHtmlExportState] = useState(null)
  const [imageExportResult, setImageExportResult] = useState(null)
  const stateRef = useRef(null)
  const savingRef = useRef(false)
  stateRef.current = htmlExportState

  const requestHtmlExport = useCallback((source, defaultName, sourcePath, format = 'html') => {
    if (!source || savingRef.current) return
    const next = { source, defaultName, sourcePath: sourcePath || null, format: format === 'png' ? 'png' : 'html', status: 'idle', error: null }
    stateRef.current = next
    setImageExportResult(null)
    setHtmlExportState(next)
  }, [])

  const requestImageExport = useCallback((source, defaultName, sourcePath) => {
    requestHtmlExport(source, defaultName, sourcePath, 'png')
  }, [requestHtmlExport])

  const cancelHtmlExport = useCallback(() => {
    // An image being drawn stops (the Studio stays open); an HTML save is
    // only the save dialog, which has its own cancel.
    if (savingRef.current) {
      if (stateRef.current?.format === 'png') window.api.cancelImageExport?.().catch?.(() => {})
      return
    }
    stateRef.current = null
    setHtmlExportState(null)
  }, [])

  const imageErrorMessage = (result) => {
    const t = tRef.current
    if (result?.code === 'too-large') {
      const details = result.details || {}
      if (details.code === 'too-many') return t('image.errorTooMany', { n: details.count, limit: details.limit })
      if (details.code === 'too-wide') return t('image.errorTooWide', { limit: details.limit })
      if (details.code === 'too-many-bytes') return t('image.errorTooManyBytes')
      return t('image.errorTooLarge')
    }
    if (result?.code === 'busy') return t('image.errorBusy')
    if (result?.code === 'expired') return t('image.errorExpired')
    return result?.error || t('html.errorUnknown')
  }

  const saveHtmlExport = useCallback(async (token, imageOptions = {}) => {
    if (!token || savingRef.current || !stateRef.current) return false
    const request = stateRef.current
    const image = request.format === 'png'
    savingRef.current = true
    const saving = { ...request, status: 'saving', error: null }
    stateRef.current = saving
    setHtmlExportState(saving)
    try {
      const result = image
        ? await window.api.exportImage(token, { scale: imageOptions.scale })
        : await window.api.saveHTMLPreview(token, request.defaultName)
      savingRef.current = false
      if (result?.canceled) {
        const idle = { ...request, status: 'idle', error: null }
        stateRef.current = idle
        setHtmlExportState(idle)
        return false
      }
      if (image) {
        if (!result?.ok || !result.files?.length) throw new Error(imageErrorMessage(result))
        setImageExportResult(result)
      } else if (!result?.path) throw new Error(result?.error || tRef.current('html.errorUnknown'))
      stateRef.current = null
      setHtmlExportState(null)
      return true
    } catch (error) {
      savingRef.current = false
      const failed = {
        ...request,
        status: 'idle',
        error: error instanceof Error ? error.message : String(error || '')
      }
      stateRef.current = failed
      setHtmlExportState(failed)
      return false
    }
  }, [tRef])

  const dismissImageExportResult = useCallback(() => setImageExportResult(null), [])

  return {
    htmlExportState,
    requestHtmlExport,
    requestImageExport,
    cancelHtmlExport,
    saveHtmlExport,
    imageExportResult,
    dismissImageExportResult
  }
}
