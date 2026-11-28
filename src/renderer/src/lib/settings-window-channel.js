// What the settings window (SettingsWindowApp.jsx; Obsidian 1.13: Settings
// in their own window) shares with the document windows, beyond the settings
// object and the appearance (hooks/useSharedPrefs.js). All of it goes
// through localStorage `storage` events, which every HorseMD window gets:
//   - live previews: a slider being dragged and the font under the pointer
//     in a font picker show in the documents at once (the settings
//     themselves are written only on release / pick);
//   - automatic sync: the main window runs it (useAutoSync) and publishes its
//     per-folder results; the settings window shows them (Settings › 云同步,
//     SyncAttention) and hands back the results of the runs started there;
//   - sync registrations: a window that added / removed a folder or a
//     connection says so, and the others list them again.
import { useEffect, useRef, useState } from 'react'
import {
  applyFontSize,
  applyHeadingSpacing,
  applyLineHeight,
  applyPageWidth,
  applyParagraphSpacing,
  applySourceFontOffset
} from '../settings.js'

export const LIVE_KEY = 'horsemd.settingsLive.v1'
export const HOVER_FONT_KEY = 'horsemd.hoverFont.v1'
export const AUTO_SYNC_STATE_KEY = 'horsemd.autoSyncState.v1'
export const AUTO_SYNC_RECORD_KEY = 'horsemd.autoSyncRecord.v1'
export const SYNC_CHANGED_KEY = 'horsemd.syncChanged.v1'
// Settings › 键盘 warns about global shortcuts the OS refused; only the main
// window registers them (and learns which were refused).
export const GLOBAL_SHORTCUT_STATUS_KEY = 'horsemd.globalShortcutStatus.v1'

const LIVE_APPLY = {
  fontSize: applyFontSize,
  lineHeight: applyLineHeight,
  paragraphSpacing: applyParagraphSpacing,
  headingSpacing: applyHeadingSpacing,
  pageWidth: applyPageWidth,
  sourceFontOffset: applySourceFontOffset
}

const write = (key, value) => {
  try {
    // A nonce: the same value twice is still an event (storage events fire
    // only for a changed value).
    localStorage.setItem(key, JSON.stringify({ value, at: Date.now(), n: Math.random() }))
  } catch { /* storage unavailable */ }
}
const read = (raw) => {
  try {
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

// ---- live previews (sent by the settings window only) ------------------------
let broadcasting = false
export function setLiveBroadcast(on) {
  broadcasting = on === true
}
// The sliders' liveApply: this window, and the documents when sent from the
// settings window.
export function liveApply(kind, value) {
  LIVE_APPLY[kind]?.(value)
  if (broadcasting) write(LIVE_KEY, { kind, value })
}
export const liveApplyFontSize = (value) => liveApply('fontSize', value)
export const liveApplyLineHeight = (value) => liveApply('lineHeight', value)
export const liveApplyParagraphSpacing = (value) => liveApply('paragraphSpacing', value)
export const liveApplyHeadingSpacing = (value) => liveApply('headingSpacing', value)
export const liveApplyPageWidth = (value) => liveApply('pageWidth', value)
export const liveApplySourceFontOffset = (value) => liveApply('sourceFontOffset', value)

// { latin?, write?, mono? } of the font under the pointer, or {} (none).
export function broadcastHoverFont(hover) {
  write(HOVER_FONT_KEY, hover && typeof hover === 'object' ? hover : {})
}

// Document windows: follow the settings window's live previews.
export function useFollowSettingsWindow({ setHoverFont }) {
  useEffect(() => {
    const onStorage = (event) => {
      if (event.storageArea && event.storageArea !== localStorage) return
      if (event.key === LIVE_KEY) {
        const live = read(event.newValue)?.value
        if (live && Object.hasOwn(LIVE_APPLY, live.kind)) LIVE_APPLY[live.kind](live.value)
      } else if (event.key === HOVER_FONT_KEY) {
        const hover = read(event.newValue)?.value
        const clean = {}
        for (const field of ['latin', 'write', 'mono']) {
          if (typeof hover?.[field] === 'string') clean[field] = hover[field]
        }
        setHoverFont(clean)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [setHoverFont])
}

// ---- automatic sync ----------------------------------------------------------
// Main window: publish `{ byFolder, nextAt }` (useAutoSync) and record the
// results of runs started in the settings window.
export function usePublishAutoSync(autoSync, enabled) {
  const { byFolder, nextAt, recordResult } = autoSync
  const recordRef = useRef(recordResult)
  recordRef.current = recordResult
  useEffect(() => {
    if (!enabled) return
    write(AUTO_SYNC_STATE_KEY, { byFolder, nextAt })
  }, [enabled, byFolder, nextAt])
  useEffect(() => {
    if (!enabled) return undefined
    const onStorage = (event) => {
      if (event.storageArea && event.storageArea !== localStorage) return
      if (event.key !== AUTO_SYNC_RECORD_KEY) return
      const record = read(event.newValue)?.value
      if (typeof record?.rootPath === 'string' && record.result && typeof record.result === 'object') {
        recordRef.current?.(record.rootPath, record.result)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [enabled])
}

// Settings window: the main window's automatic sync, read-only, with
// recordResult handing a result back to it.
export function useRemoteAutoSync() {
  const initial = () => {
    try {
      return read(localStorage.getItem(AUTO_SYNC_STATE_KEY))?.value || null
    } catch {
      return null
    }
  }
  const [state, setState] = useState(initial)
  useEffect(() => {
    const onStorage = (event) => {
      if (event.storageArea && event.storageArea !== localStorage) return
      if (event.key === AUTO_SYNC_STATE_KEY) setState(read(event.newValue)?.value || null)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const recordResultRef = useRef((rootPath, result) => write(AUTO_SYNC_RECORD_KEY, { rootPath, result }))
  return {
    byFolder: state?.byFolder && typeof state.byFolder === 'object' ? state.byFolder : {},
    nextAt: typeof state?.nextAt === 'number' ? state.nextAt : null,
    recordResult: recordResultRef.current
  }
}

// ---- sync registrations ------------------------------------------------------
export function announceSyncChanged() {
  write(SYNC_CHANGED_KEY, true)
}
export function onSyncChangedElsewhere(callback) {
  const onStorage = (event) => {
    if (event.storageArea && event.storageArea !== localStorage) return
    if (event.key === SYNC_CHANGED_KEY) callback()
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}

// ---- global shortcuts ------------------------------------------------------------
export function usePublishGlobalShortcutStatus(status, enabled) {
  useEffect(() => {
    if (enabled && status) write(GLOBAL_SHORTCUT_STATUS_KEY, status)
  }, [enabled, status])
}
export function useRemoteGlobalShortcutStatus() {
  const [status, setStatus] = useState(() => {
    try {
      return read(localStorage.getItem(GLOBAL_SHORTCUT_STATUS_KEY))?.value || null
    } catch {
      return null
    }
  })
  useEffect(() => {
    const onStorage = (event) => {
      if (event.storageArea && event.storageArea !== localStorage) return
      if (event.key === GLOBAL_SHORTCUT_STATUS_KEY) setStatus(read(event.newValue)?.value || null)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  return status
}
