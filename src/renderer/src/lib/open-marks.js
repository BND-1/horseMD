// Timing marks for scripts/perf/bench-open.mjs, only in a build made with
// `VITE_HM_OPEN_MARKS=1 npm run build`; nothing in any other build.
// `length` tells the opened document from the welcome document.
export const OPEN_MARKS = import.meta.env?.VITE_HM_OPEN_MARKS === '1'

export function markOpen(name, length) {
  if (OPEN_MARKS) performance.mark(`hm:${name}`, { detail: length })
}

// The moment the next frame is drawn.
export function markShown(length) {
  if (OPEN_MARKS) requestAnimationFrame(() => setTimeout(() => markOpen('shown', length), 0))
}
