// The text selected in the document, for the chips of the side panel: how much
// it is, and whether the user took it off (or it has been used) — which holds
// until something else is selected.
import { useCallback, useEffect, useState } from 'react'

export function useSelectedText({ documents, id, visible }) {
  const [selected, setSelected] = useState({ size: 0, key: '' })
  const [off, setOff] = useState('')
  useEffect(() => {
    if (!visible || !id) { setSelected({ size: 0, key: '' }); return undefined }
    let timer = null
    const read = () => {
      timer = null
      const size = documents.selectionSize(id)
      const key = size ? `${id}:${documents.selectionPlace(id)}` : ''
      setSelected((now) => (now.size === size && now.key === key ? now : { size, key }))
      if (!size) setOff('')
    }
    const later = () => { timer ??= setTimeout(read, 120) }
    read()
    document.addEventListener('selectionchange', later)
    document.addEventListener('pointerup', later)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('selectionchange', later)
      document.removeEventListener('pointerup', later)
    }
  }, [visible, id, documents])
  const drop = useCallback(() => setOff(selected.key), [selected.key])
  return { size: selected.key === off ? 0 : selected.size, key: selected.key, drop }
}
