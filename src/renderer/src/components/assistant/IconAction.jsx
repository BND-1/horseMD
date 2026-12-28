// A small icon button that answers with a check mark for a moment. `text`: a
// word beside an icon that does not explain itself.
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../icons.jsx'

export default function IconAction({ icon, label, doneLabel, text, onClick, onPointerEnter, ...rest }) {
  const [done, setDone] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const run = async () => {
    if (await onClick() === false || !doneLabel) return
    setDone(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setDone(false), 1600)
  }
  const says = done ? doneLabel : label
  return (
    <button type="button" className={`hm-icon-action${done ? ' done' : ''}${text ? ' worded' : ''}`} data-tip={says} aria-label={says} onClick={run} onPointerEnter={(event) => { setDone(false); onPointerEnter?.(event) }} {...rest}>
      <Icon name={done ? 'check' : icon} size={15} />
      {text && <span>{text}</span>}
    </button>
  )
}
