import { useCallback, useRef, useState } from 'react'
import { markdownDirection } from '../lib/text-direction.js'

export function usePandocExport() {
  const [pandocExportState, setPandocExportState] = useState(null)
  const runningRef = useRef(false)

  const requestPandocExport = useCallback(async (payload) => {
    if (runningRef.current) return
    runningRef.current = true
    setPandocExportState({ status: 'running', format: payload.format, error: null, warning: null, code: null, path: null })
    try {
      // Mermaid / SVG figures go in as rendered images (lib/pandoc-figures.js).
      let figures = []
      let markdown = payload.markdown
      try {
        // Loaded on demand: it pulls in the editor's SVG / Mermaid helpers.
        const { collectPandocFigures, pandocMarkdown } = await import('../lib/pandoc-figures.js')
        markdown = pandocMarkdown(markdown)
        figures = await collectPandocFigures(markdown, {
          format: payload.format,
          sourcePath: payload.sourcePath,
          readFile: window.api.readFile
        })
      } catch {
        figures = []
      }
      const { choice, ...request } = payload
      const result = await window.api.exportWithPandoc({ ...request, markdown, figures, rtl: (choice || markdownDirection(payload.markdown)) === 'rtl' })
      runningRef.current = false
      if (result?.canceled) {
        setPandocExportState(null)
        return
      }
      if (!result?.ok) {
        setPandocExportState({ status: 'error', format: payload.format, error: result?.error || '', warning: null, code: result?.code || null, path: null })
        return
      }
      setPandocExportState({ status: 'success', format: payload.format, error: null, warning: result.warning || null, mathUnsupported: !!result.mathUnsupported, version: result.version || '', code: null, path: result.path })
    } catch (error) {
      runningRef.current = false
      setPandocExportState({ status: 'error', format: payload.format, error: error instanceof Error ? error.message : String(error || ''), warning: null, code: null, path: null })
    }
  }, [])

  const dismissPandocExport = useCallback(() => {
    if (!runningRef.current) setPandocExportState(null)
  }, [])

  return { pandocExportState, requestPandocExport, dismissPandocExport }
}
