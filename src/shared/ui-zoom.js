// 界面缩放 (Settings › 外观): percent, shared by main and the renderer.
export const UI_ZOOM_MIN = 80
export const UI_ZOOM_MAX = 200
export const DEFAULT_UI_ZOOM = 100
// The list in Settings and the steps of ⌘ / Ctrl + plus / minus.
export const UI_ZOOM_STEPS = [80, 90, 100, 110, 120, 130, 140, 150, 175, 200]

export function normalizeUiZoom(value, fallback = DEFAULT_UI_ZOOM) {
  const n = typeof value === 'number' ? value : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(UI_ZOOM_MAX, Math.max(UI_ZOOM_MIN, Math.round(n)))
}

// The next step up (1) or down (-1); 0 = back to 100 %.
export function stepUiZoom(current, direction) {
  const now = normalizeUiZoom(current)
  if (!direction) return DEFAULT_UI_ZOOM
  return direction > 0
    ? UI_ZOOM_STEPS.find((step) => step > now) ?? UI_ZOOM_MAX
    : UI_ZOOM_STEPS.findLast((step) => step < now) ?? UI_ZOOM_MIN
}
