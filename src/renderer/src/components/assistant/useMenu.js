import { useEffect } from 'react'
import { usePopover } from '../../hooks/usePopover.js'

// A list over its button: the keyboard goes to the choice in force, along the
// rows, and back to the button.
export function useMenu() {
  const { open, setOpen, ref } = usePopover()
  useEffect(() => {
    if (!open) return undefined
    const box = ref.current
    const now = box.querySelector('[role=radio][aria-checked=true]')
    now?.scrollIntoView({ block: 'nearest' })
    now?.focus({ preventScroll: true })
    return () => { if (document.activeElement === document.body) box.querySelector('[aria-haspopup]')?.focus() }
  }, [open, ref])
  const onKeyDown = (event) => {
    if (!/^Arrow(Up|Down)$/.test(event.key) || !event.target.matches('[role=radio], input') || event.nativeEvent.isComposing) return
    const rows = [...event.currentTarget.querySelectorAll('[role=radio]')]
    const next = rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1)))]
    if (next) { event.preventDefault(); next.focus() }
  }
  return { open, setOpen, ref, onKeyDown }
}
