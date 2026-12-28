import { useEffect, useState } from 'react'

const EMPTY = { items: [], defaultId: null }

// The connected AI services (never their keys), the same in every window.
export function useAiServices(enabled) {
  const [services, setServices] = useState(EMPTY)
  useEffect(() => {
    if (!enabled || !window.api.aiList) return undefined
    let alive = true
    const take = (value) => { if (alive && Array.isArray(value?.items)) setServices({ items: value.items, defaultId: value.defaultId }) }
    window.api.aiList().then(take).catch(() => {})
    const off = window.api.onAiChanged(take)
    return () => { alive = false; off?.() }
  }, [enabled])
  return services
}
