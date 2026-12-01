import { useCallback, useEffect, useRef, useState } from 'react'
import { keybindingMatchesEvent } from '../lib/commands/keybinding-normalize.js'

// 窗口置顶 (Always on Top) of THIS window — main or secondary, each its own.
// The main process owns the state (src/main/always-on-top.js; not kept
// across restarts) and pushes every change (window:alwaysOnTop), whether it
// came from here, the View menu or the window manager.
//
// Also owns the command's shortcut (window.alwaysOnTop, none by default):
// renderer-only like view.immersive / view.readingMode, so a user-assigned
// key works in every document window.
export function useAlwaysOnTop({ enabled = true, effectiveKeybindings, platform }) {
  const supported = enabled &&
    window.api?.capabilities?.alwaysOnTop === true &&
    typeof window.api?.windowSetAlwaysOnTop === 'function'
  const [alwaysOnTop, setState] = useState(false)
  const stateRef = useRef(false)
  stateRef.current = alwaysOnTop

  useEffect(() => {
    if (!supported) return undefined
    let live = true
    // A reloaded window asks: the window may still be pinned.
    Promise.resolve(window.api.windowIsAlwaysOnTop?.())
      .then((on) => { if (live) setState(on === true) })
      .catch(() => {})
    const off = window.api.onWindowAlwaysOnTop?.((on) => setState(on === true))
    return () => {
      live = false
      off?.()
    }
  }, [supported])

  const setAlwaysOnTop = useCallback(async (on) => {
    if (!supported) return false
    try {
      const result = (await window.api.windowSetAlwaysOnTop(on === true)) === true
      setState(result)
      return result
    } catch {
      return false
    }
  }, [supported])
  const toggleAlwaysOnTop = useCallback(() => setAlwaysOnTop(!stateRef.current), [setAlwaysOnTop])
  const toggleRef = useRef(toggleAlwaysOnTop)
  toggleRef.current = toggleAlwaysOnTop

  useEffect(() => {
    if (!supported) return undefined
    const binding = effectiveKeybindings?.['window.alwaysOnTop']?.[0]
    if (!binding) return undefined
    const onKey = (event) => {
      if (!keybindingMatchesEvent(binding, event, platform)) return
      event.preventDefault()
      event.stopPropagation()
      toggleRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [supported, effectiveKeybindings, platform])

  return { alwaysOnTop: supported && alwaysOnTop, setAlwaysOnTop, toggleAlwaysOnTop, supported }
}
